import { describe, expect, test } from 'bun:test'

import {
  ALIYUN_DRIVE_STORAGE_ADAPTER_ID,
  ALIYUN_DRIVE_STORAGE_PLUGIN_ID,
  ALIYUN_DRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/aliyun-drive/config'
import {
  BAIDU_NETDISK_STORAGE_ADAPTER_ID,
  BAIDU_NETDISK_STORAGE_PLUGIN_ID,
  BAIDU_NETDISK_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/baidu-netdisk/config'
import {
  GOOGLE_DRIVE_STORAGE_ADAPTER_ID,
  GOOGLE_DRIVE_STORAGE_PLUGIN_ID,
  GOOGLE_DRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/google-drive/config'
import {
  ONEDRIVE_STORAGE_ADAPTER_ID,
  ONEDRIVE_STORAGE_PLUGIN_ID,
  ONEDRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/onedrive/config'
import {
  AIRTABLE_RECORDS_CONNECTOR_CONTRACT,
  AIRTABLE_RECORDS_CONNECTOR_ID,
  AIRTABLE_RECORDS_PLUGIN_ID,
  createAppPluginStore,
  createBundledPluginCatalog,
  createMemoryAppPluginStateStorage,
  RESEND_EMAIL_CONNECTOR_CONTRACT,
  RESEND_EMAIL_CONNECTOR_ID,
  RESEND_EMAIL_PLUGIN_ID,
  STRIPE_BILLING_CONNECTOR_CONTRACT,
  STRIPE_BILLING_CONNECTOR_ID,
  STRIPE_BILLING_PLUGIN_ID,
  SUPABASE_BUSINESS_CONNECTOR_CONTRACT,
  SUPABASE_BUSINESS_CONNECTOR_ID,
  SUPABASE_BUSINESS_PLUGIN_ID,
  SUPABASE_SCHEMA_INSPECTOR_CONNECTOR_ID,
  SUPABASE_SCHEMA_INSPECTOR_CONTRACT,
  SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID
} from '@/app/plugins'
import { APP_BACKEND_PROVIDER_MCP_COMMANDS } from '@/app/plugins/host/backend-provider'
import {
  ACCESSIBILITY_AUDIT_COMMAND,
  ACCESSIBILITY_AUDIT_PLUGIN_ID,
  AI_POPOUT_COMMAND,
  AI_POPOUT_PLUGIN_ID,
  CAPACITOR_EXPORTER,
  CAPACITOR_EXPORTER_PLUGIN_ID,
  CLIPBOARD_COMMANDS,
  CLIPBOARD_TOOLKIT_PLUGIN_ID,
  COMPILER_PREVIEW_POPOUT_COMMAND,
  COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
  DESIGN_TOKENS_EXPORTER,
  DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
  DESIGN_SYSTEM_AUDIT_COMMAND,
  DESIGN_SYSTEM_AUDIT_PLUGIN_ID,
  ELECTRON_EXPORTER,
  ELECTRON_EXPORTER_PLUGIN_ID,
  EXPO_REACT_NATIVE_EXPORTER,
  EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID,
  FLUTTER_EXPORTER,
  FLUTTER_EXPORTER_PLUGIN_ID,
  FIGMA_PROJECTION_EXPORTER,
  FIGMA_PROJECTION_EXPORTER_PLUGIN_ID,
  ALIYUN_DRIVE_STORAGE_CAPABILITIES,
  ALIYUN_DRIVE_STORAGE_CONFIG_VERSION,
  BAIDU_NETDISK_STORAGE_CAPABILITIES,
  BAIDU_NETDISK_STORAGE_CONFIG_VERSION,
  GOOGLE_DRIVE_STORAGE_CAPABILITIES,
  GOOGLE_DRIVE_STORAGE_CONFIG_VERSION,
  MPX_EXPORTER,
  MPX_EXPORTER_PLUGIN_ID,
  NEXTJS_EXPORTER,
  NEXTJS_EXPORTER_PLUGIN_ID,
  ONEDRIVE_STORAGE_CAPABILITIES,
  ONEDRIVE_STORAGE_CONFIG_VERSION,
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

import { bundledManifest, ENGINE_VERSION } from '#tests/helpers/plugins/catalog-contributions/fixture'

describe('bundled plugin host tools', () => {
  test('declares the clipboard commands and project exporters without executable modules', () => {
    const clipboard = bundledManifest(CLIPBOARD_TOOLKIT_PLUGIN_ID)
    const tauriExporter = bundledManifest(TAURI_REACT_EXPORTER_PLUGIN_ID)
    const expoExporter = bundledManifest(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID)
    const flutterExporter = bundledManifest(FLUTTER_EXPORTER_PLUGIN_ID)
    const accessibilityAudit = bundledManifest(ACCESSIBILITY_AUDIT_PLUGIN_ID)
    const designSystemAudit = bundledManifest(DESIGN_SYSTEM_AUDIT_PLUGIN_ID)
    const designTokens = bundledManifest(DESIGN_TOKENS_EXPORTER_PLUGIN_ID)
    const figmaProjection = bundledManifest(FIGMA_PROJECTION_EXPORTER_PLUGIN_ID)
    const nextJsExporter = bundledManifest(NEXTJS_EXPORTER_PLUGIN_ID)
    const capacitorExporter = bundledManifest(CAPACITOR_EXPORTER_PLUGIN_ID)
    const electronExporter = bundledManifest(ELECTRON_EXPORTER_PLUGIN_ID)
    const vueExporter = bundledManifest(VUE_EXPORTER_PLUGIN_ID)
    const wechatMiniProgramExporter = bundledManifest(WECHAT_MINIPROGRAM_EXPORTER_PLUGIN_ID)
    const taroExporter = bundledManifest(TARO_EXPORTER_PLUGIN_ID)
    const uniAppExporter = bundledManifest(UNI_APP_EXPORTER_PLUGIN_ID)
    const mpxExporter = bundledManifest(MPX_EXPORTER_PLUGIN_ID)
    const supabaseSchema = bundledManifest(SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID)
    const airtableRecords = bundledManifest(AIRTABLE_RECORDS_PLUGIN_ID)
    const supabaseBusiness = bundledManifest(SUPABASE_BUSINESS_PLUGIN_ID)
    const stripeBilling = bundledManifest(STRIPE_BILLING_PLUGIN_ID)
    const resendEmail = bundledManifest(RESEND_EMAIL_PLUGIN_ID)
    const googleDriveStorage = bundledManifest(GOOGLE_DRIVE_STORAGE_PLUGIN_ID)
    const oneDriveStorage = bundledManifest(ONEDRIVE_STORAGE_PLUGIN_ID)
    const aliyunDriveStorage = bundledManifest(ALIYUN_DRIVE_STORAGE_PLUGIN_ID)
    const baiduNetdiskStorage = bundledManifest(BAIDU_NETDISK_STORAGE_PLUGIN_ID)

    expect(clipboard.contributions.modules).toEqual([])
    expect(
      clipboard.contributions.commands?.map(({ commandId, adapterId }) => ({
        commandId,
        adapterId
      }))
    ).toEqual(Object.values(CLIPBOARD_COMMANDS))
    expect(clipboard.contributions.exporters).toBeUndefined()

    expect(tauriExporter.contributions.modules).toEqual([])
    expect(tauriExporter.contributions.commands).toBeUndefined()
    expect(tauriExporter.contributions.exporters).toEqual([
      expect.objectContaining(TAURI_REACT_EXPORTER)
    ])
    expect(expoExporter.contributions.modules).toEqual([])
    expect(expoExporter.contributions.commands).toBeUndefined()
    expect(expoExporter.contributions.exporters).toEqual([
      expect.objectContaining(EXPO_REACT_NATIVE_EXPORTER)
    ])
    expect(flutterExporter.contributions.modules).toEqual([])
    expect(flutterExporter.contributions.commands).toBeUndefined()
    expect(flutterExporter.contributions.exporters).toEqual([
      expect.objectContaining(FLUTTER_EXPORTER)
    ])
    expect(accessibilityAudit.contributions.modules).toEqual([])
    expect(accessibilityAudit.schemaVersion).toBe(2)
    expect(accessibilityAudit.contributions.commands).toEqual([
      expect.objectContaining({
        ...ACCESSIBILITY_AUDIT_COMMAND,
        parameters: {
          maxBytes: 2,
          schema: expect.objectContaining({
            type: 'object',
            additionalProperties: false,
            maxProperties: 0
          })
        },
        result: expect.objectContaining({
          maxBytes: 512 * 1024,
          schema: expect.objectContaining({ type: 'object', additionalProperties: false })
        })
      })
    ])
    expect(designSystemAudit.contributions.modules).toEqual([])
    expect(designSystemAudit.schemaVersion).toBe(2)
    expect(designSystemAudit.contributions.commands).toEqual([
      expect.objectContaining({
        ...DESIGN_SYSTEM_AUDIT_COMMAND,
        parameters: expect.objectContaining({ maxBytes: 2 }),
        result: expect.objectContaining({
          maxBytes: 512 * 1024,
          schema: expect.objectContaining({ type: 'object', additionalProperties: false })
        })
      })
    ])
    expect(designTokens.contributions.modules).toEqual([])
    expect(designTokens.schemaVersion).toBe(2)
    expect(designTokens.contributions.exporters).toEqual([
      expect.objectContaining({
        ...DESIGN_TOKENS_EXPORTER,
        parameters: expect.objectContaining({ maxBytes: 2 }),
        result: expect.objectContaining({ maxBytes: 512 * 1024 })
      })
    ])
    expect(figmaProjection.contributions.modules).toEqual([])
    expect(figmaProjection.schemaVersion).toBe(2)
    expect(figmaProjection.contributions.exporters).toEqual([
      expect.objectContaining({
        ...FIGMA_PROJECTION_EXPORTER,
        parameters: expect.objectContaining({ maxBytes: 2 }),
        result: expect.objectContaining({ maxBytes: 512 * 1024 })
      })
    ])
    for (const [manifest, exporter] of [
      [nextJsExporter, NEXTJS_EXPORTER],
      [capacitorExporter, CAPACITOR_EXPORTER],
      [electronExporter, ELECTRON_EXPORTER],
      [vueExporter, VUE_EXPORTER],
      [wechatMiniProgramExporter, WECHAT_MINIPROGRAM_EXPORTER],
      [taroExporter, TARO_EXPORTER],
      [uniAppExporter, UNI_APP_EXPORTER],
      [mpxExporter, MPX_EXPORTER]
    ] as const) {
      expect(manifest.contributions.modules).toEqual([])
      expect(manifest.contributions.commands).toBeUndefined()
      expect(manifest.contributions.exporters).toEqual([expect.objectContaining(exporter)])
    }
    for (const [manifest, connector] of [
      [supabaseSchema, SUPABASE_SCHEMA_INSPECTOR_CONTRACT],
      [airtableRecords, AIRTABLE_RECORDS_CONNECTOR_CONTRACT],
      [supabaseBusiness, SUPABASE_BUSINESS_CONNECTOR_CONTRACT],
      [stripeBilling, STRIPE_BILLING_CONNECTOR_CONTRACT],
      [resendEmail, RESEND_EMAIL_CONNECTOR_CONTRACT]
    ] as const) {
      expect(manifest.schemaVersion).toBe(2)
      expect(manifest.contributions.modules).toEqual([])
      expect(manifest.contributions.commands).toBeUndefined()
      expect(manifest.contributions.exporters).toBeUndefined()
      if (manifest.schemaVersion !== 2) throw new Error('Expected connector manifest v2')
      expect(manifest.contributions.connectors).toEqual([connector])
    }
    expect(googleDriveStorage).toMatchObject({
      schemaVersion: 2,
      plugin: { id: GOOGLE_DRIVE_STORAGE_PLUGIN_ID, version: '1.0.0' },
      contributions: {
        modules: [],
        storageProviders: [
          {
            providerId: GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
            adapterId: GOOGLE_DRIVE_STORAGE_ADAPTER_ID,
            configVersion: GOOGLE_DRIVE_STORAGE_CONFIG_VERSION,
            capabilities: GOOGLE_DRIVE_STORAGE_CAPABILITIES
          }
        ]
      }
    })
    expect(oneDriveStorage).toMatchObject({
      schemaVersion: 2,
      plugin: { id: ONEDRIVE_STORAGE_PLUGIN_ID, version: '1.0.0' },
      contributions: {
        modules: [],
        storageProviders: [
          {
            providerId: ONEDRIVE_STORAGE_PROVIDER_ID,
            adapterId: ONEDRIVE_STORAGE_ADAPTER_ID,
            configVersion: ONEDRIVE_STORAGE_CONFIG_VERSION,
            capabilities: ONEDRIVE_STORAGE_CAPABILITIES
          }
        ]
      }
    })
    expect(aliyunDriveStorage).toMatchObject({
      schemaVersion: 2,
      plugin: { id: ALIYUN_DRIVE_STORAGE_PLUGIN_ID, version: '1.0.0' },
      contributions: {
        modules: [],
        storageProviders: [
          {
            providerId: ALIYUN_DRIVE_STORAGE_PROVIDER_ID,
            adapterId: ALIYUN_DRIVE_STORAGE_ADAPTER_ID,
            configVersion: ALIYUN_DRIVE_STORAGE_CONFIG_VERSION,
            capabilities: ALIYUN_DRIVE_STORAGE_CAPABILITIES
          }
        ]
      }
    })
    expect(baiduNetdiskStorage).toMatchObject({
      schemaVersion: 2,
      plugin: { id: BAIDU_NETDISK_STORAGE_PLUGIN_ID, version: '1.0.0' },
      contributions: {
        modules: [],
        storageProviders: [
          {
            providerId: BAIDU_NETDISK_STORAGE_PROVIDER_ID,
            adapterId: BAIDU_NETDISK_STORAGE_ADAPTER_ID,
            configVersion: BAIDU_NETDISK_STORAGE_CONFIG_VERSION,
            capabilities: BAIDU_NETDISK_STORAGE_CAPABILITIES
          }
        ]
      }
    })
  })

  test('lists and resolves host contributions only while installed and enabled', async () => {
    const store = createAppPluginStore({
      storage: createMemoryAppPluginStateStorage(),
      activationCompatibilityPolicy: () => ({ ok: true }),
      catalog: createBundledPluginCatalog(),
      engineVersion: ENGINE_VERSION
    })

    await store.load()
    const defaultCommandCount = 2 + Object.keys(APP_BACKEND_PROVIDER_MCP_COMMANDS).length
    expect(store.installedCommands()).toHaveLength(defaultCommandCount)
    expect(
      store.command(COMPILER_PREVIEW_POPOUT_PLUGIN_ID, COMPILER_PREVIEW_POPOUT_COMMAND.commandId)
        ?.contribution
    ).toMatchObject(COMPILER_PREVIEW_POPOUT_COMMAND)
    expect(
      store.command(AI_POPOUT_PLUGIN_ID, AI_POPOUT_COMMAND.commandId)?.contribution
    ).toMatchObject(AI_POPOUT_COMMAND)
    expect(store.installedExporters()).toEqual([])
    expect(store.installedConnectors()).toEqual([])
    expect(store.installedStorageProviders()).toHaveLength(4)
    expect(
      store.storageProvider(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, GOOGLE_DRIVE_STORAGE_PROVIDER_ID)
        ?.contribution
    ).toMatchObject({ adapterId: GOOGLE_DRIVE_STORAGE_ADAPTER_ID })
    expect(
      store.storageProvider(ONEDRIVE_STORAGE_PLUGIN_ID, ONEDRIVE_STORAGE_PROVIDER_ID)?.contribution
    ).toMatchObject({ adapterId: ONEDRIVE_STORAGE_ADAPTER_ID })
    expect(
      store.storageProvider(ALIYUN_DRIVE_STORAGE_PLUGIN_ID, ALIYUN_DRIVE_STORAGE_PROVIDER_ID)
        ?.contribution
    ).toMatchObject({ adapterId: ALIYUN_DRIVE_STORAGE_ADAPTER_ID })
    expect(
      store.storageProvider(BAIDU_NETDISK_STORAGE_PLUGIN_ID, BAIDU_NETDISK_STORAGE_PROVIDER_ID)
        ?.contribution
    ).toMatchObject({ adapterId: BAIDU_NETDISK_STORAGE_ADAPTER_ID })
    await store.setEnabled(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, false)
    expect(store.installedStorageProviders()).toHaveLength(3)
    expect(
      store.storageProvider(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, GOOGLE_DRIVE_STORAGE_PROVIDER_ID)
    ).toBeNull()
    await store.setEnabled(GOOGLE_DRIVE_STORAGE_PLUGIN_ID, true)
    expect(store.installedStorageProviders()).toHaveLength(4)

    await store.install(CLIPBOARD_TOOLKIT_PLUGIN_ID)
    expect(store.installedCommands()).toHaveLength(defaultCommandCount)
    expect(store.command(CLIPBOARD_TOOLKIT_PLUGIN_ID, CLIPBOARD_COMMANDS.text.commandId)).toBeNull()

    await store.setEnabled(CLIPBOARD_TOOLKIT_PLUGIN_ID, true)
    expect(store.installedCommands()).toHaveLength(
      Object.keys(CLIPBOARD_COMMANDS).length + defaultCommandCount
    )
    expect(
      store.command(CLIPBOARD_TOOLKIT_PLUGIN_ID, CLIPBOARD_COMMANDS.svg.commandId)?.contribution
    ).toMatchObject(CLIPBOARD_COMMANDS.svg)

    await store.setEnabled(CLIPBOARD_TOOLKIT_PLUGIN_ID, false)
    expect(store.installedCommands()).toHaveLength(defaultCommandCount)
    expect(store.command(CLIPBOARD_TOOLKIT_PLUGIN_ID, CLIPBOARD_COMMANDS.svg.commandId)).toBeNull()

    await store.install(TAURI_REACT_EXPORTER_PLUGIN_ID)
    expect(store.installedExporters()).toEqual([])
    expect(
      store.exporter(TAURI_REACT_EXPORTER_PLUGIN_ID, TAURI_REACT_EXPORTER.exporterId)
    ).toBeNull()

    await store.setEnabled(TAURI_REACT_EXPORTER_PLUGIN_ID, true)
    expect(store.installedExporters()).toHaveLength(1)
    expect(
      store.exporter(TAURI_REACT_EXPORTER_PLUGIN_ID, TAURI_REACT_EXPORTER.exporterId)?.contribution
    ).toMatchObject(TAURI_REACT_EXPORTER)

    await store.setEnabled(TAURI_REACT_EXPORTER_PLUGIN_ID, false)
    expect(store.installedExporters()).toEqual([])
    expect(
      store.exporter(TAURI_REACT_EXPORTER_PLUGIN_ID, TAURI_REACT_EXPORTER.exporterId)
    ).toBeNull()

    await store.install(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID)
    expect(store.installedExporters()).toEqual([])
    expect(
      store.exporter(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID, EXPO_REACT_NATIVE_EXPORTER.exporterId)
    ).toBeNull()

    await store.setEnabled(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID, true)
    expect(store.installedExporters()).toHaveLength(1)
    expect(
      store.exporter(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID, EXPO_REACT_NATIVE_EXPORTER.exporterId)
        ?.contribution
    ).toMatchObject(EXPO_REACT_NATIVE_EXPORTER)

    await store.setEnabled(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID, false)
    expect(store.installedExporters()).toEqual([])

    await store.install(FLUTTER_EXPORTER_PLUGIN_ID)
    expect(store.installedExporters()).toEqual([])
    await store.setEnabled(FLUTTER_EXPORTER_PLUGIN_ID, true)
    expect(
      store.exporter(FLUTTER_EXPORTER_PLUGIN_ID, FLUTTER_EXPORTER.exporterId)?.contribution
    ).toMatchObject(FLUTTER_EXPORTER)
    await store.setEnabled(FLUTTER_EXPORTER_PLUGIN_ID, false)
    expect(store.installedExporters()).toEqual([])

    await store.install(VUE_EXPORTER_PLUGIN_ID)
    expect(store.installedExporters()).toEqual([])
    await store.setEnabled(VUE_EXPORTER_PLUGIN_ID, true)
    expect(
      store.exporter(VUE_EXPORTER_PLUGIN_ID, VUE_EXPORTER.exporterId)?.contribution
    ).toMatchObject(VUE_EXPORTER)
    await store.setEnabled(VUE_EXPORTER_PLUGIN_ID, false)
    expect(store.installedExporters()).toEqual([])

    for (const [pluginId, exporter] of [
      [WECHAT_MINIPROGRAM_EXPORTER_PLUGIN_ID, WECHAT_MINIPROGRAM_EXPORTER],
      [TARO_EXPORTER_PLUGIN_ID, TARO_EXPORTER],
      [UNI_APP_EXPORTER_PLUGIN_ID, UNI_APP_EXPORTER],
      [MPX_EXPORTER_PLUGIN_ID, MPX_EXPORTER]
    ] as const) {
      await store.install(pluginId)
      expect(store.installedExporters()).toEqual([])
      await store.setEnabled(pluginId, true)
      expect(store.exporter(pluginId, exporter.exporterId)?.contribution).toMatchObject(exporter)
      await store.setEnabled(pluginId, false)
      expect(store.installedExporters()).toEqual([])
    }

    await store.install(SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID)
    expect(store.installedConnectors()).toEqual([])
    expect(
      store.connector(SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID, SUPABASE_SCHEMA_INSPECTOR_CONNECTOR_ID)
    ).toBeNull()
    await store.setEnabled(SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID, true)
    expect(store.installedConnectors()).toHaveLength(1)
    expect(
      store.connector(SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID, SUPABASE_SCHEMA_INSPECTOR_CONNECTOR_ID)
        ?.contribution
    ).toEqual(SUPABASE_SCHEMA_INSPECTOR_CONTRACT)
    await store.setEnabled(SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID, false)
    expect(store.installedConnectors()).toEqual([])

    await store.install(AIRTABLE_RECORDS_PLUGIN_ID)
    await store.setEnabled(AIRTABLE_RECORDS_PLUGIN_ID, true)
    expect(
      store.connector(AIRTABLE_RECORDS_PLUGIN_ID, AIRTABLE_RECORDS_CONNECTOR_ID)?.contribution
    ).toEqual(AIRTABLE_RECORDS_CONNECTOR_CONTRACT)

    for (const [pluginId, connectorId, contract] of [
      [
        SUPABASE_BUSINESS_PLUGIN_ID,
        SUPABASE_BUSINESS_CONNECTOR_ID,
        SUPABASE_BUSINESS_CONNECTOR_CONTRACT
      ],
      [STRIPE_BILLING_PLUGIN_ID, STRIPE_BILLING_CONNECTOR_ID, STRIPE_BILLING_CONNECTOR_CONTRACT],
      [RESEND_EMAIL_PLUGIN_ID, RESEND_EMAIL_CONNECTOR_ID, RESEND_EMAIL_CONNECTOR_CONTRACT]
    ] as const) {
      await store.install(pluginId)
      await store.setEnabled(pluginId, true)
      expect(store.connector(pluginId, connectorId)?.contribution).toEqual(contract)
      await store.setEnabled(pluginId, false)
      expect(store.connector(pluginId, connectorId)).toBeNull()
    }
  })
})
