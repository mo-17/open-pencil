import {
  MARKETPLACE_CATALOG_PLUGIN,
  MARKETPLACE_CATALOG_MODULE_DEFINITION,
  COURSE_PLAYER_PLUGIN,
  COURSE_PLAYER_MODULE_DEFINITION,
  BUSINESS_BOARD_PLUGIN,
  BUSINESS_BOARD_MODULE_DEFINITION,
  EFFECT_PICK_MODULE_DEFINITION,
  EFFECT_PICK_PLUGIN,
  CASCADER_PLUGIN,
  CASCADER_MODULE_DEFINITION,
  POPOVER_PLUGIN,
  POPOVER_MODULE_DEFINITION,
  TREE_PLUGIN,
  TREE_MODULE_DEFINITION,
  WALKTOUR_PLUGIN,
  WALKTOUR_MODULE_DEFINITION,
  ORG_CHART_PLUGIN,
  ORG_CHART_MODULE_DEFINITION,
  PAGINATION_PLUGIN,
  PAGINATION_MODULE_DEFINITION,
  DESCRIPTIONS_PLUGIN,
  DESCRIPTIONS_MODULE_DEFINITION,
  DATE_RANGE_PLUGIN,
  DATE_RANGE_MODULE_DEFINITION,
  TOOLTIP_PLUGIN,
  TOOLTIP_MODULE_DEFINITION,
  SKELETON_PLUGIN,
  SKELETON_MODULE_DEFINITION,
  EMPTY_STATE_PLUGIN,
  EMPTY_STATE_MODULE_DEFINITION,
  AVATAR_PLUGIN,
  AVATAR_MODULE_DEFINITION,
  BADGE_PLUGIN,
  BADGE_MODULE_DEFINITION,
  TIMELINE_PLUGIN,
  TIMELINE_MODULE_DEFINITION,
  ALERT_PLUGIN,
  ALERT_MODULE_DEFINITION,
  PROGRESS_PLUGIN,
  PROGRESS_MODULE_DEFINITION,
  CHIP_PLUGIN,
  CHIP_MODULE_DEFINITION,
  SLIDER_MODULE_DEFINITION,
  SLIDER_PLUGIN,
  RATING_MODULE_DEFINITION,
  RATING_PLUGIN,
  STEPPER_MODULE_DEFINITION,
  STEPPER_PLUGIN,
  BREADCRUMB_MODULE_DEFINITION,
  BREADCRUMB_PLUGIN,
  ACCORDION_MODULE_DEFINITION,
  ACCORDION_PLUGIN,
  AUDIO_PLAYER_MODULE_DEFINITION,
  AUDIO_PLAYER_PLUGIN,
  CAROUSEL_MODULE_DEFINITION,
  CAROUSEL_PLUGIN,
  CHART_MODULE_DEFINITION,
  CHART_PLUGIN,
  CODE_BLOCK_MODULE_DEFINITION,
  CODE_BLOCK_PLUGIN,
  DATA_GRID_MODULE_DEFINITION,
  DATA_GRID_PLUGIN,
  DROPDOWN_MENU_MODULE_DEFINITION,
  DROPDOWN_MENU_PLUGIN,
  HTML_MODULE_DEFINITION,
  HTML_PLUGIN,
  MAP_MODULE_DEFINITION,
  MAP_PLUGIN,
  MARKDOWN_MODULE_DEFINITION,
  MARKDOWN_PLUGIN,
  MODAL_MODULE_DEFINITION,
  MODAL_PLUGIN,
  LOTTIE_MODULE_DEFINITION,
  LOTTIE_PLUGIN,
  PDF_VIEWER_MODULE_DEFINITION,
  PDF_VIEWER_PLUGIN,
  QR_BARCODE_MODULE_DEFINITION,
  QR_BARCODE_PLUGIN,
  RICH_TEXT_MODULE_DEFINITION,
  RICH_TEXT_PLUGIN,
  SLIDE_MENU_MODULE_DEFINITION,
  SLIDE_MENU_PLUGIN,
  TABLE_MODULE_DEFINITION,
  TABLE_PLUGIN,
  TABS_MODULE_DEFINITION,
  TABS_PLUGIN,
  UPLOAD_BUTTON_MODULE_DEFINITION,
  UPLOAD_BUTTON_PLUGIN,
  VIDEO_MODULE_DEFINITION,
  VIDEO_PLUGIN,
  VR_TOUR_MODULE_DEFINITION,
  VR_TOUR_PLUGIN
} from '@open-pencil/core/plugins'

import type { AppPluginCatalogEntry } from '../types'
import { bundledModuleManifest } from './manifest'

