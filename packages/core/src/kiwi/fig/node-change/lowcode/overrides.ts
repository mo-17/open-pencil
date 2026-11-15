import type { PluginDataEntry, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import {
  remapMotionDriverNodeReferences,
  remapMotionSceneNodeReferences,
  remapPrototypeNodeReferences,
  validateGeneratedEffectSpec,
  validateMotionDriverSpec,
  validateMotionSceneSpec,
  validateMotionSpec,
  validateMotionTransitionKey,
  validatePrototypeSpec
} from '@open-pencil/scene-graph/motion'

import { LOWCODE_OVERRIDES_KEY } from './keys'
import { makeEntry, type ContractValidationResult } from './write'

/**
 * Phase 3 §8 v11: serialize an INSTANCE's `overrides` table for round-trip.
 * `node.overrides` is keyed by the (unstable) instance-child id; we resolve each
 * to its master-child id (`componentId`, stable) and snapshot the child's CURRENT
 * value for that prop, so on load we can re-apply it onto the freshly cloned
 * child. Returns null for non-instances / empty overrides (legacy .fig stays
 * byte-identical). Needs the graph to resolve child ids, so it's separate from
 * `serializeLowcodeFields`. */
export function serializeInstanceOverrides(
  node: SceneNode,
  graph: SceneGraph
): PluginDataEntry | null {
  if (node.type !== 'INSTANCE') return null
  const keys = Object.keys(node.overrides)
  if (keys.length === 0) return null
  const table: Record<string, unknown> = {}
  const savedReferences = new Map<string, string>()
  for (const [componentId, instanceId] of instanceComponentReferenceMap(graph, node)) {
    const component = graph.getNode(componentId)
    savedReferences.set(instanceId, component?.source.id ?? componentId)
  }
  for (const key of keys) {
    const rootOverride = canonicalRootMotionOverride(key, node.overrides[key])
    if (rootOverride.matched) {
      if (rootOverride.valid)
        table[`:${key}`] = localizeRootMotionOverride(key, rootOverride.value, savedReferences)
      continue
    }
    const colon = key.lastIndexOf(':')
    if (colon === -1) continue
    const instChild = graph.getNode(key.slice(0, colon))
    if (!instChild) continue
    // Key by the descendant's index-path within the instance (stable across
    // save/load: node ids are remapped, but `populateInstances` re-clones the
    // master structure in the same order). value = the child's current value.
    const path = childIndexPath(graph, node.id, instChild.id)
    if (!path) continue
    const prop = key.slice(colon + 1)
    table[`${path.join('.')}:${prop}`] =
      node.overrides[key] === null ? null : instChild[prop as keyof SceneNode]
  }
  if (Object.keys(table).length === 0) return null
  return makeEntry(LOWCODE_OVERRIDES_KEY, table)
}

type RootMotionOverrideResult =
  | { matched: false }
  | { matched: true; valid: false }
  | { matched: true; valid: true; value: unknown }

const ROOT_MOTION_OVERRIDE_FIELDS = new Set([
  'motion',
  'motionScene',
  'motionDrivers',
  'prototype',
  'transitionKey',
  'generatedEffect'
])

function canonicalRootMotionOverride(key: string, value: unknown): RootMotionOverrideResult {
  if (!ROOT_MOTION_OVERRIDE_FIELDS.has(key)) return { matched: false }
  let validation: ContractValidationResult<unknown>
  if (value === null) return { matched: true, valid: true, value: null }
  switch (key) {
    case 'motion':
      validation = validateMotionSpec(value)
      break
    case 'motionScene':
      validation = validateMotionSceneSpec(value)
      break
    case 'motionDrivers':
      validation = validateMotionDriverSpec(value)
      break
    case 'prototype':
      validation = validatePrototypeSpec(value)
      break
    case 'transitionKey':
      validation = validateMotionTransitionKey(value)
      break
    case 'generatedEffect':
      validation = validateGeneratedEffectSpec(value)
      break
    default:
      return { matched: false }
  }
  return validation.success
    ? { matched: true, valid: true, value: validation.value }
    : { matched: true, valid: false }
}

function instanceComponentReferenceMap(
  graph: SceneGraph,
  instance: SceneNode
): Map<string, string> {
  const references = new Map<string, string>()
  if (instance.componentId) {
    references.set(instance.componentId, instance.id)
    const source = graph.getNode(instance.componentId)?.source.id
    if (source) references.set(source, instance.id)
  }
  const queue = [...instance.childIds]
  for (const childId of queue) {
    const child = graph.getNode(childId)
    if (!child) continue
    if (child.componentId) {
      references.set(child.componentId, child.id)
      const source = graph.getNode(child.componentId)?.source.id
      if (source) references.set(source, child.id)
    }
    appendAll(queue, child.childIds)
  }
  return references
}

function localizeRootMotionOverride(
  field: string,
  value: unknown,
  references: ReadonlyMap<string, string>
): unknown {
  if (value === null) return value
  const resolveNodeId = (nodeId: string) => references.get(nodeId)
  if (field === 'motionScene') {
    const validated = validateMotionSceneSpec(value)
    return validated.success
      ? remapMotionSceneNodeReferences(validated.value, resolveNodeId)
      : value
  }
  if (field === 'motionDrivers') {
    const validated = validateMotionDriverSpec(value)
    return validated.success
      ? remapMotionDriverNodeReferences(validated.value, resolveNodeId)
      : value
  }
  if (field === 'prototype') {
    const validated = validatePrototypeSpec(value)
    return validated.success ? remapPrototypeNodeReferences(validated.value, resolveNodeId) : value
  }
  return value
}

/** The child-index path from `ancestorId` down to `descendantId` (e.g. [0,2] =
 *  first child's third child), or null if not a descendant. Empty array when
 *  they are the same node. */
function childIndexPath(
  graph: SceneGraph,
  ancestorId: string,
  descendantId: string
): number[] | null {
  const path: number[] = []
  let cur = graph.getNode(descendantId)
  while (cur && cur.id !== ancestorId) {
    const parent = cur.parentId ? graph.getNode(cur.parentId) : undefined
    if (!parent) return null
    const idx = parent.childIds.indexOf(cur.id)
    if (idx === -1) return null
    path.unshift(idx)
    cur = parent
  }
  return cur ? path : null
}

/**
 * Phase 3 §8 v11: re-apply instance overrides restored from `lowcode/overrides`,
 * AFTER `populateInstances` has re-cloned each instance's children from its
 * master (which resets them to master values + new ids). For every instance
 * carrying a `pendingInstanceOverrides` snapshot, map each `<path>:<prop>` entry
 * to the freshly cloned descendant, set that child's prop to the snapshot value,
 * and rebuild `node.overrides` keyed by the new child id. Reserved empty-path
 * Motion contract entries restore root-instance overrides, including explicit
 * null clears. Entries whose descendant path has not been populated yet remain
 * pending so a later lazy-page population pass can replay them safely. */
export function reapplyInstanceOverrides(graph: SceneGraph, nodeIds?: Iterable<string>): void {
  const nodes = nodeIds
    ? Array.from(nodeIds, (id) => graph.getNode(id)).filter(
        (node): node is SceneNode => node !== undefined
      )
    : graph.getAllNodes()
  for (const node of nodes) {
    const pending = node.pendingInstanceOverrides
    if (node.type !== 'INSTANCE' || !pending) continue
    const componentReferences = instanceComponentReferenceMap(graph, node)
    const remapped: Record<string, unknown> = { ...node.overrides }
    const unresolved: Record<string, unknown> = {}
    for (const key of Object.keys(pending)) {
      const rootField = key.startsWith(':') ? key.slice(1) : ''
      const rootOverride = canonicalRootMotionOverride(rootField, pending[key])
      if (rootOverride.matched) {
        if (rootOverride.valid) {
          const value = localizeRootMotionOverride(
            rootField,
            rootOverride.value,
            componentReferences
          )
          if (value === null) {
            graph.clearNodeFields(node.id, [rootField as keyof SceneNode])
            remapped[rootField] = null
          } else {
            graph.updateNode(node.id, {
              [rootField]: value
            })
            remapped[rootField] = structuredClone(value)
          }
        }
        continue
      }
      const colon = key.lastIndexOf(':')
      if (colon === -1) continue
      const path = key.slice(0, colon)
      // Do not interpret arbitrary unscoped markers as root-node patches.
      // Root Motion contracts are handled narrowly above; descendants require a path.
      if (path === '') continue
      const child = resolveChildByPath(graph, node.id, path)
      if (!child) {
        unresolved[key] = pending[key]
        continue
      }
      const prop = key.slice(colon + 1)
      const value = pending[key]
      const contractOverride = canonicalRootMotionOverride(prop, value)
      if (contractOverride.matched) {
        if (contractOverride.valid) {
          const localizedValue = localizeRootMotionOverride(
            prop,
            contractOverride.value,
            componentReferences
          )
          if (localizedValue === null) {
            graph.clearNodeFields(child.id, [prop as keyof SceneNode])
            remapped[`${child.id}:${prop}`] = null
          } else {
            graph.updateNode(child.id, {
              [prop]: localizedValue
            })
            remapped[`${child.id}:${prop}`] = structuredClone(localizedValue)
          }
        }
        continue
      }
      graph.updateNode(child.id, { [prop]: value })
      remapped[`${child.id}:${prop}`] = value
    }
    graph.updateNode(node.id, { overrides: remapped })
    if (Object.keys(unresolved).length > 0) {
      graph.updateNode(node.id, { pendingInstanceOverrides: unresolved })
    } else {
      graph.clearNodeFields(node.id, ['pendingInstanceOverrides'])
    }
  }
}

/** Walk a dot-separated child-index path (`"0.2"`) from `rootId` to the target
 *  descendant. Returns undefined if any index is out of range. */
function resolveChildByPath(
  graph: SceneGraph,
  rootId: string,
  path: string
): SceneNode | undefined {
  let cur = graph.getNode(rootId)
  if (path === '') return cur
  for (const part of path.split('.')) {
    if (!cur) return undefined
    const idx = Number(part)
    const childId = cur.childIds[idx]
    cur = childId ? graph.getNode(childId) : undefined
  }
  return cur
}
