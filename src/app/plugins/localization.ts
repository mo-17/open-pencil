import type { Locale } from '@open-pencil/vue/i18n'

import { ZH_CN_EDITOR_PLUGINS } from './localization/editor'
import type {
  AppPluginLocalizedContributionText,
  AppPluginLocalizedText
} from './localization/entries'
import { ZH_CN_BUNDLED_MODULE_PROPERTY_TEXT } from './localization/module-properties'
import { ZH_CN_SERVICE_PLUGINS } from './localization/services'

export type {
  AppPluginLocalizedContributionText,
  AppPluginLocalizedText
} from './localization/entries'

export interface AppPluginModuleEditorText {
  readonly addItem: string
  readonly removeItem: string
  readonly identifier: string
  readonly title: string
  readonly content: string
  readonly contentChild: string
  readonly contentChildNone: string
  readonly contentChildMissing: string
  readonly contentChildHint: string
  readonly newTab: string
  readonly newSection: string
  count(current: number, maximum: number): string
  item(index: number): string
}

/**
 * Host-owned Simplified Chinese copy for bundled plugins.
 *
 * Signed publisher manifests remain byte-for-byte unchanged. Remote plugins therefore keep their
 * signed publisher copy, while app-bundled identities may opt into reviewed local presentation.
 */
const ZH_CN_BUNDLED_PLUGIN_TEXT = Object.freeze({
  ...ZH_CN_EDITOR_PLUGINS,
  ...ZH_CN_SERVICE_PLUGINS
})

const DEFAULT_MODULE_EDITOR_TEXT: AppPluginModuleEditorText = Object.freeze({
  addItem: 'Add item',
  removeItem: 'Remove',
  identifier: 'Identifier',
  title: 'Title',
  content: 'Content',
  contentChild: 'Content child layer',
  contentChildNone: 'Use text content',
  contentChildMissing: 'Missing or duplicate child layer. Rename or select a unique direct child.',
  contentChildHint:
    'Choose a direct child by its unique layer name. Mapped content replaces text; unmapped children are not rendered.',
  newTab: 'New tab',
  newSection: 'New section',
  count: (current: number, maximum: number) => `${current}/${maximum}`,
  item: (index: number) => `Item ${index}`
})

const ZH_CN_MODULE_EDITOR_TEXT: AppPluginModuleEditorText = Object.freeze({
  addItem: '添加项目',
  removeItem: '删除',
  identifier: '标识符',
  title: '标题',
  content: '内容',
  contentChild: '内容子图层',
  contentChildNone: '使用文本内容',
  contentChildMissing: '子图层不存在或名称重复，请重命名或重新选择唯一的直接子图层。',
  contentChildHint: '按唯一图层名选择直接子图层。映射内容替代文本，未映射子图层不会显示。',
  newTab: '新标签页',
  newSection: '新分区',
  count: (current: number, maximum: number) => `${current}/${maximum} 项`,
  item: (index: number) => `第 ${index} 项`
})

export function localizedAppPluginText(
  pluginId: string,
  locale: Locale | 'en-US'
): AppPluginLocalizedText | undefined {
  return locale === 'zh-CN' ? ZH_CN_BUNDLED_PLUGIN_TEXT[pluginId] : undefined
}

export function localizedAppPluginContributionText(
  pluginId: string,
  contributionId: string,
  locale: Locale | 'en-US'
): AppPluginLocalizedContributionText | undefined {
  return localizedAppPluginText(pluginId, locale)?.contributions[contributionId]
}

export function bundledPluginLocalizedSearchText(pluginId: string): string {
  const text = ZH_CN_BUNDLED_PLUGIN_TEXT[pluginId]
  if (!text) return ''
  return [
    text.name,
    text.description,
    ...Object.values(text.contributions).flatMap((item) => [item.name, item.description])
  ].join('\n')
}

export function appPluginModuleEditorText(locale: Locale): AppPluginModuleEditorText {
  return locale === 'zh-CN' ? ZH_CN_MODULE_EDITOR_TEXT : DEFAULT_MODULE_EDITOR_TEXT
}

export function localizedAppPluginModulePropertyText(
  key: string,
  locale: Locale
): string | undefined {
  return locale === 'zh-CN' ? ZH_CN_BUNDLED_MODULE_PROPERTY_TEXT[key] : undefined
}
