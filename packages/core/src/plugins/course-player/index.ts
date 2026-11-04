import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import * as contract from '#core/plugins/module-contract'
import { createModuleFrameOverrides } from '#core/plugins/module-frame'

import { coursePlayerConfigSchema } from './schema'

export { COURSE_PLAYER_LIMITS } from './limits'

export type CoursePlayerConfig = v.InferOutput<typeof coursePlayerConfigSchema>
export type CourseChapter = CoursePlayerConfig['chapters'][number]
export const COURSE_PLAYER_PLUGIN_ID = 'open-pencil.course-player'
export const REMOTE_COURSE_PLAYER_PLUGIN_ID = 'marketplace.course-player'
export const COURSE_PLAYER_MODULE_TYPE = 'course-player'
export const COURSE_PLAYER_DEFAULT_CONFIG: Readonly<CoursePlayerConfig> = Object.freeze({
  title: '低代码实操课程',
  src: '',
  poster: '',
  resourceUrl: '',
  resourceLabel: '下载练习项目',
  remember: true,
  progressKey: 'my-course',
  accentColor: '#17695B',
  chapters: [
    { title: '课程介绍', seconds: 0 },
    { title: '放置控件', seconds: 60 },
    { title: '验证运行结果', seconds: 180 }
  ]
})
export function parseCoursePlayerConfig(value: unknown) {
  const result = v.safeParse(coursePlayerConfigSchema, value)
  return result.success
    ? { ok: true as const, config: result.output }
    : { ok: false as const, reason: result.issues[0].message }
}
const CONTRACT: contract.ModuleContract<CoursePlayerConfig> = {
  pluginId: COURSE_PLAYER_PLUGIN_ID,
  moduleType: COURSE_PLAYER_MODULE_TYPE,
  configVersion: 1,
  displayName: 'Course player',
  defaultConfig: COURSE_PLAYER_DEFAULT_CONFIG,
  parseConfig: parseCoursePlayerConfig
}
export function createCoursePlayerModuleInstance(config?: unknown) {
  return contract.createContractModuleInstance(CONTRACT, config)
}
export function resolveCoursePlayerModule(value: unknown) {
  return contract.resolveContractModule(value, CONTRACT)
}
export function createCoursePlayerModuleFrameOverrides(config?: unknown): Partial<SceneNode> {
  return createModuleFrameOverrides({
    name: 'Course player',
    defaultSize: { width: 1120, height: 650 },
    fillColor: { r: 0.96, g: 0.97, b: 0.95, a: 1 },
    strokeColor: { r: 0.86, g: 0.89, b: 0.87, a: 1 },
    module: createCoursePlayerModuleInstance(config)
  })
}
export const COURSE_PLAYER_MODULE_DEFINITION = contract.createContractModuleDefinition(CONTRACT, {
  name: 'Course player',
  description:
    'Public HTTPS video, ordered chapters, browser resume progress and a practice download. No learner account or server storage.',
  i18nNameKey: 'coursePlayerName',
  i18nDescriptionKey: 'coursePlayerDescription',
  defaultSize: { width: 1120, height: 650 },
  fields: [
    { path: ['title'], kind: 'text', label: '课程标题' },
    { path: ['src'], kind: 'text', label: '视频 URL' },
    { path: ['poster'], kind: 'text', label: '封面 URL' },
    { path: ['resourceUrl'], kind: 'text', label: '练习附件 URL' },
    { path: ['resourceLabel'], kind: 'text', label: '附件按钮文字' },
    { path: ['remember'], kind: 'boolean', label: '保存浏览器学习进度' },
    { path: ['progressKey'], kind: 'text', label: '课程进度标识' },
    { path: ['accentColor'], kind: 'color', label: '主题色' },
    { path: ['chapters'], kind: 'json', label: '课程章节' }
  ],
  createInstance: createCoursePlayerModuleInstance,
  createFrameOverrides: createCoursePlayerModuleFrameOverrides,
  resolve: resolveCoursePlayerModule
})
export const COURSE_PLAYER_PLUGIN = contract.createSingleModulePlugin(
  COURSE_PLAYER_PLUGIN_ID,
  'OpenPencil Course player',
  COURSE_PLAYER_MODULE_DEFINITION
)

const REMOTE_CONTRACT: contract.ModuleContract<CoursePlayerConfig> = {
  ...CONTRACT,
  pluginId: REMOTE_COURSE_PLAYER_PLUGIN_ID
}
export function createRemoteCoursePlayerModuleInstance(config?: unknown) {
  return contract.createContractModuleInstance(REMOTE_CONTRACT, config)
}
export function resolveRemoteCoursePlayerModule(value: unknown) {
  return contract.resolveContractModule(value, REMOTE_CONTRACT)
}
export function createRemoteCoursePlayerModuleFrameOverrides(config?: unknown): Partial<SceneNode> {
  return {
    ...createCoursePlayerModuleFrameOverrides(config),
    interactiveProps: { module: createRemoteCoursePlayerModuleInstance(config) }
  }
}
export const REMOTE_COURSE_PLAYER_MODULE_DEFINITION = contract.createContractModuleDefinition(
  REMOTE_CONTRACT,
  {
    ...COURSE_PLAYER_MODULE_DEFINITION,
    i18nNameKey: 'coursePlayerName',
    i18nDescriptionKey: 'coursePlayerDescription',
    createInstance: createRemoteCoursePlayerModuleInstance,
    createFrameOverrides: createRemoteCoursePlayerModuleFrameOverrides,
    resolve: resolveRemoteCoursePlayerModule
  }
)
export const REMOTE_COURSE_PLAYER_PLUGIN = contract.createSingleModulePlugin(
  REMOTE_COURSE_PLAYER_PLUGIN_ID,
  'OpenPencil Course player (Marketplace)',
  REMOTE_COURSE_PLAYER_MODULE_DEFINITION
)
