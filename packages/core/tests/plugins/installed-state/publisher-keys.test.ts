import { describe, expect, test } from 'bun:test'

import {
  acceptPluginUpdate,
  createInstalledPluginState,
  parseInstalledPluginState,
  reviewPluginUpdate,
  setPluginEnabled
} from '@open-pencil/core/plugins'
import {
  PluginTrustError,
  signPluginManifest,
  TRUSTED_PLUGIN_KEYRING_SCHEMA_VERSION,
  verifyPluginPackage,
  type TrustedPluginKeyringV1
} from '@open-pencil/plugin-contracts'
import { pluginPayload } from '@open-pencil/test-support/plugins/manifest'

import { keys, verified } from './fixture'

describe('installed plugin publisher key lifecycle', () => {
  test('accepts only explicit active publisher key rotations and keeps the default closed', async () => {
    const oldPair = await keys()
    const newPair = await keys()
    const oldPackage = await verified(oldPair, '1.0.0')
    const rotatedPayload = pluginPayload('2.0.0', 'Chart Rotated')
    rotatedPayload.publisher.keyId = 'acme.release.2026'
    const rotatedManifest = await signPluginManifest(rotatedPayload, newPair.privateKey)
    const rotatedPackage = await verifyPluginPackage(rotatedManifest, newPair.publicKey)
    const state = createInstalledPluginState(oldPackage)
    const trustedKeyring: TrustedPluginKeyringV1 = {
      schemaVersion: TRUSTED_PLUGIN_KEYRING_SCHEMA_VERSION,
      keys: [
        {
          keyId: 'acme.release',
          publisherId: 'acme',
          pluginIds: ['acme.analytics'],
          publicKey: oldPair.publicKey,
          notBefore: '2025-01-01T00:00:00.000Z',
          notAfter: '2027-01-01T00:00:00.000Z'
        },
        {
          keyId: 'acme.release.2026',
          publisherId: 'acme',
          pluginIds: ['acme.analytics'],
          publicKey: newPair.publicKey,
          notBefore: '2026-06-01T00:00:00.000Z',
          notAfter: '2028-01-01T00:00:00.000Z',
          predecessorKeyId: 'acme.release'
        }
      ]
    }
    const trustOptions = {
      trustedKeyring,
      now: '2026-08-06T00:00:00.000Z'
    }

    expect(() => reviewPluginUpdate(state, rotatedPackage)).toThrow('signing key changed')
    const reviewing = reviewPluginUpdate(state, rotatedPackage, trustOptions)
    const accepted = acceptPluginUpdate(reviewing, trustOptions)
    expect(accepted.accepted.verifiedKeyId).toBe('acme.release.2026')
    expect(parseInstalledPluginState(accepted, trustOptions)).toEqual(accepted)
    expect(() => parseInstalledPluginState(accepted)).toThrow('signing key changed')
    expect(setPluginEnabled(accepted, false, trustOptions).enabled).toBe(false)

    const revokedKeyring: TrustedPluginKeyringV1 = {
      ...trustedKeyring,
      keys: [
        trustedKeyring.keys[0],
        {
          ...trustedKeyring.keys[1],
          revokedAt: '2026-08-01T00:00:00.000Z',
          revocationReason: 'Compromised key'
        }
      ]
    }
    try {
      reviewPluginUpdate(state, rotatedPackage, { ...trustOptions, trustedKeyring: revokedKeyring })
      throw new Error('Expected revoked rotation to fail')
    } catch (error) {
      expect(error).toBeInstanceOf(PluginTrustError)
      expect((error as PluginTrustError).code).toBe('publisher-key-revoked')
    }
  })

  test('rechecks publisher key expiry and revocation when accepting or enabling', async () => {
    const keyPair = await keys()
    const initial = await verified(keyPair, '1.0.0')
    const update = await verified(keyPair, '1.1.0', 'Chart Update')
    const activeKeyring: TrustedPluginKeyringV1 = {
      schemaVersion: TRUSTED_PLUGIN_KEYRING_SCHEMA_VERSION,
      keys: [
        {
          keyId: 'acme.release',
          publisherId: 'acme',
          pluginIds: ['acme.analytics'],
          publicKey: keyPair.publicKey,
          notBefore: '2026-01-01T00:00:00.000Z',
          notAfter: '2026-08-06T00:00:00.000Z'
        }
      ]
    }
    const reviewed = reviewPluginUpdate(createInstalledPluginState(initial), update, {
      trustedKeyring: activeKeyring,
      now: '2026-08-05T00:00:00.000Z'
    })

    for (const [trustedKeyring, code] of [
      [activeKeyring, 'publisher-key-expired'],
      [
        {
          ...activeKeyring,
          keys: [
            {
              ...activeKeyring.keys[0],
              notAfter: '2027-01-01T00:00:00.000Z',
              revokedAt: '2026-08-06T00:00:00.000Z',
              revocationReason: 'Compromised key'
            }
          ]
        },
        'publisher-key-revoked'
      ]
    ] as const) {
      const options = {
        trustedKeyring,
        now: '2026-08-07T00:00:00.000Z'
      }
      for (const operation of [
        () => acceptPluginUpdate(reviewed, options),
        () => setPluginEnabled(createInstalledPluginState(initial), true, options)
      ]) {
        try {
          operation()
          throw new Error('Expected inactive publisher key to fail')
        } catch (error) {
          expect(error).toBeInstanceOf(PluginTrustError)
          expect((error as PluginTrustError).code).toBe(code)
        }
      }
    }
  })
})
