import { describe, expect, test } from 'bun:test'

import {
  createMotionPreset,
  parseMotionSpec,
  type MotionSpec
} from '@open-pencil/scene-graph/motion'

import { setActiveEditorStore } from '@/app/editor/active-store'
import { createEditorStore } from '@/app/editor/session'
import { useMotionTimelineEditor } from '@/app/properties/use-motion-timeline-editor'

describe('motion timeline advanced channel availability', () => {
  test('blocks unsupported advanced channels without trapping authored cleanup', () => {
    const store = createEditorStore()
    setActiveEditorStore(store)
    const motion: MotionSpec = parseMotionSpec({
      version: 2,
      tracks: [
        {
          id: 'advanced',
          trigger: 'mount',
          keyframes: [{ offset: 0 }, { offset: 1 }],
          timing: { durationMs: 300 }
        }
      ]
    })
    const node = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      fills: [],
      strokes: [],
      layoutMode: 'NONE',
      motion
    })
    const editor = useMotionTimelineEditor(
      () => node.id,
      () => {
        void store.state.sceneVersion
        return store.graph.getNode(node.id)?.motion ?? motion
      }
    )

    editor.toggleAdvancedColor('fillColor', true)
    editor.toggleAdvancedColor('strokeColor', true)
    editor.toggleAdvancedNumeric('strokeWidth', true)
    editor.toggleAdvancedNumeric('trimStart', true)
    editor.toggleAdvancedNumeric('gap', true)
    let frames = store.graph.getNode(node.id)?.motion?.tracks[0]?.keyframes
    expect(frames?.every((frame) => frame.fillColor === undefined)).toBe(true)
    expect(frames?.every((frame) => frame.strokeColor === undefined)).toBe(true)
    expect(frames?.every((frame) => frame.strokeWidth === undefined)).toBe(true)
    expect(frames?.every((frame) => frame.trimStart === undefined)).toBe(true)
    expect(frames?.every((frame) => frame.gap === undefined)).toBe(true)

    editor.toggleAdvancedNumeric('blur', true)
    expect(
      store.graph.getNode(node.id)?.motion?.tracks[0]?.keyframes.every((frame) => frame.blur === 0)
    ).toBe(true)

    store.graph.updateNode(node.id, {
      fills: [
        {
          type: 'SOLID',
          color: { r: 0.2, g: 0.4, b: 0.6, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })
    editor.toggleAdvancedColor('fillColor', true)
    frames = store.graph.getNode(node.id)?.motion?.tracks[0]?.keyframes
    expect(frames?.every((frame) => frame.fillColor?.b === 0.6)).toBe(true)

    store.graph.updateNode(node.id, { fills: [] })
    editor.toggleAdvancedColor('fillColor', false)
    expect(
      store.graph
        .getNode(node.id)
        ?.motion?.tracks[0]?.keyframes.every((frame) => frame.fillColor === undefined)
    ).toBe(true)
  })

  test('keeps imported unsupported corner-radius channels removable', () => {
    const store = createEditorStore()
    setActiveEditorStore(store)
    const vectorMotion: MotionSpec = {
      version: 2,
      tracks: [
        {
          id: 'imported-vector',
          trigger: 'mount',
          keyframes: [
            { offset: 0, cornerRadius: 4 },
            { offset: 1, cornerRadius: 12 }
          ],
          timing: { durationMs: 300 }
        }
      ]
    }
    const vector = store.graph.createNode('VECTOR', store.state.currentPageId, {
      motion: vectorMotion
    })
    const vectorEditor = useMotionTimelineEditor(
      () => vector.id,
      () => store.graph.getNode(vector.id)?.motion ?? vectorMotion
    )

    vectorEditor.updateAdvancedNumeric('cornerRadius', 24)
    expect(
      store.graph
        .getNode(vector.id)
        ?.motion?.tracks[0]?.keyframes.map((frame) => frame.cornerRadius)
    ).toEqual([4, 12])

    vectorEditor.toggleAdvancedNumeric('cornerRadius', false)
    expect(
      store.graph
        .getNode(vector.id)
        ?.motion?.tracks[0]?.keyframes.every((frame) => frame.cornerRadius === undefined)
    ).toBe(true)
    vectorEditor.toggleAdvancedNumeric('cornerRadius', true)
    expect(
      store.graph
        .getNode(vector.id)
        ?.motion?.tracks[0]?.keyframes.every((frame) => frame.cornerRadius === undefined)
    ).toBe(true)
  })

  test('blocks timeline authoring and preview until a Boolean has resolved final geometry', () => {
    const store = createEditorStore()
    setActiveEditorStore(store)
    const motion = createMotionPreset('fade-in')
    const boolean = store.graph.createNode('BOOLEAN_OPERATION', store.state.currentPageId, {
      motion
    })
    const editor = useMotionTimelineEditor(
      () => boolean.id,
      () => {
        void store.state.sceneVersion
        return store.graph.getNode(boolean.id)?.motion ?? motion
      }
    )
    store.undo.clear()

    editor.updateChannel('opacity', 0.25)
    editor.createTrack()
    editor.previewSelectedTrack()
    expect(store.graph.getNode(boolean.id)?.motion).toEqual(motion)
    expect(store.state.motionPreview).toBeNull()
    expect(store.undo.canUndo).toBe(false)

    store.graph.updateNode(boolean.id, {
      fillGeometry: [{ windingRule: 'NONZERO', commandsBlob: new Uint8Array([0]) }]
    })
    editor.updateChannel('opacity', 0.25)
    expect(store.graph.getNode(boolean.id)?.motion?.tracks[0]?.keyframes[0]?.opacity).toBe(0.25)
    editor.previewSelectedTrack()
    expect(store.state.motionPreview).not.toBeNull()
  })
})
