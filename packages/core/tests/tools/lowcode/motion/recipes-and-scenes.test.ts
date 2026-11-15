import { describe, expect, test } from 'bun:test'

import { getTool, setupToolTest } from '#core-tests/helpers/tools'

import { createMotionPreset } from '@open-pencil/scene-graph/motion'

import type { MotionSceneRead } from '#core/tools/read'

import { setupEditorToolTest, recipe, type Result } from './fixture'

describe('Motion recipe and scene tools', () => {
  test('expands a parameterized multi-node recipe as one undoable transaction', () => {
    const { figma, graph, editor } = setupEditorToolTest()
    const page = graph.getPages()[0]
    const hero = graph.createNode('RECTANGLE', page.id)
    const item = graph.createNode('RECTANGLE', page.id)
    const result = getTool('apply_motion_recipe').execute(
      figma,
      {
        recipeJson: JSON.stringify(recipe()),
        roleMappingJson: JSON.stringify({ hero: [hero.id], item: [item.id] }),
        parametersJson: JSON.stringify({ duration: 720 })
      },
      { editor }
    ) as Result<{ recipeId: string; nodeIds: string[]; assignmentCount: number }>

    expect(result).toEqual({
      ok: true,
      data: { recipeId: 'pairedEntrance', nodeIds: [hero.id, item.id], assignmentCount: 2 }
    })
    expect(graph.getNode(hero.id)?.motion?.tracks[0]?.timing.durationMs).toBe(720)
    expect(graph.getNode(item.id)?.motion?.tracks[0]?.timing.durationMs).toBe(720)
    expect(editor.undo.undoLabel).toBe('AI: apply_motion_recipe')
    expect(editor.undo.undo()).toBe('AI: apply_motion_recipe')
    expect(graph.getNode(hero.id)?.motion).toBeUndefined()
    expect(graph.getNode(item.id)?.motion).toBeUndefined()
  })

  test('rejects a recipe with a missing mapped target before changing any node', () => {
    const { figma, graph, editor } = setupEditorToolTest()
    const hero = figma.createRectangle()
    const existing = createMotionPreset('press')
    graph.updateNode(hero.id, { motion: existing })
    const result = getTool('apply_motion_recipe').execute(
      figma,
      {
        recipeJson: JSON.stringify(recipe()),
        roleMappingJson: JSON.stringify({ hero: [hero.id], item: ['missing'] })
      },
      { editor }
    ) as Result<unknown>

    expect(result.ok).toBe(false)
    expect(graph.getNode(hero.id)?.motion).toEqual(existing)
    expect(editor.undo.canUndo).toBe(false)
  })

  test('bounds recipe role mappings and parameters before JSON parsing', () => {
    const { figma } = setupEditorToolTest()
    const tool = getTool('apply_motion_recipe')
    const oversized = ' '.repeat(1024 * 1024 + 1)
    const roleResult = tool.execute(figma, {
      recipeJson: JSON.stringify(recipe()),
      roleMappingJson: oversized
    }) as Result<unknown>
    const parameterResult = tool.execute(figma, {
      recipeJson: JSON.stringify(recipe()),
      roleMappingJson: '{}',
      parametersJson: oversized
    }) as Result<unknown>

    expect(roleResult).toMatchObject({
      ok: false,
      error: expect.stringContaining('roleMappingJson must not exceed')
    })
    expect(parameterResult).toMatchObject({
      ok: false,
      error: expect.stringContaining('parametersJson must not exceed')
    })
  })

  test('rejects a node-incompatible recipe before changing any assignment', () => {
    const { figma, graph, editor } = setupEditorToolTest()
    const page = graph.getPages()[0]
    const hero = graph.createNode('RECTANGLE', page.id)
    const item = graph.createNode('RECTANGLE', page.id)
    const incompatible = recipe()
    incompatible.roles[0].bindings = []
    incompatible.roles[0].motion = {
      version: 3,
      tracks: [
        {
          id: 'text-reveal',
          trigger: 'mount',
          keyframes: [
            { offset: 0, textReveal: 0 },
            { offset: 1, textReveal: 1 }
          ],
          timing: { durationMs: 300 }
        }
      ]
    }

    const result = getTool('apply_motion_recipe').execute(
      figma,
      {
        recipeJson: JSON.stringify(incompatible),
        roleMappingJson: JSON.stringify({ hero: [hero.id], item: [item.id] })
      },
      { editor }
    ) as Result<unknown>

    expect(result).toMatchObject({ ok: false })
    if (result.ok) throw new Error('Expected an incompatible recipe failure')
    expect(result.error).toContain('Text reveal requires a TEXT node')
    expect(graph.getNode(hero.id)?.motion).toBeUndefined()
    expect(graph.getNode(item.id)?.motion).toBeUndefined()
    expect(editor.undo.canUndo).toBe(false)
  })

  test('authors, reads, clears, and undoes bounded scene choreography', () => {
    const { figma, graph, editor } = setupEditorToolTest()
    const page = graph.getPages()[0]
    const target = graph.createNode('RECTANGLE', page.id, {
      name: 'Scene target',
      motion: createMotionPreset('slide-up')
    })
    const scene = {
      version: 1,
      id: 'pageScene',
      sequences: [
        {
          id: 'intro',
          trigger: 'pageEnter',
          cues: [
            {
              id: 'targetCue',
              targetNodeId: target.id,
              trackId: 'slide-up',
              startMs: 120
            }
          ]
        }
      ]
    }

    const updated = getTool('update_motion_scene').execute(
      figma,
      { nodeId: page.id, specJson: JSON.stringify(scene) },
      { editor }
    ) as Result<{ nodeId: string; sequenceCount: number; cueCount: number }>
    expect(updated).toEqual({
      ok: true,
      data: { nodeId: page.id, sequenceCount: 1, cueCount: 1 }
    })
    expect(editor.undo.undoLabel).toBe('AI: update_motion_scene')

    const read = getTool('read_motion_scene').execute(figma, {
      nodeId: page.id
    }) as Result<MotionSceneRead>
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.data).toMatchObject({
      id: page.id,
      scene,
      sequenceCount: 1,
      cueCount: 1
    })
    expect(read.data.scene).not.toBe(graph.getNode(page.id)?.motionScene)

    const cleared = getTool('clear_motion_scene').execute(
      figma,
      { nodeId: page.id },
      { editor }
    ) as Result<{ nodeId: string; cleared: boolean }>
    expect(cleared).toEqual({ ok: true, data: { nodeId: page.id, cleared: true } })
    expect(graph.getNode(page.id)?.motionScene).toBeUndefined()
    expect(editor.undo.undo()).toBe('AI: clear_motion_scene')
    expect<unknown>(graph.getNode(page.id)?.motionScene).toEqual(scene)
  })

  test('rejects invalid scene owners and enabled references before mutation', () => {
    const { figma, graph } = setupToolTest()
    const page = graph.getPages()[0]
    const owner = graph.createNode('FRAME', page.id)
    const outside = graph.createNode('RECTANGLE', page.id, {
      motion: createMotionPreset('fade-in')
    })
    const scene = {
      version: 1,
      id: 'invalidScene',
      sequences: [
        {
          id: 'intro',
          trigger: 'manual',
          cues: [
            {
              id: 'outsideCue',
              targetNodeId: outside.id,
              trackId: 'fade-in',
              startMs: 0
            }
          ]
        }
      ]
    }
    const invalidReference = getTool('update_motion_scene').execute(figma, {
      nodeId: owner.id,
      specJson: JSON.stringify(scene)
    }) as Result<unknown>
    expect(invalidReference.ok).toBe(false)
    expect(graph.getNode(owner.id)?.motionScene).toBeUndefined()

    const invalidOwner = getTool('update_motion_scene').execute(figma, {
      nodeId: outside.id,
      specJson: JSON.stringify({
        ...scene,
        sequences: [
          {
            ...scene.sequences[0],
            cues: [{ ...scene.sequences[0].cues[0], enabled: false }]
          }
        ]
      })
    }) as Result<unknown>
    expect(invalidOwner.ok).toBe(false)
    expect(graph.getNode(outside.id)?.motionScene).toBeUndefined()
  })
})
