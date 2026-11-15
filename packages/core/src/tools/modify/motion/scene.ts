import { inspectMotionDriverSourceBindings } from '@open-pencil/motion'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  cloneMotionDriverSpec,
  cloneMotionSceneSpec,
  clonePrototypeSpec,
  parseMotionDriverSpec,
  parseMotionSceneSpec,
  parsePrototypeSpec,
  type MotionDriverSpecV1,
  type MotionSceneSpec,
  type PrototypeSpecV1
} from '@open-pencil/scene-graph/motion'

import { graphOf } from '#core/figma-api'
import type { FigmaAPI } from '#core/figma-api'
import { defineTool, type ToolCtx } from '#core/tools/schema'

import { type ModifyResult, parseBoundedJSON, fail } from './parse'

function parseSceneSpecJSON(specJSON: string): ModifyResult<MotionSceneSpec> {
  return parseBoundedJSON(specJSON, 'specJson', 'MotionSceneSpec', parseMotionSceneSpec)
}

function parseDriverSpecJSON(specJSON: string): ModifyResult<MotionDriverSpecV1> {
  return parseBoundedJSON(specJSON, 'specJson', 'MotionDriverSpec', parseMotionDriverSpec)
}

function parsePrototypeSpecJSON(specJSON: string): ModifyResult<PrototypeSpecV1> {
  return parseBoundedJSON(specJSON, 'specJson', 'PrototypeSpec', parsePrototypeSpec)
}

function validateSceneTargets(
  figma: FigmaAPI,
  owner: SceneNode,
  scene: MotionSceneSpec
): ModifyResult<undefined> {
  if (owner.type !== 'CANVAS' && owner.type !== 'FRAME') {
    return fail('Motion scenes may only be attached to a page or frame')
  }
  for (const sequence of scene.sequences) {
    const seen = new Set<string>()
    for (const cue of sequence.cues) {
      if (cue.enabled === false) continue
      const target = graphOf(figma).getNode(cue.targetNodeId)
      if (
        !target ||
        (target.id !== owner.id && !graphOf(figma).isDescendant(target.id, owner.id))
      ) {
        return fail(
          `Motion scene cue ${cue.id} target must be the owner or one of its descendants: ${cue.targetNodeId}`
        )
      }
      if (!target.motion?.tracks.some((track) => track.id === cue.trackId)) {
        return fail(
          `Motion scene cue ${cue.id} references missing track ${cue.trackId} on ${target.id}`
        )
      }
      const key = `${target.id}\u0000${cue.trackId}`
      if (seen.has(key)) {
        return fail(
          `Motion scene sequence ${sequence.id} targets ${target.id}/${cue.trackId} more than once`
        )
      }
      seen.add(key)
    }
  }
  return { ok: true, data: undefined }
}

function isOwnerOrDescendant(figma: FigmaAPI, ownerId: string, nodeId: string): boolean {
  return nodeId === ownerId || graphOf(figma).isDescendant(nodeId, ownerId)
}

function driverSourceNodeIds(spec: MotionDriverSpecV1): string[] {
  const nodeIds: string[] = []
  for (const { source } of spec.drivers) {
    switch (source.kind) {
      case 'drag':
        nodeIds.push(source.handleNodeId)
        break
      case 'visibility':
        nodeIds.push(source.sourceNodeId)
        break
      case 'scroll':
      case 'pointer':
        if (source.sourceNodeId) nodeIds.push(source.sourceNodeId)
        break
    }
  }
  return nodeIds
}

function validateDriverTargets(
  figma: FigmaAPI,
  owner: SceneNode,
  spec: MotionDriverSpecV1
): ModifyResult<undefined> {
  if (owner.type !== 'CANVAS' && owner.type !== 'FRAME') {
    return fail('Motion drivers may only be attached to a page or frame')
  }
  const sourceIssues = inspectMotionDriverSourceBindings(graphOf(figma), owner, spec)
  if (sourceIssues.length > 0) return fail(sourceIssues.map(({ message }) => message).join('; '))
  for (const nodeId of driverSourceNodeIds(spec)) {
    if (!graphOf(figma).getNode(nodeId) || !isOwnerOrDescendant(figma, owner.id, nodeId)) {
      return fail(`Motion driver source must belong to the owner subtree: ${nodeId}`)
    }
  }
  for (const driver of spec.drivers) {
    const target = graphOf(figma).getNode(driver.target.targetNodeId)
    if (!target || !isOwnerOrDescendant(figma, owner.id, target.id)) {
      return fail(
        `Motion driver ${driver.id} target must belong to the owner subtree: ${driver.target.targetNodeId}`
      )
    }
    if (!target.motion?.tracks.some((track) => track.id === driver.target.trackId)) {
      return fail(
        `Motion driver ${driver.id} references missing track ${driver.target.trackId} on ${target.id}`
      )
    }
  }
  return { ok: true, data: undefined }
}

