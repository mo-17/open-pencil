import {
  signPluginManifest,
  signVersionedPluginManifest,
  verifyPluginPackage,
  verifyVersionedPluginPackage,
  type PluginManifestPayloadV1,
  type PluginManifestPayloadV2,
  type VerifiedPluginPackage
} from '@open-pencil/plugin-contracts'
import { pluginPayload, pluginPayloadV2 } from '@open-pencil/test-support/plugins/manifest'

export async function keys(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
}

export async function verified(
  keyPair: CryptoKeyPair,
  version: string,
  moduleName = 'Chart',
  configure?: (payload: PluginManifestPayloadV1) => void
): Promise<VerifiedPluginPackage> {
  const payload = pluginPayload(version, moduleName)
  configure?.(payload)
  const manifest = await signPluginManifest(payload, keyPair.privateKey)
  return verifyPluginPackage(manifest, keyPair.publicKey)
}

export async function verifiedV2(
  keyPair: CryptoKeyPair,
  version: string,
  configure?: (payload: PluginManifestPayloadV2) => void
): Promise<VerifiedPluginPackage> {
  const payload = pluginPayloadV2(version)
  configure?.(payload)
  const manifest = await signVersionedPluginManifest(payload, keyPair.privateKey)
  return verifyVersionedPluginPackage(manifest, keyPair.publicKey)
}
