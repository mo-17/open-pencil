import { COURSE_PLAYER_RUNTIME_SOURCE } from '#compiler/adapters/course-player/source'
import {
  MARKETPLACE_CATALOG_DEPENDENCIES,
  MARKETPLACE_CATALOG_RUNTIME_SOURCE
} from '#compiler/adapters/marketplace-catalog/source'

import {
  COURSE_PLAYER_PLUGIN_ID,
  REMOTE_COURSE_PLAYER_PLUGIN_ID,
  COURSE_PLAYER_MODULE_TYPE,
  MARKETPLACE_CATALOG_PLUGIN_ID,
  REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID,
  MARKETPLACE_CATALOG_MODULE_TYPE
} from '@open-pencil/core/plugins'

import { VUE_MEDIA_HOST_SOURCE } from './media-host'
import type { VueModuleAdapter, VueModuleRuntimeOptions } from './types'

function component(
  source: string,
  config: string,
  mount: string,
  options?: VueModuleRuntimeOptions
): string {
  return `<script lang="ts">${source}</script>
<script setup lang="ts">
import { computed, normalizeClass, normalizeStyle, onBeforeUnmount, onMounted, ref, useAttrs, watch } from 'vue'
defineOptions({inheritAttrs:false})
const props=defineProps<{config:${config};lang?:string}>()
${VUE_MEDIA_HOST_SOURCE}
const host=ref<HTMLDivElement|null>(null)
let cleanup:(()=>void)|undefined
const refresh=()=>{cleanup?.();cleanup=host.value?${mount}(host.value,props.config,${options?.devMode === true}):undefined}
onMounted(refresh)
watch(()=>JSON.stringify(props.config),refresh,{flush:'sync'})
onBeforeUnmount(()=>cleanup?.())
</script>
<template><div v-bind="$attrs" :lang="lang" :style="hostStyle"><div ref="host" style="position:absolute;inset:0"/><slot/></div></template>`
}
export const MARKETPLACE_CATALOG_VUE_MODULE_ADAPTER: VueModuleAdapter = Object.freeze({
  pluginId: MARKETPLACE_CATALOG_PLUGIN_ID,
  moduleType: MARKETPLACE_CATALOG_MODULE_TYPE,
  componentName: 'OpenPencilMarketplaceCatalog',
  runtimePath: 'src/__openpencil_marketplace_catalog.vue',
  importPath: '../__openpencil_marketplace_catalog.vue',
  dependencies: MARKETPLACE_CATALOG_DEPENDENCIES,
  optimizeDeps: ['valibot'],
  buildRuntime: (options: VueModuleRuntimeOptions | undefined) =>
    component(
      MARKETPLACE_CATALOG_RUNTIME_SOURCE,
      'MarketplaceCatalogConfig',
      'mountMarketplaceCatalog',
      options
    )
})
export const COURSE_PLAYER_VUE_MODULE_ADAPTER: VueModuleAdapter = Object.freeze({
  pluginId: COURSE_PLAYER_PLUGIN_ID,
  moduleType: COURSE_PLAYER_MODULE_TYPE,
  componentName: 'OpenPencilCoursePlayer',
  runtimePath: 'src/__openpencil_course_player.vue',
  importPath: '../__openpencil_course_player.vue',
  buildRuntime: (options: VueModuleRuntimeOptions | undefined) =>
    component(COURSE_PLAYER_RUNTIME_SOURCE, 'CoursePlayerConfig', 'mountCoursePlayer', options)
})

export const REMOTE_COURSE_PLAYER_VUE_MODULE_ADAPTER: VueModuleAdapter = Object.freeze({
  ...COURSE_PLAYER_VUE_MODULE_ADAPTER,
  pluginId: REMOTE_COURSE_PLAYER_PLUGIN_ID,
  componentName: 'OpenPencilRemoteCoursePlayer',
  runtimePath: 'src/__openpencil_remote_course_player.vue',
  importPath: '../__openpencil_remote_course_player.vue'
})

export const REMOTE_MARKETPLACE_CATALOG_VUE_MODULE_ADAPTER: VueModuleAdapter = Object.freeze({
  ...MARKETPLACE_CATALOG_VUE_MODULE_ADAPTER,
  pluginId: REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID,
  componentName: 'OpenPencilRemoteMarketplaceCatalog',
  runtimePath: 'src/__openpencil_remote_marketplace_catalog.vue',
  importPath: '../__openpencil_remote_marketplace_catalog.vue'
})
