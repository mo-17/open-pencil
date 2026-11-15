import { describe, expect, test } from 'bun:test'

import { MAP_PLUGIN_ID } from '@open-pencil/core/plugins'

import { createAutomationPluginMCPHandlers } from '@/app/automation/bridge/plugin/mcp/handler'
import type { ThirdPartyPluginAIContributionGrant } from '@/app/plugins/ai-authorization'
import { ACCESSIBILITY_AUDIT_PLUGIN_ID } from '@/app/plugins/host/ids'
import type { AppPluginMCPStore } from '@/app/plugins/mcp'

import { createStore, target, strictCall, expectedDescriptor } from '#tests/helpers/automation/plugin/handler/fixture'

describe('automation plugin MCP authorization', () => {
  test('binds publisher commands to an exact AI grant and fails closed for missing or changed authority', async () => {
    const store = createStore()
    await store.load()
    await store.install(ACCESSIBILITY_AUDIT_PLUGIN_ID)
    await store.setEnabled(ACCESSIBILITY_AUDIT_PLUGIN_ID, true)
    const installed = store
      .installedCommands()
      .find(({ plugin }) => plugin.package.manifest.plugin.id === ACCESSIBILITY_AUDIT_PLUGIN_ID)
    if (!installed) throw new Error('Expected accessibility audit command')
    const publisherCommand = {
      ...installed,
      plugin: {
        ...installed.plugin,
        package: {
          ...installed.plugin.package,
          trustSource: 'publisher-signature' as const,
          digest: 'P'.repeat(43)
        }
      }
    }
    const publisherStore: AppPluginMCPStore = {
      installedModules: () => [],
      installedCommands: () => [publisherCommand],
      installedExporters: () => [],
      installedConnectors: () => []
    }
    const mcpOptions = { publisherContributionExposure: () => true }
    const events: string[] = []
    let resolvedGrant: ThirdPartyPluginAIContributionGrant | null = null
    const handlers = createAutomationPluginMCPHandlers(
      async () => {
        throw new Error('Publisher command must not dispatch a core module tool')
      },
      {
        store: publisherStore,
        mcpOptions,
        runCommand: async () => {
          events.push('run')
          return { status: 'completed', message: 'Audit complete' }
        },
        runExporter: async () => ({ status: 'cancelled', message: 'unused' }),
        resolvePublisherAIGrant: () => resolvedGrant
      }
    )
    const catalog = (await handlers.handleList()).result
    const descriptor = catalog.tools.find(
      ({ pluginId }) => pluginId === ACCESSIBILITY_AUDIT_PLUGIN_ID
    )
    if (!descriptor || descriptor.kind !== 'command') {
      throw new Error('Expected Publisher accessibility command descriptor')
    }
    const authority = descriptor.authority
    resolvedGrant = Object.freeze({
      pluginId: descriptor.pluginId,
      kind: 'command',
      contributionId: descriptor.contributionId,
      adapterId: authority.adapterId,
      packageDigest: authority.packageDigest,
      pluginVersion: authority.pluginVersion,
      publisherId: authority.publisherId,
      publisherKeyId: authority.publisherKeyId,
      grantId: 'publisher-command-grant',
      grantedAt: 1
    })
    const bindings: unknown[] = []

    await expect(
      handlers.handleCall(
        target(),
        strictCall(catalog, descriptor),
        {
          onPluginMCPResolved(boundDescriptor, publisherGrantId) {
            events.push('bind')
            bindings.push({ descriptor: boundDescriptor, publisherGrantId })
          }
        },
        { requireExpectedAuthority: true }
      )
    ).resolves.toMatchObject({
      ok: true,
      result: {
        pluginId: descriptor.pluginId,
        kind: 'command',
        contributionId: descriptor.contributionId,
        status: 'completed'
      }
    })
    expect(bindings).toEqual([
      {
        descriptor: expectedDescriptor(descriptor),
        publisherGrantId: resolvedGrant.grantId
      }
    ])
    expect(events).toEqual(['bind', 'run'])

    for (const unavailableGrant of [
      null,
      Object.freeze({ ...resolvedGrant, publisherKeyId: 'replacement-publisher-key' })
    ]) {
      let dispatches = 0
      let binds = 0
      const rejectingHandlers = createAutomationPluginMCPHandlers(
        async () => {
          throw new Error('Publisher command must not dispatch a core module tool')
        },
        {
          store: publisherStore,
          mcpOptions,
          runCommand: async () => {
            dispatches += 1
            return { status: 'completed', message: 'unexpected' }
          },
          runExporter: async () => ({ status: 'cancelled', message: 'unused' }),
          resolvePublisherAIGrant: () => unavailableGrant
        }
      )

      await expect(
        rejectingHandlers.handleCall(
          target(),
          strictCall(catalog, descriptor),
          {
            onPluginMCPResolved() {
              binds += 1
            }
          },
          { requireExpectedAuthority: true }
        )
      ).rejects.toThrow('grant authority changed')
      expect(binds).toBe(0)
      expect(dispatches).toBe(0)
    }
  })

  test('requires and compares the exact catalog authority on the cross-process call boundary', async () => {
    const store = createStore()
    await store.load()
    const map = store
      .installedModules()
      .find(({ plugin }) => plugin.package.manifest.plugin.id === MAP_PLUGIN_ID)
    if (!map) throw new Error('Expected installed Map module')
    let packageDigest = map.plugin.package.digest
    let pluginVersion = map.plugin.package.manifest.plugin.version
    let publisherKeyId = map.plugin.package.manifest.publisher.keyId
    const adapterId = map.contribution.adapterId
    const authorityStore: AppPluginMCPStore = {
      installedModules: () => [
        {
          plugin: {
            ...map.plugin,
            package: {
              ...map.plugin.package,
              digest: packageDigest,
              manifest: {
                ...map.plugin.package.manifest,
                plugin: { ...map.plugin.package.manifest.plugin, version: pluginVersion },
                publisher: { ...map.plugin.package.manifest.publisher, keyId: publisherKeyId }
              }
            }
          },
          contribution: { ...map.contribution, adapterId }
        }
      ],
      installedCommands: () => [],
      installedExporters: () => [],
      installedConnectors: () => []
    }
    const dispatches: unknown[] = []
    const handlers = createAutomationPluginMCPHandlers(
      async (_target, args) => {
        dispatches.push(args)
        return { ok: true, result: { created: true } }
      },
      {
        store: authorityStore,
        runCommand: async () => ({ status: 'cancelled', message: 'unused' }),
        runExporter: async () => ({ status: 'cancelled', message: 'unused' })
      }
    )
    const catalog = (await handlers.handleList()).result
    const descriptor = catalog.tools.find(({ pluginId }) => pluginId === MAP_PLUGIN_ID)
    if (!descriptor) throw new Error('Expected Map MCP descriptor')
    const strictOptions = { requireExpectedAuthority: true }

    await expect(
      handlers.handleCall(target(), strictCall(catalog, descriptor), undefined, strictOptions)
    ).resolves.toEqual({ ok: true, result: { created: true } })
    expect(dispatches).toHaveLength(1)

    await expect(
      handlers.handleCall(
        target(),
        { name: descriptor.name, pluginId: descriptor.pluginId, args: {} },
        undefined,
        strictOptions
      )
    ).rejects.toThrow('must include expectedCatalogRevision and expectedDescriptor')

    const staleRevision = strictCall(catalog, descriptor)
    staleRevision.expectedCatalogRevision = `${catalog.revision}-stale`
    await expect(
      handlers.handleCall(target(), staleRevision, undefined, strictOptions)
    ).rejects.toThrow('catalog authority changed')

    const authorityReplacements = [
      {
        packageDigest: `app-bundle-sha256:${'B'.repeat(43)}`
      },
      { pluginVersion: '9.0.0' },
      { publisherId: 'replacement-publisher' },
      { publisherKeyId: 'replacement-key-v2' },
      { adapterId: 'replacement.map-adapter' },
      {
        trustSource: 'publisher-signature' as const,
        packageDigest: 'C'.repeat(43)
      }
    ]
    for (const replacement of authorityReplacements) {
      const stale = strictCall(catalog, descriptor)
      stale.expectedDescriptor = {
        ...stale.expectedDescriptor,
        authority: { ...stale.expectedDescriptor.authority, ...replacement }
      }
      await expect(handlers.handleCall(target(), stale, undefined, strictOptions)).rejects.toThrow(
        'catalog authority changed'
      )
    }

    for (const replacement of [
      { title: 'Replacement Map Tool' },
      { kind: 'command' as const },
      { contributionId: 'replacement-map' }
    ]) {
      const stale = strictCall(catalog, descriptor)
      stale.expectedDescriptor = { ...stale.expectedDescriptor, ...replacement }
      await expect(handlers.handleCall(target(), stale, undefined, strictOptions)).rejects.toThrow(
        'catalog authority changed'
      )
    }
    expect(dispatches).toHaveLength(1)

    const staleCatalogCall = strictCall(catalog, descriptor)
    packageDigest = `app-bundle-sha256:${'D'.repeat(43)}`
    pluginVersion = '2.0.0'
    publisherKeyId = 'app-bundle-v2'
    const replacementCatalog = (await handlers.handleList()).result
    const replacementDescriptor = replacementCatalog.tools[0]
    if (!replacementDescriptor) throw new Error('Expected replacement Map MCP descriptor')
    expect(replacementDescriptor.name).toBe(descriptor.name)
    expect(replacementCatalog.revision).not.toBe(catalog.revision)
    await expect(
      handlers.handleCall(target(), staleCatalogCall, undefined, strictOptions)
    ).rejects.toThrow('catalog authority changed')
    await expect(
      handlers.handleCall(
        target(),
        strictCall(replacementCatalog, replacementDescriptor),
        undefined,
        strictOptions
      )
    ).resolves.toEqual({ ok: true, result: { created: true } })
    expect(dispatches).toHaveLength(2)
  })
})
