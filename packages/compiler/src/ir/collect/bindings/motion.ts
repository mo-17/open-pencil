import type {
  IRAwaitMotionHandler,
  IRPlayMotionHandler,
  IRStopMotionHandler,
  IRToggleMotionHandler
} from '#compiler/ir/types'

import type { ActionDef, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { validateMotionSpec } from '@open-pencil/scene-graph/motion'

import type { ResolveCtx } from './context'

type MotionActionDef = Extract<
  ActionDef,
  { kind: 'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion' }
>

export function isMotionAction(action: ActionDef): action is MotionActionDef {
  return (
    action.kind === 'playMotion' ||
    action.kind === 'stopMotion' ||
    action.kind === 'toggleMotion' ||
    action.kind === 'awaitMotion'
  )
}

export function resolveMotionAction(
  action: MotionActionDef,
  ctx: ResolveCtx
): IRPlayMotionHandler | IRStopMotionHandler | IRToggleMotionHandler | IRAwaitMotionHandler | null {
  const code = motionActionCode(action.kind)
  const targetNodeId =
    typeof action.targetNodeId === 'string' ? action.targetNodeId.trim() : undefined
  if (!targetNodeId) {
    ctx.warnings.push({
      code: `action-${code}-invalid-target`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${action.kind} targetNodeId must be a non-empty string`,
      nodeId: ctx.node.id
    })
    return null
  }

  const trackId = typeof action.trackId === 'string' ? action.trackId.trim() : undefined
  if (action.trackId !== undefined && !trackId) {
    ctx.warnings.push({
      code: `action-${code}-invalid-track`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${action.kind} trackId must be a non-empty string when provided`,
      nodeId: ctx.node.id
    })
    return null
  }

  warnMotionActionTarget(action.kind, targetNodeId, trackId, ctx)

  const reference = { targetNodeId, ...(trackId ? { trackId } : {}) }
  if (action.kind === 'playMotion') return { kind: 'playMotion', ...reference }
  if (action.kind === 'stopMotion') return { kind: 'stopMotion', ...reference }
  if (action.kind === 'toggleMotion') return { kind: 'toggleMotion', ...reference }
  const timeoutMs = action.timeoutMs
  if (
    timeoutMs !== undefined &&
    (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 120_000)
  ) {
    ctx.warnings.push({
      code: 'action-await-motion-invalid-timeout',
      message: `node ${ctx.node.id} ${ctx.eventName} awaitMotion timeoutMs must be from 0 to 120000`,
      nodeId: ctx.node.id
    })
    return null
  }
  return {
    kind: 'awaitMotion',
    ...reference,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    stopOnTimeout: action.stopOnTimeout === true
  }
}

function warnMotionActionTarget(
  kind: 'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion',
  targetNodeId: string,
  trackId: string | undefined,
  ctx: ResolveCtx
): void {
  if (!ctx.graph) return
  const target = ctx.graph.getNode(targetNodeId)
  const prefix = `action-${motionActionCode(kind)}`
  if (!target) {
    ctx.warnings.push({
      code: `${prefix}-unreachable-target`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} references missing target node "${targetNodeId}"`,
      nodeId: ctx.node.id
    })
    return
  }
  const sourcePageId = containingPageId(ctx.node, ctx.graph)
  const targetPageId = containingPageId(target, ctx.graph)
  if (
    sourcePageId &&
    targetPageId !== sourcePageId &&
    !isInstanceSourceTarget(ctx.node, target, ctx.graph)
  ) {
    ctx.warnings.push({
      code: `${prefix}-target-outside-page`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} target "${targetNodeId}" is not rendered on the current output page`,
      nodeId: ctx.node.id
    })
    return
  }
  if (target.motion === undefined) {
    ctx.warnings.push({
      code: `${prefix}-target-without-motion`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} target "${targetNodeId}" has no MotionSpec`,
      nodeId: ctx.node.id
    })
    return
  }
  let validated: ReturnType<typeof validateMotionSpec>
  try {
    validated = validateMotionSpec(target.motion)
  } catch {
    validated = { success: false, issues: [] }
  }
  if (!validated.success) {
    ctx.warnings.push({
      code: `${prefix}-target-invalid-motion`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} target "${targetNodeId}" has an invalid MotionSpec`,
      nodeId: ctx.node.id
    })
    return
  }
  if (trackId && !validated.value.tracks.some((track) => track.id === trackId)) {
    ctx.warnings.push({
      code: `${prefix}-stale-track`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} target "${targetNodeId}" has no motion track "${trackId}"`,
      nodeId: ctx.node.id
    })
  }
}

function motionActionCode(
  kind: 'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion'
): 'play-motion' | 'stop-motion' | 'toggle-motion' | 'await-motion' {
  if (kind === 'playMotion') return 'play-motion'
  if (kind === 'stopMotion') return 'stop-motion'
  if (kind === 'toggleMotion') return 'toggle-motion'
  return 'await-motion'
}

function containingPageId(node: SceneNode, graph: Pick<SceneGraph, 'getNode'>): string | undefined {
  const visited = new Set<string>()
  let current: SceneNode | undefined = node
  while (current && !visited.has(current.id)) {
    if (current.type === 'CANVAS') return current.id
    visited.add(current.id)
    current = current.parentId ? graph.getNode(current.parentId) : undefined
  }
  return undefined
}

/** A clean INSTANCE renders its source component subtree locally even though
 * the source nodes live under the component master's authoring page. */
function isInstanceSourceTarget(
  source: SceneNode,
  target: SceneNode,
  graph: Pick<SceneGraph, 'getNode'>
): boolean {
  if (source.type !== 'INSTANCE' || !source.componentId) return false
  if (target.id === source.componentId) return true
  const visited = new Set<string>()
  let parentId = target.parentId
  while (parentId && !visited.has(parentId)) {
    if (parentId === source.componentId) return true
    visited.add(parentId)
    parentId = graph.getNode(parentId)?.parentId ?? null
  }
  return false
}
