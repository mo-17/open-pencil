import { SLIDE_MENU_MODULE_TYPE, SLIDE_MENU_PLUGIN_ID } from '@open-pencil/core/plugins'

import { SLIDE_MENU_RUNTIME } from './slide-menu/runtime'
import type { ReactModuleAdapter, ReactModuleRuntimeOptions } from './types'

export function buildOpenPencilSlideMenuComponent(options?: ReactModuleRuntimeOptions): string {
  if (!options?.microfrontend) return SLIDE_MENU_RUNTIME
  return SLIDE_MENU_RUNTIME.replace(
    "import { createPortal } from 'react-dom'",
    "import { createPortal } from 'react-dom'\nimport { microfrontendPortalTarget } from './__microfrontend-context'"
  ).replace(
    '          document.body\n        )',
    '          microfrontendPortalTarget() ?? document.body\n        )'
  )
}

export const SLIDE_MENU_REACT_MODULE_ADAPTER: ReactModuleAdapter = Object.freeze({
  pluginId: SLIDE_MENU_PLUGIN_ID,
  moduleType: SLIDE_MENU_MODULE_TYPE,
  componentName: 'OpenPencilSlideMenu',
  runtimePath: 'src/__openpencil_slide_menu.tsx',
  rootImportPath: './__openpencil_slide_menu',
  nestedImportPath: '../__openpencil_slide_menu',
  buildRuntime: buildOpenPencilSlideMenuComponent
})
