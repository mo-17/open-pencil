import { describe, expect, test } from 'bun:test'

import {
  DROPDOWN_MENU_MODULE_DEFAULT_CONFIG,
  DROPDOWN_MENU_PLUGIN_ID,
  MAP_PLUGIN_ID,
  UPLOAD_BUTTON_MODULE_DEFAULT_CONFIG,
  UPLOAD_BUTTON_PLUGIN_ID
} from '@open-pencil/core/plugins'

import {
  createAutomationPluginMCPHandlers,
  type AutomationPluginMCPDependencies
} from '@/app/automation/bridge/plugin-mcp-handler'
import type { AutomationTarget } from '@/app/automation/bridge/target'
import {
  CLIPBOARD_TOOLKIT_PLUGIN_ID,
  DESIGN_TOKENS_EXPORTER_PLUGIN_ID
} from '@/app/plugins/host/ids'

import { createStore, target } from '#tests/helpers/automation/plugin/handler/fixture'

describe('automation plugin MCP handler', () => {
  test('checkpoints publisher trust before listing or dispatching plugin tools', async () => {
    const store = createStore()
    await store.load()
    let checkpointFailure: Error | null = null
    let dispatches = 0
    const handlers = createAutomationPluginMCPHandlers(
      async () => {
        dispatches += 1
        return { ok: true }
      },
      {
        store,
        async checkpointPublisherTrust() {
          if (checkpointFailure) throw checkpointFailure
        },
        runCommand: async () => ({ status: 'completed', message: 'command' }),
        runExporter: async () => ({ status: 'completed', message: 'export' })
      }
    )
    const listed = await handlers.handleList()
    const descriptor = listed.result.tools.find(({ pluginId }) => pluginId === MAP_PLUGIN_ID)
    if (!descriptor) throw new Error('Expected Map MCP descriptor')
    checkpointFailure = new Error('publisher state changed in another window')

    await expect(handlers.handleList()).rejects.toBe(checkpointFailure)
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: descriptor.pluginId,
        args: {}
      })
    ).rejects.toBe(checkpointFailure)
    expect(dispatches).toBe(0)
  })

  test('dispatches a module through the trusted core tool with fixed identity', async () => {
    const store = createStore()
    await store.load()
    const dispatches: unknown[] = []
    const handleAutomationTool = async (
      _target: AutomationTarget,
      args: unknown
    ): Promise<unknown> => {
      dispatches.push(args)
      return { ok: true, result: { created: true } }
    }
    const dependencies: AutomationPluginMCPDependencies = {
      store,
      runCommand: async () => ({ status: 'completed', message: 'command' }),
      runExporter: async () => ({ status: 'completed', message: 'export' })
    }
    const handlers = createAutomationPluginMCPHandlers(handleAutomationTool, dependencies)
    const descriptor = (await handlers.handleList()).result.tools.find(
      ({ pluginId }) => pluginId === MAP_PLUGIN_ID
    )
    if (!descriptor) throw new Error('Expected Map MCP descriptor')

    const response = await handlers.handleCall(target(), {
      name: descriptor.name,
      pluginId: MAP_PLUGIN_ID,
      args: {
        x: 24,
        y: 32,
        width: 480,
        name: 'MCP map',
        config: { center: [116.4074, 39.9042], zoom: 10 }
      }
    })
    expect(response).toEqual({ ok: true, result: { created: true } })
    expect(dispatches).toEqual([
      {
        name: 'create_module',
        args: {
          x: 24,
          y: 32,
          width: 480,
          name: 'MCP map',
          config: { center: [116.4074, 39.9042], zoom: 10 },
          plugin_id: MAP_PLUGIN_ID,
          module_type: descriptor.contributionId
        }
      }
    ])

    const approvedDispatches: Record<string, unknown>[] = []
    const approvedResponse = await handlers.handleCall(
      target(),
      {
        name: descriptor.name,
        pluginId: MAP_PLUGIN_ID,
        args: { x: 40, config: { zoom: 8 } }
      },
      undefined,
      {
        executeModule: async (args) => {
          approvedDispatches.push(args)
          return { ok: true, result: { approved: true } }
        }
      }
    )
    expect(approvedResponse).toEqual({ ok: true, result: { approved: true } })
    expect(approvedDispatches).toEqual([
      {
        x: 40,
        config: { zoom: 8 },
        plugin_id: MAP_PLUGIN_ID,
        module_type: descriptor.contributionId
      }
    ])
    expect(dispatches).toHaveLength(1)

    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: MAP_PLUGIN_ID,
        args: { plugin_id: 'attacker.plugin' }
      })
    ).rejects.toThrow('unsupported field')
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: 'attacker.plugin',
        args: {}
      })
    ).rejects.toThrow('does not belong')

    let getterCalled = false
    const accessorRequest: Record<string, unknown> = {
      pluginId: MAP_PLUGIN_ID,
      args: {}
    }
    Object.defineProperty(accessorRequest, 'name', {
      enumerable: true,
      get() {
        getterCalled = true
        return descriptor.name
      }
    })
    await expect(handlers.handleCall(target(), accessorRequest)).rejects.toThrow(
      'enumerable data field'
    )
    expect(getterCalled).toBe(false)
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: MAP_PLUGIN_ID,
        args: { config: JSON.parse('{"__proto__":{"polluted":true}}') }
      })
    ).rejects.toThrow('unsafe key')
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: MAP_PLUGIN_ID,
        args: { config: { payload: 'x'.repeat(70_000) } }
      })
    ).rejects.toThrow('byte limit')

    await store.setEnabled(MAP_PLUGIN_ID, false)
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: MAP_PLUGIN_ID,
        args: {}
      })
    ).rejects.toThrow('is unavailable')
    expect(dispatches).toHaveLength(1)
  })

  test('dispatches Dropdown Menu only through its live installed-and-enabled MCP authority', async () => {
    const store = createStore()
    await store.load()
    const dispatches: unknown[] = []
    const handlers = createAutomationPluginMCPHandlers(
      async (_target, args) => {
        dispatches.push(args)
        return { ok: true, result: { created: true } }
      },
      {
        store,
        runCommand: async () => ({ status: 'completed', message: 'unused' }),
        runExporter: async () => ({ status: 'completed', message: 'unused' })
      }
    )

    expect(
      (await handlers.handleList()).result.tools.some(
        (tool) => tool.pluginId === DROPDOWN_MENU_PLUGIN_ID
      )
    ).toBe(false)
    await store.install(DROPDOWN_MENU_PLUGIN_ID)
    expect(
      (await handlers.handleList()).result.tools.some(
        (tool) => tool.pluginId === DROPDOWN_MENU_PLUGIN_ID
      )
    ).toBe(false)

    await store.setEnabled(DROPDOWN_MENU_PLUGIN_ID, true)
    const descriptor = (await handlers.handleList()).result.tools.find(
      (tool) => tool.pluginId === DROPDOWN_MENU_PLUGIN_ID
    )
    if (!descriptor) throw new Error('Expected Dropdown Menu MCP descriptor')
    const config = {
      ...structuredClone(DROPDOWN_MENU_MODULE_DEFAULT_CONFIG),
      triggerLabel: 'Open account menu'
    }
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: DROPDOWN_MENU_PLUGIN_ID,
        args: { x: 48, y: 64, name: 'Account menu', config }
      })
    ).resolves.toEqual({ ok: true, result: { created: true } })
    expect(dispatches).toEqual([
      {
        name: 'create_module',
        args: {
          x: 48,
          y: 64,
          name: 'Account menu',
          config,
          plugin_id: DROPDOWN_MENU_PLUGIN_ID,
          module_type: descriptor.contributionId
        }
      }
    ])

    await store.setEnabled(DROPDOWN_MENU_PLUGIN_ID, false)
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: DROPDOWN_MENU_PLUGIN_ID,
        args: { config }
      })
    ).rejects.toThrow('is unavailable')
    expect(dispatches).toHaveLength(1)
  })

  test('dispatches only declarative Upload Button config and revokes stale authority', async () => {
    const store = createStore()
    await store.load()
    const dispatches: unknown[] = []
    const handlers = createAutomationPluginMCPHandlers(
      async (_target, args) => {
        dispatches.push(args)
        return { ok: true, result: { created: true } }
      },
      {
        store,
        runCommand: async () => ({ status: 'completed', message: 'unused' }),
        runExporter: async () => ({ status: 'completed', message: 'unused' })
      }
    )

    expect(
      (await handlers.handleList()).result.tools.some(
        (tool) => tool.pluginId === UPLOAD_BUTTON_PLUGIN_ID
      )
    ).toBe(false)
    await store.install(UPLOAD_BUTTON_PLUGIN_ID)
    expect(
      (await handlers.handleList()).result.tools.some(
        (tool) => tool.pluginId === UPLOAD_BUTTON_PLUGIN_ID
      )
    ).toBe(false)
    await store.setEnabled(UPLOAD_BUTTON_PLUGIN_ID, true)
    const descriptor = (await handlers.handleList()).result.tools.find(
      (tool) => tool.pluginId === UPLOAD_BUTTON_PLUGIN_ID
    )
    if (!descriptor) throw new Error('Expected Upload Button MCP descriptor')

    const config = {
      ...structuredClone(UPLOAD_BUTTON_MODULE_DEFAULT_CONFIG),
      triggerLabel: 'Choose local images',
      accept: ['image/*'],
      multiple: true,
      maxFiles: 3
    }
    const response = await handlers.handleCall(target(), {
      name: descriptor.name,
      pluginId: UPLOAD_BUTTON_PLUGIN_ID,
      args: { x: 48, y: 64, name: 'Local image picker', config }
    })
    expect(response).toEqual({ ok: true, result: { created: true } })
    expect(dispatches).toEqual([
      {
        name: 'create_module',
        args: {
          x: 48,
          y: 64,
          name: 'Local image picker',
          config,
          plugin_id: UPLOAD_BUTTON_PLUGIN_ID,
          module_type: descriptor.contributionId
        }
      }
    ])
    expect(JSON.stringify(dispatches)).not.toContain('fileNames')
    expect(JSON.stringify(dispatches)).not.toContain('fileBytes')
    expect(JSON.stringify(response)).not.toContain('fileNames')
    expect(JSON.stringify(response)).not.toContain('fileBytes')

    for (const forbidden of [
      { fileNames: ['private.png'] },
      { fileBytes: 'cHJpdmF0ZQ==' },
      { selectedFiles: [{ name: 'private.png' }] }
    ]) {
      await expect(
        handlers.handleCall(target(), {
          name: descriptor.name,
          pluginId: UPLOAD_BUTTON_PLUGIN_ID,
          args: { config: { ...config, ...forbidden } }
        })
      ).rejects.toThrow('must contain exactly')
    }
    expect(dispatches).toHaveLength(1)

    await store.setEnabled(UPLOAD_BUTTON_PLUGIN_ID, false)
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: UPLOAD_BUTTON_PLUGIN_ID,
        args: { config }
      })
    ).rejects.toThrow('is unavailable')

    await store.setEnabled(UPLOAD_BUTTON_PLUGIN_ID, true)
    await store.uninstall(UPLOAD_BUTTON_PLUGIN_ID)
    await expect(
      handlers.handleCall(target(), {
        name: descriptor.name,
        pluginId: UPLOAD_BUTTON_PLUGIN_ID,
        args: { config }
      })
    ).rejects.toThrow('is unavailable')
    expect(dispatches).toHaveLength(1)
  })

  test('routes command and exporter tools only through trusted host executors', async () => {
    const store = createStore()
    await store.load()
    await store.install(CLIPBOARD_TOOLKIT_PLUGIN_ID)
    await store.setEnabled(CLIPBOARD_TOOLKIT_PLUGIN_ID, true)
    await store.install(DESIGN_TOKENS_EXPORTER_PLUGIN_ID)
    await store.setEnabled(DESIGN_TOKENS_EXPORTER_PLUGIN_ID, true)
    const executions: string[] = []
    const controller = new AbortController()
    let commandSignal: AbortSignal | undefined
    let exporterSignal: AbortSignal | undefined
    const dependencies: AutomationPluginMCPDependencies = {
      store,
      runCommand: async (_editor, plugin, contribution, _args, signal) => {
        commandSignal = signal
        executions.push(`command:${plugin.package.manifest.plugin.id}:${contribution.commandId}`)
        return { status: 'completed', message: 'Copied' }
      },
      runExporter: async (_editor, plugin, contribution, signal) => {
        exporterSignal = signal
        executions.push(`exporter:${plugin.package.manifest.plugin.id}:${contribution.exporterId}`)
        return { status: 'cancelled', message: 'Export cancelled' }
      }
    }
    const handlers = createAutomationPluginMCPHandlers(async () => {
      throw new Error('Host contribution must not dispatch a core module tool')
    }, dependencies)
    const tools = (await handlers.handleList()).result.tools
    const command = tools.find((tool) => tool.pluginId === CLIPBOARD_TOOLKIT_PLUGIN_ID)
    const exporter = tools.find((tool) => tool.pluginId === DESIGN_TOKENS_EXPORTER_PLUGIN_ID)
    if (!command || !exporter) throw new Error('Expected command and exporter descriptors')

    await expect(
      handlers.handleCall(target(), {
        name: command.name,
        pluginId: command.pluginId,
        args: { arbitrary: true }
      })
    ).rejects.toThrow('unsupported field')
    expect(executions).toEqual([])

    expect(
      await handlers.handleCall(
        target(),
        {
          name: command.name,
          pluginId: command.pluginId,
          args: {}
        },
        { signal: controller.signal }
      )
    ).toMatchObject({
      ok: true,
      result: {
        pluginId: command.pluginId,
        kind: 'command',
        contributionId: command.contributionId,
        status: 'completed'
      }
    })
    expect(
      await handlers.handleCall(
        target(),
        {
          name: exporter.name,
          pluginId: exporter.pluginId,
          args: {}
        },
        { signal: controller.signal }
      )
    ).toMatchObject({
      ok: true,
      result: {
        pluginId: exporter.pluginId,
        kind: 'exporter',
        contributionId: exporter.contributionId,
        status: 'cancelled'
      }
    })
    expect(executions).toEqual([
      `command:${command.pluginId}:${command.contributionId}`,
      `exporter:${exporter.pluginId}:${exporter.contributionId}`
    ])
    expect(commandSignal).toBe(controller.signal)
    expect(exporterSignal).toBe(controller.signal)

    await store.setEnabled(CLIPBOARD_TOOLKIT_PLUGIN_ID, false)
    await expect(
      handlers.handleCall(target(), {
        name: command.name,
        pluginId: command.pluginId,
        args: {}
      })
    ).rejects.toThrow('is unavailable')
  })
})
