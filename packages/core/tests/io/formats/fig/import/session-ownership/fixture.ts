import { pathToFileURL } from 'node:url'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { repoPath } from '@open-pencil/test-support/paths'

import { type FigPopulationDelta } from '#core/kiwi/fig/population/delta'
import { registerReaderRecovery } from '#core/kiwi/fig/session/document-state'

export const ROOT = repoPath()

export const READ_MODULE_URL = pathToFileURL(
  repoPath('packages/core/src/io/formats/fig/read.ts')
).href

export function hydrationDelta(
  graph: SceneGraph,
  options: { create?: boolean } = {}
): FigPopulationDelta {
  const page = graph.getPages()[0]
  if (!page) throw new Error('Expected page')
  const created: Array<[string, SceneNode]> = []
  if (options.create) {
    const node = {
      ...structuredClone(page),
      id: 'hydrated-node',
      type: 'RECTANGLE',
      name: 'Hydrated node',
      parentId: page.id,
      childIds: []
    } as SceneNode
    created.push([node.id, node])
  }
  return {
    created,
    updated: [[page.id, { name: 'Hydrated page' }]],
    deleted: [],
    populatedRootIds: [page.id]
  }
}

export function registerEmptyReader(graph: SceneGraph): void {
  registerReaderRecovery(graph, new ArrayBuffer(0), {
    sources: graph.getPages(true).map((page) => [page.id, page.id]),
    componentIds: [],
    savedSizeNodeIds: [],
    loadedPageIds: [],
    components: []
  })
}
