import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

export function placeFixtureFrame(
  graph: SceneGraph,
  pageId: string,
  x: number,
  { y, width, height }: { y: number; width: number; height: number },
  overrides: Partial<SceneNode>
) {
  return graph.createNode('FRAME', pageId, { ...overrides, x, y, width, height })
}
