import type { IRAttrValue, IRModule } from '#compiler/ir/types'

import {
  BUSINESS_BOARD_MODULE_TYPE,
  MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID
} from '@open-pencil/core/plugins'
import type { SceneNode } from '@open-pencil/scene-graph'

/** Preserve authored language for the reviewed content runtimes' local UI copy. */
export function collectContentModuleLanguage(
  node: SceneNode,
  module: IRModule | null,
  attrs: Record<string, IRAttrValue>
): void {
  if (
    !module ||
    ![
      'markdown',
      'code-block',
      'date-range',
      'data-grid',
      'business-board',
      'tree',
      'popover',
      'walktour',
      'slider',
      'rating',
      'cascader'
    ].includes(module.moduleType) ||
    (module.pluginId !== 'open-pencil.' + module.moduleType &&
      !(
        module.moduleType === BUSINESS_BOARD_MODULE_TYPE &&
        module.pluginId === MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID
      ))
  )
    return
  const language = node.interactiveProps?.lang
  if (typeof language === 'string' && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(language))
    attrs.lang = language
}
