import { fromUint8Array } from 'js-base64'

import {
  createMarketplaceHttpApp,
  createMarketplaceService,
  createMemoryMarketplaceArtifactStore,
  createMemoryMarketplaceNonceStore,
  createMemoryMarketplaceRepository,
  type MarketplaceArtifactStore,
  type MarketplaceService
} from '@open-pencil/marketplace'
import {
  PLUGIN_RUNTIME_COMPUTE_ABI,
  PLUGIN_RUNTIME_PACKAGE_FORMAT,
  PLUGIN_RUNTIME_PACKAGE_SCHEMA_VERSION,
  createPluginRuntimeAsset,
  signPluginRuntimePackage,
  signVersionedPluginManifest
} from '@open-pencil/plugin-contracts'
import { exportEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'
import {
  pluginBackendProviderContribution,
  pluginConnectorContract,
  pluginPayloadV2,
  pluginStorageProviderContribution
} from '@open-pencil/test-support/plugins/manifest'

export const NOW = '2026-08-22T08:00:00.000Z'

const BEFORE = '2026-08-22T07:59:00.000Z'

export const MARKETPLACE_ID = 'phase6-marketplace'

const ADMIN_TOKEN = 'phase6-admin-token-that-is-at-least-32-characters'

export const encoder = new TextEncoder()

export const temporaryDirectories: string[] = []

export async function privateKeyPem(key: CryptoKey): Promise<string> {
  const base64 = fromUint8Array(new Uint8Array(await crypto.subtle.exportKey('pkcs8', key)))
  return `-----BEGIN PRIVATE KEY-----\n${base64.match(/.{1,64}/g)?.join('\n')}\n-----END PRIVATE KEY-----\n`
}

async function publisher(
  service: MarketplaceService,
  id: string,
  pluginId: string
): Promise<{ id: string; keyId: string; keyPair: CryptoKeyPair; pluginId: string }> {
  const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const keyId = `${id}.release`
  await service.registerPublisher(
    {
      publisher: { id, displayName: `${id} publisher` },
      key: {
        keyId,
        publisherId: id,
        publicKeyPem: await exportEd25519PublicKeyPem(keyPair.publicKey),
        notBefore: '2026-01-01T00:00:00.000Z',
        notAfter: '2027-01-01T00:00:00.000Z'
      }
    },
    { actor: `publisher:${id}`, time: BEFORE }
  )
  await service.transitionPublisherKey(keyId, 'active', {
    actor: 'admin:fixture',
    time: BEFORE
  })
  await service.transitionPublisher(id, 'active', { actor: 'admin:fixture', time: BEFORE })
  await service.requestOwnership(pluginId, id, { actor: `publisher:${id}`, time: BEFORE })
  await service.transitionOwnership(pluginId, 'active', {
    actor: 'admin:fixture',
    time: BEFORE
  })
  return { id, keyId, keyPair, pluginId }
}

export async function phase6Fixture() {
  const repository = createMemoryMarketplaceRepository()
  const backing = createMemoryMarketplaceArtifactStore()
  let tamperArtifacts = false
  const artifacts: MarketplaceArtifactStore = {
    put: (bytes) => backing.put(bytes),
    async get(digest) {
      const artifact = await backing.get(digest)
      if (!artifact || !tamperArtifacts) return artifact
      const bytes = Uint8Array.from([...artifact.bytes, 0x20])
      return { ...artifact, bytes, byteLength: bytes.byteLength }
    }
  }
  const service = createMarketplaceService({
    repository,
    artifacts,
    marketplaceId: MARKETPLACE_ID,
    publicBaseUrl: 'https://plugins.example.com/',
    now: () => new Date(NOW)
  })
  const acme = await publisher(service, 'acme', 'acme.analytics')
  const beta = await publisher(service, 'beta', 'beta.toolbox')

  const payload = pluginPayloadV2('2.0.0')
  const manifest = await signVersionedPluginManifest(
    {
      ...payload,
      contributions: {
        ...payload.contributions,
        connectors: [pluginConnectorContract()],
        storageProviders: [pluginStorageProviderContribution()],
        backendProviders: [pluginBackendProviderContribution()]
      }
    },
    acme.keyPair.privateKey
  )
  const runtimePackage = await signPluginRuntimePackage(
    {
      format: PLUGIN_RUNTIME_PACKAGE_FORMAT,
      schemaVersion: PLUGIN_RUNTIME_PACKAGE_SCHEMA_VERSION,
      plugin: { id: acme.pluginId, version: '2.0.0' },
      publisher: { id: acme.id, keyId: acme.keyId },
      declarativeManifestDigest: manifest.integrity.digest,
      runtime: {
        kind: 'javascript',
        abi: PLUGIN_RUNTIME_COMPUTE_ABI,
        capabilities: [],
        limits: {
          timeoutMs: 2_000,
          maxInputBytes: 4_096,
          maxOutputBytes: 8_192,
          maxMemoryPages: 4
        },
        asset: await createPluginRuntimeAsset(
          'javascript',
          encoder.encode('export function compute() { return { ok: true } }\n')
        )
      }
    },
    acme.keyPair.privateKey
  )
  const submission = await service.submit(
    {
      id: 'acme-submission-v2',
      publisherId: acme.id,
      channel: 'stable',
      manifest,
      runtimePackage,
      listing: {
        displayName: 'Acme Analytics',
        summary: 'Bounded analytics plugin',
        description: 'Phase 6 publisher presentation fixture.',
        categories: ['analytics'],
        iconUrl: null,
        homepageUrl: null
      },
      authenticatedRequestKeyId: acme.keyId
    },
    { actor: `publisher:${acme.id}`, time: NOW }
  )
  await service.transitionSubmission(submission.id, 'changes_requested', {
    actor: 'admin:reviewer-one',
    reason: 'Clarify the reviewed connector scope',
    time: NOW
  })

  const app = createMarketplaceHttpApp({
    service,
    nonces: createMemoryMarketplaceNonceStore(() => Date.parse(NOW)),
    now: () => Date.parse(NOW),
    admin: { enabled: true, token: ADMIN_TOKEN }
  })
  return {
    acme,
    app,
    beta,
    service,
    submission,
    tamperArtifacts(value: boolean) {
      tamperArtifacts = value
    }
  }
}

export function adminHeaders(): HeadersInit {
  return { authorization: `Bearer ${ADMIN_TOKEN}` }
}
