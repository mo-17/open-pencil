import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PublishProfile } from '#package-artifacts/marketplace-publish/profile'

import {
  createMarketplaceService,
  createMemoryMarketplaceArtifactStore,
  createMemoryMarketplaceRepository,
  prepareMarketplacePublication
} from '@open-pencil/marketplace'
import {
  signVersionedPluginManifest,
  parseVersionedPluginManifestPayload
} from '@open-pencil/plugin-contracts'
import { exportEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

export async function publisherFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'op-publish-'))
  const publisher = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const root = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const publisherPem = await exportEd25519PublicKeyPem(publisher.publicKey)
  await writeFile(join(directory, 'publisher.pem'), publisherPem)
  await writeFile(join(directory, 'root.pem'), await exportEd25519PublicKeyPem(root.publicKey))
  const profile: PublishProfile = {
    schemaVersion: 1,
    name: '隔离验收市场',
    marketplaceId: 'test.marketplace',
    rootKeyId: 'test.root',
    publicBaseUrl: 'https://market.example.com/',
    rootPublicKeyPath: join(directory, 'root.pem'),
    rootPrivateKeyPath: join(directory, 'ROOT_PRIVATE_REFERENCE'),
    signerPolicyPath: join(directory, 'policy.json'),
    operatorCliPath: join(directory, 'operator.js'),
    verifierPath: join(directory, 'verify.js'),
    artifactReviewPath: join(directory, 'review.js'),
    workspace: join(directory, 'jobs'),
    operationLockPath: join(directory, 'operation.lock'),
    manualLockPath: join(directory, 'manual.lock'),
    autoRenewStatePath: join(directory, 'renew.json'),
    publisher: {
      id: 'test.publisher',
      keyId: 'test.publisher.key',
      publicKeyPath: join(directory, 'publisher.pem')
    },
    remote: {
      host: 'test@local.invalid',
      port: 10072,
      sshKeyPath: join(directory, 'SSH_SECRET_REFERENCE'),
      basePath: join(directory, 'remote')
    }
  }
  const repository = createMemoryMarketplaceRepository()
  const artifacts = createMemoryMarketplaceArtifactStore()
  const service = createMarketplaceService({
    repository,
    artifacts,
    marketplaceId: profile.marketplaceId,
    publicBaseUrl: profile.publicBaseUrl
  })
  await service.registerPublisher(
    {
      publisher: { id: profile.publisher.id, displayName: 'Test Publisher' },
      key: {
        keyId: profile.publisher.keyId,
        publisherId: profile.publisher.id,
        publicKeyPem: publisherPem,
        notBefore: '2020-01-01T00:00:00.000Z',
        notAfter: '2100-01-01T00:00:00.000Z'
      }
    },
    { actor: 'admin:test' }
  )
  await service.transitionPublisherKey(profile.publisher.keyId, 'active', { actor: 'admin:test' })
  await service.transitionPublisher(profile.publisher.id, 'active', { actor: 'admin:test' })
  const publication = await prepareMarketplacePublication(await repository.snapshot(), artifacts, {
    marketplaceId: profile.marketplaceId,
    publicBaseUrl: profile.publicBaseUrl,
    rootKeyId: profile.rootKeyId,
    rootPrivateKey: root.privateKey
  })
  const payload = parseVersionedPluginManifestPayload({
    format: 'openpencil-plugin',
    schemaVersion: 1,
    plugin: { id: 'marketplace.test-workspace', name: 'Visual publisher test', version: '1.0.0' },
    publisher: { id: profile.publisher.id, name: 'Test Publisher', keyId: profile.publisher.keyId },
    engineRange: '*',
    capabilities: [],
    contributions: {
      modules: [
        {
          moduleType: 'test-workspace',
          name: 'Workspace',
          description: 'A declarative test module',
          adapterId: 'marketplace.test-workspace',
          configVersion: 1,
          defaultSize: { width: 100, height: 100 },
          defaultConfig: {},
          fields: []
        }
      ]
    }
  })
  const manifest = await signVersionedPluginManifest(payload, publisher.privateKey)
  const listing = {
    displayName: '测试工作区',
    summary: '隔离环境发布验收',
    description: 'Tests a complete visual publishing operation.',
    categories: ['components'],
    homepageUrl: null,
    iconUrl: null
  }
  return {
    directory,
    profile,
    payload,
    manifest,
    listing,
    snapshot: publication.snapshot,
    publisher,
    root,
    repository
  }
}
