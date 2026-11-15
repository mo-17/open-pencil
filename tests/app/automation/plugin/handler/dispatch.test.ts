import { describe, expect, test } from 'bun:test'

import {
  createAutomationPluginMCPHandlers,
  type AutomationPluginMCPDependencies
} from '@/app/automation/bridge/plugin/mcp/handler'
import {
  AIRTABLE_LIST_RECORDS_OPERATION_ID,
  AIRTABLE_RECORDS_PLUGIN_ID
} from '@/app/plugins/connectors/airtable-records'
import { ACCESSIBILITY_AUDIT_PLUGIN_ID, VUE_EXPORTER_PLUGIN_ID } from '@/app/plugins/host/ids'

import { createStore, target } from '#tests/helpers/automation/plugin/handler/fixture'

describe('automation plugin MCP contributor dispatch', () => {
  test('dispatches the enabled Vue exporter through MCP and revokes its cached tool name', async () => {
    const store = createStore()
    await store.load()
    await store.install(VUE_EXPORTER_PLUGIN_ID)
    const calls: string[] = []
    const dependencies: AutomationPluginMCPDependencies = {
      store,
      runCommand: async () => ({ status: 'completed', message: 'command' }),
      runExporter: async (_editor, plugin, contribution, signal, args) => {
        calls.push(
          `${plugin.package.manifest.plugin.id}:${contribution.exporterId}:${signal?.aborted === false}:${JSON.stringify(args)}`
        )
        return { status: 'completed', message: 'Vue project exported' }
      }
    }
    const handlers = createAutomationPluginMCPHandlers(async () => {
      throw new Error('Vue export must not dispatch a core module tool')
    }, dependencies)

    expect(
      (await handlers.handleList()).result.tools.some(
        ({ pluginId }) => pluginId === VUE_EXPORTER_PLUGIN_ID
      )
    ).toBe(false)
    await store.setEnabled(VUE_EXPORTER_PLUGIN_ID, true)
    const descriptor = (await handlers.handleList()).result.tools.find(
      ({ pluginId }) => pluginId === VUE_EXPORTER_PLUGIN_ID
    )
    if (!descriptor) throw new Error('Expected enabled Vue exporter MCP descriptor')
    const controller = new AbortController()

    await expect(
      handlers.handleCall(
        target(),
        { name: descriptor.name, pluginId: VUE_EXPORTER_PLUGIN_ID, args: {} },
        { signal: controller.signal }
      )
    ).resolves.toMatchObject({
      ok: true,
      result: {
        pluginId: VUE_EXPORTER_PLUGIN_ID,
        kind: 'exporter',
        contributionId: 'vue-source',
        status: 'completed'
      }
    })
    expect(calls).toEqual([`${VUE_EXPORTER_PLUGIN_ID}:vue-source:true:{}`])

    await store.setEnabled(VUE_EXPORTER_PLUGIN_ID, false)
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: VUE_EXPORTER_PLUGIN_ID,
        args: {}
      })
    ).rejects.toThrow('is unavailable')
    expect(calls).toHaveLength(1)
  })

  test('revalidates v2 arguments, forwards the normalized object, and observes live disable', async () => {
    const store = createStore()
    await store.load()
    await store.install(ACCESSIBILITY_AUDIT_PLUGIN_ID)
    await store.setEnabled(ACCESSIBILITY_AUDIT_PLUGIN_ID, true)
    const received: unknown[] = []
    const dependencies: AutomationPluginMCPDependencies = {
      store,
      runCommand: async (_editor, _plugin, _contribution, args) => {
        received.push(args)
        return { status: 'completed', message: 'audit complete' }
      },
      runExporter: async () => ({ status: 'cancelled', message: 'unused' })
    }
    const handlers = createAutomationPluginMCPHandlers(async () => {
      throw new Error('Command must not dispatch a core module tool')
    }, dependencies)
    const descriptor = (await handlers.handleList()).result.tools.find(
      (tool) => tool.pluginId === ACCESSIBILITY_AUDIT_PLUGIN_ID
    )
    if (!descriptor) throw new Error('Expected accessibility MCP descriptor')

    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: descriptor.pluginId,
        args: {}
      })
    ).resolves.toMatchObject({
      ok: true,
      result: { kind: 'command', status: 'completed' }
    })
    expect(received).toEqual([{}])
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: descriptor.pluginId,
        args: { elevated: true }
      })
    ).rejects.toThrow('not supported')
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: descriptor.pluginId,
        args: null
      })
    ).rejects.toThrow('must be an object')
    expect(received).toHaveLength(1)

    await store.setEnabled(ACCESSIBILITY_AUDIT_PLUGIN_ID, false)
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: descriptor.pluginId,
        args: {}
      })
    ).rejects.toThrow('is unavailable')
    expect(received).toHaveLength(1)
  })

  test('routes an authorized connector query through the broker dependency and revokes live', async () => {
    const store = createStore()
    await store.load()
    await store.install(AIRTABLE_RECORDS_PLUGIN_ID)
    await store.setEnabled(AIRTABLE_RECORDS_PLUGIN_ID, true)
    let authorized = true
    let credentialReady = true
    let credentialReadinessRefreshes = 0
    const received: unknown[] = []
    const controller = new AbortController()
    const dependencies: AutomationPluginMCPDependencies = {
      store,
      mcpOptions: { connectorExposure: () => authorized && credentialReady },
      connectorRefreshEligibility: () => authorized,
      runCommand: async () => ({ status: 'cancelled', message: 'unused' }),
      runExporter: async () => ({ status: 'cancelled', message: 'unused' }),
      refreshConnectorCredentialReadiness: async () => {
        credentialReadinessRefreshes += 1
        credentialReady = true
      },
      runConnector: async (connector, operation, args, signal) => {
        received.push({ connectorId: connector.contribution.connectorId, operation, args, signal })
        return {
          data: { records: [], hasMore: false },
          httpStatus: 200,
          requestBytes: 0,
          responseBytes: 32
        }
      }
    }
    const handlers = createAutomationPluginMCPHandlers(async () => {
      throw new Error('Connector query must not dispatch a core module tool')
    }, dependencies)
    const descriptor = (await handlers.handleList()).result.tools.find(
      (tool) => tool.pluginId === AIRTABLE_RECORDS_PLUGIN_ID
    )
    if (!descriptor) throw new Error('Expected Airtable connector MCP descriptor')
    expect(credentialReadinessRefreshes).toBe(1)

    await expect(
      handlers.handleCall(
        target(),
        {
          name: descriptor.name,
          pluginId: descriptor.pluginId,
          args: { baseId: 'app1234', tableId: 'tbl5678', pageSize: 25 }
        },
        { signal: controller.signal }
      )
    ).resolves.toMatchObject({
      ok: true,
      result: {
        pluginId: AIRTABLE_RECORDS_PLUGIN_ID,
        kind: 'connector',
        httpStatus: 200,
        data: { records: [], hasMore: false }
      }
    })
    expect(received).toHaveLength(1)
    expect(credentialReadinessRefreshes).toBe(2)
    expect(received[0]).toMatchObject({
      operation: { operationId: AIRTABLE_LIST_RECORDS_OPERATION_ID },
      args: { baseId: 'app1234', tableId: 'tbl5678', pageSize: 25 },
      signal: controller.signal
    })

    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: descriptor.pluginId,
        args: { baseId: 'app1234', tableId: 'tbl5678', secret: 'forbidden' }
      })
    ).rejects.toThrow('not supported')
    expect(received).toHaveLength(1)
    expect(credentialReadinessRefreshes).toBe(3)

    credentialReady = false
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: descriptor.pluginId,
        args: { baseId: 'app1234', tableId: 'tbl5678', pageSize: 10 }
      })
    ).resolves.toMatchObject({
      ok: true,
      result: { pluginId: AIRTABLE_RECORDS_PLUGIN_ID, kind: 'connector', httpStatus: 200 }
    })
    expect(received).toHaveLength(2)
    expect(credentialReadinessRefreshes).toBe(4)

    authorized = false
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: descriptor.pluginId,
        args: { baseId: 'app1234', tableId: 'tbl5678' }
      })
    ).rejects.toThrow('is unavailable')
    expect(received).toHaveLength(2)
    expect(credentialReadinessRefreshes).toBe(4)
  })
})
