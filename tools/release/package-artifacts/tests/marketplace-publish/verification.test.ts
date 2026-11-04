import { afterEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import { publicationArtifactDigests } from '#package-artifacts/marketplace-publish/artifact-digests'
import {
  verifyLivePublication,
  type PublicationFetch
} from '#package-artifacts/marketplace-publish/verify'

import {
  createMarketplaceService,
  createMemoryMarketplaceArtifactStore,
  prepareMarketplacePublication
} from '@open-pencil/marketplace'

import { publisherFixture } from '../helpers/marketplace-publish/fixture'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

test('verifies the exact live catalog and package signatures and rejects altered CAS bytes or unexpected releases', async () => {
  const fixture = await publisherFixture()
  directories.push(fixture.directory)
  const { profile, manifest, listing, repository, root } = fixture
  const artifacts = createMemoryMarketplaceArtifactStore()
  const service = createMarketplaceService({
    repository,
    artifacts,
    marketplaceId: profile.marketplaceId,
    publicBaseUrl: profile.publicBaseUrl
  })
  await service.requestOwnership(manifest.plugin.id, profile.publisher.id, { actor: 'admin:test' })
  await service.transitionOwnership(manifest.plugin.id, 'active', { actor: 'admin:test' })
  await service.submit(
    {
      id: 'visual-test-submission',
      publisherId: profile.publisher.id,
      channel: 'stable',
      manifest,
      listing
    },
    { actor: 'admin:test' }
  )
  await service.transitionSubmission('visual-test-submission', 'approved', { actor: 'admin:test' })
  await service.publishSubmission('visual-test-submission', { actor: 'admin:test' })
  const publication = await prepareMarketplacePublication(await repository.snapshot(), artifacts, {
    marketplaceId: profile.marketplaceId,
    rootKeyId: profile.rootKeyId,
    publicBaseUrl: profile.publicBaseUrl,
    rootPrivateKey: root.privateKey
  })
  const fetcher: PublicationFetch = async (input) => {
    const url = new URL(input)
    if (url.pathname === '/v1/snapshot') return Response.json(publication.snapshot)
    const item = await artifacts.get(url.pathname.slice('/v1/artifacts/'.length))
    return new Response(item ? new Uint8Array(item.bytes) : null, {
      status: item ? 200 : 404,
      headers: { 'Content-Type': 'application/json' }
    })
  }
  const expected = publication.catalogs.flatMap((entry) =>
    entry.catalog.entries.map(({ pluginId, version, digest, publisherId, keyId }) => ({
      pluginId,
      version,
      digest,
      publisherId,
      keyId
    }))
  )
  expect((await verifyLivePublication(profile, expected, 1, fetcher)).packageCount).toBe(1)
  await expect(verifyLivePublication(profile, [], 1, fetcher)).rejects.toThrow('exact reviewed')
  await expect(verifyLivePublication(profile, expected, 2, fetcher)).rejects.toThrow('sequence')
  const tampered: PublicationFetch = async (input, init) => {
    const response = await fetcher(input, init)
    const url = new URL(input)
    if (url.pathname === '/v1/snapshot') return response
    return new Response(`${await response.text()} `, {
      headers: { 'Content-Type': 'application/json' }
    })
  }
  await expect(verifyLivePublication(profile, expected, 1, tampered)).rejects.toThrow(
    'digest mismatch'
  )
  await expect(
    verifyLivePublication(
      { ...profile, publicBaseUrl: 'https://wrong.example.com/' },
      expected,
      1,
      fetcher
    )
  ).rejects.toThrow()
  const state = await repository.snapshot()
  expect(() =>
    publicationArtifactDigests({ ...state, publications: [] }, profile.publicBaseUrl)
  ).toThrow('Previous publication')
})
