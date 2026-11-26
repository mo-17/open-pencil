const CANDIDATE_ARTIFACT_FETCH_TIMEOUT_MS = 15_000

import { readFile } from 'node:fs/promises'

import * as v from 'valibot'

import {
  digestMarketplaceArtifact,
  parseMarketplaceListingMetadata
} from '@open-pencil/marketplace'
import {
  parseMarketplaceSnapshotBytes,
  parseVersionedPluginPackageBytes,
  verifyMarketplaceSnapshot,
  verifyVersionedPluginPackage,
  type SignedMarketplaceSnapshotV1
} from '@open-pencil/plugin-contracts'
import {
  canonicalManifestJSON,
  importEd25519PublicKeyPem
} from '@open-pencil/scene-graph/signed-manifest'

import type { PublishProfile } from './profile'

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024
const inputSchema = v.strictObject({
  manifestText: v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_UPLOAD_BYTES)),
  listing: v.unknown()
})

export class PublishInputError extends Error {
  override name = 'PublishInputError'
}

export async function loadLiveSnapshot(
  profile: PublishProfile
): Promise<SignedMarketplaceSnapshotV1> {
  const response = await fetch(new URL('v1/snapshot', profile.publicBaseUrl), {
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(CANDIDATE_ARTIFACT_FETCH_TIMEOUT_MS)
  })
  if (
    response.status !== 200 ||
    !response.headers.get('content-type')?.includes('application/json')
  )
    throw new Error('无法读取市场签名目录。')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('市场目录为空。')
  const parts: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      length += part.value.byteLength
      if (length > MAX_UPLOAD_BYTES) throw new Error('市场目录超过大小限制。')
      parts.push(part.value)
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  const snapshot = parseMarketplaceSnapshotBytes(bytes)
  const root = await importEd25519PublicKeyPem(await readFile(profile.rootPublicKeyPath, 'utf8'))
  await verifyMarketplaceSnapshot(snapshot, root, {
    expectedMarketplaceId: profile.marketplaceId,
    expectedKeyId: profile.rootKeyId
  })
  return snapshot
}

export async function preparePublishCandidate(
  profile: PublishProfile,
  input: unknown,
  snapshot: SignedMarketplaceSnapshotV1
) {
  const parsed = v.safeParse(inputSchema, input)
  if (!parsed.success) throw new PublishInputError('请选择插件签名包，并填写完整的市场信息。')
  let manifest: ReturnType<typeof parseVersionedPluginPackageBytes>
  let listing: ReturnType<typeof parseMarketplaceListingMetadata>
  try {
    manifest = parseVersionedPluginPackageBytes(
      new TextEncoder().encode(parsed.output.manifestText)
    )
    listing = parseMarketplaceListingMetadata(parsed.output.listing)
  } catch {
    throw new PublishInputError('插件包或市场信息格式不正确，请选择 .manifest.json 签名包。')
  }
  if (
    manifest.publisher.id !== profile.publisher.id ||
    manifest.publisher.keyId !== profile.publisher.keyId
  )
    throw new PublishInputError('插件包的发布者或签名密钥与当前发布配置不一致。')
  if (snapshot.listings.some((entry) => entry.pluginId === manifest.plugin.id))
    throw new PublishInputError('此插件已上架。本发布台目前用于新增插件；不会覆盖已有版本。')
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/u.test(manifest.plugin.id))
    throw new PublishInputError('此入口要求插件 ID 使用小写字母、数字、点、短横线或下划线。')
  if (snapshot.publisherDirectory.ownerships.some((entry) => entry.pluginId === manifest.plugin.id))
    throw new PublishInputError('此插件 ID 已登记，请使用原归属的审核流程继续。')
  const publisher = snapshot.publisherDirectory.publishers.find(
    (entry) => entry.publisherId === profile.publisher.id
  )
  const key = publisher?.keys.find((entry) => entry.keyId === profile.publisher.keyId)
  if (
    publisher?.status !== 'active' ||
    !key ||
    key.revokedAt ||
    Date.now() < Date.parse(key.notBefore) ||
    Date.now() >= Date.parse(key.notAfter)
  )
    throw new PublishInputError('市场中的发布者或签名密钥当前不可用。')
  const localKey = await importEd25519PublicKeyPem(
    await readFile(profile.publisher.publicKeyPath, 'utf8')
  )
  const marketKey = await importEd25519PublicKeyPem(key.publicKeyPem)
  const fingerprint = async (publicKey: CryptoKey) =>
    digestMarketplaceArtifact(new Uint8Array(await crypto.subtle.exportKey('spki', publicKey)))
  if ((await fingerprint(localKey)) !== (await fingerprint(marketKey)))
    throw new PublishInputError('市场公钥与本地发布配置不一致。')
  try {
    await verifyVersionedPluginPackage(manifest, localKey, {
      expectedKeyId: profile.publisher.keyId
    })
  } catch {
    throw new PublishInputError('插件包签名验证失败，未创建发布操作。')
  }
  const manifestText = parsed.output.manifestText
  const listingText = `${JSON.stringify(listing, null, 2)}\n`
  const plan = {
    schemaVersion: 1,
    marketplaceId: profile.marketplaceId,
    rootKeyId: profile.rootKeyId,
    publicBaseUrl: profile.publicBaseUrl,
    publisherId: profile.publisher.id,
    publisherKeyId: profile.publisher.keyId,
    baseline: {
      sequence: snapshot.sequence,
      digest: snapshot.integrity.digest,
      pluginIds: snapshot.listings.map((entry) => entry.pluginId).sort()
    },
    addition: {
      pluginId: manifest.plugin.id,
      version: manifest.plugin.version,
      manifestDigest: manifest.integrity.digest,
      manifestArtifactDigest: digestMarketplaceArtifact(new TextEncoder().encode(manifestText)),
      listingArtifactDigest: digestMarketplaceArtifact(new TextEncoder().encode(listingText)),
      listing
    }
  }
  const digest = digestMarketplaceArtifact(new TextEncoder().encode(canonicalManifestJSON(plan)))
  return { plan, digest, manifestText, listingText }
}

export type PublishCandidate = Awaited<ReturnType<typeof preparePublishCandidate>>
