import type { SceneNode } from '@open-pencil/scene-graph'

import { resolveEvents } from '../bindings'
import { collectPrototypeDecoration } from '../prototype'
import type { WalkCtx } from './context'

export function collectNodeEvents(node: SceneNode, ctx: WalkCtx, eventNode = node) {
  const events = resolveEvents(
    eventNode,
    ctx.states,
    ctx.warnings,
    ctx.docStates,
    ctx.docStateWrites,
    ctx.inScope,
    ctx.docStateReads,
    ctx.workflows,
    ctx.serverWorkflows,
    ctx.graph,
    ctx.backendApplication
  )
  const prototype = collectPrototypeDecoration(
    node,
    ctx.prototypeContext,
    (eventNode.events?.onClick?.length ?? 0) > 0
  )
  return { events, prototype }
}
