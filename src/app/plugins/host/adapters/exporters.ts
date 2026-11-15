import type {
  DeclarativeExporterContributionV2,
  PluginExporterOutputV2,
  PluginHostPermissionV2
} from '@open-pencil/plugin-contracts'

import type { EditorStore } from '@/app/editor/active-store'

import { exportCurrentDocumentAsCapacitorSource } from '../capacitor-exporter'
import { exportCurrentDocumentDesignTokens } from '../design-tokens-exporter'
import { exportCurrentDocumentAsElectronSource } from '../electron-exporter'
import { exportCurrentDocumentAsExpoReactNativeSource } from '../expo-react-native-exporter'
import type { AppPluginExporterExecutionResult } from '../exporter-types'
import { exportCurrentDocumentAsFigmaProjection } from '../figma-projection-exporter'
import { exportCurrentDocumentAsFlutterSource } from '../flutter-exporter'
import {
  CAPACITOR_EXPORTER,
  CAPACITOR_EXPORTER_PLUGIN_ID,
  DESIGN_TOKENS_EXPORTER,
  DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
  ELECTRON_EXPORTER,
  ELECTRON_EXPORTER_PLUGIN_ID,
  EXPO_REACT_NATIVE_EXPORTER,
  EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID,
  FLUTTER_EXPORTER,
  FLUTTER_EXPORTER_PLUGIN_ID,
  FIGMA_PROJECTION_EXPORTER,
  FIGMA_PROJECTION_EXPORTER_PLUGIN_ID,
  NEXTJS_EXPORTER,
  NEXTJS_EXPORTER_PLUGIN_ID,
  MPX_EXPORTER,
  MPX_EXPORTER_PLUGIN_ID,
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
} from '../ids'
import type { AppPluginExporterExecutor } from '../index'
import {
  exportCurrentDocumentAsMpxSource,
  exportCurrentDocumentAsTaroSource,
  exportCurrentDocumentAsUniAppSource,
  exportCurrentDocumentAsWechatMiniProgramSource
} from '../miniprogram/source-exporter'
import { exportCurrentDocumentAsNextJsSource } from '../nextjs-exporter'
import { exportCurrentDocumentAsTauriReactSource } from '../tauri-react-exporter'
import { exportCurrentDocumentAsVueSource } from '../vue/source-exporter'

interface TrustedExporterAdapter {
  pluginId: string
  exporterId: string
  schemaVersion: 1 | 2
  fileExtension?: string
  permissions?: readonly PluginHostPermissionV2[]
  parameters?: DeclarativeExporterContributionV2['parameters']
  result?: DeclarativeExporterContributionV2['result']
  outputs?: readonly PluginExporterOutputV2[]
  mcpExposure: 'enabled' | 'disabled'
  supportsCancellation: boolean
  execute: AppPluginExporterExecutor
}

function sourceProjectExporterExecutor(
  execute: (editor: EditorStore, signal?: AbortSignal) => Promise<AppPluginExporterExecutionResult>
): AppPluginExporterExecutor {
  return (editor, signal) => execute(editor, signal)
}

