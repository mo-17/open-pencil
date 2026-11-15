import type {
  DeclarativeCommandContributionV1,
  DeclarativeCommandContributionV2,
  DeclarativeExporterContributionV1,
  DeclarativeExporterContributionV2,
  PluginManifestPayload,
  PluginManifestPayloadV1,
  PluginManifestPayloadV2,
  PluginStorageProviderContributionV2
} from '@open-pencil/plugin-contracts'

import type { EditorStore } from '@/app/editor/active-store'
import { GOOGLE_DRIVE_STORAGE_PLUGIN_ID } from '@/app/integrations/storage/google-drive/config'
import {
  createBundledPluginCatalog,
  type AppPluginHostExecutors,
  type InstalledAppPlugin
} from '@/app/plugins'
import {
  AI_POPOUT_PLUGIN_ID,
  CLIPBOARD_COMMANDS,
  CLIPBOARD_TOOLKIT_PLUGIN_ID,
  COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
  ACCESSIBILITY_AUDIT_PLUGIN_ID,
  DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
  DESIGN_SYSTEM_AUDIT_PLUGIN_ID,
  EXPO_REACT_NATIVE_EXPORTER,
  EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID,
  FLUTTER_EXPORTER,
  FLUTTER_EXPORTER_PLUGIN_ID,
  TAURI_REACT_EXPORTER,
  TAURI_REACT_EXPORTER_PLUGIN_ID
} from '@/app/plugins/host/ids'

export const EDITOR = {} as EditorStore

export function bundledManifest(pluginId: string): PluginManifestPayloadV1 {
  const manifest = createBundledPluginCatalog().find(
    (entry) => entry.manifest.plugin.id === pluginId
  )?.manifest
  if (manifest?.schemaVersion !== 1) throw new Error(`Missing bundled v1 plugin: ${pluginId}`)
  return structuredClone(manifest)
}

export function bundledManifestV2(pluginId: string): PluginManifestPayloadV2 {
  const manifest = createBundledPluginCatalog().find(
    (entry) => entry.manifest.plugin.id === pluginId
  )?.manifest
  if (manifest?.schemaVersion !== 2) {
    throw new Error(`Missing bundled v2 plugin: ${pluginId}`)
  }
  return structuredClone(manifest)
}

export function accessibilityContribution(): DeclarativeCommandContributionV2 {
  const contribution = bundledManifestV2(ACCESSIBILITY_AUDIT_PLUGIN_ID).contributions.commands?.[0]
  if (!contribution) throw new Error('Missing bundled accessibility command')
  return contribution
}

export function designSystemContribution(): DeclarativeCommandContributionV2 {
  const contribution = bundledManifestV2(DESIGN_SYSTEM_AUDIT_PLUGIN_ID).contributions.commands?.[0]
  if (!contribution) throw new Error('Missing bundled design-system command')
  return contribution
}

export function compilerPreviewPopoutContribution(): DeclarativeCommandContributionV2 {
  const contribution = bundledManifestV2(COMPILER_PREVIEW_POPOUT_PLUGIN_ID).contributions
    .commands?.[0]
  if (!contribution) throw new Error('Missing bundled compiler preview popout command')
  return contribution
}

export function aiPopoutContribution(): DeclarativeCommandContributionV2 {
  const contribution = bundledManifestV2(AI_POPOUT_PLUGIN_ID).contributions.commands?.[0]
  if (!contribution) throw new Error('Missing bundled AI popout command')
  return contribution
}

export function designTokensContribution(): DeclarativeExporterContributionV2 {
  const contribution = bundledManifestV2(DESIGN_TOKENS_EXPORTER_PLUGIN_ID).contributions
    .exporters?.[0]
  if (!contribution) throw new Error('Missing bundled design tokens exporter')
  return contribution
}

export function googleDriveStorageContribution(): PluginStorageProviderContributionV2 {
  const contribution = bundledManifestV2(GOOGLE_DRIVE_STORAGE_PLUGIN_ID).contributions
    .storageProviders?.[0]
  if (!contribution) throw new Error('Missing bundled Google Drive storage provider')
  return contribution
}

export function commandContribution(): DeclarativeCommandContributionV1 {
  const contribution = bundledManifest(CLIPBOARD_TOOLKIT_PLUGIN_ID).contributions.commands?.find(
    (candidate) => candidate.commandId === CLIPBOARD_COMMANDS.text.commandId
  )
  if (!contribution) throw new Error('Missing bundled clipboard command')
  return contribution
}

export function exporterContribution(): DeclarativeExporterContributionV1 {
  const contribution = bundledManifest(
    TAURI_REACT_EXPORTER_PLUGIN_ID
  ).contributions.exporters?.find(
    (candidate) => candidate.exporterId === TAURI_REACT_EXPORTER.exporterId
  )
  if (!contribution) throw new Error('Missing bundled Tauri exporter')
  return contribution
}

export function expoExporterContribution(): DeclarativeExporterContributionV1 {
  const contribution = bundledManifest(
    EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID
  ).contributions.exporters?.find(
    (candidate) => candidate.exporterId === EXPO_REACT_NATIVE_EXPORTER.exporterId
  )
  if (!contribution) throw new Error('Missing bundled Expo exporter')
  return contribution
}

export function flutterExporterContribution(): DeclarativeExporterContributionV1 {
  const contribution = bundledManifest(FLUTTER_EXPORTER_PLUGIN_ID).contributions.exporters?.find(
    (candidate) => candidate.exporterId === FLUTTER_EXPORTER.exporterId
  )
  if (!contribution) throw new Error('Missing bundled Flutter exporter')
  return contribution
}

export function bundledV1ExporterContribution(
  pluginId: string,
  exporterId: string
): DeclarativeExporterContributionV1 {
  const contribution = bundledManifest(pluginId).contributions.exporters?.find(
    (candidate) => candidate.exporterId === exporterId
  )
  if (!contribution) throw new Error(`Missing bundled exporter: ${pluginId}/${exporterId}`)
  return contribution
}

export function installedPlugin(
  manifest: PluginManifestPayload,
  enabled: boolean,
  blockedReason?: string
): InstalledAppPlugin {
  return {
    package: { trustSource: 'app-bundle', manifest, digest: 'test-digest' },
    enabled,
    pinnedDigest: null,
    ...(blockedReason ? { blockedReason } : {})
  }
}

export function executors(
  onCall: (kind: 'clipboard' | 'exporter-resolve' | 'exporter', id?: string) => void
) {
  return {
    async clipboard(_editor, commandId) {
      onCall('clipboard', commandId)
      return `ran ${commandId}`
    },
    resolveExporter(adapterId) {
      onCall('exporter-resolve', adapterId)
      return async () => {
        onCall('exporter', adapterId)
        return { fileName: 'demo.zip', fileCount: 9, warnings: [], saved: true }
      }
    }
  } satisfies AppPluginHostExecutors
}

export function completedExportResult() {
  return {
    status: 'completed' as const,
    message: 'Exported 9 files to demo.zip',
    data: {
      kind: 'plugin-export',
      fileName: 'demo.zip',
      fileCount: 9,
      warningCount: 0,
      warnings: [],
      warningsTruncated: false
    }
  }
}
