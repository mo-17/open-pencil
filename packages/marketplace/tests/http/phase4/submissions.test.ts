import { describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import {
  MARKETPLACE_CONTROL_LIMITS,
  MARKETPLACE_LIMITS,
  createMarketplaceHttpApp,
  createMemoryMarketplaceNonceStore,
  digestMarketplaceArtifact,
  parseMarketplaceControlSubmission,
  parseMarketplaceControlSubmissionSummary
} from '@open-pencil/marketplace'
import { serializeVersionedPluginManifest, signPluginManifest } from '@open-pencil/plugin-contracts'

import {
  phase4Fixture,
  LOOPBACK_ORIGIN,
  payloadFor,
  encoder,
  signedRequest,
  listing,
  jsonRecord,
  signedInit,
  NOW
} from './fixture'

describe('marketplace Phase 4 submission validation and revision HTTP contract', () => {
  test('enforces media type and streamed body bounds before authentication', async () => {
    const fixture = await phase4Fixture()
    const wrongMediaType = await fixture.app.request(`${LOOPBACK_ORIGIN}/v1/submissions/validate`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}'
    })
    expect(wrongMediaType.status).toBe(415)
    expect(wrongMediaType.headers.get('cache-control')).toBe('no-store')

    const oversized = new Request(`${LOOPBACK_ORIGIN}/v1/submissions/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: new Uint8Array(4 * 1024 * 1024 + 1)
    })
    expect(oversized.headers.get('content-length')).toBeNull()
    const response = await fixture.app.request(oversized)
    expect(response.status).toBe(413)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  test('validates a signed submission without state, audit, or artifact side effects', async () => {
    const fixture = await phase4Fixture()
    const manifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '9.0.0', 'Validation only module'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    const artifactDigest = digestMarketplaceArtifact(
      encoder.encode(serializeVersionedPluginManifest(manifest))
    )
    const before = await fixture.service.snapshot()
    expect(await fixture.service.artifact(artifactDigest)).toBeNull()

    const response = await signedRequest(fixture, 'alpha', '/v1/submissions/validate', {
      method: 'POST',
      value: {
        id: 'alpha-validation-v9',
        publisherId: 'alpha',
        channel: 'stable',
        manifest,
        listing: listing('alpha', '9.0.0')
      }
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await jsonRecord(response)).toMatchObject({
      schemaVersion: 1,
      valid: true,
      coordinate: { pluginId: 'alpha.analytics', version: '9.0.0', channel: 'stable' }
    })
    expect(await fixture.service.snapshot()).toEqual(before)
    expect(await fixture.service.artifact(artifactDigest)).toBeNull()
    expect(
      (await fixture.app.request(`${LOOPBACK_ORIGIN}/v1/artifacts/${artifactDigest}`)).status
    ).toBe(404)

    const occupiedManifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '2.0.0', 'Occupied coordinate'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    const occupied = await signedRequest(fixture, 'alpha', '/v1/submissions/validate', {
      method: 'POST',
      value: {
        id: 'alpha-validation-occupied',
        publisherId: 'alpha',
        channel: 'stable',
        manifest: occupiedManifest,
        listing: listing('alpha', '2.0.0')
      }
    })
    expect(occupied.status).toBe(409)
    expect(await fixture.service.snapshot()).toEqual(before)
  })

  test('replays an authenticated revision conflict after state changes would make it valid', async () => {
    const fixture = await phase4Fixture()
    const revisedManifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '2.0.0', 'Terminal conflict replay'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    const url = `${LOOPBACK_ORIGIN}/v1/submissions/alpha-draft-v2/revise`
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      value: {
        publisherId: 'alpha',
        expectedRevision: 1,
        manifest: revisedManifest,
        listing: listing('alpha', '2.0.0', 'Terminal conflict replay')
      }
    })

    const rejected = await fixture.app.request(url, init)
    const exactFailure = { status: rejected.status, body: await rejected.text() }
    expect(exactFailure.status).toBe(409)
    expect(
      (await fixture.service.snapshot()).submissions.find(({ id }) => id === 'alpha-draft-v2')
    ).toMatchObject({ revision: 1, status: 'awaiting_review' })

    await fixture.service.transitionSubmission('alpha-draft-v2', 'changes_requested', {
      actor: 'admin:fixture',
      reason: 'The same revision would now be accepted without its terminal receipt',
      time: NOW
    })
    const replayed = await fixture.app.request(url, init)
    expect({ status: replayed.status, body: await replayed.text() }).toEqual(exactFailure)
    expect(
      (await fixture.service.snapshot()).submissions.find(({ id }) => id === 'alpha-draft-v2')
    ).toMatchObject({ revision: 1, status: 'changes_requested' })
  })

  test('returns the transaction result without an out-of-boundary control-reader read', async () => {
    const fixture = await phase4Fixture()
    await fixture.service.transitionSubmission('alpha-draft-v2', 'changes_requested', {
      actor: 'admin:fixture',
      reason: 'Exercise the transaction-return response boundary',
      time: NOW
    })
    const before = await fixture.service.snapshot()
    const control = fixture.service.control
    let submissionReads = 0
    const app = createMarketplaceHttpApp({
      service: {
        ...fixture.service,
        control: {
          ...control,
          async submission(...args: Parameters<typeof control.submission>) {
            submissionReads += 1
            if (submissionReads > 1) throw new Error('post-commit reader must not run')
            return control.submission(...args)
          }
        }
      } as never,
      nonces: createMemoryMarketplaceNonceStore(() => Date.parse(NOW)),
      now: () => Date.parse(NOW)
    })
    const revisedManifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '2.0.0', 'Transaction result module'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    const url = `${LOOPBACK_ORIGIN}/v1/submissions/alpha-draft-v2/revise`
    const response = await app.request(
      url,
      await signedInit(fixture, 'alpha', url, {
        method: 'POST',
        value: {
          publisherId: 'alpha',
          expectedRevision: 1,
          manifest: revisedManifest,
          listing: listing('alpha', '2.0.0', 'Transaction result listing')
        }
      })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(parseMarketplaceControlSubmissionSummary(await jsonRecord(response))).toMatchObject({
      id: 'alpha-draft-v2',
      revision: 2
    })
    expect(submissionReads).toBe(0)
    const state = await fixture.service.snapshot()
    expect(state.auditEvents).toHaveLength(before.auditEvents.length + 1)
    expect(state.auditEvents.at(-1)?.action).toBe('submission.revised')
  })

  test('revises only the original publisher and coordinate with one optimistic append-only revision', async () => {
    const fixture = await phase4Fixture()
    await fixture.service.transitionSubmission('alpha-draft-v2', 'changes_requested', {
      actor: 'admin:fixture',
      reason: 'Please revise the listing and module metadata',
      time: NOW
    })
    const detailBeforeResponse = await signedRequest(
      fixture,
      'alpha',
      '/v1/publishers/me/submissions/alpha-draft-v2'
    )
    expect(detailBeforeResponse.status).toBe(200)
    const detailBefore = await jsonRecord(detailBeforeResponse)
    expect(detailBefore.revision).toBe(1)
    expect(detailBefore.revisions).toHaveLength(1)

    const coercedRevision = await signedRequest(
      fixture,
      'alpha',
      '/v1/submissions/alpha-draft-v2/revise',
      {
        method: 'POST',
        value: {
          publisherId: 'alpha',
          expectedRevision: '1',
          manifest: await signPluginManifest(
            payloadFor(fixture.publishers.alpha, '2.0.0', 'Coerced revision attack'),
            fixture.publishers.alpha.keyPair.privateKey
          ),
          listing: listing('alpha', '2.0.0', 'Coerced revision attack')
        }
      }
    )
    expect(coercedRevision.status).toBe(400)

    const revisedManifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '2.0.0', 'Revised module'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    const revisedBody = {
      publisherId: 'alpha',
      expectedRevision: detailBefore.revision,
      manifest: revisedManifest,
      listing: listing('alpha', '2.0.0', 'Revised after operator feedback')
    }

    const crossPublisher = await signedRequest(
      fixture,
      'beta',
      '/v1/submissions/alpha-draft-v2/revise',
      { method: 'POST', value: revisedBody }
    )
    expect(crossPublisher.status).toBe(404)

    const changedCoordinateManifest = await signPluginManifest(
      payloadFor(fixture.publishers.alpha, '2.1.0', 'Changed coordinate'),
      fixture.publishers.alpha.keyPair.privateKey
    )
    const changedCoordinate = await signedRequest(
      fixture,
      'alpha',
      '/v1/submissions/alpha-draft-v2/revise',
      {
        method: 'POST',
        value: { ...revisedBody, manifest: changedCoordinateManifest }
      }
    )
    expect(changedCoordinate.status).toBe(409)
    const extraChannel = await signedRequest(
      fixture,
      'alpha',
      '/v1/submissions/alpha-draft-v2/revise',
      { method: 'POST', value: { ...revisedBody, channel: 'beta' } }
    )
    expect(extraChannel.status).toBe(400)

    const reviseURL = `${LOOPBACK_ORIGIN}/v1/submissions/alpha-draft-v2/revise`
    const signedOriginal = await signedInit(fixture, 'alpha', reviseURL, {
      method: 'POST',
      value: revisedBody
    })
    const signedBodyTamper = await fixture.app.request(reviseURL, {
      ...signedOriginal,
      body: JSON.stringify({
        ...revisedBody,
        listing: listing('alpha', '2.0.0', 'Body changed after signing')
      })
    })
    expect(signedBodyTamper.status).toBe(401)

    const firstInit = await signedInit(fixture, 'alpha', reviseURL, {
      method: 'POST',
      value: revisedBody
    })
    const concurrentInit = await signedInit(fixture, 'alpha', reviseURL, {
      method: 'POST',
      value: revisedBody
    })
    const accepted = await fixture.app.request(reviseURL, firstInit)
    expect(accepted.status).toBe(200)
    expect(accepted.headers.get('cache-control')).toBe('no-store')
    const revised = await jsonRecord(accepted)
    const parsedRevised = parseMarketplaceControlSubmissionSummary(revised)
    expect(revised).toMatchObject({
      schemaVersion: 1,
      id: 'alpha-draft-v2',
      publisherId: 'alpha',
      revision: 2,
      status: 'submitted',
      manifestDigest: revisedManifest.integrity.digest
    })
    expect(parsedRevised.revision).toBe(2)

    const staleConcurrent = await fixture.app.request(reviseURL, concurrentInit)
    expect(staleConcurrent.status).toBe(409)
    const state = await fixture.service.snapshot()
    expect(state.auditEvents.at(-1)).toMatchObject({
      actor: 'publisher:alpha',
      action: 'submission.revised',
      subject: 'submission:alpha-draft-v2'
    })

    const detailAfter = await jsonRecord(
      await signedRequest(fixture, 'alpha', '/v1/publishers/me/submissions/alpha-draft-v2')
    )
    expect(detailAfter.revision).toBe(2)
    expect(detailAfter.revisions).toHaveLength(2)
  })

  test('keeps maximum revision mutation and detail responses bounded after commit', async () => {
    const fixture = await phase4Fixture()
    const submissionId = 'alpha-draft-v2'
    const publisher = fixture.publishers.alpha
    const maximumListing = {
      ...listing('alpha', '2.0.0'),
      description: '\\'.repeat(MARKETPLACE_LIMITS.maxDescriptionBytes)
    }
    const maximumReason = '\\'.repeat(MARKETPLACE_LIMITS.maxReasonBytes)
    for (let expectedRevision = 1; expectedRevision < 127; expectedRevision += 1) {
      if (expectedRevision > 1) {
        await fixture.service.transitionSubmission(submissionId, 'awaiting_review', {
          actor: 'system:max-revision-validation',
          time: NOW
        })
      }
      await fixture.service.transitionSubmission(submissionId, 'changes_requested', {
        actor: 'admin:max-revision-fixture',
        reason: maximumReason,
        time: NOW
      })
      const manifest = await signPluginManifest(
        payloadFor(publisher, '2.0.0', `Max revision ${expectedRevision + 1}`),
        publisher.keyPair.privateKey
      )
      await fixture.service.reviseSubmission(
        submissionId,
        {
          publisherId: publisher.id,
          expectedRevision,
          channel: 'stable',
          manifest,
          listing: maximumListing
        },
        {
          actor: `publisher:${publisher.id}`,
          authenticatedRequestKeyId: publisher.keyId,
          time: NOW
        }
      )
    }
    await fixture.service.transitionSubmission(submissionId, 'awaiting_review', {
      actor: 'system:max-revision-validation',
      time: NOW
    })
    await fixture.service.transitionSubmission(submissionId, 'changes_requested', {
      actor: 'admin:max-revision-fixture',
      reason: maximumReason,
      time: NOW
    })
    const finalManifest = await signPluginManifest(
      payloadFor(publisher, '2.0.0', 'Max revision 128'),
      publisher.keyPair.privateKey
    )
    const before = await fixture.service.snapshot()
    const response = await signedRequest(
      fixture,
      'alpha',
      `/v1/submissions/${submissionId}/revise`,
      {
        method: 'POST',
        value: {
          publisherId: publisher.id,
          expectedRevision: 127,
          manifest: finalManifest,
          listing: maximumListing
        }
      }
    )
    expect(response.status).toBe(200)
    const responseSource = await response.text()
    expect(encoder.encode(responseSource).byteLength).toBeLessThanOrEqual(
      MARKETPLACE_CONTROL_LIMITS.maxResponseJsonBytes
    )
    const responseValue = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.unknown())),
      responseSource
    )
    expect(Object.hasOwn(responseValue, 'revisions')).toBe(false)
    expect(parseMarketplaceControlSubmissionSummary(responseValue).revision).toBe(128)
    const after = await fixture.service.snapshot()
    expect(after.submissions.find(({ id }) => id === submissionId)?.revision).toBe(128)
    expect(after.auditEvents).toHaveLength(before.auditEvents.length + 1)
    expect(after.auditEvents.at(-1)?.action).toBe('submission.revised')

    const detailResponse = await signedRequest(
      fixture,
      'alpha',
      `/v1/publishers/me/submissions/${submissionId}`
    )
    expect(detailResponse.status).toBe(200)
    const detailSource = await detailResponse.text()
    expect(encoder.encode(detailSource).byteLength).toBeLessThanOrEqual(
      MARKETPLACE_CONTROL_LIMITS.maxResponseJsonBytes
    )
    expect(parseMarketplaceControlSubmission(JSON.parse(detailSource)).revisions).toHaveLength(128)
  }, 120_000)
})