function validatePrototypeTargets(
  figma: FigmaAPI,
  owner: SceneNode,
  spec: PrototypeSpecV1
): ModifyResult<undefined> {
  if (
    spec.connections.some((connection) => connection.trigger.kind === 'click') &&
    (owner.events?.onClick?.length ?? 0) > 0
  ) {
    return fail(
      'Prototype click connections conflict with existing lowcode onClick actions; remove or remap one interaction explicitly'
    )
  }
  for (const connection of spec.connections) {
    const action = connection.action
    if (action.kind !== 'navigate' && action.kind !== 'openOverlay') continue
    const target = graphOf(figma).getNode(action.targetNodeId)
    if (!target) {
      return fail(`Prototype connection ${connection.id} target not found: ${action.targetNodeId}`)
    }
    if (target.type !== 'CANVAS' && target.type !== 'FRAME') {
      return fail(`Prototype connection ${connection.id} target must be a page or frame`)
    }
  }
  return { ok: true, data: undefined }
}

export function updateContractField(
  figma: FigmaAPI,
  nodeId: string,
  changes: Partial<SceneNode>,
  label: string,
  ctx?: ToolCtx
): void {
  if (ctx?.editor) ctx.editor.updateNodeWithUndo(nodeId, changes, label)
  else graphOf(figma).updateNode(nodeId, changes)
}

export function clearContractField(
  figma: FigmaAPI,
  nodeId: string,
  field: 'motionScene' | 'motionDrivers' | 'prototype' | 'transitionKey',
  label: string,
  ctx?: ToolCtx
): void {
  if (ctx?.editor) ctx.editor.updateNodeWithUndo(nodeId, { [field]: undefined }, label)
  else graphOf(figma).clearNodeFields(nodeId, [field])
}

function clearPresentContractField(
  figma: FigmaAPI,
  nodeId: string,
  field: 'motionScene' | 'motionDrivers',
  ownerKind: string,
  label: string,
  ctx?: ToolCtx
): ModifyResult<{ nodeId: string; cleared: boolean }> {
  const owner = graphOf(figma).getNode(nodeId)
  if (!owner) return fail(`${ownerKind} owner not found: ${nodeId}`)
  if (!owner[field]) return { ok: true, data: { nodeId, cleared: false } }
  clearContractField(figma, nodeId, field, label, ctx)
  return { ok: true, data: { nodeId, cleared: true } }
}

export const updateMotionScene = defineTool({
  name: 'update_motion_scene',
  mutates: true,
  description:
    "Replace one page/frame's bounded MotionSceneSpec v1 atomically. Every enabled cue must reference a node in the owner subtree and an existing node-local track. Keyframes remain authoritative on target nodes; arbitrary JavaScript and CSS are rejected.",
  params: {
    nodeId: { type: 'string', description: 'Page or frame Scene node id', required: true },
    specJson: {
      type: 'string',
      description: 'Strict JSON-encoded MotionSceneSpec v1 object',
      required: true
    }
  },
  execute: (
    figma,
    { nodeId, specJson: specJSON },
    ctx
  ): ModifyResult<{ nodeId: string; sequenceCount: number; cueCount: number }> => {
    const owner = graphOf(figma).getNode(nodeId)
    if (!owner) return fail(`Motion scene owner not found: ${nodeId}`)
    const parsed = parseSceneSpecJSON(specJSON)
    if (!parsed.ok) return parsed
    const targetValidation = validateSceneTargets(figma, owner, parsed.data)
    if (!targetValidation.ok) return targetValidation
    const scene = cloneMotionSceneSpec(parsed.data)
    if (ctx?.editor) {
      ctx.editor.updateNodeWithUndo(nodeId, { motionScene: scene }, 'AI: update_motion_scene')
    } else {
      graphOf(figma).updateNode(nodeId, { motionScene: scene })
    }
    return {
      ok: true,
      data: {
        nodeId,
        sequenceCount: scene.sequences.length,
        cueCount: scene.sequences.reduce((total, sequence) => total + sequence.cues.length, 0)
      }
    }
  }
})

