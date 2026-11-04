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

import { REACT_MODULE_POSITIONED_HOST_SOURCE } from './runtime-source'
import type { ReactModuleAdapter, ReactModuleRuntimeOptions } from './types'

function component(
  source: string,
  name: string,
  config: string,
  mount: string,
  options: ReactModuleRuntimeOptions
): string {
  return `${source}
import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'
interface Props extends HTMLAttributes<HTMLDivElement> { config: ${config} }
export default function ${name}({config,className,style,children,...hostProps}:Props){
 const host=useRef<HTMLDivElement>(null)
 const snapshot=JSON.stringify(config)
 ${REACT_MODULE_POSITIONED_HOST_SOURCE}
 useLayoutEffect(()=>{if(!host.current)return;return ${mount}(host.current,JSON.parse(snapshot) as ${config},${options.devMode})},[snapshot])
 return <div {...hostProps} className={className} style={hostStyle}><div ref={host} style={{position:'absolute',inset:0}}/>{children}</div>
}
`
}
export const MARKETPLACE_CATALOG_REACT_MODULE_ADAPTER: ReactModuleAdapter = Object.freeze({
  pluginId: MARKETPLACE_CATALOG_PLUGIN_ID,
  moduleType: MARKETPLACE_CATALOG_MODULE_TYPE,
  componentName: 'OpenPencilMarketplaceCatalog',
  runtimePath: 'src/__openpencil_marketplace_catalog.tsx',
  rootImportPath: './__openpencil_marketplace_catalog',
  nestedImportPath: '../__openpencil_marketplace_catalog',
  dependencies: MARKETPLACE_CATALOG_DEPENDENCIES,
  optimizeDeps: ['valibot'],
  buildRuntime: (options: ReactModuleRuntimeOptions) =>
    component(
      MARKETPLACE_CATALOG_RUNTIME_SOURCE,
      'OpenPencilMarketplaceCatalog',
      'MarketplaceCatalogConfig',
      'mountMarketplaceCatalog',
      options
    )
})
export const COURSE_PLAYER_REACT_MODULE_ADAPTER: ReactModuleAdapter = Object.freeze({
  pluginId: COURSE_PLAYER_PLUGIN_ID,
  moduleType: COURSE_PLAYER_MODULE_TYPE,
  componentName: 'OpenPencilCoursePlayer',
  runtimePath: 'src/__openpencil_course_player.tsx',
  rootImportPath: './__openpencil_course_player',
  nestedImportPath: '../__openpencil_course_player',
  buildRuntime: (options: ReactModuleRuntimeOptions) =>
    component(
      COURSE_PLAYER_RUNTIME_SOURCE,
      'OpenPencilCoursePlayer',
      'CoursePlayerConfig',
      'mountCoursePlayer',
      options
    )
})

export const REMOTE_COURSE_PLAYER_REACT_MODULE_ADAPTER: ReactModuleAdapter = Object.freeze({
  ...COURSE_PLAYER_REACT_MODULE_ADAPTER,
  pluginId: REMOTE_COURSE_PLAYER_PLUGIN_ID,
  componentName: 'OpenPencilRemoteCoursePlayer',
  runtimePath: 'src/__openpencil_remote_course_player.tsx',
  rootImportPath: './__openpencil_remote_course_player',
  nestedImportPath: '../__openpencil_remote_course_player'
})

export const REMOTE_MARKETPLACE_CATALOG_REACT_MODULE_ADAPTER: ReactModuleAdapter = Object.freeze({
  ...MARKETPLACE_CATALOG_REACT_MODULE_ADAPTER,
  pluginId: REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID,
  componentName: 'OpenPencilRemoteMarketplaceCatalog',
  runtimePath: 'src/__openpencil_remote_marketplace_catalog.tsx',
  rootImportPath: './__openpencil_remote_marketplace_catalog',
  nestedImportPath: '../__openpencil_remote_marketplace_catalog'
})
