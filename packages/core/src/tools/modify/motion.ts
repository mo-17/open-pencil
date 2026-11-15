import { inspectMotionNodeCapabilities } from '@open-pencil/motion'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  assertMotionStaggerBatch,
  cloneMotionSpec,
  createMotionPreset,
  instantiateMotionRecipe,
  isMotionPresetId,
  MOTION_PRESET_IDS,
  MOTION_STAGGER_DIRECTIONS,
  MOTION_STAGGER_RHYTHMS,
  parseMotionTransitionKey,
  parseMotionRecipe,
  parseMotionSpec,
  type MotionPresetParameters,
  type MotionRecipe,
  type MotionRecipeInstantiationInput,
  type MotionSpec,
  type MotionStaggerDirection,
  type MotionStaggerOptions,
  type MotionStaggerRhythm,
  type MotionTransitionKey,
  withMotionStagger
} from '@open-pencil/scene-graph/motion'

import { graphOf } from '#core/figma-api'
import type { FigmaAPI } from '#core/figma-api'
import { defineTool, type ParamDef, type ToolCtx } from '#core/tools/schema'

import { type ModifyResult, fail, validationError, parseBoundedJSON } from './motion/parse'
import { updateContractField, clearContractField } from './motion/scene'
export {
  updateMotionScene,
  clearMotionScene,
  updateMotionDrivers,
  clearMotionDrivers,
  updatePrototype,
  clearPrototype
} from './motion/scene'

interface TargetArgs {
  nodeId?: string
  nodeIds?: string[]
}

interface StaggerArgs {
  staggerMs?: number
  direction?: string
  rhythm?: string
}

export interface MotionTarget {
  nodeId: string
  motion: MotionSpec | undefined
}

function resolveTargetIds(figma: FigmaAPI, args: TargetArgs): ModifyResult<string[]> {
  const requested = [
    ...(typeof args.nodeId === 'string' && args.nodeId.length > 0 ? [args.nodeId] : []),
    ...(Array.isArray(args.nodeIds) ? args.nodeIds : [])
  ]
  const ids = [...new Set(requested)]
  if (ids.length === 0) return fail('Provide nodeId and/or at least one nodeIds entry')
  const emptyId = ids.find((id) => typeof id !== 'string' || id.length === 0)
  if (emptyId !== undefined) return fail('Motion target ids must be non-empty strings')
  const missing = ids.filter((id) => !graphOf(figma).getNode(id))
  if (missing.length > 0) return fail(`Motion target node(s) not found: ${missing.join(', ')}`)
  return { ok: true, data: ids }
}

function nodeMotionChanges(node: SceneNode, motion: MotionSpec | undefined): Partial<SceneNode> {
  const authored = motion ? cloneMotionSpec(motion) : undefined
  if (node.type !== 'INSTANCE') return { motion: authored }
  return {
    motion: authored,
    overrides: {
      ...node.overrides,
      motion: authored ? cloneMotionSpec(authored) : null
    }
  }
}

function applyGraphMotion(figma: FigmaAPI, node: SceneNode, motion: MotionSpec | undefined): void {
  const changes = nodeMotionChanges(node, motion)
  if (motion) {
    graphOf(figma).updateNode(node.id, changes)
    return
  }
  if (node.type === 'INSTANCE') graphOf(figma).updateNode(node.id, { overrides: changes.overrides })
  graphOf(figma).clearNodeFields(node.id, ['motion'])
}

export function applyMotionToTargets(
  figma: FigmaAPI,
  targets: readonly MotionTarget[],
  label: string,
  ctx?: ToolCtx
): void {
  const editor = ctx?.editor
  if (editor) {
    const apply = () => {
      for (const target of targets) {
        const node = editor.graph.getNode(target.nodeId)
        if (!node) continue
        editor.updateNodeWithUndo(target.nodeId, nodeMotionChanges(node, target.motion), label)
      }
    }
    if (targets.length > 1) editor.undo.runBatch(label, apply)
    else apply()
    return
  }

  for (const target of targets) {
    const node = graphOf(figma).getNode(target.nodeId)
    if (node) applyGraphMotion(figma, node, target.motion)
  }
}

