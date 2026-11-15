import { describe, expect, test } from 'bun:test'

import {
  DROPDOWN_MENU_PLUGIN_ID,
  MAP_PLUGIN_ID,
  MODAL_PLUGIN_ID,
  UPLOAD_BUTTON_PLUGIN_ID
} from '@open-pencil/core/plugins'

import { createBundledPluginCatalog } from '@/app/plugins/catalog'
import {
  APP_BACKEND_PROVIDER_MCP_COMMANDS,
  SUPABASE_BACKEND_PROVIDER_ADAPTER_ID,
  SUPABASE_BACKEND_PROVIDER_PACKAGE_DIGEST,
  SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
} from '@/app/plugins/host/backend-provider'
import {
  ACCESSIBILITY_AUDIT_PLUGIN_ID,
  AI_POPOUT_PLUGIN_ID,
  CLIPBOARD_TOOLKIT_PLUGIN_ID,
  COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
  DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
  DESIGN_SYSTEM_AUDIT_COMMAND,
  DESIGN_SYSTEM_AUDIT_PLUGIN_ID
} from '@/app/plugins/host/ids'
import {
  appPluginMCPToolName,
  listAppPluginMCPTools,
  PLUGIN_MCP_LIMITS,
  resolveAppPluginMCPTool,
  type AppPluginMCPStore
} from '@/app/plugins/mcp'
import type { InstalledAppPlugin } from '@/app/plugins/types'

import { createStore } from '#tests/helpers/plugins/mcp/fixture'

