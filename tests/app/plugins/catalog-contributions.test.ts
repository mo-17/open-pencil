import { describe, expect, test } from 'bun:test'

import {
  POPOVER_PLUGIN_ID,
  TREE_PLUGIN_ID,
  WALKTOUR_PLUGIN_ID,
  ORG_CHART_PLUGIN_ID,
  PAGINATION_PLUGIN_ID,
  DESCRIPTIONS_PLUGIN_ID,
  DATE_RANGE_PLUGIN_ID,
  ACCORDION_MODULE_TYPE,
  ACCORDION_PLUGIN_ID,
  AUDIO_PLAYER_MODULE_TYPE,
  AUDIO_PLAYER_PLUGIN_ID,
  CAROUSEL_MODULE_TYPE,
  CAROUSEL_PLUGIN_ID,
  CODE_BLOCK_MODULE_TYPE,
  CODE_BLOCK_PLUGIN_ID,
  DATA_GRID_MODULE_TYPE,
  DATA_GRID_PLUGIN_ID,
  DROPDOWN_MENU_MODULE_TYPE,
  DROPDOWN_MENU_PLUGIN_ID,
  HTML_MODULE_TYPE,
  HTML_PLUGIN_ID,
  MAP_PLUGIN_ID,
  MARKDOWN_MODULE_TYPE,
  MARKDOWN_PLUGIN_ID,
  MODAL_MODULE_CONFIG_VERSION,
  MODAL_MODULE_DEFAULT_CONFIG,
  MODAL_MODULE_TYPE,
  MODAL_PLUGIN_ID,
  LOTTIE_MODULE_TYPE,
  LOTTIE_PLUGIN_ID,
  PDF_VIEWER_MODULE_TYPE,
  PDF_VIEWER_PLUGIN_ID,
  QR_BARCODE_MODULE_TYPE,
  QR_BARCODE_PLUGIN_ID,
  SLIDE_MENU_MODULE_CONFIG_VERSION,
  SLIDE_MENU_MODULE_DEFAULT_CONFIG,
  SLIDE_MENU_MODULE_TYPE,
  SLIDE_MENU_PLUGIN_ID,
  TABLE_MODULE_TYPE,
  TABLE_PLUGIN_ID,
  TABS_MODULE_TYPE,
  TABS_PLUGIN_ID,
  VR_TOUR_PLUGIN_ID,
  VIDEO_MODULE_TYPE,
  VIDEO_PLUGIN_ID
} from '@open-pencil/core/plugins'

import { ALIYUN_DRIVE_STORAGE_PLUGIN_ID } from '@/app/integrations/storage/aliyun-drive/config'
import { BAIDU_NETDISK_STORAGE_PLUGIN_ID } from '@/app/integrations/storage/baidu-netdisk/config'
import { GOOGLE_DRIVE_STORAGE_PLUGIN_ID } from '@/app/integrations/storage/google-drive/config'
import { ONEDRIVE_STORAGE_PLUGIN_ID } from '@/app/integrations/storage/onedrive/config'
import { createBundledPluginCatalog, REVIEWED_EXTERNAL_SERVICE_CATALOG } from '@/app/plugins'
import {
  APP_BACKEND_PROVIDER_MCP_COMMANDS,
  SUPABASE_BACKEND_PROVIDER_CONTRIBUTION,
  SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
} from '@/app/plugins/host/backend-provider'
import {
  AI_POPOUT_COMMAND,
  AI_POPOUT_PLUGIN_ID,
  COMPILER_PREVIEW_POPOUT_COMMAND,
  COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
  VUE_EXPORTER_PLUGIN_ID
} from '@/app/plugins/host/ids'

import { bundledManifest } from '#tests/helpers/plugins/catalog-contributions/fixture'

