import { expect, test } from 'bun:test'

import { compile, withDefaults } from '#compiler/index'
import { collectTree } from '#compiler/ir/collect/tree'
import type { IRElement } from '#compiler/ir/types'

import {
  createCoursePlayerModuleFrameOverrides,
  createMarketplaceCatalogModuleFrameOverrides,
  createRemoteCoursePlayerModuleFrameOverrides,
  createRemoteMarketplaceCatalogModuleFrameOverrides
} from '@open-pencil/core/plugins'
import { SceneGraph } from '@open-pencil/scene-graph'

for (const target of ['react', 'vue'] as const) {
  test(`exports bundled and independently installed online controls together in ${target}`, () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Missing page')
    for (const create of [
      createCoursePlayerModuleFrameOverrides,
      createRemoteCoursePlayerModuleFrameOverrides,
      createMarketplaceCatalogModuleFrameOverrides,
      createRemoteMarketplaceCatalogModuleFrameOverrides
    ])
      graph.createNode('FRAME', page.id, create())
    const ir = collectTree(graph, page.id)
    const modules = ir.children
      .filter((child): child is IRElement => child.kind === 'element')
      .map((child) => child.module)
    expect(modules.every((module) => module !== undefined)).toBe(true)
    expect(modules).toHaveLength(4)
    const result = compile({
      graph,
      pageIds: [page.id],
      options: withDefaults({ target, devMode: false })
    })
    expect(
      result.warnings.filter((warning) =>
        /(?:course-player|marketplace-catalog)-module/.test(warning.code)
      )
    ).toEqual([])
    for (const name of ['course_player', 'marketplace_catalog']) {
      const runtime = [...result.files].filter(([path]) =>
        path.includes('__openpencil_' + name + '.')
      )
      expect(runtime).toHaveLength(1)
      expect(runtime[0]?.[1].length).toBeGreaterThan(1000)
    }
    const pageSources = [...result.files]
      .filter(([path]) => path === 'src/App.tsx' || path.startsWith('src/pages/'))
      .map(([, content]) => content)
      .join('\n')
    expect(pageSources.match(/<OpenPencilCoursePlayer\b/g)).toHaveLength(1)
    expect(pageSources.match(/<OpenPencilMarketplaceCatalog\b/g)).toHaveLength(1)
    expect(pageSources.match(/<OpenPencilRemoteCoursePlayer\b/g)).toHaveLength(1)
    expect(pageSources.match(/<OpenPencilRemoteMarketplaceCatalog\b/g)).toHaveLength(1)
  })
}
