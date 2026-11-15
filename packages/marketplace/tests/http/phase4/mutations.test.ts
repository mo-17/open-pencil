import { describe, expect, test } from 'bun:test'

import {
  createMarketplaceHttpApp,
  digestMarketplaceArtifact,
  signMarketplaceRequest
} from '@open-pencil/marketplace'
import { serializeVersionedPluginManifest, signPluginManifest } from '@open-pencil/plugin-contracts'
import { exportEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

import {
  phase4Fixture,
  LOOPBACK_ORIGIN,
  signedInit,
  NOW,
  MARKETPLACE_ID,
  encoder,
  signedHeaderRecord,
  payloadFor,
  listing,
  signedRequest
} from './fixture'

describe('Publisher mutation authorization and replay', () => {
  test('atomically replays one exact Publisher mutation result and rejects nonce collisions', async () => {
    const fixture = await phase4Fixture()
    const url = `${LOOPBACK_ORIGIN}/v1/ownerships`
    const nonce = 'phase4atomicnonce01'
    const value = { pluginId: 'alpha.atomic-plugin', publisherId: 'alpha' }
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      value,
      nonce
    })

    const first = await fixture.app.request(url, init)
    const firstBody = await first.text()
    expect(first.status).toBe(201)
    const committed = await fixture.service.snapshot()

    const replay = await fixture.app.request(url, init)
    expect({ status: replay.status, body: await replay.text() }).toEqual({
      status: 201,
      body: firstBody
    })
    expect(await fixture.service.snapshot()).toEqual(committed)

    const collision = await fixture.app.request(
      url,
      await signedInit(fixture, 'alpha', url, {
        method: 'POST',
        value: { ...value, pluginId: 'alpha.different-plugin' },
        nonce
      })
    )
    expect(collision.status).toBe(409)
    expect(await collision.text()).not.toBe(firstBody)
    expect(await fixture.service.snapshot()).toEqual(committed)
  })

  test('binds Publisher mutation commit and replay to the captured HTTP verification time', async () => {
    const fixture = await phase4Fixture({
      httpNow: NOW,
      serviceNow: '2026-08-05T12:10:00.000Z'
    })
    const url = `${LOOPBACK_ORIGIN}/v1/ownerships`
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      value: { pluginId: 'alpha.clock-bound', publisherId: 'alpha' },
      nonce: 'phase4clockbound01'
    })

    const first = await fixture.app.request(url, init)
    const firstBody = await first.text()
    expect(first.status).toBe(201)
    const committed = await fixture.service.snapshot()
    expect(
      committed.ownerships.find(({ pluginId }) => pluginId === 'alpha.clock-bound')?.requestedAt
    ).toBe(NOW)

    const replay = await fixture.app.request(url, init)
    expect({ status: replay.status, body: await replay.text() }).toEqual({
      status: 201,
      body: firstBody
    })
    expect(await fixture.service.snapshot()).toEqual(committed)
  })

  test('does not let a signed read resample time and evict a live Publisher mutation receipt', async () => {
    const fixture = await phase4Fixture()
    const mutationURL = `${LOOPBACK_ORIGIN}/v1/ownerships`
    const mutationInit = await signedInit(fixture, 'alpha', mutationURL, {
      method: 'POST',
      value: { pluginId: 'alpha.read-clock-bound', publisherId: 'alpha' },
      nonce: 'phase4readclock001'
    })
    const committed = await fixture.app.request(mutationURL, mutationInit)
    const committedResult = { status: committed.status, body: await committed.text() }
    expect(committedResult.status).toBe(201)

    let clockCalls = 0
    const readApp = createMarketplaceHttpApp({
      service: fixture.service,
      now: () => {
        clockCalls++
        return clockCalls === 1 ? Date.parse(NOW) : Date.parse(NOW) + 10 * 60_000
      }
    })
    const readURL = `${LOOPBACK_ORIGIN}/v1/publishers/me`
    const read = await readApp.request(readURL, await signedInit(fixture, 'alpha', readURL))
    expect(read.status).toBe(200)
    expect(clockCalls).toBe(1)

    const replay = await fixture.app.request(mutationURL, mutationInit)
    expect({ status: replay.status, body: await replay.text() }).toEqual(committedResult)
  })

  test('keeps Publisher authority storage failures generic and non-consuming', async () => {
    const fixture = await phase4Fixture()
    const url = `${LOOPBACK_ORIGIN}/v1/ownerships`
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      value: { pluginId: 'alpha.authority-recovery', publisherId: 'alpha' },
      nonce: 'phase4authorityfail1'
    })
    const before = await fixture.service.snapshot()
    const unavailableService = new Proxy(fixture.service, {
      get(target, property, receiver) {
        if (property === 'resolvePublisherKey') {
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
    expect(await fixture.service.snapshot()).toEqual(before)

    const committed = await fixture.app.request(url, init)
    const committedBody = await committed.text()
    expect(committed.status).toBe(201)
    const replay = await fixture.app.request(url, init)
    expect({ status: replay.status, body: await replay.text() }).toEqual({
      status: 201,
      body: committedBody
    })
  })

  test('treats malformed self-registration key material as bad credentials, not storage outage', async () => {
    const fixture = await phase4Fixture()
    const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
    const url = `${LOOPBACK_ORIGIN}/v1/publishers/register`
    const body = JSON.stringify({
      publisher: { id: 'malformed-pem-publisher', displayName: 'Malformed PEM Publisher' },
      key: {
        keyId: 'malformed-pem-publisher-2026',
        publisherId: 'malformed-pem-publisher',
        publicKeyPem: '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n',
        notBefore: '2026-01-01T00:00:00.000Z',
        notAfter: '2027-01-01T00:00:00.000Z'
      }
    })
    const signature = await signMarketplaceRequest(
      {
        audience: MARKETPLACE_ID,
        publisherId: 'malformed-pem-publisher',
        keyId: 'malformed-pem-publisher-2026',
        method: 'POST',
        url,
        timestamp: NOW,
        nonce: 'phase4malformedpem1',
        body: encoder.encode(body)
      },
      pair.privateKey
    )

    const response = await fixture.app.request(url, {
      method: 'POST',
      headers: signedHeaderRecord(signature, true),
      body
    })
    expect(response.status).toBe(401)
    expect(await response.text()).toBe('{"error":"Marketplace request authentication failed"}')
  })

  test('does not publish immutable submission artifacts when the mutation callback fails', async () => {
    const fixture = await phase4Fixture()
    const manifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '9.0.0', 'Deferred artifact submission'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    const artifactDigest = digestMarketplaceArtifact(
      encoder.encode(serializeVersionedPluginManifest(manifest))
    )
    const url = `${LOOPBACK_ORIGIN}/v1/submissions`
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      nonce: 'phase4artifactdefer1',
      value: {
        id: 'alpha-artifact-defer-v9',
        publisherId: 'alpha',
        channel: 'stable',
        manifest,
        listing: listing('alpha', '9.0.0')
      }
    })
    const before = await fixture.service.snapshot()
    fixture.afterNextPublisherMutationOperation(() => {
      throw new Error('injected wrapper failure after callback')
    })

    const failed = await fixture.app.request(url, init)
    expect(failed.status).toBe(500)
    expect(await fixture.service.snapshot()).toEqual(before)
    expect(await fixture.service.artifact(artifactDigest)).toBeNull()

    const committed = await fixture.app.request(url, init)
    expect(committed.status).toBe(201)
    expect(await fixture.service.artifact(artifactDigest)).not.toBeNull()
  })

  test('allows only an exact committed replay after its Publisher key is revoked', async () => {
    const fixture = await phase4Fixture()
    const url = `${LOOPBACK_ORIGIN}/v1/ownerships`
    const value = { pluginId: 'alpha.revocation-replay', publisherId: 'alpha' }
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      value,
      nonce: 'phase4revokednonce1'
    })
    const committed = await fixture.app.request(url, init)
    const committedBody = await committed.text()
    expect(committed.status).toBe(201)

    await fixture.mutateRepository((transaction) =>
      transaction.transitionPublisherKey('alpha.release', 'revoked', {
        actor: 'admin:security',
        reason: 'Compromised Publisher signing key',
        time: NOW
      })
    )
    const afterRevocation = await fixture.service.snapshot()

    const replay = await fixture.app.request(url, init)
    expect({ status: replay.status, body: await replay.text() }).toEqual({
      status: 201,
      body: committedBody
    })
    expect(await fixture.service.snapshot()).toEqual(afterRevocation)

    const fresh = await signedRequest(fixture, 'alpha', '/v1/ownerships', {
      method: 'POST',
      value: { pluginId: 'alpha.revoked-fresh', publisherId: 'alpha' }
    })
    expect(fresh.status).toBe(401)
    expect(await fixture.service.snapshot()).toEqual(afterRevocation)
  })

  test('uses server time for Publisher mutations instead of the signed freshness timestamp', async () => {
    const fixture = await phase4Fixture()
    const before = await fixture.service.snapshot()
    const registrationURL = `${LOOPBACK_ORIGIN}/v1/publishers/register`
    const register = async (publisherId: string, timestamp: string) => {
      const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
      const keyId = `${publisherId}.release`
      const body = JSON.stringify({
        publisher: { id: publisherId, displayName: `${publisherId} plugins` },
        key: {
          keyId,
          publisherId,
          publicKeyPem: await exportEd25519PublicKeyPem(keyPair.publicKey),
          notBefore: '2026-01-01T00:00:00.000Z',
          notAfter: '2027-01-01T00:00:00.000Z'
        }
      })
      const signature = await signMarketplaceRequest(
        {
          audience: MARKETPLACE_ID,
          publisherId,
          keyId,
          method: 'POST',
          url: registrationURL,
          timestamp,
          nonce: fixture.nextNonce(),
          body: encoder.encode(body)
        },
        keyPair.privateKey
      )
      return fixture.app.request(registrationURL, {
        method: 'POST',
        headers: signedHeaderRecord(signature, true),
        body
      })
    }

    expect((await register('outside-window', '2026-08-05T12:05:01.000Z')).status).toBe(401)
    expect(await fixture.service.snapshot()).toEqual(before)
    expect((await register('future-window', '2026-08-05T12:04:59.000Z')).status).toBe(201)
    expect((await register('current-window', NOW)).status).toBe(201)

    const futureTimestamp = '2026-08-05T12:04:59.000Z'
    expect(
      (
        await signedRequest(fixture, 'alpha', '/v1/ownerships', {
          method: 'POST',
          timestamp: futureTimestamp,
          value: { pluginId: 'alpha.future-owned', publisherId: 'alpha' }
        })
      ).status
    ).toBe(201)

    const nextKeyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
      'sign',
      'verify'
    ])
    expect(
      (
        await signedRequest(fixture, 'alpha', '/v1/publisher-keys', {
          method: 'POST',
          timestamp: futureTimestamp,
          value: {
            keyId: 'alpha.future-key',
            publisherId: 'alpha',
            publicKeyPem: await exportEd25519PublicKeyPem(nextKeyPair.publicKey),
            notBefore: NOW,
            notAfter: '2027-08-05T12:00:00.000Z',
            predecessorKeyId: 'alpha.release'
          }
        })
      ).status
    ).toBe(201)

    const manifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '8.0.0', 'Server time submission'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    expect(
      (
        await signedRequest(fixture, 'alpha', '/v1/submissions', {
          method: 'POST',
          timestamp: futureTimestamp,
          value: {
            id: 'alpha-future-v8',
            publisherId: 'alpha',
            channel: 'stable',
            manifest,
            listing: listing('alpha', '8.0.0')
          }
        })
      ).status
    ).toBe(201)
    await fixture.service.transitionSubmission('alpha-future-v8', 'changes_requested', {
      actor: 'admin:fixture',
      reason: 'Exercise server-owned revision time',
      time: NOW
    })
    const revisedManifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '8.0.0', 'Server time revised submission'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    expect(
      (
        await signedRequest(fixture, 'alpha', '/v1/submissions/alpha-future-v8/revise', {
          method: 'POST',
          timestamp: futureTimestamp,
          value: {
            publisherId: 'alpha',
            expectedRevision: 1,
            manifest: revisedManifest,
            listing: listing('alpha', '8.0.0', 'Server time revised listing')
          }
        })
      ).status
    ).toBe(200)
    expect(
      (
        await signedRequest(fixture, 'alpha', '/v1/submissions/alpha-future-v8/withdraw', {
          method: 'POST',
          timestamp: futureTimestamp,
          value: { reason: 'Server-owned withdrawal time' }
        })
      ).status
    ).toBe(200)

    const state = await fixture.service.snapshot()
    expect(state.publishers.find(({ id }) => id === 'future-window')?.createdAt).toBe(NOW)
    expect(state.publishers.find(({ id }) => id === 'current-window')?.createdAt).toBe(NOW)
    expect(
      state.ownerships.find(({ pluginId }) => pluginId === 'alpha.future-owned')?.requestedAt
    ).toBe(NOW)
    expect(state.publisherKeys.find(({ keyId }) => keyId === 'alpha.future-key')?.createdAt).toBe(
      NOW
    )
    expect(state.submissions.find(({ id }) => id === 'alpha-future-v8')).toMatchObject({
      revision: 2,
      revisionCreatedAt: NOW,
      submittedAt: NOW,
      updatedAt: NOW,
      status: 'withdrawn',
      revisionHistory: [{ supersededAt: NOW }]
    })
    expect(
      state.auditEvents.slice(before.auditEvents.length).every(({ time }) => time === NOW)
    ).toBe(true)
  })

  test('rejects a formerly valid publisher key immediately after revocation', async () => {
    const fixture = await phase4Fixture()
    const url = `${LOOPBACK_ORIGIN}/v1/publishers/me`
    const signedBeforeRevocation = await signedInit(fixture, 'alpha', url)
    await fixture.service.transitionPublisherKey('alpha.release', 'revoked', {
      actor: 'admin:security',
      reason: 'Publisher key rotation completed',
      time: NOW
    })
    const response = await fixture.app.request(url, signedBeforeRevocation)
    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  test('rejects key rotation when its authenticated predecessor is revoked before the mutation transaction', async () => {
    const fixture = await phase4Fixture()
    const nextKeyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
      'sign',
      'verify'
    ])
    const url = `${LOOPBACK_ORIGIN}/v1/publisher-keys`
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      value: {
        keyId: 'alpha.raced-release',
        publisherId: 'alpha',
        publicKeyPem: await exportEd25519PublicKeyPem(nextKeyPair.publicKey),
        notBefore: NOW,
        notAfter: '2027-08-05T12:00:00.000Z',
        predecessorKeyId: 'alpha.release'
      }
    })
    fixture.beforeNextTransaction((transaction) =>
      transaction.transitionPublisherKey('alpha.release', 'revoked', {
        actor: 'admin:security',
        reason: 'Concurrent key revocation',
        time: NOW
      })
    )

    const response = await fixture.app.request(url, init)
    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const state = await fixture.service.snapshot()
    expect(state.publisherKeys.find(({ keyId }) => keyId === 'alpha.release')?.status).toBe(
      'revoked'
    )
    expect(state.publisherKeys.some(({ keyId }) => keyId === 'alpha.raced-release')).toBe(false)
  })

  test('rejects ownership request when its authenticated Publisher is suspended before the mutation transaction', async () => {
    const fixture = await phase4Fixture()
    const url = `${LOOPBACK_ORIGIN}/v1/ownerships`
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      value: { pluginId: 'alpha.raced-ownership', publisherId: 'alpha' }
    })
    fixture.beforeNextTransaction((transaction) =>
      transaction.transitionPublisher('alpha', 'suspended', {
        actor: 'admin:security',
        reason: 'Concurrent Publisher suspension',
        time: NOW
      })
    )

    const response = await fixture.app.request(url, init)
    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const state = await fixture.service.snapshot()
    expect(state.publishers.find(({ id }) => id === 'alpha')?.status).toBe('suspended')
    expect(state.ownerships.some(({ pluginId }) => pluginId === 'alpha.raced-ownership')).toBe(
      false
    )
  })
})
