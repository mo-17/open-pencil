import { collectTree } from '#compiler/ir/collect/tree'
import type { IREventHandler } from '#compiler/ir/types'

import { SceneGraph, type ActionDef } from '@open-pencil/scene-graph'

export function makeGraph(opts: {
  docStates?: { id: string; name: string; type: 'string' | 'object'; defaultValue: unknown }[]
  onClick?: ActionDef[]
  workflows?: { id: string; name: string; params?: string[]; actions: ActionDef[] }[]
}): { graph: SceneGraph; pageId: string } {
  const graph = new SceneGraph()
  graph.updateNode(graph.rootId, {
    lowcodeDocumentState: opts.docStates ?? [],
    ...(opts.workflows ? { lowcodeWorkflows: opts.workflows } : {})
  })
  const page = graph.getPages()[0]
  if (opts.onClick) graph.createNode('BUTTON', page.id, { events: { onClick: opts.onClick } })
  return { graph, pageId: page.id }
}

export function onClickHandlers(graph: SceneGraph, pageId: string): IREventHandler[] {
  const ir = collectTree(graph, pageId)
  const button = ir.children[0]
  if (!button || button.kind !== 'element') throw new Error('expected element')
  return button.events?.onClick ?? []
}
