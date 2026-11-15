import { describe, expect, test } from 'bun:test'

import {
  createMarketplaceHttpApp,
  parseMarketplaceControlPage,
  parseMarketplaceControlSubmission,
  parseMarketplaceControlSubmissionSummary
} from '@open-pencil/marketplace'

import {
  phase4Fixture,
  signedRequest,
  jsonRecord,
  page,
  LOOPBACK_ORIGIN,
  signedInit,
  NOW,
  tamperCursor
} from './fixture'

describe('Publisher signed reads', () => {
  test('serves only the authenticated publisher scope without PEM or draft artifact URL leakage', async () => {
    const fixture = await phase4Fixture()

    const meResponse = await signedRequest(fixture, 'alpha', '/v1/publishers/me')
    expect(meResponse.status).toBe(200)
    expect(meResponse.headers.get('cache-control')).toBe('no-store')
    const me = await jsonRecord(meResponse)
    expect(me).toMatchObject({ schemaVersion: 1, id: 'alpha' })

    const keysResponse = await signedRequest(fixture, 'alpha', '/v1/publishers/me/keys')
    expect(keysResponse.status).toBe(200)
    expect(keysResponse.headers.get('cache-control')).toBe('no-store')
    const keys = await page(keysResponse)
    expect(keys.items).toHaveLength(1)
    expect(keys.items[0]).toMatchObject({ publisherId: 'alpha', keyId: 'alpha.release' })
    const serializedKeys = JSON.stringify(keys)
    expect(serializedKeys).not.toContain('publicKeyPem')
    expect(serializedKeys).not.toContain('BEGIN PUBLIC KEY')
    expect(serializedKeys).toContain('fingerprint')

    const ownerships = await page(
      await signedRequest(fixture, 'alpha', '/v1/publishers/me/ownerships')
    )
    expect(ownerships.items).toHaveLength(1)
    expect(ownerships.items[0]).toMatchObject({ publisherId: 'alpha', pluginId: 'alpha.analytics' })

    const submissionsResponse = await signedRequest(
      fixture,
      'alpha',
      '/v1/publishers/me/submissions'
    )
    expect(submissionsResponse.headers.get('cache-control')).toBe('no-store')
    const submissions = await page(submissionsResponse)
    expect(
      parseMarketplaceControlPage(submissions, parseMarketplaceControlSubmissionSummary).items
    ).toHaveLength(3)
    expect(submissions.items).toHaveLength(3)
    expect(new Set(submissions.items.map(({ publisherId }) => publisherId))).toEqual(
      new Set(['alpha'])
    )
    const serializedSubmissions = JSON.stringify(submissions)
    expect(serializedSubmissions).not.toContain('beta-draft-v1')
    expect(serializedSubmissions).not.toContain('manifestUrl')
    expect(serializedSubmissions).not.toContain('packageUrl')
    expect(serializedSubmissions).not.toContain('artifactDigest')

    const detailResponse = await signedRequest(
      fixture,
      'alpha',
      '/v1/publishers/me/submissions/alpha-draft-v2'
    )
    expect(detailResponse.status).toBe(200)
    expect(detailResponse.headers.get('cache-control')).toBe('no-store')
    const detail = await jsonRecord(detailResponse)
    expect(parseMarketplaceControlSubmission(detail).id).toBe('alpha-draft-v2')
    expect(detail).toMatchObject({
      schemaVersion: 1,
      id: 'alpha-draft-v2',
      publisherId: 'alpha',
      revision: 1
    })
    expect(detail.revisions).toHaveLength(1)

    const crossPublisherDetail = await signedRequest(
      fixture,
      'beta',
      '/v1/publishers/me/submissions/alpha-draft-v2'
    )
    expect(crossPublisherDetail.status).toBe(404)
    expect(crossPublisherDetail.headers.get('cache-control')).toBe('no-store')

    const crossPublisherWithdraw = await signedRequest(
      fixture,
      'alpha',
      '/v1/submissions/beta-draft-v1/withdraw',
      {
        method: 'POST',
        value: { reason: 'Attempt to cross the publisher boundary' }
      }
    )
    expect(crossPublisherWithdraw.status).toBe(404)
    expect(crossPublisherWithdraw.headers.get('cache-control')).toBe('no-store')

    const releases = await page(await signedRequest(fixture, 'alpha', '/v1/publishers/me/releases'))
    expect(releases.items).toHaveLength(1)
    expect(releases.items[0]).toMatchObject({ publisherId: 'alpha' })

    const draftArtifact = await fixture.app.request(
      `${LOOPBACK_ORIGIN}/v1/artifacts/${fixture.submissions.alphaDraftV2.artifactDigest}`
    )
    expect(draftArtifact.status).toBe(404)
    expect(draftArtifact.headers.get('cache-control')).toBe('no-store')
    const publishedArtifact = await fixture.app.request(
      `${LOOPBACK_ORIGIN}/v1/artifacts/${fixture.submissions.alphaRelease.artifactDigest}`
    )
    expect(publishedArtifact.status).toBe(200)
    expect(publishedArtifact.headers.get('cache-control')).toContain('immutable')

    const preflight = await fixture.app.request(`${LOOPBACK_ORIGIN}/v1/publishers/me`, {
      method: 'OPTIONS',
      headers: { origin: 'https://untrusted.example' }
    })
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull()
  })

  test('binds signed GET to exact path and query and consumes each nonce once', async () => {
    const fixture = await phase4Fixture()

    const replayURL = `${LOOPBACK_ORIGIN}/v1/publishers/me`
    const replayInit = await signedInit(fixture, 'alpha', replayURL)
    const accepted = await fixture.app.request(replayURL, replayInit)
    expect(accepted.status).toBe(200)
    expect((await fixture.app.request(replayURL, replayInit)).status).toBe(401)

    const pathInit = await signedInit(fixture, 'alpha', replayURL)
    const pathTamper = await fixture.app.request(
      `${LOOPBACK_ORIGIN}/v1/publishers/me/keys`,
      pathInit
    )
    expect(pathTamper.status).toBe(401)

    const queryURL = `${LOOPBACK_ORIGIN}/v1/publishers/me/submissions?limit=1`
    const queryInit = await signedInit(fixture, 'alpha', queryURL)
    const queryTamper = await fixture.app.request(
      `${LOOPBACK_ORIGIN}/v1/publishers/me/submissions?limit=2`,
      queryInit
    )
    expect(queryTamper.status).toBe(401)

    const expired = await fixture.app.request(
      replayURL,
      await signedInit(fixture, 'alpha', replayURL, {
        timestamp: '2026-08-05T11:00:00.000Z'
      })
    )
    expect(expired.status).toBe(401)
  })

  test('resolves an active Publisher key at the same trusted time used for its signed read', async () => {
    const keyNotAfter = new Date(Date.parse(NOW) + 1).toISOString()
    const clocks = {
      serviceNow: NOW,
      httpNow: NOW,
      publisherKeyNotAfter: keyNotAfter
    }
    const fixture = await phase4Fixture(clocks)
    clocks.serviceNow = keyNotAfter

    const url = `${LOOPBACK_ORIGIN}/v1/publishers/me`
    const response = await fixture.app.request(
      url,
      await signedInit(fixture, 'alpha', url, { nonce: 'phase4keyclock0001' })
    )

    expect(response.status).toBe(200)
  })

  test('keeps signed read authority storage failures generic and non-consuming', async () => {
    const fixture = await phase4Fixture()
    const url = `${LOOPBACK_ORIGIN}/v1/publishers/me`
    const init = await signedInit(fixture, 'alpha', url, {
      nonce: 'phase4readauthfail1'
    })
    const unavailableService = new Proxy(fixture.service, {
      get(target, property, receiver) {
        if (property === 'resolveActivePublisherKey') {
          return async () => {
            throw new Error('SQLITE_IOERR /srv/private/marketplace.db')
          }
        }
        return Reflect.get(target, property, receiver)
      }
    })
    const unavailableApp = createMarketplaceHttpApp({
      service: unavailableService,
      now: () => Date.parse(NOW)
    })

    const failed = await unavailableApp.request(url, init)
    const failedBody = await failed.text()
    expect(failed.status).toBe(503)
    expect(failedBody).toBe('{"error":"Marketplace publisher authority is unavailable"}')
    expect(failedBody).not.toContain('SQLITE_IOERR')
    expect(failedBody).not.toContain('/srv/private')

    expect((await fixture.app.request(url, init)).status).toBe(200)
    expect((await fixture.app.request(url, init)).status).toBe(401)
  })

  test('maps signed read nonce-store failures to a generic retryable outage', async () => {
    const fixture = await phase4Fixture()
    const url = `${LOOPBACK_ORIGIN}/v1/publishers/me`
    const init = await signedInit(fixture, 'alpha', url, {
      nonce: 'phase4readnoncefail1'
    })
    const unavailableService = new Proxy(fixture.service, {
      get(target, property, receiver) {
        if (property === 'nonces') {
          return {
            async consume() {
              throw new Error('SQLITE_IOERR /srv/private/marketplace.db')
            }
          }
        }
        return Reflect.get(target, property, receiver)
      }
    })
    const unavailableApp = createMarketplaceHttpApp({
      service: unavailableService,
      now: () => Date.parse(NOW)
    })

    const failed = await unavailableApp.request(url, init)
    const failedBody = await failed.text()
    expect(failed.status).toBe(503)
    expect(failedBody).toBe('{"error":"Marketplace request nonce authority is unavailable"}')
    expect(failedBody).not.toContain('SQLITE_IOERR')
    expect(failedBody).not.toContain('/srv/private')

    expect((await fixture.app.request(url, init)).status).toBe(200)
    expect((await fixture.app.request(url, init)).status).toBe(401)
  })

  test('uses strict scope-bound cursors and rejects tampered, cross-filter, and stale pagination', async () => {
    const fixture = await phase4Fixture()
    const firstResponse = await signedRequest(
      fixture,
      'alpha',
      '/v1/publishers/me/submissions?limit=1'
    )
    expect(firstResponse.status).toBe(200)
    const first = await page(firstResponse)
    expect(first.items).toHaveLength(1)
    expect(typeof first.nextCursor).toBe('string')
    const cursor = first.nextCursor as string

    const second = await signedRequest(
      fixture,
      'alpha',
      `/v1/publishers/me/submissions?limit=1&cursor=${encodeURIComponent(cursor)}`
    )
    expect(second.status).toBe(200)
    const secondPage = await page(second)
    expect(secondPage.items[0]?.id).not.toBe(first.items[0]?.id)

    const tampered = await signedRequest(
      fixture,
      'alpha',
      `/v1/publishers/me/submissions?limit=1&cursor=${encodeURIComponent(tamperCursor(cursor))}`
    )
    expect(tampered.status).toBe(400)

    const crossScope = await signedRequest(
      fixture,
      'beta',
      `/v1/publishers/me/submissions?limit=1&cursor=${encodeURIComponent(cursor)}`
    )
    expect(crossScope.status).toBe(400)

    const crossRoute = await signedRequest(
      fixture,
      'alpha',
      `/v1/publishers/me/releases?limit=1&cursor=${encodeURIComponent(cursor)}`
    )
    expect(crossRoute.status).toBe(400)

    const filteredFirst = await page(
      await signedRequest(
        fixture,
        'alpha',
        '/v1/publishers/me/submissions?limit=1&status=awaiting_review'
      )
    )
    expect(typeof filteredFirst.nextCursor).toBe('string')
    const crossFilter = await signedRequest(
      fixture,
      'alpha',
      `/v1/publishers/me/submissions?limit=1&status=published&cursor=${encodeURIComponent(
        filteredFirst.nextCursor as string
      )}`
    )
    expect(crossFilter.status).toBe(400)

    for (const query of [
      'limit=0',
      'limit=101',
      'limit=1.5',
      'limit=1&limit=2',
      'unknown=true',
      'status=not-a-status',
      `status=${encodeURIComponent('界'.repeat(1_024))}`
    ]) {
      const invalid = await signedRequest(
        fixture,
        'alpha',
        `/v1/publishers/me/submissions?${query}`
      )
      expect(invalid.status).toBe(400)
    }

    const staleFirst = await page(
      await signedRequest(fixture, 'alpha', '/v1/publishers/me/submissions?limit=1')
    )
    expect(typeof staleFirst.nextCursor).toBe('string')
    await fixture.service.requestOwnership('alpha.additional-plugin', 'alpha', {
      actor: 'publisher:alpha',
      time: NOW
    })
    const stale = await signedRequest(
      fixture,
      'alpha',
      `/v1/publishers/me/submissions?limit=1&cursor=${encodeURIComponent(
        staleFirst.nextCursor as string
      )}`
    )
    expect(stale.status).toBe(409)
  })
})