export function bundledModuleEntries(): AppPluginCatalogEntry[] {
  return [
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        EFFECT_PICK_PLUGIN,
        EFFECT_PICK_MODULE_DEFINITION,
        'open-pencil.effect-pick'
      ),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        VR_TOUR_PLUGIN,
        VR_TOUR_MODULE_DEFINITION,
        'open-pencil.vr-tour'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(MAP_PLUGIN, MAP_MODULE_DEFINITION, 'open-pencil.map'),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(CHART_PLUGIN, CHART_MODULE_DEFINITION, 'open-pencil.chart')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        RICH_TEXT_PLUGIN,
        RICH_TEXT_MODULE_DEFINITION,
        'open-pencil.rich-text'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(HTML_PLUGIN, HTML_MODULE_DEFINITION, 'open-pencil.html')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(VIDEO_PLUGIN, VIDEO_MODULE_DEFINITION, 'open-pencil.video')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        MARKETPLACE_CATALOG_PLUGIN,
        MARKETPLACE_CATALOG_MODULE_DEFINITION,
        'open-pencil.marketplace-catalog'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        COURSE_PLAYER_PLUGIN,
        COURSE_PLAYER_MODULE_DEFINITION,
        'open-pencil.course-player'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(TABLE_PLUGIN, TABLE_MODULE_DEFINITION, 'open-pencil.table')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        SLIDE_MENU_PLUGIN,
        SLIDE_MENU_MODULE_DEFINITION,
        'open-pencil.slide-menu'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        DROPDOWN_MENU_PLUGIN,
        DROPDOWN_MENU_MODULE_DEFINITION,
        'open-pencil.dropdown-menu'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        UPLOAD_BUTTON_PLUGIN,
        UPLOAD_BUTTON_MODULE_DEFINITION,
        'open-pencil.upload-button'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(ALERT_PLUGIN, ALERT_MODULE_DEFINITION, 'open-pencil.alert')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        POPOVER_PLUGIN,
        POPOVER_MODULE_DEFINITION,
        'open-pencil.popover'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(TREE_PLUGIN, TREE_MODULE_DEFINITION, 'open-pencil.tree')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        CASCADER_PLUGIN,
        CASCADER_MODULE_DEFINITION,
        'open-pencil.cascader'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        WALKTOUR_PLUGIN,
        WALKTOUR_MODULE_DEFINITION,
        'open-pencil.walktour'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        ORG_CHART_PLUGIN,
        ORG_CHART_MODULE_DEFINITION,
        'open-pencil.org-chart'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        PAGINATION_PLUGIN,
        PAGINATION_MODULE_DEFINITION,
        'open-pencil.pagination'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        DESCRIPTIONS_PLUGIN,
        DESCRIPTIONS_MODULE_DEFINITION,
        'open-pencil.descriptions'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        DATE_RANGE_PLUGIN,
        DATE_RANGE_MODULE_DEFINITION,
        'open-pencil.date-range'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        PROGRESS_PLUGIN,
        PROGRESS_MODULE_DEFINITION,
        'open-pencil.progress'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(CHIP_PLUGIN, CHIP_MODULE_DEFINITION, 'open-pencil.chip')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        TOOLTIP_PLUGIN,
        TOOLTIP_MODULE_DEFINITION,
        'open-pencil.tooltip'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        SKELETON_PLUGIN,
        SKELETON_MODULE_DEFINITION,
        'open-pencil.skeleton'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        EMPTY_STATE_PLUGIN,
        EMPTY_STATE_MODULE_DEFINITION,
        'open-pencil.empty-state'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        BUSINESS_BOARD_PLUGIN,
        BUSINESS_BOARD_MODULE_DEFINITION,
        'open-pencil.business-board'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(AVATAR_PLUGIN, AVATAR_MODULE_DEFINITION, 'open-pencil.avatar')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(BADGE_PLUGIN, BADGE_MODULE_DEFINITION, 'open-pencil.badge')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        TIMELINE_PLUGIN,
        TIMELINE_MODULE_DEFINITION,
        'open-pencil.timeline'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(SLIDER_PLUGIN, SLIDER_MODULE_DEFINITION, 'open-pencil.slider')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(RATING_PLUGIN, RATING_MODULE_DEFINITION, 'open-pencil.rating')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        STEPPER_PLUGIN,
        STEPPER_MODULE_DEFINITION,
        'open-pencil.stepper'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        BREADCRUMB_PLUGIN,
        BREADCRUMB_MODULE_DEFINITION,
        'open-pencil.breadcrumb'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(MODAL_PLUGIN, MODAL_MODULE_DEFINITION, 'open-pencil.modal')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(LOTTIE_PLUGIN, LOTTIE_MODULE_DEFINITION, 'open-pencil.lottie')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        CAROUSEL_PLUGIN,
        CAROUSEL_MODULE_DEFINITION,
        'open-pencil.carousel'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        DATA_GRID_PLUGIN,
        DATA_GRID_MODULE_DEFINITION,
        'open-pencil.data-grid'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(TABS_PLUGIN, TABS_MODULE_DEFINITION, 'open-pencil.tabs')
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        ACCORDION_PLUGIN,
        ACCORDION_MODULE_DEFINITION,
        'open-pencil.accordion'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        QR_BARCODE_PLUGIN,
        QR_BARCODE_MODULE_DEFINITION,
        'open-pencil.qr-barcode'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        MARKDOWN_PLUGIN,
        MARKDOWN_MODULE_DEFINITION,
        'open-pencil.markdown'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        CODE_BLOCK_PLUGIN,
        CODE_BLOCK_MODULE_DEFINITION,
        'open-pencil.code-block'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        PDF_VIEWER_PLUGIN,
        PDF_VIEWER_MODULE_DEFINITION,
        'open-pencil.pdf-viewer'
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledModuleManifest(
        AUDIO_PLAYER_PLUGIN,
        AUDIO_PLAYER_MODULE_DEFINITION,
        'open-pencil.audio-player'
      )
    }
  ]
}
