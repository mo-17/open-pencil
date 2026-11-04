import { createMemoryMarketplaceArtifactStore } from '#marketplace/artifacts'
import { prepareMarketplacePublication } from '#marketplace/publication'
import { createMemoryMarketplaceRepository } from '#marketplace/repository'
import { createMarketplaceService } from '#marketplace/service'

import {
  PLUGIN_MANIFEST_FORMAT,
  PLUGIN_MANIFEST_SCHEMA_VERSION,
  signPluginManifest
} from '@open-pencil/plugin-contracts'
import { exportEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'
const NOW = new Date(Date.now() - 5000).toISOString()
export async function publishedPluginFixture(count = 1) {
  const repository = createMemoryMarketplaceRepository()
  const artifacts = createMemoryMarketplaceArtifactStore()
  const root = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const publisher = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const service = createMarketplaceService({
    repository,
    artifacts,
    marketplaceId: 'cli-marketplace',
    publicBaseUrl: 'https://plugins.example.com/',
    now: () => new Date(NOW),
    root: { keyId: 'fixture-root', publicKey: root.publicKey }
  })
  await service.registerPublisher(
    {
      publisher: { id: 'cli-publisher', displayName: 'CLI Publisher' },
      key: {
        keyId: 'cli-publisher.release',
        publisherId: 'cli-publisher',
        publicKeyPem: await exportEd25519PublicKeyPem(publisher.publicKey),
        notBefore: '2020-01-01T00:00:00.000Z',
        notAfter: '2100-01-01T00:00:00.000Z'
      }
    },
    { actor: 'publisher:cli-publisher', time: NOW }
  )
  await service.transitionPublisherKey('cli-publisher.release', 'active', { actor: 'admin:test' })
  await service.transitionPublisher('cli-publisher', 'active', { actor: 'admin:test' })
  await service.requestOwnership('cli-publisher.summary', 'cli-publisher', {
    actor: 'publisher:cli-publisher'
  })
  await service.transitionOwnership('cli-publisher.summary', 'active', { actor: 'admin:test' })
  const manifest = await signPluginManifest(
    {
      format: PLUGIN_MANIFEST_FORMAT,
      schemaVersion: PLUGIN_MANIFEST_SCHEMA_VERSION,
      plugin: { id: 'cli-publisher.summary', name: 'Summary', version: '1.0.0' },
      publisher: { id: 'cli-publisher', name: 'CLI Publisher', keyId: 'cli-publisher.release' },
      engineRange: '>=0.13.0 <1.0.0',
      capabilities: [],
      contributions: {
        modules: [
          {
            moduleType: 'summary',
            name: 'Summary',
            description: 'A declarative module for CLI release verification.',
            adapterId: 'cli-publisher.summary',
            configVersion: 1,
            defaultSize: { width: 100, height: 100 },
            defaultConfig: {},
            fields: []
          }
        ]
      }
    },
    publisher.privateKey
  )
  const submission = await service.submit(
    {
      id: 'fixture-submission',
      publisherId: 'cli-publisher',
      channel: 'stable',
      manifest,
      listing: {
        displayName: 'Summary',
        summary: 'Summarizes a document.',
        description: 'A signed declarative package for CLI release verification.',
        categories: ['analysis'],
        iconUrl: null,
        homepageUrl: null
      }
    },
    { actor: 'publisher:cli-publisher' }
  )

  await service.transitionSubmission('fixture-submission', 'approved', { actor: 'admin:fixture' })
  const release = await service.publishSubmission('fixture-submission', { actor: 'admin:fixture' })
  for (let i = 1; i < count; i++) {
    const next = await signPluginManifest(
      {
        format: manifest.format,
        schemaVersion: manifest.schemaVersion,
        plugin: { ...manifest.plugin, version: `1.0.${i}` },
        publisher: manifest.publisher,
        engineRange: manifest.engineRange,
        capabilities: manifest.capabilities,
        contributions: manifest.contributions
      },
      publisher.privateKey
    )
    const entry = await service.submit(
      {
        id: `fixture-submission-${i}`,
        publisherId: 'cli-publisher',
        channel: 'stable',
        manifest: next,
        listing: submission.listing
      },
      { actor: 'publisher:cli-publisher' }
    )
    await service.transitionSubmission(entry.id, 'approved', { actor: 'admin:fixture' })
    await service.publishSubmission(entry.id, { actor: 'admin:fixture' })
  }
  const prepared = await prepareMarketplacePublication(await repository.snapshot(), artifacts, {
    marketplaceId: 'cli-marketplace',
    publicBaseUrl: 'https://plugins.example.com/',
    rootKeyId: 'fixture-root',
    rootPrivateKey: root.privateKey,
    now: () => new Date(NOW)
  })
  await repository.transaction((tx) =>
    tx.recordPublication(prepared.record, { actor: 'admin:fixture', time: NOW })
  )
  return { service, repository, artifacts, root, release, NOW }
}
