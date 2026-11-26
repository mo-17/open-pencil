const PUBLISHED_ARTIFACT_FETCH_TIMEOUT_MS = 15_000

import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

import * as v from 'valibot'

import { digestMarketplaceArtifact } from '@open-pencil/marketplace'
import {
  marketplaceCatalogReference,
  parseMarketplaceSnapshotBytes,
  parsePluginCatalogBytes,
  parseVersionedPluginPackageBytes,
  verifyMarketplaceCatalog,
  verifyMarketplaceSnapshot,
  verifyCatalogPluginPackage
} from '@open-pencil/plugin-contracts'
import {
  canonicalManifestJSON,
  importEd25519PublicKeyPem
} from '@open-pencil/scene-graph/signed-manifest'

import { loadPublishProfile, type PublishProfile } from './profile'

const expectedPackageSchema = v.strictObject({
  pluginId: v.string(),
  version: v.string(),
  digest: v.string(),
  publisherId: v.string(),
  keyId: v.string()
})
export type PublicationFetch = (url: string, options: RequestInit) => Promise<Response>
export type ExpectedPublicationPackage = v.InferOutput<typeof expectedPackageSchema>

async function verifiedBytes(profile: PublishProfile, urlValue: string, fetcher: PublicationFetch) {
  const url = new URL(urlValue)
  if (
    url.origin !== new URL(profile.publicBaseUrl).origin ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Refusing a request outside the reviewed HTTPS origin')
  const response = await fetcher(url.href, {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(PUBLISHED_ARTIFACT_FETCH_TIMEOUT_MS)
  })
  if (
    response.status !== 200 ||
    !response.headers.get('content-type')?.includes('application/json')
  )
    throw new Error('Published artifact is unavailable')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Published artifact is empty')
  const parts: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      length += next.value.byteLength
      if (length > 4 * 1024 * 1024)
        throw new Error('Published artifact exceeds the verification limit')
      parts.push(next.value)
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
  const bytes = new Uint8Array(Buffer.concat(parts))
  if (url.pathname !== '/v1/snapshot') {
    if (
      !/^\/v1\/artifacts\/[A-Za-z0-9_-]{43}$/u.test(url.pathname) ||
      digestMarketplaceArtifact(bytes) !== url.pathname.slice('/v1/artifacts/'.length)
    )
      throw new Error('Published artifact digest mismatch')
  }
  return bytes
}

export async function verifyLivePublication(
  profile: PublishProfile,
  expected: readonly ExpectedPublicationPackage[],
  sequence: number,
  fetcher: PublicationFetch = fetch
) {
  const root = await importEd25519PublicKeyPem(await readFile(profile.rootPublicKeyPath, 'utf8'))
  const snapshot = await verifyMarketplaceSnapshot(
    parseMarketplaceSnapshotBytes(
      await verifiedBytes(profile, new URL('v1/snapshot', profile.publicBaseUrl).href, fetcher)
    ),
    root,
    {
      expectedMarketplaceId: profile.marketplaceId,
      expectedKeyId: profile.rootKeyId
    }
  )
  if (snapshot.snapshot.sequence !== sequence)
    throw new Error('Published sequence differs from the reviewed request')
  const reference = marketplaceCatalogReference(snapshot.snapshot, 'stable')
  const verified = await verifyMarketplaceCatalog(
    parsePluginCatalogBytes(await verifiedBytes(profile, reference.url, fetcher)),
    { snapshot, channel: 'stable' }
  )
  const entries = verified.catalog.catalog.entries
  const coordinates = entries.map(({ pluginId, version, digest, publisherId, keyId }) => ({
    pluginId,
    version,
    digest,
    publisherId,
    keyId
  }))
  const sorted = (items: readonly ExpectedPublicationPackage[]) =>
    [...items].sort((a, b) => a.pluginId.localeCompare(b.pluginId))
  if (canonicalManifestJSON(sorted(coordinates)) !== canonicalManifestJSON(sorted(expected)))
    throw new Error('Published packages differ from the exact reviewed request')
  const listings = snapshot.snapshot.listings.filter((entry) =>
    entry.releases.some((release) => release.channel === 'stable')
  )
  if (listings.length !== entries.length)
    throw new Error('Published listings differ from the signed catalog')
  for (const entry of entries) {
    const listing = listings.find((item) => item.pluginId === entry.pluginId)
    const release = listing?.releases.find((item) => item.channel === 'stable')
    if (
      listing?.publisherId !== entry.publisherId ||
      release?.version !== entry.version ||
      release.digest !== entry.digest
    )
      throw new Error('Published listing differs from its signed package')
    await verifyCatalogPluginPackage(
      entry,
      parseVersionedPluginPackageBytes(await verifiedBytes(profile, entry.manifestUrl, fetcher)),
      snapshot.publisherKeyring,
      { catalog: verified.catalog }
    )
  }
  return {
    ok: true,
    verifiedAt: new Date().toISOString(),
    sequence,
    packageCount: entries.length,
    rootSignatureVerified: true,
    catalogSignatureVerified: true,
    snapshotDigest: snapshot.snapshot.integrity.digest
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      profile: { type: 'string' },
      'expected-packages': { type: 'string' },
      'expected-sequence': { type: 'string' },
      output: { type: 'string' }
    },
    strict: true
  })
  if (!values.profile || !values['expected-packages'] || !values.output)
    throw new Error('Missing publication verification arguments')
  const profile = await loadPublishProfile(values.profile)
  const expected = v.parse(
    v.pipe(v.string(), v.parseJson(), v.array(expectedPackageSchema)),
    await readFile(values['expected-packages'], 'utf8')
  )
  const sequence = Number(values['expected-sequence'])
  if (!Number.isSafeInteger(sequence) || sequence < 1)
    throw new Error('Invalid publication sequence')
  await writeFile(
    values.output,
    JSON.stringify(await verifyLivePublication(profile, expected, sequence)),
    { mode: 0o600 }
  )
}
