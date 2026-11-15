import {
  PLUGIN_RUNTIME_COMPUTE_ABI,
  PLUGIN_RUNTIME_PACKAGE_FORMAT,
  PLUGIN_RUNTIME_PACKAGE_SCHEMA_VERSION,
  createPluginRuntimeAsset,
  signPluginManifest,
  signPluginRuntimePackage,
  verifyPluginPackage,
  verifyPluginRuntimePackage,
  type PluginRuntimeCapabilityV1,
  type PluginRuntimePackagePayloadV1,
  type VerifiedIndexedPluginRuntimePackage
} from '@open-pencil/plugin-contracts'
import { pluginPayload } from '@open-pencil/test-support/plugins/manifest'

import type { AppPluginMarketplaceAuthority } from '@/app/plugins'
import {
  createMemoryPluginRuntimePolicyStorage,
  createPluginRuntimeManager,
  parsePluginRuntimePolicyRecord,
  type CreatePluginRuntimeManagerOptions,
  type PluginRuntimeAuditAction,
  type PluginRuntimePolicyStorage
} from '@/app/plugins/runtime'

export const MARKETPLACE_AUTHORITY: AppPluginMarketplaceAuthority = Object.freeze({
  sourceId: 'source:runtime',
  trustDomainId: 'trust-domain:runtime',
  sourceGeneration: 1,
  rootKeySpkiSha256: `sha256-${'A'.repeat(43)}`
})

export async function keys(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
}

function unsignedLeb(value: number): number[] {
  const encoded: number[] = []
  do {
    let byte = value & 0x7f
    value >>>= 7
    if (value !== 0) byte |= 0x80
    encoded.push(byte)
  } while (value !== 0)
  return encoded
}

function wasmText(value: string): number[] {
  const bytes = [...new TextEncoder().encode(value)]
  return [...unsignedLeb(bytes.length), ...bytes]
}

function wasmSection(id: number, payload: number[]): number[] {
  return [id, ...unsignedLeb(payload.length), ...payload]
}

function safeWasmFixture(): Uint8Array {
  const typeSection = wasmSection(
    1,
    [3, 0x60, 1, 0x7f, 1, 0x7f, 0x60, 2, 0x7f, 0x7f, 0, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f]
  )
  const functionSection = wasmSection(3, [3, 0, 1, 2])
  const memorySection = wasmSection(5, [1, 1, 1, 4])
  const exports = [
    [...wasmText('memory'), 2, 0],
    [...wasmText('openpencil_alloc'), 0, 0],
    [...wasmText('openpencil_dealloc'), 0, 1],
    [...wasmText('openpencil_compute'), 0, 2]
  ]
  const exportSection = wasmSection(7, [exports.length, ...exports.flat()])
  const bodies = [
    [0, 0x20, 0, 0x0b],
    [0, 0x0b],
    [0, 0x41, 0, 0x0b]
  ]
  const codeSection = wasmSection(10, [
    bodies.length,
    ...bodies.flatMap((body) => [body.length, ...body])
  ])
  return new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...typeSection,
    ...functionSection,
    ...memorySection,
    ...exportSection,
    ...codeSection
  ])
}

export async function runtimeFixture(options: {
  publicKey: CryptoKey
  privateKey: CryptoKey
  declarativeDigest: string
  timeoutMs?: number
  capabilities?: readonly PluginRuntimeCapabilityV1[]
}): Promise<VerifiedIndexedPluginRuntimePackage> {
  const payload: PluginRuntimePackagePayloadV1 = {
    format: PLUGIN_RUNTIME_PACKAGE_FORMAT,
    schemaVersion: PLUGIN_RUNTIME_PACKAGE_SCHEMA_VERSION,
    plugin: { id: 'acme.analytics', version: '1.0.0' },
    publisher: { id: 'acme', keyId: 'acme.release' },
    declarativeManifestDigest: options.declarativeDigest,
    runtime: {
      kind: 'wasm',
      abi: PLUGIN_RUNTIME_COMPUTE_ABI,
      capabilities: options.capabilities ?? [],
      limits: {
        timeoutMs: options.timeoutMs ?? 2_000,
        maxInputBytes: 256 * 1024,
        maxOutputBytes: 256 * 1024,
        maxMemoryPages: 4
      },
      asset: await createPluginRuntimeAsset('wasm', safeWasmFixture())
    }
  }
  const signed = await signPluginRuntimePackage(payload, options.privateKey)
  const verifiedRuntimePackage = await verifyPluginRuntimePackage(signed, options.publicKey)
  return { verifiedRuntimePackage } as VerifiedIndexedPluginRuntimePackage
}

export function storageRejectingAction(
  action: PluginRuntimeAuditAction,
  failure: Error
): {
  storage: PluginRuntimePolicyStorage
  attemptedActions: PluginRuntimeAuditAction[]
} {
  const durable = createMemoryPluginRuntimePolicyStorage()
  const attemptedActions: PluginRuntimeAuditAction[] = []
  const storage: PluginRuntimePolicyStorage = {
    get: (pluginId) => durable.get(pluginId),
    list: () => durable.list(),
    delete: (pluginId) => durable.delete(pluginId),
    async put(value) {
      const record = parsePluginRuntimePolicyRecord(value)
      const attemptedAction = record.audit[record.audit.length - 1]?.action
      if (attemptedAction) attemptedActions.push(attemptedAction)
      if (attemptedAction === action) throw failure
      await durable.put(record)
    }
  }
  return { storage, attemptedActions }
}

export async function createGrantedManagerFixture(options: {
  storage: PluginRuntimePolicyStorage
  executor: NonNullable<CreatePluginRuntimeManagerOptions['executor']>
  captureInputContext?: CreatePluginRuntimeManagerOptions['captureInputContext']
  prepareInput?: CreatePluginRuntimeManagerOptions['prepareInput']
}) {
  const publisher = await keys()
  const declarative = await verifyPluginPackage(
    await signPluginManifest(pluginPayload(), publisher.privateKey),
    publisher.publicKey
  )
  const runtime = await runtimeFixture({
    publicKey: publisher.publicKey,
    privateKey: publisher.privateKey,
    declarativeDigest: declarative.verifiedDigest
  })
  const manager = createPluginRuntimeManager({
    ...options,
    resolveInstalledPlugin: () => ({
      package: {
        trustSource: 'publisher-signature',
        manifest: declarative.manifest,
        digest: declarative.verifiedDigest,
        verifiedPackage: declarative
      },
      enabled: true,
      pinnedDigest: null
    }),
    loadRuntime: async () => ({ runtime, source: 'network', refreshError: null })
  })
  await manager.load()
  await manager.grant('acme.analytics', await manager.review('acme.analytics'))
  return manager
}