export const TRUSTED_EXPORTER_ADAPTERS = new Map<string, TrustedExporterAdapter>([
  [
    TAURI_REACT_EXPORTER.adapterId,
    {
      pluginId: TAURI_REACT_EXPORTER_PLUGIN_ID,
      exporterId: TAURI_REACT_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: TAURI_REACT_EXPORTER.fileExtension,
      // Source compilation is synchronous and cannot cooperatively stop after
      // an MCP timeout. UI/menu execution remains available.
      mcpExposure: 'disabled',
      supportsCancellation: false,
      execute: exportCurrentDocumentAsTauriReactSource
    }
  ],
  [
    EXPO_REACT_NATIVE_EXPORTER.adapterId,
    {
      pluginId: EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID,
      exporterId: EXPO_REACT_NATIVE_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: EXPO_REACT_NATIVE_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: false,
      execute: exportCurrentDocumentAsExpoReactNativeSource
    }
  ],
  [
    FLUTTER_EXPORTER.adapterId,
    {
      pluginId: FLUTTER_EXPORTER_PLUGIN_ID,
      exporterId: FLUTTER_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: FLUTTER_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: false,
      execute: exportCurrentDocumentAsFlutterSource
    }
  ],
  [
    DESIGN_TOKENS_EXPORTER.adapterId,
    {
      pluginId: DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
      exporterId: DESIGN_TOKENS_EXPORTER.exporterId,
      schemaVersion: 2,
      permissions: DESIGN_TOKENS_EXPORTER.permissions,
      outputs: DESIGN_TOKENS_EXPORTER.outputs,
      mcpExposure: 'enabled',
      supportsCancellation: true,
      execute: (editor, signal) => exportCurrentDocumentDesignTokens(editor, signal)
    }
  ],
  [
    FIGMA_PROJECTION_EXPORTER.adapterId,
    {
      pluginId: FIGMA_PROJECTION_EXPORTER_PLUGIN_ID,
      exporterId: FIGMA_PROJECTION_EXPORTER.exporterId,
      schemaVersion: 2,
      permissions: FIGMA_PROJECTION_EXPORTER.permissions,
      outputs: FIGMA_PROJECTION_EXPORTER.outputs,
      // Core .fig projection is currently synchronous and cannot cooperatively
      // stop after an MCP timeout. UI/menu execution remains available.
      mcpExposure: 'disabled',
      supportsCancellation: false,
      execute: (editor, signal) => exportCurrentDocumentAsFigmaProjection(editor, signal)
    }
  ],
  [
    NEXTJS_EXPORTER.adapterId,
    {
      pluginId: NEXTJS_EXPORTER_PLUGIN_ID,
      exporterId: NEXTJS_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: NEXTJS_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: false,
      execute: sourceProjectExporterExecutor(exportCurrentDocumentAsNextJsSource)
    }
  ],
  [
    CAPACITOR_EXPORTER.adapterId,
    {
      pluginId: CAPACITOR_EXPORTER_PLUGIN_ID,
      exporterId: CAPACITOR_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: CAPACITOR_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: false,
      execute: sourceProjectExporterExecutor(exportCurrentDocumentAsCapacitorSource)
    }
  ],
  [
    ELECTRON_EXPORTER.adapterId,
    {
      pluginId: ELECTRON_EXPORTER_PLUGIN_ID,
      exporterId: ELECTRON_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: ELECTRON_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: false,
      execute: sourceProjectExporterExecutor(exportCurrentDocumentAsElectronSource)
    }
  ],
  [
    VUE_EXPORTER.adapterId,
    {
      pluginId: VUE_EXPORTER_PLUGIN_ID,
      exporterId: VUE_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: VUE_EXPORTER.fileExtension,
      // Vue compilation and ZIP compression run in bounded module Workers.
      // Abort terminates the active isolate; the final write is signal-aware and atomic.
      mcpExposure: 'enabled',
      supportsCancellation: true,
      execute: sourceProjectExporterExecutor(exportCurrentDocumentAsVueSource)
    }
  ],
  [
    WECHAT_MINIPROGRAM_EXPORTER.adapterId,
    {
      pluginId: WECHAT_MINIPROGRAM_EXPORTER_PLUGIN_ID,
      exporterId: WECHAT_MINIPROGRAM_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: WECHAT_MINIPROGRAM_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: true,
      execute: sourceProjectExporterExecutor(exportCurrentDocumentAsWechatMiniProgramSource)
    }
  ],
  [
    TARO_EXPORTER.adapterId,
    {
      pluginId: TARO_EXPORTER_PLUGIN_ID,
      exporterId: TARO_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: TARO_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: true,
      execute: sourceProjectExporterExecutor(exportCurrentDocumentAsTaroSource)
    }
  ],
  [
    UNI_APP_EXPORTER.adapterId,
    {
      pluginId: UNI_APP_EXPORTER_PLUGIN_ID,
      exporterId: UNI_APP_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: UNI_APP_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: true,
      execute: sourceProjectExporterExecutor(exportCurrentDocumentAsUniAppSource)
    }
  ],
  [
    MPX_EXPORTER.adapterId,
    {
      pluginId: MPX_EXPORTER_PLUGIN_ID,
      exporterId: MPX_EXPORTER.exporterId,
      schemaVersion: 1,
      fileExtension: MPX_EXPORTER.fileExtension,
      mcpExposure: 'disabled',
      supportsCancellation: true,
      execute: sourceProjectExporterExecutor(exportCurrentDocumentAsMpxSource)
    }
  ]
])
