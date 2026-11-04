import { expect, test } from 'bun:test'

import {
  createMarketplaceService,
  createMemoryMarketplaceArtifactStore,
  createMemoryMarketplaceRepository,
  prepareMarketplacePublication
} from '@open-pencil/marketplace'
import {
  signVersionedPluginManifest,
  verifyMarketplaceSnapshot
} from '@open-pencil/plugin-contracts'
import { exportEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

import { createMarketplacePluginManifests } from '@/app/plugins/host/marketplace'

const NOW = '2026-10-26T00:00:00.000Z'
const PLUGIN_ID = 'marketplace.business-board'

test('the workspace host contract passes marketplace ownership, submission, review and signed publication', async () => {
  const source = createMarketplacePluginManifests().find((entry) => entry.plugin.id === PLUGIN_ID)
  if (!source) throw new Error('Expected marketplace workspace manifest')
  const publisher = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const root = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const manifest = await signVersionedPluginManifest(
    {
      ...source,
      publisher: { id: 'test.publisher', name: 'Test Publisher', keyId: 'test.publisher.key' }
    },
    publisher.privateKey
  )
  const repository = createMemoryMarketplaceRepository()
  const artifacts = createMemoryMarketplaceArtifactStore()
  const service = createMarketplaceService({
    repository,
    artifacts,
    marketplaceId: 'test.marketplace',
    publicBaseUrl: 'https://plugins.example.com/',
    now: () => new Date(NOW)
  })
  await service.registerPublisher(
    {
      publisher: { id: manifest.publisher.id, displayName: manifest.publisher.name },
      key: {
        keyId: manifest.publisher.keyId,
        publisherId: manifest.publisher.id,
        publicKeyPem: await exportEd25519PublicKeyPem(publisher.publicKey),
        notBefore: '2026-01-01T00:00:00.000Z',
        notAfter: '2027-01-01T00:00:00.000Z'
      }
    },
    { actor: 'publisher:test.publisher', time: NOW }
  )
  await service.transitionPublisherKey(manifest.publisher.keyId, 'active', { actor: 'admin:test' })
  await service.transitionPublisher(manifest.publisher.id, 'active', { actor: 'admin:test' })
  await service.requestOwnership(PLUGIN_ID, manifest.publisher.id, {
    actor: 'publisher:test.publisher'
  })
  await service.transitionOwnership(PLUGIN_ID, 'active', { actor: 'admin:test' })
  const input = {
    id: 'workspace-release-1',
    publisherId: manifest.publisher.id,
    channel: 'stable' as const,
    manifest,
    listing: {
      displayName: 'Business workspace',
      summary: 'Editable local business records.',
      description: 'Local records with table, Kanban, calendar and Gantt views.',
      categories: ['components'],
      iconUrl: null,
      homepageUrl: null
    }
  }
  await service.submit(input, { actor: 'publisher:test.publisher' })
  await expect(service.publishSubmission(input.id, { actor: 'admin:test' })).rejects.toThrow()
  await service.transitionSubmission(input.id, 'approved', { actor: 'admin:test' })
  await service.publishSubmission(input.id, { actor: 'admin:test' })
  const publication = await prepareMarketplacePublication(await repository.snapshot(), artifacts, {
    marketplaceId: 'test.marketplace',
    rootKeyId: 'test.marketplace.root',
    rootPrivateKey: root.privateKey,
    publicBaseUrl: 'https://plugins.example.com/',
    now: () => new Date(NOW)
  })
  await verifyMarketplaceSnapshot(publication.snapshot, root.publicKey, {
    expectedMarketplaceId: 'test.marketplace',
    expectedKeyId: 'test.marketplace.root',
    now: Date.parse(NOW)
  })
  expect(publication.catalogs.flatMap((entry) => entry.catalog.entries)).toEqual([
    expect.objectContaining({
      pluginId: PLUGIN_ID,
      version: '1.0.0',
      digest: manifest.integrity.digest
    })
  ])
  expect(publication.snapshot.listings).toEqual([
    expect.objectContaining({ pluginId: PLUGIN_ID, name: 'Business workspace' })
  ])
})