describe('bundled plugin catalog contributions', () => {
  test('keeps unique bundle authorities and external services opt-in', () => {
    const catalog = createBundledPluginCatalog()
    const ids = catalog.map((entry) => entry.manifest.plugin.id)

    expect(new Set(ids).size).toBe(ids.length)
    for (const entry of catalog) {
      expect(entry.trustSource).toBe('app-bundle')
      expect(entry.manifest.plugin.id).toMatch(/^open-pencil\.[a-z0-9-]+$/)
    }
    for (const pluginId of [
      VR_TOUR_PLUGIN_ID,
      MAP_PLUGIN_ID,
      MODAL_PLUGIN_ID,
      VUE_EXPORTER_PLUGIN_ID
    ]) {
      expect(ids).toContain(pluginId)
    }
    for (const descriptor of REVIEWED_EXTERNAL_SERVICE_CATALOG) {
      const entry = catalog.find(
        (candidate) => candidate.manifest.plugin.id === descriptor.connector.contract.pluginId
      )
      expect(entry).toMatchObject({
        trustSource: 'app-bundle',
        installedByDefault: false,
        enabledByDefault: false,
        manifest: {
          contributions: { connectors: [descriptor.connector.contract] }
        }
      })
    }
    expect(
      catalog.find((entry) => entry.manifest.plugin.id === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID)
    ).toMatchObject({
      installedByDefault: true,
      enabledByDefault: true,
      manifest: {
        contributions: {
          commands: Object.values(APP_BACKEND_PROVIDER_MCP_COMMANDS),
          backendProviders: [SUPABASE_BACKEND_PROVIDER_CONTRIBUTION]
        }
      }
    })
    expect(
      catalog.find((entry) => entry.manifest.plugin.id === GOOGLE_DRIVE_STORAGE_PLUGIN_ID)
    ).toMatchObject({ installedByDefault: true, enabledByDefault: true })
    expect(
      catalog.find((entry) => entry.manifest.plugin.id === ONEDRIVE_STORAGE_PLUGIN_ID)
    ).toMatchObject({ installedByDefault: true, enabledByDefault: true })
    expect(
      catalog.find((entry) => entry.manifest.plugin.id === ALIYUN_DRIVE_STORAGE_PLUGIN_ID)
    ).toMatchObject({ installedByDefault: true, enabledByDefault: true })
    expect(
      catalog.find((entry) => entry.manifest.plugin.id === BAIDU_NETDISK_STORAGE_PLUGIN_ID)
    ).toMatchObject({ installedByDefault: true, enabledByDefault: true })
  })

  test('ships the compiler preview popout as a default-enabled zero-argument v2 command', () => {
    const entry = createBundledPluginCatalog().find(
      (candidate) => candidate.manifest.plugin.id === COMPILER_PREVIEW_POPOUT_PLUGIN_ID
    )

    expect(entry).toMatchObject({
      trustSource: 'app-bundle',
      installedByDefault: true,
      enabledByDefault: true,
      manifest: {
        schemaVersion: 2,
        capabilities: [],
        plugin: {
          id: COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
          name: 'Compiler Preview Popout',
          version: '1.0.0'
        },
        contributions: {
          modules: [],
          commands: [
            {
              ...COMPILER_PREVIEW_POPOUT_COMMAND,
              parameters: {
                schema: {
                  type: 'object',
                  properties: {},
                  additionalProperties: false,
                  maxProperties: 0
                },
                maxBytes: 2
              },
              result: {
                schema: {
                  type: 'object',
                  properties: {},
                  additionalProperties: false,
                  maxProperties: 0
                },
                maxBytes: 2
              }
            }
          ]
        }
      }
    })
  })

  test('ships the AI popout as a default-enabled zero-argument v2 command', () => {
    const entry = createBundledPluginCatalog().find(
      (candidate) => candidate.manifest.plugin.id === AI_POPOUT_PLUGIN_ID
    )

    expect(entry).toMatchObject({
      trustSource: 'app-bundle',
      installedByDefault: true,
      enabledByDefault: true,
      manifest: {
        schemaVersion: 2,
        capabilities: [],
        plugin: { id: AI_POPOUT_PLUGIN_ID, name: 'AI Popout', version: '1.0.0' },
        contributions: {
          modules: [],
          commands: [
            {
              ...AI_POPOUT_COMMAND,
              parameters: {
                schema: {
                  type: 'object',
                  properties: {},
                  additionalProperties: false,
                  maxProperties: 0
                },
                maxBytes: 2
              },
              result: {
                schema: {
                  type: 'object',
                  properties: {},
                  additionalProperties: false,
                  maxProperties: 0
                },
                maxBytes: 2
              }
            }
          ]
        }
      }
    })
  })

  test('keeps the reviewed HTML module opt-in and bound to its trusted adapter', () => {
    const html = createBundledPluginCatalog().find(
      (entry) => entry.manifest.plugin.id === HTML_PLUGIN_ID
    )

    expect(html).toMatchObject({
      trustSource: 'app-bundle',
      manifest: {
        plugin: { id: HTML_PLUGIN_ID, name: '</> HTML' },
        contributions: {
          modules: [
            expect.objectContaining({
              moduleType: HTML_MODULE_TYPE,
              adapterId: 'open-pencil.html'
            })
          ]
        }
      }
    })
    expect(html?.installedByDefault).toBeUndefined()
    expect(html?.enabledByDefault).toBeUndefined()
  })

  test('keeps all non-default reviewed modules opt-in and bound to trusted adapters', () => {
    const catalog = createBundledPluginCatalog()
    const expected = [
      { pluginId: WALKTOUR_PLUGIN_ID, moduleType: 'walktour', adapterId: 'open-pencil.walktour' },
      {
        pluginId: ORG_CHART_PLUGIN_ID,
        moduleType: 'org-chart',
        adapterId: 'open-pencil.org-chart'
      },
      {
        pluginId: PAGINATION_PLUGIN_ID,
        moduleType: 'pagination',
        adapterId: 'open-pencil.pagination'
      },
      {
        pluginId: DESCRIPTIONS_PLUGIN_ID,
        moduleType: 'descriptions',
        adapterId: 'open-pencil.descriptions'
      },
      { pluginId: POPOVER_PLUGIN_ID, moduleType: 'popover', adapterId: 'open-pencil.popover' },
      { pluginId: TREE_PLUGIN_ID, moduleType: 'tree', adapterId: 'open-pencil.tree' },
      {
        pluginId: DATE_RANGE_PLUGIN_ID,
        moduleType: 'date-range',
        adapterId: 'open-pencil.date-range'
      },
      {
        pluginId: VIDEO_PLUGIN_ID,
        moduleType: VIDEO_MODULE_TYPE,
        adapterId: 'open-pencil.video'
      },
      {
        pluginId: TABLE_PLUGIN_ID,
        moduleType: TABLE_MODULE_TYPE,
        adapterId: 'open-pencil.table'
      },
      {
        pluginId: SLIDE_MENU_PLUGIN_ID,
        moduleType: SLIDE_MENU_MODULE_TYPE,
        adapterId: 'open-pencil.slide-menu'
      },
      {
        pluginId: DROPDOWN_MENU_PLUGIN_ID,
        moduleType: DROPDOWN_MENU_MODULE_TYPE,
        adapterId: 'open-pencil.dropdown-menu'
      },
      {
        pluginId: MODAL_PLUGIN_ID,
        moduleType: MODAL_MODULE_TYPE,
        adapterId: 'open-pencil.modal'
      },
      {
        pluginId: LOTTIE_PLUGIN_ID,
        moduleType: LOTTIE_MODULE_TYPE,
        adapterId: 'open-pencil.lottie'
      },
      {
        pluginId: CAROUSEL_PLUGIN_ID,
        moduleType: CAROUSEL_MODULE_TYPE,
        adapterId: 'open-pencil.carousel'
      },
      {
        pluginId: DATA_GRID_PLUGIN_ID,
        moduleType: DATA_GRID_MODULE_TYPE,
        adapterId: 'open-pencil.data-grid'
      },
      {
        pluginId: TABS_PLUGIN_ID,
        moduleType: TABS_MODULE_TYPE,
        adapterId: 'open-pencil.tabs'
      },
      {
        pluginId: ACCORDION_PLUGIN_ID,
        moduleType: ACCORDION_MODULE_TYPE,
        adapterId: 'open-pencil.accordion'
      },
      {
        pluginId: QR_BARCODE_PLUGIN_ID,
        moduleType: QR_BARCODE_MODULE_TYPE,
        adapterId: 'open-pencil.qr-barcode'
      },
      {
        pluginId: MARKDOWN_PLUGIN_ID,
        moduleType: MARKDOWN_MODULE_TYPE,
        adapterId: 'open-pencil.markdown'
      },
      {
        pluginId: CODE_BLOCK_PLUGIN_ID,
        moduleType: CODE_BLOCK_MODULE_TYPE,
        adapterId: 'open-pencil.code-block'
      },
      {
        pluginId: PDF_VIEWER_PLUGIN_ID,
        moduleType: PDF_VIEWER_MODULE_TYPE,
        adapterId: 'open-pencil.pdf-viewer'
      },
      {
        pluginId: AUDIO_PLAYER_PLUGIN_ID,
        moduleType: AUDIO_PLAYER_MODULE_TYPE,
        adapterId: 'open-pencil.audio-player'
      }
    ]

    for (const item of expected) {
      const entry = catalog.find((candidate) => candidate.manifest.plugin.id === item.pluginId)
      expect(entry).toMatchObject({
        trustSource: 'app-bundle',
        manifest: {
          plugin: { id: item.pluginId },
          contributions: {
            modules: [
              expect.objectContaining({
                moduleType: item.moduleType,
                adapterId: item.adapterId
              })
            ]
          }
        }
      })
      expect(entry?.installedByDefault).toBeUndefined()
      expect(entry?.enabledByDefault).toBeUndefined()
    }
  })

  test('publishes the current Slide Menu config and independent trigger fields', () => {
    const slideMenu = bundledManifest(SLIDE_MENU_PLUGIN_ID).contributions.modules[0]
    if (!slideMenu) throw new Error('Expected bundled Slide Menu contribution')

    expect(slideMenu.configVersion).toBe(SLIDE_MENU_MODULE_CONFIG_VERSION)
    expect(slideMenu.defaultConfig).toEqual(SLIDE_MENU_MODULE_DEFAULT_CONFIG)
    expect(
      slideMenu.fields.filter(({ path }) =>
        path.some((segment) => segment === 'showTriggerIcon' || segment === 'showTriggerLabel')
      )
    ).toEqual([
      { path: ['showTriggerIcon'], kind: 'boolean', label: 'Show trigger icon' },
      { path: ['showTriggerLabel'], kind: 'boolean', label: 'Show trigger label' }
    ])
  })

  test('publishes the bounded opt-in Modal config and reviewed adapter', () => {
    const modal = bundledManifest(MODAL_PLUGIN_ID).contributions.modules[0]
    if (!modal) throw new Error('Expected bundled Modal contribution')

    expect(modal).toMatchObject({
      moduleType: MODAL_MODULE_TYPE,
      adapterId: 'open-pencil.modal',
      configVersion: MODAL_MODULE_CONFIG_VERSION,
      defaultConfig: MODAL_MODULE_DEFAULT_CONFIG
    })
    expect(
      modal.fields.find(({ path }) => path.length === 1 && path[0] === 'content')
    ).toMatchObject({ kind: 'text', label: 'Content' })
  })
})
