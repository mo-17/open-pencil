import { describe, expect, test } from 'bun:test'

import { signPluginManifest, verifyPluginPackage } from '@open-pencil/plugin-contracts'
import type { JSONValue } from '@open-pencil/scene-graph/primitives'
import { pluginPayload } from '@open-pencil/test-support/plugins/manifest'

import {
  createMemoryPluginRuntimePolicyStorage,
  createPluginRuntimeManager
} from '@/app/plugins/runtime'

import {
  keys,
  runtimeFixture,
  storageRejectingAction,
  createGrantedManagerFixture
} from '#tests/helpers/plugins/runtime/manager/fixture'

describe('plugin runtime policy manager', () => {
  test('requires exact grants, revokes changed runtime digests, and records bounded audit events', async () => {
    const publisher = await keys()
    const declarative = await verifyPluginPackage(
      await signPluginManifest(pluginPayload(), publisher.privateKey),
      publisher.publicKey,
      { engineVersion: '0.13.2' }
    )
    let runtime = await runtimeFixture({
      publicKey: publisher.publicKey,
      privateKey: publisher.privateKey,
      declarativeDigest: declarative.verifiedDigest,
      capabilities: ['document.selection.read']
    })
    const storage = createMemoryPluginRuntimePolicyStorage()
    const executedInputs: JSONValue[] = []
    let now = Date.parse('2026-08-05T00:00:00.000Z')
    const manager = createPluginRuntimeManager({
      storage,
      now: () => now++,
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
      loadRuntime: async () => ({
        runtime,
        source: 'network',
        refreshError: null
      }),
      prepareInput: async (capabilities, input) => ({ capabilities, input }),
      executor: {
        async execute({ input }) {
          executedInputs.push(input)
          return { ok: true }
        }
      }
    })

    await manager.load()
    await expect(manager.execute('acme.analytics', { before: 'grant' })).rejects.toThrow(
      'grant-required'
    )
    const firstReview = await manager.review('acme.analytics')
    const granted = await manager.grant('acme.analytics', firstReview)
    expect(granted.grantedCapabilities).toEqual(['document.selection.read'])
    await expect(manager.execute('acme.analytics', { request: 1 })).resolves.toEqual({ ok: true })
    expect(executedInputs).toEqual([
      { capabilities: ['document.selection.read'], input: { request: 1 } }
    ])

    runtime = await runtimeFixture({
      publicKey: publisher.publicKey,
      privateKey: publisher.privateKey,
      declarativeDigest: declarative.verifiedDigest,
      timeoutMs: 1_999,
      capabilities: ['document.selection.read']
    })
    await expect(manager.execute('acme.analytics', null)).rejects.toThrow('runtime-digest-changed')
    expect(manager.snapshot().policies[0]).toMatchObject({
      grantedCapabilities: [],
      grantedAt: null,
      revokedAt: null
    })
    const changedReview = await manager.review('acme.analytics')
    await manager.grant('acme.analytics', changedReview)
    const revoked = await manager.revoke('acme.analytics')
    expect(revoked.revokedAt).not.toBeNull()
    expect(revoked.audit.map(({ action }) => action)).toEqual([
      'execute-blocked',
      'grant',
      'execute-succeeded',
      'execute-blocked',
      'grant',
      'revoke'
    ])
    expect(revoked.auditSequence).toBe(6)
  })

  test('refuses a capability change between review and grant', async () => {
    const publisher = await keys()
    const declarative = await verifyPluginPackage(
      await signPluginManifest(pluginPayload(), publisher.privateKey),
      publisher.publicKey
    )
    let runtime = await runtimeFixture({
      publicKey: publisher.publicKey,
      privateKey: publisher.privateKey,
      declarativeDigest: declarative.verifiedDigest,
      capabilities: []
    })
    const manager = createPluginRuntimeManager({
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
    const displayedReview = await manager.review('acme.analytics')
    runtime = await runtimeFixture({
      publicKey: publisher.publicKey,
      privateKey: publisher.privateKey,
      declarativeDigest: declarative.verifiedDigest,
      capabilities: ['document.nodes.read']
    })

    await expect(manager.grant('acme.analytics', displayedReview)).rejects.toThrow(
      'changed after review'
    )
    expect(manager.snapshot().policies).toHaveLength(0)
  })

  test('captures the reviewed runtime authority before grant enters the queue', async () => {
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
    let gate: Promise<void> | null = null
    let releaseGate: () => void = () => {
      throw new Error('Gate is not initialized')
    }
    const manager = createPluginRuntimeManager({
      publisherPrivilegeLock: async (operation) => {
        if (gate) await gate
        return operation()
      },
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
    const reviewed = await manager.review('acme.analytics')
    gate = new Promise<void>((resolve) => {
      releaseGate = resolve
    })
    const grant = manager.grant('acme.analytics', reviewed)
    Reflect.set(reviewed, 'runtimePackageDigest', declarative.verifiedDigest)
    Reflect.set(reviewed, 'capabilities', ['document.nodes.read'])
    releaseGate()

    await expect(grant).resolves.toMatchObject({
      runtimePackageDigest: runtime.verifiedRuntimePackage.verifiedDigest,
      grantedCapabilities: []
    })
  })

  test('aborts an in-flight worker before persisting revocation', async () => {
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
    let workerStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      workerStarted = resolve
    })
    let workerAborted = false
    const manager = createPluginRuntimeManager({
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
      loadRuntime: async () => ({ runtime, source: 'network', refreshError: null }),
      executor: {
        execute: ({ signal }) =>
          new Promise<JSONValue>((_resolve, reject) => {
            workerStarted?.()
            signal?.addEventListener(
              'abort',
              () => {
                workerAborted = true
                reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'))
              },
              { once: true }
            )
          })
      }
    })

    await manager.load()
    const reviewed = await manager.review('acme.analytics')
    await manager.grant('acme.analytics', reviewed)
    const execution = manager.execute('acme.analytics', null)
    await started
    const revocation = manager.revoke('acme.analytics')

    await expect(execution).rejects.toThrow('revoked')
    await expect(revocation).resolves.toMatchObject({ revokedAt: expect.any(String) })
    expect(workerAborted).toBe(true)
    expect(
      manager
        .snapshot()
        .policies[0]?.audit.slice(-2)
        .map(({ action, reasonCode }) => ({
          action,
          reasonCode
        }))
    ).toEqual([
      { action: 'execute-failed', reasonCode: 'revoked-during-execution' },
      { action: 'revoke', reasonCode: null }
    ])
  })

  test('tombstones a grant before app uninstall and requires a new grant after reinstall', async () => {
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
    let installed = true
    let blockExecution = true
    let workerStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      workerStarted = resolve
    })
    let workerAborted = false
    let executorCalls = 0
    const storage = createMemoryPluginRuntimePolicyStorage()
    const manager = createPluginRuntimeManager({
      storage,
      resolveInstalledPlugin: () =>
        installed
          ? {
              package: {
                trustSource: 'publisher-signature',
                manifest: declarative.manifest,
                digest: declarative.verifiedDigest,
                verifiedPackage: declarative
              },
              enabled: true,
              pinnedDigest: null
            }
          : undefined,
      loadRuntime: async () => ({ runtime, source: 'network', refreshError: null }),
      executor: {
        execute: ({ signal }) => {
          executorCalls += 1
          if (!blockExecution) return Promise.resolve({ ok: true })
          return new Promise<JSONValue>((_resolve, reject) => {
            workerStarted?.()
            signal?.addEventListener(
              'abort',
              () => {
                workerAborted = true
                reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'))
              },
              { once: true }
            )
          })
        }
      }
    })

    await manager.load()
    const reviewed = await manager.review('acme.analytics')
    await manager.grant('acme.analytics', reviewed)
    const execution = manager.execute('acme.analytics', null)
    await started
    const uninstall = manager.uninstall('acme.analytics', async () => {
      expect(workerAborted).toBe(true)
      expect(manager.snapshot().policies[0]).toMatchObject({
        grantedAt: expect.any(String),
        revokedAt: expect.any(String)
      })
      installed = false
    })

    await expect(execution).rejects.toThrow('uninstalled')
    await expect(uninstall).resolves.toBeUndefined()
    expect(await storage.get('acme.analytics')).toMatchObject({
      revokedAt: expect.any(String),
      audit: expect.arrayContaining([expect.objectContaining({ action: 'revoke' })])
    })

    installed = true
    blockExecution = false
    await expect(manager.execute('acme.analytics', null)).rejects.toThrow('grant-required')
    const reinstalledReview = await manager.review('acme.analytics')
    await manager.grant('acme.analytics', reinstalledReview)
    await expect(manager.execute('acme.analytics', null)).resolves.toEqual({ ok: true })
    expect(executorCalls).toBe(2)

    const queuedExecution = manager.execute('acme.analytics', null)
    const queuedUninstall = manager.uninstall('acme.analytics', async () => {
      installed = false
    })
    await expect(queuedExecution).rejects.toThrow('uninstall-requested')
    await expect(queuedUninstall).resolves.toBeUndefined()
    expect(executorCalls).toBe(2)
  })

  test('does not classify a success-audit storage failure as execute-failed', async () => {
    const auditFailure = new Error('success audit storage failed')
    const { storage, attemptedActions } = storageRejectingAction('execute-succeeded', auditFailure)
    let executed = false
    const manager = await createGrantedManagerFixture({
      storage,
      executor: {
        async execute() {
          executed = true
          return { ok: true }
        }
      }
    })

    let thrown: unknown
    try {
      await manager.execute('acme.analytics', null)
    } catch (cause) {
      thrown = cause
    }

    expect(executed).toBe(true)
    expect(thrown).toBe(auditFailure)
    expect(attemptedActions).toEqual(['grant', 'execute-succeeded'])
    expect(manager.snapshot().policies[0]?.audit.map(({ action }) => action)).toEqual(['grant'])
  })

  test('preserves execution and failure-audit storage errors in an AggregateError', async () => {
    const executionFailure = new Error('runtime execution failed')
    const auditFailure = new Error('failure audit storage failed')
    const { storage, attemptedActions } = storageRejectingAction('execute-failed', auditFailure)
    const manager = await createGrantedManagerFixture({
      storage,
      executor: {
        async execute() {
          throw executionFailure
        }
      }
    })

    let thrown: unknown
    try {
      await manager.execute('acme.analytics', null)
    } catch (cause) {
      thrown = cause
    }

    expect(thrown).toBeInstanceOf(AggregateError)
    expect((thrown as AggregateError).errors).toEqual([executionFailure, auditFailure])
    expect(attemptedActions).toEqual(['grant', 'execute-failed'])
    expect(manager.snapshot().policies[0]?.audit.map(({ action }) => action)).toEqual(['grant'])
  })

  test('captures the input document context when execution is requested', async () => {
    let activeDocument = { id: 'document-a' }
    const observedContexts: unknown[] = []
    const manager = await createGrantedManagerFixture({
      storage: createMemoryPluginRuntimePolicyStorage(),
      captureInputContext: () => activeDocument,
      prepareInput: async (_capabilities, input, capturedContext) => {
        observedContexts.push(capturedContext)
        return input
      },
      executor: { execute: async () => ({ ok: true }) }
    })

    const execution = manager.execute('acme.analytics', null)
    activeDocument = { id: 'document-b' }
    await expect(execution).resolves.toEqual({ ok: true })
    expect(observedContexts).toEqual([{ id: 'document-a' }])
  })
})