describe('app plugin MCP catalog', () => {
  test('exposes all bundled contributions after all bundled plugins are enabled', async () => {
    const catalog = createBundledPluginCatalog()

    const store = createStore()
    await store.load()
    for (const entry of catalog) {
      const pluginId = entry.manifest.plugin.id
      const installed = store
        .snapshot()
        .installed.some((plugin) => plugin.package.manifest.plugin.id === pluginId)
      if (!installed) await store.install(pluginId)
      await store.setEnabled(pluginId, true)
    }

    const tools = listAppPluginMCPTools(store).tools
    expect(new Set(tools.map(({ name }) => name)).size).toBe(tools.length)
    for (const kind of ['module', 'command', 'exporter'] as const) {
      expect(tools.some((tool) => tool.kind === kind)).toBe(true)
    }
    for (const tool of tools) {
      expect(resolveAppPluginMCPTool(store, tool.name, tool.pluginId).kind).toBe(tool.kind)
    }
    expect(tools.some((tool) => tool.pluginId === COMPILER_PREVIEW_POPOUT_PLUGIN_ID)).toBe(false)
    expect(tools.some((tool) => tool.pluginId === AI_POPOUT_PLUGIN_ID)).toBe(false)
  })

  test('projects only reviewed Backend Provider audit and plan commands into MCP', async () => {
    const store = createStore()
    await store.load()

    const enabled = listAppPluginMCPTools(store)
    const backendTools = enabled.tools.filter(
      ({ pluginId }) => pluginId === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
    )
    expect(backendTools).toHaveLength(2)
    expect(
      backendTools
        .map(({ contributionId }) => contributionId)
        .sort((left, right) => left.localeCompare(right))
    ).toEqual(
      Object.values(APP_BACKEND_PROVIDER_MCP_COMMANDS)
        .map(({ commandId }) => commandId)
        .sort((left, right) => left.localeCompare(right))
    )
    for (const tool of backendTools) {
      expect(tool).toMatchObject({
        kind: 'command',
        authority: {
          trustSource: 'app-bundle',
          packageDigest: SUPABASE_BACKEND_PROVIDER_PACKAGE_DIGEST,
          publisherId: 'open-pencil',
          publisherKeyId: 'app-bundle-v1'
        },
        inputSchema: {
          type: 'object',
          properties: {
            target: {
              type: 'string',
              enum: [
                'react',
                'vue',
                'expo',
                'flutter',
                'wechat-miniprogram',
                'taro',
                'uni-app',
                'mpx'
              ]
            },
            mode: {
              type: 'string',
              enum: ['preview', 'source-only-prototype', 'production']
            }
          },
          required: ['target', 'mode'],
          additionalProperties: false,
          minProperties: 2,
          maxProperties: 2
        },
        outputSchema: {
          type: 'object',
          properties: {
            pluginId: { type: 'string', enum: [SUPABASE_BACKEND_PROVIDER_PLUGIN_ID] },
            kind: { type: 'string', enum: ['command'] },
            contributionId: { type: 'string', enum: [tool.contributionId] },
            status: { type: 'string', enum: ['completed', 'cancelled'] },
            data: {
              type: 'object',
              additionalProperties: false,
              properties: {
                safety: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    credentialResolution: { type: 'string', enum: ['forbidden'] },
                    sideEffects: { type: 'string', enum: ['none'] },
                    applyAvailable: { type: 'boolean', enum: [false] }
                  }
                }
              }
            }
          },
          additionalProperties: false,
          maxProperties: 6
        }
      })
      expect(tool.outputSchema?.required).toContain('data')
      expect(tool.authority.adapterId).not.toBe(SUPABASE_BACKEND_PROVIDER_ADAPTER_ID)
      expect(tool.name).toMatch(/^plugin__[a-z0-9_]+__run_[a-z0-9_]+_[a-f0-9]{64}$/)
      const resolved = resolveAppPluginMCPTool(store, tool.name, tool.pluginId)
      expect(resolved.kind).toBe('command')
    }
    expect(
      backendTools.some((tool) =>
        /apply|deploy|migrat|credential|secret/i.test(tool.contributionId)
      )
    ).toBe(false)

    await store.setEnabled(SUPABASE_BACKEND_PROVIDER_PLUGIN_ID, false)
    const disabled = listAppPluginMCPTools(store)
    expect(
      disabled.tools.some(({ pluginId }) => pluginId === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID)
    ).toBe(false)
    expect(disabled.revision).not.toBe(enabled.revision)
    for (const tool of backendTools) {
      expect(() => resolveAppPluginMCPTool(store, tool.name, tool.pluginId)).toThrow(
        'Plugin MCP tool is unavailable'
      )
    }

    await store.setEnabled(SUPABASE_BACKEND_PROVIDER_PLUGIN_ID, true)
    expect(
      listAppPluginMCPTools(store)
        .tools.filter(({ pluginId }) => pluginId === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID)
        .map(({ name }) => name)
    ).toEqual(backendTools.map(({ name }) => name))
    await store.uninstall(SUPABASE_BACKEND_PROVIDER_PLUGIN_ID)
    expect(
      listAppPluginMCPTools(store).tools.some(
        ({ pluginId }) => pluginId === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
      )
    ).toBe(false)
  })

  test('permanently binds slug-colliding names to canonical plugin identity', () => {
    const firstName = appPluginMCPToolName('foo-bar', 'module', 'panel')
    const replacementName = appPluginMCPToolName('foo_bar', 'module', 'panel')

    expect(firstName).toMatch(/^plugin__foo_bar__add_panel_[a-f0-9]{64}$/)
    expect(replacementName).toMatch(/^plugin__foo_bar__add_panel_[a-f0-9]{64}$/)
    expect(replacementName).not.toBe(firstName)
    expect(appPluginMCPToolName('foo-bar', 'module', 'panel')).toBe(firstName)
    expect(firstName.length).toBeLessThanOrEqual(PLUGIN_MCP_LIMITS.maxToolNameLength)

    // Model two sequential catalogs rather than a simultaneous collision. The
    // old authority's stable name must never become an alias for the replacement.
    const firstCatalog = new Map([[firstName, 'foo-bar']])
    const replacementCatalog = new Map([[replacementName, 'foo_bar']])
    expect(firstCatalog.get(firstName)).toBe('foo-bar')
    expect(replacementCatalog.get(firstName)).toBeUndefined()
    expect(replacementCatalog.get(replacementName)).toBe('foo_bar')
  })

  test('lists only installed and enabled contributions and revokes cached names immediately', async () => {
    const store = createStore()
    await store.load()

    const enabled = listAppPluginMCPTools(store)
    for (const tool of enabled.tools) {
      const plugin = store
        .snapshot()
        .installed.find(({ package: entry }) => entry.manifest.plugin.id === tool.pluginId)
      expect(plugin?.enabled).toBe(true)
      expect(resolveAppPluginMCPTool(store, tool.name, tool.pluginId).kind).toBe(tool.kind)
    }
    const mapTool = enabled.tools.find(({ pluginId }) => pluginId === MAP_PLUGIN_ID)
    if (!mapTool) throw new Error('Expected Map MCP tool')
    const installedMap = store
      .installedModules()
      .find(({ plugin }) => plugin.package.manifest.plugin.id === MAP_PLUGIN_ID)
    if (!installedMap) throw new Error('Expected installed Map module')
    expect(mapTool).toMatchObject({
      pluginId: MAP_PLUGIN_ID,
      kind: 'module',
      contributionId: 'map',
      authority: {
        trustSource: installedMap.plugin.package.trustSource,
        packageDigest: installedMap.plugin.package.digest,
        pluginVersion: installedMap.plugin.package.manifest.plugin.version,
        publisherId: installedMap.plugin.package.manifest.publisher.id,
        publisherKeyId: installedMap.plugin.package.manifest.publisher.keyId,
        adapterId: installedMap.contribution.adapterId
      }
    })
    expect(mapTool.name).toMatch(/^plugin__[a-z0-9_]+__add_[a-z0-9_]+_[a-f0-9]{64}$/)
    expect(mapTool.name.length).toBeLessThanOrEqual(PLUGIN_MCP_LIMITS.maxToolNameLength)
    expect(mapTool.inputSchema).toMatchObject({
      type: 'object',
      properties: {
        config: { type: 'object', additionalProperties: true },
        x: { type: 'number', minimum: -100_000, maximum: 100_000 }
      },
      additionalProperties: false
    })
    const resolvedMap = resolveAppPluginMCPTool(store, mapTool.name, MAP_PLUGIN_ID)
    expect(resolvedMap.kind).toBe('module')
    expect(resolvedMap.descriptor.authority).toEqual(mapTool.authority)

    await store.setEnabled(MAP_PLUGIN_ID, false)
    const disabled = listAppPluginMCPTools(store)
    expect(disabled.tools.some(({ pluginId }) => pluginId === MAP_PLUGIN_ID)).toBe(false)
    expect(disabled.revision).not.toBe(enabled.revision)
    expect(() => resolveAppPluginMCPTool(store, mapTool.name, MAP_PLUGIN_ID)).toThrow(
      'Plugin MCP tool is unavailable'
    )

    await store.setEnabled(MAP_PLUGIN_ID, true)
    expect(listAppPluginMCPTools(store).revision).toBe(enabled.revision)
    await store.uninstall(MAP_PLUGIN_ID)
    expect(
      listAppPluginMCPTools(store).tools.some(({ pluginId }) => pluginId === MAP_PLUGIN_ID)
    ).toBe(false)
    expect(() => resolveAppPluginMCPTool(store, mapTool.name, MAP_PLUGIN_ID)).toThrow(
      'Plugin MCP tool is unavailable'
    )
  })

  test('does not activate an installed plugin until it is enabled', async () => {
    const store = createStore()
    await store.load()
    await store.install(CLIPBOARD_TOOLKIT_PLUGIN_ID)

    expect(
      listAppPluginMCPTools(store).tools.some(
        (tool) => tool.pluginId === CLIPBOARD_TOOLKIT_PLUGIN_ID
      )
    ).toBe(false)

    await store.setEnabled(CLIPBOARD_TOOLKIT_PLUGIN_ID, true)
    const commands = listAppPluginMCPTools(store).tools.filter(
      (tool) => tool.pluginId === CLIPBOARD_TOOLKIT_PLUGIN_ID
    )
    expect(commands).toHaveLength(4)
    expect(commands.every((tool) => tool.kind === 'command')).toBe(true)
  })

  test('fails closed for publisher tools and never exposes publisher modules or exporters', async () => {
    const store = createStore()
    await store.load()
    await store.install(ACCESSIBILITY_AUDIT_PLUGIN_ID)
    await store.setEnabled(ACCESSIBILITY_AUDIT_PLUGIN_ID, true)
    await store.install(DESIGN_TOKENS_EXPORTER_PLUGIN_ID)
    await store.setEnabled(DESIGN_TOKENS_EXPORTER_PLUGIN_ID, true)

    function signed(plugin: InstalledAppPlugin): InstalledAppPlugin {
      return {
        ...plugin,
        package: {
          ...plugin.package,
          trustSource: 'publisher-signature',
          digest: 'B'.repeat(43)
        }
      }
    }

    const map = store
      .installedModules()
      .find(({ plugin }) => plugin.package.manifest.plugin.id === MAP_PLUGIN_ID)
    const command = store
      .installedCommands()
      .find(({ plugin }) => plugin.package.manifest.plugin.id === ACCESSIBILITY_AUDIT_PLUGIN_ID)
    const exporter = store
      .installedExporters()
      .find(({ plugin }) => plugin.package.manifest.plugin.id === DESIGN_TOKENS_EXPORTER_PLUGIN_ID)
    if (!map || !command || !exporter) throw new Error('Expected publisher MCP fixtures')
    const fakeStore: AppPluginMCPStore = {
      installedModules: () => [{ ...map, plugin: signed(map.plugin) }],
      installedCommands: () => [{ ...command, plugin: signed(command.plugin) }],
      installedExporters: () => [{ ...exporter, plugin: signed(exporter.plugin) }],
      installedConnectors: () => []
    }

    expect(listAppPluginMCPTools(fakeStore).tools).toEqual([])
    const exposed = listAppPluginMCPTools(fakeStore, {
      publisherContributionExposure: () => true
    }).tools
    expect(exposed.map(({ kind }) => kind)).toEqual(['command'])
    expect(exposed[0]?.pluginId).toBe(ACCESSIBILITY_AUDIT_PLUGIN_ID)
  })

  test('exposes Modal to MCP only while its opt-in plugin is installed and enabled', async () => {
    const store = createStore()
    await store.load()
    expect(
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === MODAL_PLUGIN_ID)
    ).toBe(false)

    await store.install(MODAL_PLUGIN_ID)
    expect(
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === MODAL_PLUGIN_ID)
    ).toBe(false)

    await store.setEnabled(MODAL_PLUGIN_ID, true)
    const modal = listAppPluginMCPTools(store).tools.find(
      (tool) => tool.pluginId === MODAL_PLUGIN_ID
    )
    expect(modal).toMatchObject({ kind: 'module', contributionId: 'modal' })
    if (!modal) throw new Error('Expected Modal MCP descriptor')
    expect(resolveAppPluginMCPTool(store, modal.name, MODAL_PLUGIN_ID).kind).toBe('module')

    await store.setEnabled(MODAL_PLUGIN_ID, false)
    expect(
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === MODAL_PLUGIN_ID)
    ).toBe(false)
    expect(() => resolveAppPluginMCPTool(store, modal.name, MODAL_PLUGIN_ID)).toThrow(
      'Plugin MCP tool is unavailable'
    )

    await store.setEnabled(MODAL_PLUGIN_ID, true)
    await store.uninstall(MODAL_PLUGIN_ID)
    expect(
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === MODAL_PLUGIN_ID)
    ).toBe(false)
  })

  test('exposes Dropdown Menu to MCP only while its opt-in plugin is installed and enabled', async () => {
    const store = createStore()
    await store.load()
    expect(
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === DROPDOWN_MENU_PLUGIN_ID)
    ).toBe(false)

    await store.install(DROPDOWN_MENU_PLUGIN_ID)
    expect(
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === DROPDOWN_MENU_PLUGIN_ID)
    ).toBe(false)

    await store.setEnabled(DROPDOWN_MENU_PLUGIN_ID, true)
    const dropdownMenu = listAppPluginMCPTools(store).tools.find(
      (tool) => tool.pluginId === DROPDOWN_MENU_PLUGIN_ID
    )
    expect(dropdownMenu).toMatchObject({ kind: 'module', contributionId: 'dropdown-menu' })
    if (!dropdownMenu) throw new Error('Expected Dropdown Menu MCP descriptor')
    expect(resolveAppPluginMCPTool(store, dropdownMenu.name, DROPDOWN_MENU_PLUGIN_ID).kind).toBe(
      'module'
    )

    await store.setEnabled(DROPDOWN_MENU_PLUGIN_ID, false)
    expect(
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === DROPDOWN_MENU_PLUGIN_ID)
    ).toBe(false)
    expect(() =>
      resolveAppPluginMCPTool(store, dropdownMenu.name, DROPDOWN_MENU_PLUGIN_ID)
    ).toThrow('Plugin MCP tool is unavailable')

    await store.setEnabled(DROPDOWN_MENU_PLUGIN_ID, true)
    await store.uninstall(DROPDOWN_MENU_PLUGIN_ID)
    expect(
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === DROPDOWN_MENU_PLUGIN_ID)
    ).toBe(false)
  })

  test('exposes Upload Button only through the complete opt-in lifecycle', async () => {
    const store = createStore()
    await store.load()
    const hasUploadButton = () =>
      listAppPluginMCPTools(store).tools.some((tool) => tool.pluginId === UPLOAD_BUTTON_PLUGIN_ID)

    expect(hasUploadButton()).toBe(false)
    await store.install(UPLOAD_BUTTON_PLUGIN_ID)
    expect(hasUploadButton()).toBe(false)

    await store.setEnabled(UPLOAD_BUTTON_PLUGIN_ID, true)
    const uploadButton = listAppPluginMCPTools(store).tools.find(
      (tool) => tool.pluginId === UPLOAD_BUTTON_PLUGIN_ID
    )
    expect(uploadButton).toMatchObject({ kind: 'module', contributionId: 'upload-button' })
    if (!uploadButton) throw new Error('Expected Upload Button MCP descriptor')
    expect(resolveAppPluginMCPTool(store, uploadButton.name, UPLOAD_BUTTON_PLUGIN_ID).kind).toBe(
      'module'
    )

    await store.setEnabled(UPLOAD_BUTTON_PLUGIN_ID, false)
    expect(hasUploadButton()).toBe(false)
    expect(() =>
      resolveAppPluginMCPTool(store, uploadButton.name, UPLOAD_BUTTON_PLUGIN_ID)
    ).toThrow('Plugin MCP tool is unavailable')

    await store.setEnabled(UPLOAD_BUTTON_PLUGIN_ID, true)
    await store.uninstall(UPLOAD_BUTTON_PLUGIN_ID)
    expect(hasUploadButton()).toBe(false)
    expect(() =>
      resolveAppPluginMCPTool(store, uploadButton.name, UPLOAD_BUTTON_PLUGIN_ID)
    ).toThrow('Plugin MCP tool is unavailable')
  })

  test('dynamically exposes and revokes the static accessibility audit', async () => {
    const store = createStore()
    await store.load()
    await store.install(ACCESSIBILITY_AUDIT_PLUGIN_ID)
    expect(
      listAppPluginMCPTools(store).tools.some(
        (tool) => tool.pluginId === ACCESSIBILITY_AUDIT_PLUGIN_ID
      )
    ).toBe(false)

    await store.setEnabled(ACCESSIBILITY_AUDIT_PLUGIN_ID, true)
    const audit = listAppPluginMCPTools(store).tools.find(
      (tool) => tool.pluginId === ACCESSIBILITY_AUDIT_PLUGIN_ID
    )
    expect(audit).toMatchObject({
      kind: 'command',
      contributionId: 'run-static-accessibility-audit',
      inputSchema: { type: 'object', additionalProperties: false, maxProperties: 0 }
    })
    if (!audit) throw new Error('Expected accessibility MCP descriptor')
    expect(resolveAppPluginMCPTool(store, audit.name, ACCESSIBILITY_AUDIT_PLUGIN_ID).kind).toBe(
      'command'
    )

    await store.setEnabled(ACCESSIBILITY_AUDIT_PLUGIN_ID, false)
    expect(
      listAppPluginMCPTools(store).tools.some(
        (tool) => tool.pluginId === ACCESSIBILITY_AUDIT_PLUGIN_ID
      )
    ).toBe(false)
  })

  test('dynamically exposes and revokes the cooperative design-system audit', async () => {
    const store = createStore()
    await store.load()
    await store.install(DESIGN_SYSTEM_AUDIT_PLUGIN_ID)
    expect(
      listAppPluginMCPTools(store).tools.some(
        (tool) => tool.pluginId === DESIGN_SYSTEM_AUDIT_PLUGIN_ID
      )
    ).toBe(false)

    await store.setEnabled(DESIGN_SYSTEM_AUDIT_PLUGIN_ID, true)
    const audit = listAppPluginMCPTools(store).tools.find(
      (tool) => tool.pluginId === DESIGN_SYSTEM_AUDIT_PLUGIN_ID
    )
    expect(audit).toMatchObject({
      kind: 'command',
      contributionId: DESIGN_SYSTEM_AUDIT_COMMAND.commandId,
      inputSchema: { type: 'object', additionalProperties: false, maxProperties: 0 }
    })
    if (!audit) throw new Error('Expected design-system MCP descriptor')
    expect(resolveAppPluginMCPTool(store, audit.name, DESIGN_SYSTEM_AUDIT_PLUGIN_ID).kind).toBe(
      'command'
    )

    await store.setEnabled(DESIGN_SYSTEM_AUDIT_PLUGIN_ID, false)
    expect(
      listAppPluginMCPTools(store).tools.some(
        (tool) => tool.pluginId === DESIGN_SYSTEM_AUDIT_PLUGIN_ID
      )
    ).toBe(false)
  })
})
