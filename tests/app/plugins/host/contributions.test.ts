import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/active-store'
import {
  GOOGLE_DRIVE_STORAGE_ADAPTER_ID,
  GOOGLE_DRIVE_STORAGE_PLUGIN_ID,
  GOOGLE_DRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/google-drive/config'
import {
  inspectPluginCommandCompatibility,
  inspectPluginExporterCompatibility,
  inspectPluginExporterMCPExposure,
  inspectPluginHostContributionsCompatibility,
  inspectPluginStorageProviderCompatibility,
  resolveTrustedPluginExporterExecutor,
  runInstalledPluginCommand,
  supportsPluginExporterCancellation,
  type AppPluginHostExecutors
} from '@/app/plugins'
import { inspectPluginCommandMCPExposure } from '@/app/plugins/host'
import { exportCurrentDocumentAsExpoReactNativeSource } from '@/app/plugins/host/expo-react-native-exporter'
import { exportCurrentDocumentAsFlutterSource } from '@/app/plugins/host/flutter-exporter'
import {
  AI_POPOUT_COMMAND,
  AI_POPOUT_PLUGIN_ID,
  CAPACITOR_EXPORTER,
  CAPACITOR_EXPORTER_PLUGIN_ID,
  CLIPBOARD_TOOLKIT_PLUGIN_ID,
  COMPILER_PREVIEW_POPOUT_COMMAND,
  COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
  ACCESSIBILITY_AUDIT_PLUGIN_ID,
  DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
  DESIGN_SYSTEM_AUDIT_COMMAND,
  DESIGN_SYSTEM_AUDIT_PLUGIN_ID,
  ELECTRON_EXPORTER,
  ELECTRON_EXPORTER_PLUGIN_ID,
  EXPO_REACT_NATIVE_EXPORTER,
  EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID,
  FLUTTER_EXPORTER,
  FLUTTER_EXPORTER_PLUGIN_ID,
  GOOGLE_DRIVE_STORAGE_CAPABILITIES,
  GOOGLE_DRIVE_STORAGE_CONFIG_VERSION,
  MPX_EXPORTER,
  MPX_EXPORTER_PLUGIN_ID,
  NEXTJS_EXPORTER,
  NEXTJS_EXPORTER_PLUGIN_ID,
  TARO_EXPORTER,
  TARO_EXPORTER_PLUGIN_ID,
  TAURI_REACT_EXPORTER,
  TAURI_REACT_EXPORTER_PLUGIN_ID,
  UNI_APP_EXPORTER,
  UNI_APP_EXPORTER_PLUGIN_ID,
  VUE_EXPORTER,
  VUE_EXPORTER_PLUGIN_ID,
  WECHAT_MINIPROGRAM_EXPORTER,
  WECHAT_MINIPROGRAM_EXPORTER_PLUGIN_ID
} from '@/app/plugins/host/ids'
import { exportCurrentDocumentAsTauriReactSource } from '@/app/plugins/host/tauri-react-exporter'

import {
  commandContribution,
  designSystemContribution,
  bundledManifestV2,
  compilerPreviewPopoutContribution,
  EDITOR,
  installedPlugin,
  aiPopoutContribution,
  googleDriveStorageContribution,
  exporterContribution,
  expoExporterContribution,
  flutterExporterContribution,
  bundledV1ExporterContribution,
  designTokensContribution
} from '#tests/helpers/plugins/host/contributions/fixture'

describe('app plugin host contribution trust', () => {
  test('registers each bundled exporter adapter with its exact host executor', () => {
    expect(resolveTrustedPluginExporterExecutor(TAURI_REACT_EXPORTER.adapterId)).toBe(
      exportCurrentDocumentAsTauriReactSource
    )
    expect(resolveTrustedPluginExporterExecutor(EXPO_REACT_NATIVE_EXPORTER.adapterId)).toBe(
      exportCurrentDocumentAsExpoReactNativeSource
    )
    expect(resolveTrustedPluginExporterExecutor(FLUTTER_EXPORTER.adapterId)).toBe(
      exportCurrentDocumentAsFlutterSource
    )
    expect(resolveTrustedPluginExporterExecutor(NEXTJS_EXPORTER.adapterId)).toBeFunction()
    expect(resolveTrustedPluginExporterExecutor(CAPACITOR_EXPORTER.adapterId)).toBeFunction()
    expect(resolveTrustedPluginExporterExecutor(ELECTRON_EXPORTER.adapterId)).toBeFunction()
    expect(resolveTrustedPluginExporterExecutor(VUE_EXPORTER.adapterId)).toBeFunction()
    expect(
      resolveTrustedPluginExporterExecutor(WECHAT_MINIPROGRAM_EXPORTER.adapterId)
    ).toBeFunction()
    expect(resolveTrustedPluginExporterExecutor(TARO_EXPORTER.adapterId)).toBeFunction()
    expect(resolveTrustedPluginExporterExecutor(UNI_APP_EXPORTER.adapterId)).toBeFunction()
    expect(resolveTrustedPluginExporterExecutor(MPX_EXPORTER.adapterId)).toBeFunction()
    expect(resolveTrustedPluginExporterExecutor('publisher.unreviewed-exporter')).toBeUndefined()
  })

  test('binds command adapters to the exact plugin and contribution identities', () => {
    const contribution = commandContribution()

    expect(inspectPluginCommandCompatibility(CLIPBOARD_TOOLKIT_PLUGIN_ID, contribution)).toEqual({
      ok: true,
      status: 'compatible'
    })
    expect(inspectPluginCommandCompatibility('publisher.other', contribution)).toMatchObject({
      ok: false,
      status: 'plugin-identity-mismatch'
    })
    expect(
      inspectPluginCommandCompatibility(CLIPBOARD_TOOLKIT_PLUGIN_ID, {
        ...contribution,
        commandId: 'copy-something-else'
      })
    ).toMatchObject({ ok: false, status: 'contribution-identity-mismatch' })
    expect(
      inspectPluginCommandCompatibility(CLIPBOARD_TOOLKIT_PLUGIN_ID, {
        ...contribution,
        adapterId: 'publisher.unreviewed-command'
      })
    ).toMatchObject({ ok: false, status: 'untrusted-adapter' })

    expect(
      inspectPluginCommandCompatibility(DESIGN_SYSTEM_AUDIT_PLUGIN_ID, designSystemContribution())
    ).toEqual({ ok: true, status: 'compatible' })
    expect(
      inspectPluginCommandCompatibility(ACCESSIBILITY_AUDIT_PLUGIN_ID, designSystemContribution())
    ).toMatchObject({ ok: false, status: 'plugin-identity-mismatch' })
  })

  test('keeps compiler preview popout host-owned, zero-argument, and unavailable to MCP', async () => {
    const manifest = bundledManifestV2(COMPILER_PREVIEW_POPOUT_PLUGIN_ID)
    const contribution = compilerPreviewPopoutContribution()
    const calls: unknown[] = []
    const host: AppPluginHostExecutors = {
      async clipboard() {
        throw new Error('Clipboard fallback must not run for a v2 command')
      },
      resolveCommand(adapterId) {
        expect(adapterId).toBe(COMPILER_PREVIEW_POPOUT_COMMAND.adapterId)
        return (_editor, args) => {
          calls.push(structuredClone(args))
          return {
            status: 'completed',
            message: 'Opened the active compiler preview in a separate window.'
          }
        }
      },
      resolveExporter() {
        return undefined
      }
    }

    expect(
      inspectPluginCommandCompatibility(COMPILER_PREVIEW_POPOUT_PLUGIN_ID, contribution)
    ).toEqual({ ok: true, status: 'compatible' })
    expect(inspectPluginCommandCompatibility('publisher.other', contribution)).toMatchObject({
      ok: false,
      status: 'plugin-identity-mismatch'
    })
    expect(
      inspectPluginCommandCompatibility(COMPILER_PREVIEW_POPOUT_PLUGIN_ID, {
        ...contribution,
        permissions: ['document.read']
      })
    ).toMatchObject({ ok: false, status: 'permissions-mismatch' })
    expect(
      inspectPluginCommandMCPExposure(COMPILER_PREVIEW_POPOUT_PLUGIN_ID, contribution)
    ).toMatchObject({ ok: false, status: 'mcp-exposure-disabled' })

    await expect(
      runInstalledPluginCommand(EDITOR, installedPlugin(manifest, true), contribution, host)
    ).resolves.toMatchObject({ status: 'completed' })
    expect(calls).toEqual([{}])

    await expect(
      runInstalledPluginCommand(EDITOR, installedPlugin(manifest, true), contribution, host, {
        url: 'https://attacker.example',
        label: 'forged',
        windowOptions: {}
      })
    ).rejects.toThrow('2-byte contract limit')
    expect(calls).toEqual([{}])
  })

  test('keeps AI popout host-owned, zero-argument, and unavailable to MCP', async () => {
    const manifest = bundledManifestV2(AI_POPOUT_PLUGIN_ID)
    const contribution = aiPopoutContribution()
    const calls: unknown[] = []
    const host: AppPluginHostExecutors = {
      async clipboard() {
        throw new Error('Clipboard fallback must not run for a v2 command')
      },
      resolveCommand(adapterId) {
        expect(adapterId).toBe(AI_POPOUT_COMMAND.adapterId)
        return (_editor, args) => {
          calls.push(structuredClone(args))
          return {
            status: 'completed',
            message: 'Opened the active AI chat in a separate window.'
          }
        }
      },
      resolveExporter() {
        return undefined
      }
    }

    expect(inspectPluginCommandCompatibility(AI_POPOUT_PLUGIN_ID, contribution)).toEqual({
      ok: true,
      status: 'compatible'
    })
    expect(inspectPluginCommandCompatibility('publisher.other', contribution)).toMatchObject({
      ok: false,
      status: 'plugin-identity-mismatch'
    })
    expect(
      inspectPluginCommandCompatibility(AI_POPOUT_PLUGIN_ID, {
        ...contribution,
        permissions: ['document.read']
      })
    ).toMatchObject({ ok: false, status: 'permissions-mismatch' })
    expect(inspectPluginCommandMCPExposure(AI_POPOUT_PLUGIN_ID, contribution)).toMatchObject({
      ok: false,
      status: 'mcp-exposure-disabled'
    })

    await expect(
      runInstalledPluginCommand(EDITOR, installedPlugin(manifest, true), contribution, host)
    ).resolves.toMatchObject({ status: 'completed' })
    expect(calls).toEqual([{}])

    await expect(
      runInstalledPluginCommand(EDITOR, installedPlugin(manifest, true), contribution, host, {
        prompt: 'forged',
        transcript: []
      })
    ).rejects.toThrow('2-byte contract limit')
    expect(calls).toEqual([{}])
  })

  test('binds storage providers to the exact host-owned adapter contract', () => {
    const contribution = googleDriveStorageContribution()

    expect(
      inspectPluginStorageProviderCompatibility(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, contribution)
    ).toEqual({ ok: true, status: 'compatible' })
    expect(
      inspectPluginStorageProviderCompatibility('publisher.other', contribution)
    ).toMatchObject({ ok: false, status: 'plugin-identity-mismatch' })
    expect(
      inspectPluginStorageProviderCompatibility(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, {
        ...contribution,
        providerId: 'different-provider'
      })
    ).toMatchObject({ ok: false, status: 'contribution-identity-mismatch' })
    expect(
      inspectPluginStorageProviderCompatibility(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, {
        ...contribution,
        adapterId: 'publisher.unreviewed-storage'
      })
    ).toMatchObject({ ok: false, status: 'untrusted-adapter' })
    expect(
      inspectPluginStorageProviderCompatibility(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, {
        ...contribution,
        configVersion: GOOGLE_DRIVE_STORAGE_CONFIG_VERSION + 1
      })
    ).toMatchObject({ ok: false, status: 'config-version-mismatch' })
    expect(
      inspectPluginStorageProviderCompatibility(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, {
        ...contribution,
        capabilities: GOOGLE_DRIVE_STORAGE_CAPABILITIES.slice(0, -1)
      })
    ).toMatchObject({ ok: false, status: 'capabilities-mismatch' })

    expect(
      inspectPluginHostContributionsCompatibility(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, {
        storageProviders: [
          {
            ...contribution,
            adapterId: GOOGLE_DRIVE_STORAGE_ADAPTER_ID,
            providerId: GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
            capabilities: GOOGLE_DRIVE_STORAGE_CAPABILITIES.slice(1)
          }
        ]
      })
    ).toEqual([
      expect.objectContaining({
        kind: 'storage-provider',
        contributionId: GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
        status: 'capabilities-mismatch'
      })
    ])
  })

  test('runs and cooperatively cancels the reviewed design-system audit executor', async () => {
    const manifest = bundledManifestV2(DESIGN_SYSTEM_AUDIT_PLUGIN_ID)
    const contribution = designSystemContribution()
    const editor = { graph: new SceneGraph() } as EditorStore

    await expect(
      runInstalledPluginCommand(editor, installedPlugin(manifest, true), contribution)
    ).resolves.toMatchObject({
      status: 'completed',
      data: {
        kind: 'static-design-system-audit',
        pluginId: DESIGN_SYSTEM_AUDIT_PLUGIN_ID,
        commandId: DESIGN_SYSTEM_AUDIT_COMMAND.commandId
      }
    })

    const controller = new AbortController()
    controller.abort()
    await expect(
      runInstalledPluginCommand(
        editor,
        installedPlugin(manifest, true),
        contribution,
        undefined,
        {},
        controller.signal
      )
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  test('binds exporter adapters to the exact plugin, contribution, and file extension', () => {
    const contribution = exporterContribution()
    const expoContribution = expoExporterContribution()
    const flutterContribution = flutterExporterContribution()

    expect(
      inspectPluginExporterCompatibility(TAURI_REACT_EXPORTER_PLUGIN_ID, contribution)
    ).toEqual({ ok: true, status: 'compatible' })
    expect(inspectPluginExporterCompatibility('publisher.other', contribution)).toMatchObject({
      ok: false,
      status: 'plugin-identity-mismatch'
    })
    expect(
      inspectPluginExporterCompatibility(TAURI_REACT_EXPORTER_PLUGIN_ID, {
        ...contribution,
        exporterId: 'different-exporter'
      })
    ).toMatchObject({ ok: false, status: 'contribution-identity-mismatch' })
    expect(
      inspectPluginExporterCompatibility(TAURI_REACT_EXPORTER_PLUGIN_ID, {
        ...contribution,
        adapterId: 'publisher.unreviewed-exporter'
      })
    ).toMatchObject({ ok: false, status: 'untrusted-adapter' })
    expect(
      inspectPluginExporterCompatibility(TAURI_REACT_EXPORTER_PLUGIN_ID, {
        ...contribution,
        fileExtension: '.tar'
      })
    ).toMatchObject({ ok: false, status: 'file-extension-mismatch' })
    expect(
      inspectPluginExporterCompatibility(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID, expoContribution)
    ).toEqual({ ok: true, status: 'compatible' })
    expect(
      inspectPluginExporterCompatibility(TAURI_REACT_EXPORTER_PLUGIN_ID, expoContribution)
    ).toMatchObject({ ok: false, status: 'plugin-identity-mismatch' })
    expect(
      inspectPluginExporterCompatibility(FLUTTER_EXPORTER_PLUGIN_ID, flutterContribution)
    ).toEqual({ ok: true, status: 'compatible' })
    expect(
      inspectPluginExporterCompatibility(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID, flutterContribution)
    ).toMatchObject({ ok: false, status: 'plugin-identity-mismatch' })
    expect(
      inspectPluginExporterCompatibility(
        VUE_EXPORTER_PLUGIN_ID,
        bundledV1ExporterContribution(VUE_EXPORTER_PLUGIN_ID, VUE_EXPORTER.exporterId)
      )
    ).toEqual({ ok: true, status: 'compatible' })
    for (const [pluginId, exporter] of [
      [WECHAT_MINIPROGRAM_EXPORTER_PLUGIN_ID, WECHAT_MINIPROGRAM_EXPORTER],
      [TARO_EXPORTER_PLUGIN_ID, TARO_EXPORTER],
      [UNI_APP_EXPORTER_PLUGIN_ID, UNI_APP_EXPORTER],
      [MPX_EXPORTER_PLUGIN_ID, MPX_EXPORTER]
    ] as const) {
      expect(
        inspectPluginExporterCompatibility(
          pluginId,
          bundledV1ExporterContribution(pluginId, exporter.exporterId)
        )
      ).toEqual({ ok: true, status: 'compatible' })
    }
  })

  test('keeps synchronous project exporters out of MCP until cancellation is cooperative', () => {
    for (const [pluginId, contribution] of [
      [TAURI_REACT_EXPORTER_PLUGIN_ID, exporterContribution()],
      [EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID, expoExporterContribution()],
      [FLUTTER_EXPORTER_PLUGIN_ID, flutterExporterContribution()],
      [
        NEXTJS_EXPORTER_PLUGIN_ID,
        bundledV1ExporterContribution(NEXTJS_EXPORTER_PLUGIN_ID, NEXTJS_EXPORTER.exporterId)
      ],
      [
        CAPACITOR_EXPORTER_PLUGIN_ID,
        bundledV1ExporterContribution(CAPACITOR_EXPORTER_PLUGIN_ID, CAPACITOR_EXPORTER.exporterId)
      ],
      [
        ELECTRON_EXPORTER_PLUGIN_ID,
        bundledV1ExporterContribution(ELECTRON_EXPORTER_PLUGIN_ID, ELECTRON_EXPORTER.exporterId)
      ]
    ] as const) {
      expect(inspectPluginExporterMCPExposure(pluginId, contribution)).toMatchObject({
        ok: false,
        status: 'mcp-exposure-disabled',
        reason: expect.stringContaining('until it supports cooperative cancellation')
      })
      expect(supportsPluginExporterCancellation(pluginId, contribution)).toBe(false)
    }
    expect(
      inspectPluginExporterMCPExposure(DESIGN_TOKENS_EXPORTER_PLUGIN_ID, designTokensContribution())
    ).toEqual({ ok: true, status: 'compatible' })
    expect(
      supportsPluginExporterCancellation(
        DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
        designTokensContribution()
      )
    ).toBe(true)
    expect(
      inspectPluginExporterMCPExposure(
        VUE_EXPORTER_PLUGIN_ID,
        bundledV1ExporterContribution(VUE_EXPORTER_PLUGIN_ID, VUE_EXPORTER.exporterId)
      )
    ).toEqual({ ok: true, status: 'compatible' })
    expect(
      supportsPluginExporterCancellation(
        VUE_EXPORTER_PLUGIN_ID,
        bundledV1ExporterContribution(VUE_EXPORTER_PLUGIN_ID, VUE_EXPORTER.exporterId)
      )
    ).toBe(true)
  })

  test('keeps mini-program source exporters UI-only while preserving cooperative cancellation', () => {
    for (const [pluginId, exporter] of [
      [WECHAT_MINIPROGRAM_EXPORTER_PLUGIN_ID, WECHAT_MINIPROGRAM_EXPORTER],
      [TARO_EXPORTER_PLUGIN_ID, TARO_EXPORTER],
      [UNI_APP_EXPORTER_PLUGIN_ID, UNI_APP_EXPORTER],
      [MPX_EXPORTER_PLUGIN_ID, MPX_EXPORTER]
    ] as const) {
      const contribution = bundledV1ExporterContribution(pluginId, exporter.exporterId)
      expect(inspectPluginExporterMCPExposure(pluginId, contribution)).toEqual({
        ok: false,
        status: 'mcp-exposure-disabled',
        reason: `Plugin exporter adapter is not available to MCP: ${exporter.adapterId}`
      })
      expect(supportsPluginExporterCancellation(pluginId, contribution)).toBe(true)
    }
  })
})
