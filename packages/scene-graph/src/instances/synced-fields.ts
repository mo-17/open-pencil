// Child cloning and property synchronization shared by instance creation, swap, and sync.
import { copyEffects, copyFills, copyStrokes, copyStyleRuns } from '../copy'
import type { SceneGraph } from '../graph'
import {
  cloneGeneratedEffectSpec,
  cloneMotionDriverSpec,
  cloneMotionSceneSpec,
  cloneMotionSpec,
  clonePrototypeSpec,
  parseMotionTransitionKey
} from '../motion'
import type { SceneNode } from '../types'
import { OPTIONAL_INSTANCE_SYNC_PROPS } from './fields'
import {
  getInstanceOverride,
  hasInstanceOverride as hasNodeInstanceOverride,
  type InstanceOverrideState
} from './overrides'
import { isProtectedSyncField } from './protection'

function setSceneProp<K extends keyof SceneNode>(
  target: Partial<SceneNode>,
  key: K,
  value: SceneNode[K]
): void {
  target[key] = value
}

function legacyOverrideKey(instanceId: string, nodeId: string, field: string): string {
  return nodeId === instanceId ? field : `${nodeId}:${field}`
}

export function hasProtectedInstanceOverride(
  overrides: InstanceOverrideState,
  legacyOverrides: Readonly<Record<string, unknown>>,
  instanceId: string,
  nodeId: string,
  field: string
): boolean {
  return (
    hasNodeInstanceOverride(overrides, instanceId, nodeId, field) ||
    Object.hasOwn(legacyOverrides, legacyOverrideKey(instanceId, nodeId, field))
  )
}

export function getCompatibleInstanceOverride(
  overrides: InstanceOverrideState,
  legacyOverrides: Readonly<Record<string, unknown>>,
  instanceId: string,
  nodeId: string,
  field: string
): unknown {
  const structured = getInstanceOverride(overrides, instanceId, nodeId, field)
  return structured !== undefined || hasNodeInstanceOverride(overrides, instanceId, nodeId, field)
    ? structured
    : legacyOverrides[legacyOverrideKey(instanceId, nodeId, field)]
}

function copyOptionalInstanceProp(
  target: Partial<SceneNode> | SceneNode,
  source: SceneNode,
  key: keyof SceneNode
): boolean {
  switch (key) {
    case 'motion':
      if (source.motion) setSceneProp(target, key, cloneMotionSpec(source.motion))
      else Reflect.deleteProperty(target, key)
      return true
    case 'motionScene':
      if (source.motionScene) setSceneProp(target, key, cloneMotionSceneSpec(source.motionScene))
      else Reflect.deleteProperty(target, key)
      return true
    case 'motionDrivers':
      if (source.motionDrivers) {
        setSceneProp(target, key, cloneMotionDriverSpec(source.motionDrivers))
      } else {
        Reflect.deleteProperty(target, key)
      }
      return true
    case 'prototype':
      if (source.prototype) setSceneProp(target, key, clonePrototypeSpec(source.prototype))
      else Reflect.deleteProperty(target, key)
      return true
    case 'transitionKey':
      if (source.transitionKey !== undefined) {
        setSceneProp(target, key, parseMotionTransitionKey(source.transitionKey))
      } else {
        Reflect.deleteProperty(target, key)
      }
      return true
    case 'generatedEffect':
      if (source.generatedEffect) {
        setSceneProp(target, key, cloneGeneratedEffectSpec(source.generatedEffect))
      } else {
        Reflect.deleteProperty(target, key)
      }
      return true
    default:
      return false
  }
}

export function copyProp(
  target: Partial<SceneNode> | SceneNode,
  source: SceneNode,
  key: keyof SceneNode
): void {
  if (copyOptionalInstanceProp(target, source, key)) return
  if (key === 'fills') {
    setSceneProp(target, key, copyFills(source.fills))
  } else if (key === 'strokes') {
    setSceneProp(target, key, copyStrokes(source.strokes))
  } else if (key === 'effects') {
    setSceneProp(target, key, copyEffects(source.effects))
  } else if (key === 'styleRuns') {
    setSceneProp(target, key, copyStyleRuns(source.styleRuns))
  } else if (key === 'boundVariables') {
    // Shallow copy the binding map — values are variable IDs (strings), not objects
    setSceneProp(target, key, { ...source.boundVariables })
    setSceneProp(target, 'variableBindingScales', {
      ...source.variableBindingScales
    })
  } else if (key === 'variableModes') {
    setSceneProp(target, key, { ...source.variableModes })
  } else if (key === 'gridPosition') {
    // Shallow copy the grid position object — all fields are primitives
    setSceneProp(target, key, source.gridPosition ? { ...source.gridPosition } : null)
  } else if (key === 'targetAspectRatio') {
    setSceneProp(target, key, source.targetAspectRatio ? { ...source.targetAspectRatio } : null)
  } else if (key === 'booleanOperation') {
    setSceneProp(target, key, source.booleanOperation ?? 'UNION')
  } else {
    const value = source[key]
    setSceneProp(target, key, Array.isArray(value) ? structuredClone(value) : value)
  }
}

export function clearAbsentOptionalSyncFields(
  graph: SceneGraph,
  target: SceneNode,
  source: SceneNode,
  protectedField: (field: string) => boolean
): void {
  const fields = OPTIONAL_INSTANCE_SYNC_PROPS.filter(
    (key) =>
      target[key] !== undefined &&
      source[key] === undefined &&
      !isProtectedSyncField(target, key, protectedField)
  )
  if (fields.length) graph.clearNodeFields(target.id, fields)
}

export function legacyOverrideFields(
  legacy: Readonly<Record<string, unknown>>,
  instanceId: string,
  nodeId: string
): Set<string> {
  const prefix = `${nodeId}:`
  return new Set(
    Object.keys(legacy).flatMap((key) => {
      if (key.startsWith(prefix)) return [key.slice(prefix.length)]
      if (nodeId === instanceId && !key.includes(':')) return [key]
      return []
    })
  )
}
