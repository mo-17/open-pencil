import type { IRElement, IRTree } from '#compiler/ir/types'

import { withDefaults } from '@open-pencil/compiler'

export function flutterOptions(router: 'flutter-router' | 'none' = 'none') {
  return withDefaults({
    packageName: 'flutter-demo',
    productName: 'Flutter 演示',
    target: 'flutter',
    router,
    devMode: true
  })
}

export function textFile(files: ReadonlyMap<string, string | Uint8Array>, path: string): string {
  const value = files.get(path)
  if (typeof value !== 'string') throw new Error(`Missing text file: ${path}`)
  return value
}

export function pageFile(
  files: ReadonlyMap<string, string | Uint8Array>,
  includes?: string
): string {
  const entry = [...files.entries()].find(
    ([path, value]) =>
      path.startsWith('lib/pages/') &&
      path.endsWith('.dart') &&
      typeof value === 'string' &&
      (includes === undefined || value.includes(includes))
  )
  if (!entry || typeof entry[1] !== 'string') throw new Error('Missing generated Flutter page')
  return entry[1]
}

export function minimalIr(overrides: Partial<IRTree> = {}): IRTree {
  return {
    pageId: 'page',
    pageName: 'Page',
    usesRouteParams: false,
    children: [],
    states: [],
    docStates: [],
    docStateReads: [],
    docStateWrites: [],
    warnings: [],
    ...overrides
  }
}

export function element(overrides: Partial<IRElement> = {}): IRElement {
  return {
    kind: 'element',
    sourceId: 'element',
    tag: 'div',
    className: '',
    attrs: {},
    children: [],
    ...overrides
  }
}
