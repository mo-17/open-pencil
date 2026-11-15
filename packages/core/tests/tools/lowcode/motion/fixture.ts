import { createEditor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'
import { type MotionRecipe } from '@open-pencil/scene-graph/motion'

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

export function setupEditorToolTest() {
  const graph = new SceneGraph()
  const figma = new FigmaAPI(graph)
  const editor = createEditor({ graph, skipInitialGraphSetup: true })
  return { graph, figma, editor }
}

export function recipe(): MotionRecipe {
  return {
    format: 'openpencil-motion-recipe',
    version: 1,
    id: 'pairedEntrance',
    name: 'Paired entrance',
    parameters: [{ id: 'duration', defaultValue: 400, min: 100, max: 1_000 }],
    roles: [
      {
        id: 'hero',
        motion: {
          version: 1,
          tracks: [
            {
              id: 'heroEnter',
              trigger: 'pageEnter',
              keyframes: [
                { offset: 0, opacity: 0 },
                { offset: 1, opacity: 1 }
              ],
              timing: { durationMs: 400 }
            }
          ]
        },
        bindings: [
          {
            parameterId: 'duration',
            target: { kind: 'timing', trackId: 'heroEnter', field: 'durationMs' }
          }
        ]
      },
      {
        id: 'item',
        motion: {
          version: 1,
          tracks: [
            {
              id: 'itemEnter',
              trigger: 'pageEnter',
              keyframes: [
                { offset: 0, y: 20 },
                { offset: 1, y: 0 }
              ],
              timing: { durationMs: 400 }
            }
          ]
        },
        bindings: [
          {
            parameterId: 'duration',
            target: { kind: 'timing', trackId: 'itemEnter', field: 'durationMs' }
          }
        ]
      }
    ]
  }
}
