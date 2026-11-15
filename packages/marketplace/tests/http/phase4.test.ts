import { describe, expect, test } from 'bun:test'

import {
  MARKETPLACE_ADMIN_ASSERTION_HEADER,
  createMarketplaceHttpApp,
  createMemoryMarketplaceNonceStore,
  signMarketplaceOperatorAssertion
} from '@open-pencil/marketplace'

import {
  phase4Fixture,
  NOW,
  principalAdminOptions,
  adminRequest,
  LOOPBACK_ORIGIN,
  EXPIRED_TOKEN,
  jsonRecord,
  page,
  tamperCursor,
  OPERATOR_TOKEN,
  LEGACY_TOKEN,
  V2_OPERATOR_ACTOR,
  BEFORE,
  V2_STEP_UP_GRANT_DIGEST,
  encoder
} from './phase4/fixture'

describe('marketplace Phase 4 admin HTTP contract', () => {
  test('revalidates control-reader data at the HTTP runtime-schema boundary', async () => {
    const fixture = await phase4Fixture()
    const control = fixture.service.control
    const poisonedControl = {
      ...control,
      async publisher(publisherId: string) {
        const publisher = await control.publisher(publisherId)
        return publisher ? { ...publisher, publicKeyPem: '-----BEGIN PUBLIC KEY-----' } : null
      },
      async publishers(query: Parameters<typeof control.publishers>[0]) {
        const page = await control.publishers(query)
        return {
          ...page,
          items: page.items.map((publisher, index) =>
            index === 0 ? { ...publisher, apiKey: 'server-secret' } : publisher
          )
        }
      }
    }
    const poisonedApp = createMarketplaceHttpApp({
      service: { ...fixture.service, control: poisonedControl } as never,
      nonces: createMemoryMarketplaceNonceStore(() => Date.parse(NOW)),
      now: () => Date.parse(NOW),
      admin: principalAdminOptions()
    })
    const before = await fixture.service.snapshot()

    for (const path of ['/admin/publishers/alpha', '/admin/publishers?limit=2']) {
      const response = await adminRequest(poisonedApp, path)
      expect(response.status).toBe(400)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const body = await response.text()
      expect(body).not.toContain('BEGIN PUBLIC KEY')
      expect(body).not.toContain('server-secret')
    }
    expect(await fixture.service.snapshot()).toEqual(before)
  })

  test('requires a live server-derived principal on loopback and returns bounded private DTOs', async () => {
    const fixture = await phase4Fixture()

    const missing = await fixture.app.request(`${LOOPBACK_ORIGIN}/admin/summary`)
    expect(missing.status).toBe(401)
    expect(missing.headers.get('cache-control')).toBe('no-store')
    const wrong = await adminRequest(fixture.app, '/admin/summary', { token: 'wrong-credential' })
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('cache-control')).toBe('no-store')
    const expired = await adminRequest(fixture.app, '/admin/summary', { token: EXPIRED_TOKEN })
    expect(expired.status).toBe(401)
    expect(expired.headers.get('cache-control')).toBe('no-store')
    const nonLoopback = await adminRequest(fixture.app, '/admin/summary', {
      origin: 'http://marketplace.example'
    })
    expect(nonLoopback.status).toBe(404)

    const summaryResponse = await adminRequest(fixture.app, '/admin/summary')
    expect(summaryResponse.status).toBe(200)
    expect(summaryResponse.headers.get('cache-control')).toBe('no-store')
    expect(await jsonRecord(summaryResponse)).toMatchObject({ schemaVersion: 1 })

    const listPaths = [
      '/admin/publishers',
      '/admin/publisher-keys',
      '/admin/ownerships',
      '/admin/submissions',
      '/admin/releases',
      '/admin/publications',
      '/admin/audit'
    ]
    const serializedPages: Record<string, string> = {}
    for (const path of listPaths) {
      const response = await adminRequest(fixture.app, `${path}?limit=2`)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const value = await page(response)
      expect(value.items.length).toBeLessThanOrEqual(2)
      serializedPages[path] = JSON.stringify(value)
    }
    expect(serializedPages['/admin/publisher-keys']).not.toContain('publicKeyPem')
    expect(serializedPages['/admin/publisher-keys']).not.toContain('BEGIN PUBLIC KEY')
    expect(serializedPages['/admin/submissions']).not.toContain('manifestUrl')
    expect(serializedPages['/admin/submissions']).not.toContain('packageUrl')
    expect(serializedPages['/admin/releases']).not.toContain('manifestUrl')
    expect(serializedPages['/admin/releases']).not.toContain('packageUrl')

    for (const [path, identity] of [
      ['/admin/publishers/alpha', { id: 'alpha' }],
      ['/admin/publisher-keys/alpha.release', { keyId: 'alpha.release' }],
      ['/admin/ownerships/alpha.analytics', { pluginId: 'alpha.analytics' }],
      ['/admin/submissions/alpha-draft-v2', { id: 'alpha-draft-v2' }]
    ] as const) {
      const response = await adminRequest(fixture.app, path)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await jsonRecord(response)).toMatchObject({ schemaVersion: 1, ...identity })
    }

    for (const [path, identity] of [
      [
        '/admin/releases/stable/alpha.analytics/1.0.0',
        { submissionId: 'alpha-release-v1', submissionRevision: 1 }
      ],
      ['/admin/audit/1', { item: { sequence: 1 } }]
    ] as const) {
      const response = await adminRequest(fixture.app, path)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await jsonRecord(response)).toMatchObject({ schemaVersion: 1, ...identity })
    }
    expect((await adminRequest(fixture.app, '/admin/publications/1')).status).toBe(404)
    expect((await adminRequest(fixture.app, '/admin/audit/1?unexpected=true')).status).toBe(400)

    for (const query of [
      'limit=0',
      'limit=101',
      'limit=1.5',
      'limit=1&limit=2',
      'unknown=true',
      'status=not-a-status'
    ]) {
      const invalid = await adminRequest(fixture.app, `/admin/publishers?${query}`)
      expect(invalid.status).toBe(400)
      expect(invalid.headers.get('cache-control')).toBe('no-store')
    }

    const first = await page(await adminRequest(fixture.app, '/admin/publishers?limit=1'))
    expect(typeof first.nextCursor).toBe('string')
    const cursor = first.nextCursor as string
    expect(
      (
        await adminRequest(
          fixture.app,
          `/admin/publishers?limit=1&cursor=${encodeURIComponent(tamperCursor(cursor))}`
        )
      ).status
    ).toBe(400)
    expect(
      (
        await adminRequest(
          fixture.app,
          `/admin/publisher-keys?limit=1&cursor=${encodeURIComponent(cursor)}`
        )
      ).status
    ).toBe(400)
    await fixture.service.requestOwnership('beta.additional-plugin', 'beta', {
      actor: 'publisher:beta',
      time: NOW
    })
    expect(
      (
        await adminRequest(
          fixture.app,
          `/admin/publishers?limit=1&cursor=${encodeURIComponent(cursor)}`
        )
      ).status
    ).toBe(409)

    const preflight = await fixture.app.request(`${LOOPBACK_ORIGIN}/admin/summary`, {
      method: 'OPTIONS',
      headers: { origin: 'https://untrusted.example' }
    })
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull()
  })

  test('keeps custom and legacy bearer principals read-only across every legacy admin mutation', async () => {
    const fixture = await phase4Fixture()
    let customAuthentications = 0
    const customApp = fixture.createApp({
      enabled: true,
      async authenticate(request) {
        customAuthentications++
        return request.headers.get('authorization') === `Bearer ${OPERATOR_TOKEN}`
          ? {
              actor: 'admin:operator-alice',
              expiresAt: Date.parse(NOW) + 60_000
            }
          : null
      }
    })
    const legacyApp = fixture.createApp({
      enabled: true,
      token: LEGACY_TOKEN
    })

    expect((await adminRequest(customApp, '/admin/summary')).status).toBe(200)
    expect(customAuthentications).toBe(1)
    expect((await adminRequest(legacyApp, '/admin/summary', { token: LEGACY_TOKEN })).status).toBe(
      200
    )

    const before = await fixture.service.snapshot()
    const mutationPaths = [
      '/admin/impact-preview',
      '/admin/publishers/alpha/status',
      '/admin/publisher-keys/alpha.release/status',
      '/admin/ownerships/alpha.analytics/status',
      '/admin/submissions/alpha-draft-v2/status',
      '/admin/submissions/alpha-draft-v2/publish',
      '/admin/releases/yank',
      '/admin/publish'
    ]
    for (const { app, token } of [
      { app: customApp, token: OPERATOR_TOKEN },
      { app: legacyApp, token: LEGACY_TOKEN }
    ]) {
      for (const path of mutationPaths) {
        const response = await adminRequest(app, path, {
          method: 'POST',
          token,
          value: {}
        })
        expect(response.status).toBe(path === '/admin/publish' ? 404 : 401)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(await response.json()).toEqual({
          error:
            path === '/admin/publish'
              ? 'Online marketplace signing is disabled'
              : 'A V2 operator assertion is required for admin mutations'
        })
      }
    }

    expect(customAuthentications).toBe(1)
    expect(await fixture.service.snapshot()).toEqual(before)
  })

  test('publishes an approved submission only through a V2 operator assertion', async () => {
    const fixture = await phase4Fixture()
    const app = fixture.createApp({ enabled: true, token: LEGACY_TOKEN })
    await fixture.service.transitionSubmission('alpha-draft-v2', 'approved', {
      actor: 'admin:fixture',
      time: NOW
    })
    const preview = await fixture.service.previewImpact({
      operation: 'submission.publish',
      submissionId: 'alpha-draft-v2'
    })
    const body = JSON.stringify({
      reason: 'Release reviewed and approved',
      typedIdentifier: 'submission:alpha-draft-v2',
      authorityDigest: preview.authorityDigest
    })
    const path = '/admin/operator/submissions/alpha-draft-v2/publish'
    const assertion = signMarketplaceOperatorAssertion(
      {
        actor: V2_OPERATOR_ACTOR,
        requestId: 'request_phase4_release_publish',
        correlationId: 'correlation_phase4_release_publish',
        authorization: {
          realm: 'platform',
          role: 'releaser',
          operation: 'release.publish',
          mfaVerifiedAt: BEFORE,
          stepUp: {
            verifiedAt: BEFORE,
            grantIdDigest: V2_STEP_UP_GRANT_DIGEST
          }
        },
        method: 'POST',
        url: `${LOOPBACK_ORIGIN}${path}`,
        timestamp: NOW,
        nonce: fixture.nextNonce(),
        body: encoder.encode(body)
      },
      LEGACY_TOKEN
    )
    const response = await app.request(`${LOOPBACK_ORIGIN}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [MARKETPLACE_ADMIN_ASSERTION_HEADER]: assertion
      },
      body
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      schemaVersion: 1,
      submissionId: 'alpha-draft-v2',
      publisherId: 'alpha'
    })
    const state = await fixture.service.snapshot()
    expect(state.submissions.find(({ id }) => id === 'alpha-draft-v2')?.status).toBe('published')
    expect(state.auditEvents.at(-1)).toMatchObject({
      actor: V2_OPERATOR_ACTOR,
      action: 'release.published',
      subject: 'release:alpha.analytics@2.0.0#stable'
    })
  })
})
