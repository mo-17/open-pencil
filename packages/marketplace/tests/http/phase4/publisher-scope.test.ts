import { describe, expect, test } from 'bun:test'

import { MarketplacePublisherMutationAuthorityError } from '@open-pencil/marketplace'
import { exportEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

import { phase4Fixture, LOOPBACK_ORIGIN, signedInit, NOW, signedRequest } from './fixture'

describe('Publisher mutation and response scope', () => {
  test('rejects withdrawal when its authenticated key is revoked before the mutation transaction', async () => {
    const fixture = await phase4Fixture()
    const submissionId = fixture.submissions.alphaDraftV2.id
    const url = `${LOOPBACK_ORIGIN}/v1/submissions/${submissionId}/withdraw`
    const init = await signedInit(fixture, 'alpha', url, {
      method: 'POST',
      value: { reason: 'Withdrawal racing a key revocation' }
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
    expect(state.submissions.find(({ id }) => id === submissionId)?.status).toBe('awaiting_review')
  })

  test('binds Publisher mutation service authority to the exact Publisher and key', async () => {
    const fixture = await phase4Fixture()
    const crossPublisherAuthority = {
      publisherId: fixture.publishers.beta.id,
      keyId: fixture.publishers.beta.keyId
    }
    const alternateKeyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
      'sign',
      'verify'
    ])
    await fixture.service.registerPublisherKey(
      {
        keyId: 'alpha.alternate-release',
        publisherId: 'alpha',
        publicKeyPem: await exportEd25519PublicKeyPem(alternateKeyPair.publicKey),
        notBefore: NOW,
        notAfter: '2027-08-05T12:00:00.000Z',
        predecessorKeyId: 'alpha.release'
      },
      { actor: 'admin:fixture', time: NOW }
    )
    await fixture.service.transitionPublisherKey('alpha.alternate-release', 'active', {
      actor: 'admin:fixture',
      time: NOW
    })
    const mismatchedKeyAuthority = {
      publisherId: fixture.publishers.alpha.id,
      keyId: 'alpha.alternate-release'
    }
    const nextKeyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
      'sign',
      'verify'
    ])

    await expect(
      fixture.service.registerPublisherKey(
        {
          keyId: 'alpha.mismatched-authority',
          publisherId: 'alpha',
          publicKeyPem: await exportEd25519PublicKeyPem(nextKeyPair.publicKey),
          notBefore: NOW,
          notAfter: '2027-08-05T12:00:00.000Z',
          predecessorKeyId: 'alpha.release'
        },
        { actor: 'publisher:alpha', time: NOW },
        mismatchedKeyAuthority
      )
    ).rejects.toBeInstanceOf(MarketplacePublisherMutationAuthorityError)
    const mutableAuthority = { ...crossPublisherAuthority }
    const ownershipRequest = fixture.service.requestOwnership(
      'alpha.mismatched-authority',
      'alpha',
      { actor: 'publisher:alpha', time: NOW },
      mutableAuthority
    )
    mutableAuthority.publisherId = fixture.publishers.alpha.id
    mutableAuthority.keyId = fixture.publishers.alpha.keyId
    await expect(ownershipRequest).rejects.toBeInstanceOf(
      MarketplacePublisherMutationAuthorityError
    )
    await expect(
      fixture.service.withdrawSubmission(
        fixture.submissions.alphaDraftV3.id,
        'alpha',
        'Authority must not cross Publishers',
        { actor: 'publisher:alpha', time: NOW },
        crossPublisherAuthority
      )
    ).rejects.toBeInstanceOf(MarketplacePublisherMutationAuthorityError)

    const state = await fixture.service.snapshot()
    expect(state.publisherKeys.some(({ keyId }) => keyId === 'alpha.mismatched-authority')).toBe(
      false
    )
    expect(state.ownerships.some(({ pluginId }) => pluginId === 'alpha.mismatched-authority')).toBe(
      false
    )
    expect(
      state.submissions.find(({ id }) => id === fixture.submissions.alphaDraftV3.id)?.status
    ).toBe('awaiting_review')
  })

  test('keeps publisher mutation responses private and strips raw key material', async () => {
    const fixture = await phase4Fixture()
    const nextKeyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
      'sign',
      'verify'
    ])
    const keyResponse = await signedRequest(fixture, 'alpha', '/v1/publisher-keys', {
      method: 'POST',
      value: {
        keyId: 'alpha.next-release',
        publisherId: 'alpha',
        publicKeyPem: await exportEd25519PublicKeyPem(nextKeyPair.publicKey),
        notBefore: '2026-08-05T12:00:00.000Z',
        notAfter: '2027-08-05T12:00:00.000Z',
        predecessorKeyId: 'alpha.release'
      }
    })
    expect(keyResponse.status).toBe(201)
    expect(keyResponse.headers.get('cache-control')).toBe('no-store')
    const serializedKey = await keyResponse.text()
    expect(serializedKey).not.toContain('publicKeyPem')
    expect(serializedKey).not.toContain('BEGIN PUBLIC KEY')
    expect(serializedKey).toContain('fingerprint')

    const ownershipResponse = await signedRequest(fixture, 'alpha', '/v1/ownerships', {
      method: 'POST',
      value: { pluginId: 'alpha.additional-plugin', publisherId: 'alpha' }
    })
    expect(ownershipResponse.status).toBe(201)
    expect(ownershipResponse.headers.get('cache-control')).toBe('no-store')
  })
})
