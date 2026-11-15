import type { SceneNode } from '@open-pencil/scene-graph'

import { graphOf } from '#core/figma-api'
import type { FigmaAPI } from '#core/figma-api'
import { type ToolCtx } from '#core/tools/schema'

/** Phase 3 §3.v2: apply `patch` to `nodeId` so the change is undoable. When
 *  `ctx.editor` is present (browser dispatch via app's tool-handlers), snap
 *  the previous field values, mutate via the editor's graph, and push an
 *  `UndoEntry` so Cmd+Z restores the whole patch in one step. When
 *  `ctx.editor` is missing (CLI / MCP / fixture tests), fall back to the
 *  raw `graphOf(figma).updateNode` path so headless callers keep working with
 *  no undo (decision §3.v2 #b). */
export function applyPatchWithUndo(
  figma: FigmaAPI,
  nodeId: string,
  patch: Partial<SceneNode>,
  label: string,
  ctx: ToolCtx | undefined
): void {
  // A patch value of `undefined` means "clear this field" (the tool maps an
  // explicit `null` to `undefined`). `graph.updateNode` skips undefined-valued
  // entries, so set and clear must take separate paths: `updateNode` for the
  // defined fields, `clearNodeFields` for the cleared ones.
  const graph = ctx?.editor?.graph ?? graphOf(figma)
  const keys = Object.keys(patch) as (keyof SceneNode)[]
  const clearKeys = keys.filter((key) => patch[key] === undefined)
  const setPatch = Object.fromEntries(
    keys.filter((key) => patch[key] !== undefined).map((key) => [key, patch[key]])
  ) as Partial<SceneNode>
  const applyForward = (): void => {
    if (Object.keys(setPatch).length > 0) graph.updateNode(nodeId, setPatch)
    if (clearKeys.length > 0) graph.clearNodeFields(nodeId, clearKeys)
  }

  const node = graph.getNode(nodeId)
  if (!ctx?.editor || !node) {
    applyForward()
    return
  }
  const editor = ctx.editor

  // Snapshot the prior values so a single undo entry reverts the whole patch.
  // Keys that were previously absent must be re-cleared on undo (updateNode
  // alone can't restore them to absent, since it skips the undefined value).
  const previous = Object.fromEntries(
    keys.map((key) => [key, structuredClone(node[key])])
  ) as Partial<SceneNode>
  const restorePatch = Object.fromEntries(
    keys.filter((key) => previous[key] !== undefined).map((key) => [key, previous[key]])
  ) as Partial<SceneNode>
  const restoreClearKeys = keys.filter((key) => previous[key] === undefined)
  const applyInverse = (): void => {
    if (Object.keys(restorePatch).length > 0) editor.graph.updateNode(nodeId, restorePatch)
    if (restoreClearKeys.length > 0) editor.graph.clearNodeFields(nodeId, restoreClearKeys)
  }

  applyForward()
  editor.undo.push({ label, forward: applyForward, inverse: applyInverse })
}
