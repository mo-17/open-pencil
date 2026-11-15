import { expect } from 'bun:test'

import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { importLibraryComponent, publishLibraryComponent } from '@open-pencil/scene-graph/libraries'

export function nestedImageFill(imageHash: string): Fill {
  return {
    type: 'IMAGE',
    color: { r: 0, g: 0, b: 0, a: 1 },
    opacity: 1,
    visible: true,
    imageHash,
    imageScaleMode: 'FILL'
  }
}

export function graphCreateTitle(graph: SceneGraph, parentId: string, text: string) {
  return graph.createNode('TEXT', parentId, { name: 'Title', text })
}

export function createImportedCard() {
  const sourceGraph = new SceneGraph()
  const sourcePage = sourceGraph.getPages()[0]
  const component = sourceGraph.createNode('COMPONENT', sourcePage.id, { name: 'Card' })
  graphCreateTitle(sourceGraph, component.id, 'Hello')
  const first = publishLibraryComponent(sourceGraph, {
    componentId: component.id,
    libraryId: 'design-system',
    libraryName: 'Design System',
    componentKey: 'component-card',
    source: { kind: 'file', ref: './design-system.fig' }
  })
  expect('error' in first).toBe(false)
  if ('error' in first) throw new Error(first.error)
  const targetGraph = new SceneGraph()
  const imported = importLibraryComponent({
    sourceGraph,
    targetGraph,
    manifest: first.manifest,
    componentKey: 'component-card'
  })
  expect('error' in imported).toBe(false)
  if ('error' in imported) throw new Error(imported.error)
  return {
    sourceGraph,
    targetGraph,
    component,
    first,
    importedNodeId: imported.importedNodeId
  }
}
