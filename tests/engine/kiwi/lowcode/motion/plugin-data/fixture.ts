import * as v from 'valibot'

import { FIGMA_MOTION_SHARED_KEY, FIGMA_MOTION_SHARED_NAMESPACE } from '@open-pencil/fig'
import type { PluginDataEntry, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  createMotionPreset,
  type MotionSceneSpec,
  type MotionSpec
} from '@open-pencil/scene-graph/motion'
import { OPEN_PENCIL_PLUGIN_ID } from '@open-pencil/scene-graph/plugin-data'

import {
  LOWCODE_MOTION_KEY,
  LOWCODE_MOTION_SCENE_KEY,
  LOWCODE_MOTION_SHARED_CONFLICT_KEY
} from '#core/kiwi/fig/node-change/lowcode-plugin-data'

export const validMotion = (): MotionSpec =>
  createMotionPreset('slide-up', {
    durationMs: 480,
    delayMs: 40,
    distance: 28
  })

export const validMotionScene = (targetNodeId = '0:10'): MotionSceneSpec => ({
  version: 1,
  id: 'pageScene',
  sequences: [
    {
      id: 'intro',
      trigger: 'pageEnter',
      cues: [
        {
          id: 'heroCue',
          targetNodeId,
          trackId: 'entrance',
          startMs: 120
        }
      ]
    }
  ]
})

export const userPresetMotion = (): MotionSpec => {
  const motion = validMotion()
  motion.version = 2
  motion.preset = { id: 'user-card-enter', version: 3, parameters: {} }
  motion.tracks[0].path = {
    points: [
      { x: 0, y: 0 },
      { x: 80, y: 20 }
    ],
    autoRotate: true
  }
  motion.tracks[0].timing.easing = {
    type: 'elastic',
    mode: 'inOut',
    amplitude: 1.5,
    period: 0.4
  }
  for (const frame of motion.tracks[0].keyframes) {
    frame.width = 120 + frame.offset * 40
    frame.fillColor = { r: 1 - frame.offset, g: 0.25, b: frame.offset, a: 1 }
    frame.pathProgress = frame.offset
  }
  motion.tracks[0].keyframes[0].easing = {
    type: 'back',
    mode: 'out',
    overshoot: 2.2
  }
  return motion
}

export function makeNode(fields: Partial<SceneNode> = {}): SceneNode {
  return {
    type: 'RECTANGLE',
    pluginData: [] as PluginDataEntry[],
    ...fields
  } as SceneNode
}

export function motionEntry(value: string) {
  return { pluginID: OPEN_PENCIL_PLUGIN_ID, key: LOWCODE_MOTION_KEY, value }
}

export function motionSceneEntry(value: string) {
  return { pluginID: OPEN_PENCIL_PLUGIN_ID, key: LOWCODE_MOTION_SCENE_KEY, value }
}

export function sharedMotionEntry(value: string) {
  return {
    pluginID: FIGMA_MOTION_SHARED_NAMESPACE,
    key: `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`,
    value
  }
}

export function findNode(graph: SceneGraph, name: string): SceneNode {
  const node = [...graph.getAllNodes()].find((candidate) => candidate.name === name)
  if (!node) throw new Error(`Expected node named ${name}`)
  return node
}

export function archivedSharedValues(entries: PluginDataEntry[]): string[] {
  return entries
    .filter(
      (entry) =>
        entry.pluginId === OPEN_PENCIL_PLUGIN_ID && entry.key === LOWCODE_MOTION_SHARED_CONFLICT_KEY
    )
    .map(
      (entry) =>
        v.parse(
          v.pipe(v.string(), v.parseJson(), v.looseObject({ value: v.string() })),
          entry.value
        ).value
    )
}
