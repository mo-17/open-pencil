import {
  type DeclarativeExporterContributionV1,
  type PluginManifestPayloadV1,
  type PluginManifestPayloadV2
} from '@open-pencil/plugin-contracts'

import { PLUGIN_EXPORT_RESULT_CONTRACT } from '../host/export-result'
import {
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
} from '../host/ids'
import type { AppPluginCatalogEntry } from '../types'
import {
  EMPTY_DATA_CONTRACT,
  accessibilityAuditManifest,
  designSystemAuditManifest,
  applicationSecurityReadinessManifest
} from './audits'
import {
  bundledUtilityManifest,
  type BundledPluginIdentity,
  bundledUtilityManifestV2
} from './manifest'

function clipboardToolkitManifest(): PluginManifestPayloadV1 {
  return bundledUtilityManifest(
    { id: CLIPBOARD_TOOLKIT_PLUGIN_ID, name: 'Clipboard Toolkit', version: '1.0.0' },
    {
      commands: [
        {
          ...CLIPBOARD_COMMANDS.text,
          name: 'Copy as text',
          description: 'Copy the selected layer text to the system clipboard.'
        },
        {
          ...CLIPBOARD_COMMANDS.svg,
          name: 'Copy as SVG',
          description: 'Copy the selected vector content as SVG source.'
        },
        {
          ...CLIPBOARD_COMMANDS.jsx,
          name: 'Copy as JSX',
          description: 'Copy the selected design as OpenPencil JSX source.'
        },
        {
          ...CLIPBOARD_COMMANDS.png,
          name: 'Copy as PNG',
          description: 'Render the selection at 2x and copy it as a PNG image.'
        }
      ]
    }
  )
}

function tauriReactExporterManifest(): PluginManifestPayloadV1 {
  return bundledUtilityManifest(
    {
      id: TAURI_REACT_EXPORTER_PLUGIN_ID,
      name: 'Tauri React Exporter',
      version: '1.0.0'
    },
    {
      exporters: [
        {
          ...TAURI_REACT_EXPORTER,
          name: 'Export Tauri React source',
          description: 'Package the current document as a Tauri 2 + React source project.'
        }
      ]
    }
  )
}

function expoReactNativeExporterManifest(): PluginManifestPayloadV1 {
  return bundledUtilityManifest(
    {
      id: EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID,
      name: 'Expo React Native Exporter',
      version: '1.0.0'
    },
    {
      exporters: [
        {
          ...EXPO_REACT_NATIVE_EXPORTER,
          name: 'Export Expo React Native source',
          description: 'Package the current document as an Expo React Native source project.'
        }
      ]
    }
  )
}

function flutterExporterManifest(): PluginManifestPayloadV1 {
  return bundledUtilityManifest(
    {
      id: FLUTTER_EXPORTER_PLUGIN_ID,
      name: 'Flutter Exporter',
      version: '1.0.0'
    },
    {
      exporters: [
        {
          ...FLUTTER_EXPORTER,
          name: 'Export Flutter source',
          description: 'Package the current document as a Flutter source project.'
        }
      ]
    }
  )
}

function additionalSourceExporterManifest(
  plugin: BundledPluginIdentity,
  exporter: DeclarativeExporterContributionV1
): PluginManifestPayloadV1 {
  return bundledUtilityManifest(plugin, { exporters: [exporter] })
}

function compilerPreviewPopoutManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
      name: 'Compiler Preview Popout',
      version: '1.0.0'
    },
    {
      commands: [
        {
          ...COMPILER_PREVIEW_POPOUT_COMMAND,
          name: 'Open compiler preview window',
          description:
            'Ask the trusted host to open the active compiler preview in a separate window.',
          parameters: EMPTY_DATA_CONTRACT,
          result: EMPTY_DATA_CONTRACT
        }
      ]
    }
  )
}

function aiPopoutManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: AI_POPOUT_PLUGIN_ID,
      name: 'AI Popout',
      version: '1.0.0'
    },
    {
      commands: [
        {
          ...AI_POPOUT_COMMAND,
          name: 'Open AI window',
          description: 'Ask the trusted host to open the active AI chat in a separate window.',
          parameters: EMPTY_DATA_CONTRACT,
          result: EMPTY_DATA_CONTRACT
        }
      ]
    }
  )
}

function designTokensExporterManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
      name: 'Design Tokens Exporter',
      version: '1.0.0'
    },
    {
      exporters: [
        {
          ...DESIGN_TOKENS_EXPORTER,
          name: 'Export design tokens JSON',
          description:
            'Export published variables, modes, types, descriptions, and aliases as deterministic JSON.',
          parameters: EMPTY_DATA_CONTRACT,
          result: PLUGIN_EXPORT_RESULT_CONTRACT
        }
      ]
    }
  )
}

function figmaProjectionExporterManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: FIGMA_PROJECTION_EXPORTER_PLUGIN_ID,
      name: 'Figma Editable Projection Exporter',
      version: '1.0.0'
    },
    {
      exporters: [
        {
          ...FIGMA_PROJECTION_EXPORTER,
          name: 'Export Figma editable projection',
          description:
            'Create a derived .fig projection with editable native layers; OpenPencil runtime behavior is not preserved.',
          parameters: EMPTY_DATA_CONTRACT,
          result: PLUGIN_EXPORT_RESULT_CONTRACT
        }
      ]
    }
  )
}

export function bundledUtilityEntries(): AppPluginCatalogEntry[] {
  return [
    {
      trustSource: 'app-bundle',
      manifest: clipboardToolkitManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: tauriReactExporterManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: expoReactNativeExporterManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: flutterExporterManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: accessibilityAuditManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: designSystemAuditManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: applicationSecurityReadinessManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: compilerPreviewPopoutManifest(),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: aiPopoutManifest(),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: designTokensExporterManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: figmaProjectionExporterManifest()
    },
    {
      trustSource: 'app-bundle',
      manifest: additionalSourceExporterManifest(
        { id: NEXTJS_EXPORTER_PLUGIN_ID, name: 'Next.js Exporter', version: '1.0.0' },
        {
          ...NEXTJS_EXPORTER,
          name: 'Export Next.js source',
          description: 'Package the current document as a Next.js + React source project.'
        }
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: additionalSourceExporterManifest(
        { id: CAPACITOR_EXPORTER_PLUGIN_ID, name: 'Capacitor Exporter', version: '1.0.0' },
        {
          ...CAPACITOR_EXPORTER,
          name: 'Export Capacitor source',
          description: 'Package the current document as a Capacitor + React source project.'
        }
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: additionalSourceExporterManifest(
        { id: ELECTRON_EXPORTER_PLUGIN_ID, name: 'Electron Exporter', version: '1.0.0' },
        {
          ...ELECTRON_EXPORTER,
          name: 'Export Electron source',
          description: 'Package the current document as an Electron + React source project.'
        }
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: additionalSourceExporterManifest(
        { id: VUE_EXPORTER_PLUGIN_ID, name: 'Vue Exporter', version: '1.0.0' },
        {
          ...VUE_EXPORTER,
          name: 'Export Vue source',
          description: 'Package the current document as a Vite + Vue 3 source project.'
        }
      ),
      installedByDefault: false,
      enabledByDefault: false
    },
    {
      trustSource: 'app-bundle',
      manifest: additionalSourceExporterManifest(
        {
          id: WECHAT_MINIPROGRAM_EXPORTER_PLUGIN_ID,
          name: 'WeChat Mini Program Exporter',
          version: '1.0.0'
        },
        {
          ...WECHAT_MINIPROGRAM_EXPORTER,
          name: 'Export WeChat Mini Program source',
          description: 'Package the current document as a native WeChat Mini Program project.'
        }
      ),
      installedByDefault: false,
      enabledByDefault: false
    },
    {
      trustSource: 'app-bundle',
      manifest: additionalSourceExporterManifest(
        { id: TARO_EXPORTER_PLUGIN_ID, name: 'Taro Exporter', version: '1.0.0' },
        {
          ...TARO_EXPORTER,
          name: 'Export Taro source',
          description: 'Package the current document as a Taro React mini-program project.'
        }
      ),
      installedByDefault: false,
      enabledByDefault: false
    },
    {
      trustSource: 'app-bundle',
      manifest: additionalSourceExporterManifest(
        { id: UNI_APP_EXPORTER_PLUGIN_ID, name: 'uni-app Exporter', version: '1.0.0' },
        {
          ...UNI_APP_EXPORTER,
          name: 'Export uni-app source',
          description: 'Package the current document as a Vue-based uni-app project.'
        }
      ),
      installedByDefault: false,
      enabledByDefault: false
    },
    {
      trustSource: 'app-bundle',
      manifest: additionalSourceExporterManifest(
        { id: MPX_EXPORTER_PLUGIN_ID, name: 'Mpx Exporter', version: '1.0.0' },
        {
          ...MPX_EXPORTER,
          name: 'Export Mpx source',
          description: 'Package the current document as an Mpx mini-program project.'
        }
      ),
      installedByDefault: false,
      enabledByDefault: false
    }
  ]
}