function staggerOptions(args: StaggerArgs): ModifyResult<MotionStaggerOptions | null> {
  if (args.staggerMs === undefined) {
    if (args.direction !== undefined || args.rhythm !== undefined) {
      return fail('direction and rhythm require staggerMs')
    }
    return { ok: true, data: null }
  }
  if (!Number.isFinite(args.staggerMs) || args.staggerMs < 0) {
    return fail('staggerMs must be a finite non-negative number')
  }
  if (
    args.direction !== undefined &&
    !(MOTION_STAGGER_DIRECTIONS as readonly string[]).includes(args.direction)
  ) {
    return fail(`Unknown stagger direction: ${args.direction}`)
  }
  if (
    args.rhythm !== undefined &&
    !(MOTION_STAGGER_RHYTHMS as readonly string[]).includes(args.rhythm)
  ) {
    return fail(`Unknown stagger rhythm: ${args.rhythm}`)
  }
  return {
    ok: true,
    data: {
      stepMs: args.staggerMs,
      ...(args.direction ? { direction: args.direction as MotionStaggerDirection } : {}),
      ...(args.rhythm ? { rhythm: args.rhythm as MotionStaggerRhythm } : {})
    }
  }
}

function compareNodeIds(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function spatialTargetOrder(figma: FigmaAPI, nodeIds: readonly string[]): string[] {
  return nodeIds
    .map((nodeId) => ({ nodeId, position: graphOf(figma).getAbsolutePosition(nodeId) }))
    .sort(
      (left, right) =>
        left.position.y - right.position.y ||
        left.position.x - right.position.x ||
        compareNodeIds(left.nodeId, right.nodeId)
    )
    .map(({ nodeId }) => nodeId)
}

function buildMotionTargets(
  figma: FigmaAPI,
  nodeIds: readonly string[],
  motion: MotionSpec,
  args: StaggerArgs
): ModifyResult<MotionTarget[]> {
  const stagger = staggerOptions(args)
  if (!stagger.ok) return stagger
  const options = stagger.data
  if (!options) {
    return {
      ok: true,
      data: nodeIds.map((nodeId) => ({ nodeId, motion: cloneMotionSpec(motion) }))
    }
  }

  const ordered = spatialTargetOrder(figma, nodeIds)
  try {
    assertMotionStaggerBatch(motion, ordered.length, options)
    return {
      ok: true,
      data: ordered.map((nodeId, index) => ({
        nodeId,
        motion: withMotionStagger(motion, index, ordered.length, options)
      }))
    }
  } catch (error) {
    return fail(`Invalid motion stagger: ${validationError(error)}`)
  }
}

function parseSpecJSON(specJSON: string): ModifyResult<MotionSpec> {
  return parseBoundedJSON(specJSON, 'specJson', 'MotionSpec', parseMotionSpec)
}

export function validateMotionNodeCapabilities(
  node: SceneNode,
  spec: MotionSpec
): ModifyResult<undefined> {
  const diagnostics = inspectMotionNodeCapabilities(node, spec).map(
    ({ path, message }) => `${path}: ${message}`
  )
  return diagnostics.length > 0
    ? fail(`MotionSpec is incompatible with node ${node.id}: ${diagnostics.join('; ')}`)
    : { ok: true, data: undefined }
}

function parseRecipeJSON(recipeJSON: string): ModifyResult<MotionRecipe> {
  return parseBoundedJSON(recipeJSON, 'recipeJson', 'Motion Recipe', parseMotionRecipe)
}

function parseRecipeInputJSON(
  roleMappingJSON: string,
  parametersJSON: string | undefined
): ModifyResult<MotionRecipeInstantiationInput> {
  const parsedRoleMapping = parseBoundedJSON(
    roleMappingJSON,
    'roleMappingJson',
    'Motion Recipe role mapping',
    (value) => value
  )
  if (!parsedRoleMapping.ok) return parsedRoleMapping
  const parsedParameters =
    parametersJSON === undefined
      ? ({ ok: true, data: undefined } as const)
      : parseBoundedJSON(
          parametersJSON,
          'parametersJson',
          'Motion Recipe parameters',
          (value) => value
        )
  if (!parsedParameters.ok) return parsedParameters
  const roleMapping = parsedRoleMapping.data
  const parameters = parsedParameters.data
  if (typeof roleMapping !== 'object' || roleMapping === null || Array.isArray(roleMapping)) {
    return fail('roleMappingJson must encode an object of role ids to node id arrays')
  }
  if (
    parameters !== undefined &&
    (typeof parameters !== 'object' || parameters === null || Array.isArray(parameters))
  ) {
    return fail('parametersJson must encode an object of numeric parameter overrides')
  }
  return {
    ok: true,
    data: {
      roleMapping: roleMapping as Record<string, readonly string[]>,
      ...(parameters === undefined ? {} : { parameters: parameters as Record<string, number> })
    }
  }
}

const staggerParams = {
  staggerMs: {
    type: 'number',
    description: 'Optional non-negative delay step between spatially sorted targets'
  },
  direction: {
    type: 'string',
    description: 'Optional stagger direction; requires staggerMs',
    enum: [...MOTION_STAGGER_DIRECTIONS]
  },
  rhythm: {
    type: 'string',
    description: 'Optional stagger rhythm; requires staggerMs',
    enum: [...MOTION_STAGGER_RHYTHMS]
  }
} satisfies Record<string, ParamDef>

function presetParameters(args: {
  durationMs?: number
  delayMs?: number
  distance?: number
  intensity?: number
}): MotionPresetParameters {
  const parameters: MotionPresetParameters = {}
  if (args.durationMs !== undefined) parameters.durationMs = args.durationMs
  if (args.delayMs !== undefined) parameters.delayMs = args.delayMs
  if (args.distance !== undefined) parameters.distance = args.distance
  if (args.intensity !== undefined) parameters.intensity = args.intensity
  return parameters
}

export const applyMotionPreset = defineTool({
  name: 'apply_motion_preset',
  mutates: true,
  description:
    'Apply one safe built-in MotionSpec preset to one or many nodes atomically. Supply nodeId, nodeIds, or both. Optional numeric parameters are validated by the selected preset; optional stagger settings sort targets by absolute y, x, then id. Unsupported input returns an error without changing any target. No JavaScript or CSS is accepted.',
  params: {
    nodeId: { type: 'string', description: 'Single Scene node id' },
    nodeIds: { type: 'string[]', description: 'Additional Scene node ids' },
    preset: {
      type: 'string',
      description: 'Built-in preset id from list_motion_presets',
      required: true,
      enum: [...MOTION_PRESET_IDS]
    },
    durationMs: { type: 'number', description: 'Optional duration override in milliseconds' },
    delayMs: { type: 'number', description: 'Optional delay override in milliseconds' },
    distance: { type: 'number', description: 'Optional translation-distance override' },
    intensity: { type: 'number', description: 'Optional scale/intensity override' },
    ...staggerParams
  },
  execute: (figma, args, ctx): ModifyResult<{ nodeIds: string[]; preset: string }> => {
    const targets = resolveTargetIds(figma, args)
    if (!targets.ok) return targets
    if (!isMotionPresetId(args.preset)) return fail(`Unknown motion preset: ${args.preset}`)

    let motion: MotionSpec
    try {
      motion = createMotionPreset(args.preset, presetParameters(args))
    } catch (error) {
      return fail(`Invalid motion preset parameters: ${validationError(error)}`)
    }
    const staggered = buildMotionTargets(figma, targets.data, motion, args)
    if (!staggered.ok) return staggered
    applyMotionToTargets(figma, staggered.data, 'AI: apply_motion_preset', ctx)
    return {
      ok: true,
      data: { nodeIds: staggered.data.map((target) => target.nodeId), preset: args.preset }
    }
  }
})

export const applyMotionSpec = defineTool({
  name: 'apply_motion_spec',
  mutates: true,
  description:
    'Apply one strictly validated MotionSpec v1/v2/v3 JSON value of at most 1 MiB to one or many nodes atomically. Optional stagger settings add bounded per-target delays after sorting targets by absolute y, x, then id. Instance targets retain an explicit motion override. No JavaScript or CSS is accepted.',
  params: {
    nodeId: { type: 'string', description: 'Single Scene node id' },
    nodeIds: { type: 'string[]', description: 'Additional Scene node ids' },
    specJson: {
      type: 'string',
      description: 'Strict JSON-encoded MotionSpec v1/v2/v3 object',
      required: true
    },
    ...staggerParams
  },
  execute: (figma, args, ctx): ModifyResult<{ nodeIds: string[]; trackCount: number }> => {
    const targets = resolveTargetIds(figma, args)
    if (!targets.ok) return targets
    const motion = parseSpecJSON(args.specJson)
    if (!motion.ok) return motion
    for (const nodeId of targets.data) {
      const node = graphOf(figma).getNode(nodeId)
      if (!node) continue
      const compatible = validateMotionNodeCapabilities(node, motion.data)
      if (!compatible.ok) return compatible
    }
    const staggered = buildMotionTargets(figma, targets.data, motion.data, args)
    if (!staggered.ok) return staggered
    applyMotionToTargets(figma, staggered.data, 'AI: apply_motion_spec', ctx)
    return {
      ok: true,
      data: {
        nodeIds: staggered.data.map((target) => target.nodeId),
        trackCount: motion.data.tracks.length
      }
    }
  }
})

export const updateMotion = defineTool({
  name: 'update_motion',
  mutates: true,
  description:
    "Replace one node's MotionSpec with strictly validated JSON of at most 1 MiB. specJson must be a MotionSpec v1/v2/v3 object; unknown fields, future versions, arbitrary JavaScript, CSS, non-finite numbers, unsafe ids, and out-of-range values are rejected before mutation.",
  params: {
    nodeId: { type: 'string', description: 'Scene node id', required: true },
    specJson: {
      type: 'string',
      description: 'Strict JSON-encoded MotionSpec v1/v2/v3 object',
      required: true
    }
  },
  execute: (figma, args, ctx): ModifyResult<{ nodeId: string; trackCount: number }> => {
    const targets = resolveTargetIds(figma, { nodeId: args.nodeId })
    if (!targets.ok) return targets
    const motion = parseSpecJSON(args.specJson)
    if (!motion.ok) return motion
    const node = graphOf(figma).getNode(args.nodeId)
    if (!node) return fail(`Node "${args.nodeId}" not found`)
    const compatible = validateMotionNodeCapabilities(node, motion.data)
    if (!compatible.ok) return compatible
    applyMotionToTargets(
      figma,
      [{ nodeId: args.nodeId, motion: motion.data }],
      'AI: update_motion',
      ctx
    )
    return { ok: true, data: { nodeId: args.nodeId, trackCount: motion.data.tracks.length } }
  }
})

export const clearMotion = defineTool({
  name: 'clear_motion',
  mutates: true,
  description:
    'Remove MotionSpec from one or many nodes atomically. Supply nodeId, nodeIds, or both. Missing targets are reported before any node changes.',
  params: {
    nodeId: { type: 'string', description: 'Single Scene node id' },
    nodeIds: { type: 'string[]', description: 'Additional Scene node ids' }
  },
  execute: (figma, args, ctx): ModifyResult<{ nodeIds: string[]; cleared: number }> => {
    const targets = resolveTargetIds(figma, args)
    if (!targets.ok) return targets
    const withMotion = targets.data.filter((nodeId) => graphOf(figma).getNode(nodeId)?.motion)
    if (withMotion.length > 0) {
      applyMotionToTargets(
        figma,
        withMotion.map((nodeId) => ({ nodeId, motion: undefined })),
        'AI: clear_motion',
        ctx
      )
    }
    return {
      ok: true,
      data: { nodeIds: targets.data, cleared: withMotion.length }
    }
  }
})

export const applyMotionRecipe = defineTool({
  name: 'apply_motion_recipe',
  mutates: true,
  description:
    'Expand one strictly validated parameterized Motion Recipe into complete node-local MotionSpec snapshots and apply every role assignment atomically. Role mapping is explicit; no runtime library dependency or arbitrary code is introduced.',
  params: {
    recipeJson: {
      type: 'string',
      description: 'Strict JSON-encoded openpencil-motion-recipe v1 object',
      required: true
    },
    roleMappingJson: {
      type: 'string',
      description: 'JSON object mapping every recipe role id to one or more Scene node ids',
      required: true
    },
    parametersJson: {
      type: 'string',
      description: 'Optional JSON object of bounded numeric parameter overrides'
    }
  },
  execute: (
    figma,
    { recipeJson: recipeJSON, roleMappingJson: roleMappingJSON, parametersJson: parametersJSON },
    ctx
  ): ModifyResult<{ recipeId: string; nodeIds: string[]; assignmentCount: number }> => {
    const recipe = parseRecipeJSON(recipeJSON)
    if (!recipe.ok) return recipe
    const input = parseRecipeInputJSON(roleMappingJSON, parametersJSON)
    if (!input.ok) return input
    let instantiated
    try {
      instantiated = instantiateMotionRecipe(recipe.data, input.data)
    } catch (error) {
      return fail(`Invalid Motion Recipe mapping or parameters: ${validationError(error)}`)
    }
    const nodeIds = instantiated.assignments.map(({ nodeId }) => nodeId)
    const missing = nodeIds.filter((nodeId) => !graphOf(figma).getNode(nodeId))
    if (missing.length > 0) {
      return fail(`Motion Recipe target node(s) not found: ${missing.join(', ')}`)
    }
    for (const { nodeId, motion } of instantiated.assignments) {
      const node = graphOf(figma).getNode(nodeId)
      if (!node) continue
      const compatible = validateMotionNodeCapabilities(node, motion)
      if (!compatible.ok) return compatible
    }
    applyMotionToTargets(
      figma,
      instantiated.assignments.map(({ nodeId, motion }) => ({ nodeId, motion })),
      'AI: apply_motion_recipe',
      ctx
    )
    return {
      ok: true,
      data: {
        recipeId: instantiated.recipeId,
        nodeIds,
        assignmentCount: instantiated.assignments.length
      }
    }
  }
})

export const setMotionTransitionKey = defineTool({
  name: 'set_motion_transition_key',
  mutates: true,
  description:
    'Set one explicit, stable OpenPencil Smart Match identity. Values are safe bounded identifiers; mutable node names are never used as a fallback.',
  params: {
    nodeId: { type: 'string', description: 'Scene node id', required: true },
    transitionKey: { type: 'string', description: 'Safe Smart Match identity', required: true }
  },
  execute: (
    figma,
    { nodeId, transitionKey },
    ctx
  ): ModifyResult<{ nodeId: string; transitionKey: MotionTransitionKey }> => {
    if (!graphOf(figma).getNode(nodeId)) return fail(`Scene node not found: ${nodeId}`)
    let parsed: MotionTransitionKey
    try {
      parsed = parseMotionTransitionKey(transitionKey)
    } catch (error) {
      return fail(`Invalid Motion transition key: ${validationError(error)}`)
    }
    updateContractField(
      figma,
      nodeId,
      { transitionKey: parsed },
      'AI: set_motion_transition_key',
      ctx
    )
    return { ok: true, data: { nodeId, transitionKey: parsed } }
  }
})

export const clearMotionTransitionKey = defineTool({
  name: 'clear_motion_transition_key',
  mutates: true,
  description: "Remove one node's explicit OpenPencil Smart Match identity.",
  params: {
    nodeId: { type: 'string', description: 'Scene node id', required: true }
  },
  execute: (figma, { nodeId }, ctx): ModifyResult<{ nodeId: string; cleared: boolean }> => {
    const node = graphOf(figma).getNode(nodeId)
    if (!node) return fail(`Scene node not found: ${nodeId}`)
    if (!node.transitionKey) return { ok: true, data: { nodeId, cleared: false } }
    clearContractField(figma, nodeId, 'transitionKey', 'AI: clear_motion_transition_key', ctx)
    return { ok: true, data: { nodeId, cleared: true } }
  }
})