export const clearMotionScene = defineTool({
  name: 'clear_motion_scene',
  mutates: true,
  description: 'Remove bounded scene choreography from one page or frame.',
  params: {
    nodeId: { type: 'string', description: 'Page or frame Scene node id', required: true }
  },
  execute: (figma, { nodeId }, ctx) =>
    clearPresentContractField(
      figma,
      nodeId,
      'motionScene',
      'Motion scene',
      'AI: clear_motion_scene',
      ctx
    )
})

export const updateMotionDrivers = defineTool({
  name: 'update_motion_drivers',
  mutates: true,
  description:
    "Replace one page/frame's bounded MotionDriverSpec v1. Every node source and target must belong to the owner subtree, every target track must exist, and variable sources must resolve before the atomic mutation.",
  params: {
    nodeId: { type: 'string', description: 'Page or frame Scene node id', required: true },
    specJson: {
      type: 'string',
      description: 'Strict JSON-encoded MotionDriverSpec v1 object',
      required: true
    }
  },
  execute: (
    figma,
    { nodeId, specJson: specJSON },
    ctx
  ): ModifyResult<{ nodeId: string; driverCount: number }> => {
    const owner = graphOf(figma).getNode(nodeId)
    if (!owner) return fail(`Motion driver owner not found: ${nodeId}`)
    const parsed = parseDriverSpecJSON(specJSON)
    if (!parsed.ok) return parsed
    const targetValidation = validateDriverTargets(figma, owner, parsed.data)
    if (!targetValidation.ok) return targetValidation
    const spec = cloneMotionDriverSpec(parsed.data)
    updateContractField(figma, nodeId, { motionDrivers: spec }, 'AI: update_motion_drivers', ctx)
    return { ok: true, data: { nodeId, driverCount: spec.drivers.length } }
  }
})

export const clearMotionDrivers = defineTool({
  name: 'clear_motion_drivers',
  mutates: true,
  description: 'Remove bounded continuous Motion drivers from one page or frame.',
  params: {
    nodeId: { type: 'string', description: 'Page or frame Scene node id', required: true }
  },
  execute: (figma, { nodeId }, ctx) =>
    clearPresentContractField(
      figma,
      nodeId,
      'motionDrivers',
      'Motion driver',
      'AI: clear_motion_drivers',
      ctx
    )
})

export const updatePrototype = defineTool({
  name: 'update_prototype',
  mutates: true,
  description:
    "Replace one node's bounded OpenPencil PrototypeSpec v1. Destination pages/frames must exist. A click connection is rejected when the same source already has lowcode onClick actions, so routing precedence is never implicit.",
  params: {
    nodeId: { type: 'string', description: 'Prototype source node id', required: true },
    specJson: {
      type: 'string',
      description: 'Strict JSON-encoded PrototypeSpec v1 object',
      required: true
    }
  },
  execute: (
    figma,
    { nodeId, specJson: specJSON },
    ctx
  ): ModifyResult<{ nodeId: string; connectionCount: number }> => {
    const owner = graphOf(figma).getNode(nodeId)
    if (!owner) return fail(`Prototype source not found: ${nodeId}`)
    const parsed = parsePrototypeSpecJSON(specJSON)
    if (!parsed.ok) return parsed
    const targetValidation = validatePrototypeTargets(figma, owner, parsed.data)
    if (!targetValidation.ok) return targetValidation
    const spec = clonePrototypeSpec(parsed.data)
    updateContractField(figma, nodeId, { prototype: spec }, 'AI: update_prototype', ctx)
    return { ok: true, data: { nodeId, connectionCount: spec.connections.length } }
  }
})

export const clearPrototype = defineTool({
  name: 'clear_prototype',
  mutates: true,
  description: 'Remove bounded OpenPencil Prototype connections from one source node.',
  params: {
    nodeId: { type: 'string', description: 'Prototype source node id', required: true }
  },
  execute: (figma, { nodeId }, ctx): ModifyResult<{ nodeId: string; cleared: boolean }> => {
    const owner = graphOf(figma).getNode(nodeId)
    if (!owner) return fail(`Prototype source not found: ${nodeId}`)
    if (!owner.prototype) return { ok: true, data: { nodeId, cleared: false } }
    clearContractField(figma, nodeId, 'prototype', 'AI: clear_prototype', ctx)
    return { ok: true, data: { nodeId, cleared: true } }
  }
})
