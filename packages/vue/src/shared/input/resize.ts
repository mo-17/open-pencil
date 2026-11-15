export { constrainToAspectRatio } from '#vue/shared/input/resize/rect'
export { tryStartResize } from '#vue/shared/input/resize/start'
import { isEqual } from 'es-toolkit'
import { toRaw } from 'vue'

import { resizedPathTextGlyphs, type Editor } from '@open-pencil/core'
import { calibratePathTextLayout, reflowPathTextGlyphs } from '@open-pencil/core/text'
import type { SceneNode, DerivedTextGlyph, TextPathData } from '@open-pencil/scene-graph'
import {
  canvasDeltaInLayer,
  placeInResizedFrame,
  selectionPlacement,
  type LayerPlacement,
  type SelectionPlacement
} from '@open-pencil/scene-graph/coordinate'
import { copyStrokes } from '@open-pencil/scene-graph/copy'
import { recapturedAspectRatio } from '@open-pencil/scene-graph/layout'
import { FITTED_CONTAINER_TYPES } from '@open-pencil/scene-graph/node-defaults'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import {
  computeConstrainedResizeChanges,
  scaledGeometryChanges,
  type ResizeSnapshot
} from '@open-pencil/scene-graph/resize'

import { limitResizeRect, resizeSizingPatch } from '#vue/shared/input/resize/sizing'
import { layerSnapSource, resizedRect } from '#vue/shared/input/resize/snap'
import { resizedSource } from '#vue/shared/input/resize/source'
import { optionalEditorState } from '#vue/shared/input/snap'
import type { DragResize } from '#vue/shared/input/types'

/**
 * Figma resize semantics for imported text-on-path: constant font size,
 * text laid out again along the scaled path (resizedPathTextGlyphs). Used
 * instead of geometric glyph/silhouette scaling whenever the node still has
 * its layout path. Baked node-level silhouettes cannot follow re-placed
 * glyphs, so strokeGeometry is cleared — the renderer rebuilds silhouettes
 * per glyph — and stroke weight stays constant like the font size.
 */
function reflowedPathTextChanges(
  node: SceneNode | undefined,
  orig: Pick<ResizeSnapshot, 'textPathData' | 'textPathBox' | 'derivedTextGlyphs' | 'strokes'>,
  sx: number,
  sy: number
): Partial<SceneNode> | null {
  if (!orig.textPathData || !orig.textPathBox || !orig.derivedTextGlyphs?.length) return null
  const box = {
    x: orig.textPathBox.x * sx,
    y: orig.textPathBox.y * sy,
    width: orig.textPathBox.width * sx,
    height: orig.textPathBox.height * sy
  }
  const glyphs =
    (node && resizedPathTextGlyphs(node, orig.derivedTextGlyphs, orig.textPathBox, box)) ??
    movedPathTextGlyphs(orig.derivedTextGlyphs, orig.textPathData, orig.textPathBox, box)
  if (!glyphs) return null
  return {
    derivedTextGlyphs: glyphs,
    textPathBox: box,
    strokeGeometry: [],
    strokes: copyStrokes(orig.strokes)
  }
}

/** Without the font, the old glyphs move along the path, keeping their spacing. */
function movedPathTextGlyphs(
  glyphs: DerivedTextGlyph[],
  data: TextPathData,
  origBox: Rect,
  box: Rect
): DerivedTextGlyph[] | null {
  const layout = calibratePathTextLayout(glyphs, data, origBox)
  return layout ? reflowPathTextGlyphs(glyphs, data, layout, box) : null
}

/**
 * The ratio a drag keeps, as Figma's handles keep it: a locked layer keeps its own unless Control
 * frees it, and Shift keeps the ratio the drag started from.
 */
function keptAspectRatio(d: DragResize, shiftKey: boolean, ctrlKey: boolean): number | null {
  if (d.lockedAspectRatio !== null && !ctrlKey) return d.lockedAspectRatio
  const { width, height } = d.origRect
  return shiftKey && width > 0 && height > 0 ? width / height : null
}

/**
 * The layer's new box and transform for a pointer at (`cx`, `cy`). The handle works along the
 * layer's own axes, keeping the edges it leaves where they are on the canvas, as in Figma. Dragged
 * past the opposite edge, the layer comes out mirrored and lands where the pointer puts it;
 * otherwise its moving edges snap.
 */
function resizedPlacement(
  d: DragResize,
  placement: SelectionPlacement,
  cx: number,
  cy: number,
  shiftKey: boolean,
  editor: Editor,
  ctrlKey: boolean
): LayerPlacement {
  const { origRect } = d
  const aspect = keptAspectRatio(d, shiftKey, ctrlKey)
  // Control sets a lock aside even when Shift keeps the same ratio; the commit stores the size.
  d.freesLock = d.lockedAspectRatio !== null && ctrlKey
  const delta = canvasDeltaInLayer(placement, cx - d.startX, cy - d.startY)
  const rect = resizedRect(
    d.handle,
    origRect,
    delta,
    aspect,
    layerSnapSource(d, editor),
    editor,
    ctrlKey
  )
  const node = editor.graph.getNode(d.nodeId)
  const limited = node ? limitResizeRect(d, node, rect, aspect !== null) : rect
  return placeInResizedFrame(placement, origRect, limited)
}

/** The angle and flips a layer had when the drag started. */
function startingTurn(d: DragResize): Turn | undefined {
  const node = d.origPlacement?.node
  return node && turnOf(node)
}

type Turn = Pick<SceneNode, 'rotation' | 'flipX' | 'flipY'>

function turnOf(node: Turn): Turn {
  return { rotation: node.rotation, flipX: node.flipX, flipY: node.flipY }
}

function changedNothing(d: DragResize, node: SceneNode | undefined): boolean {
  return (!d.appliedRect || sameRect(d.appliedRect, d.origRect)) && !turnDuring(d, node)
}

/** The angle and flips the drag changed on the layer, from and to, or null when it kept them. */
function turnDuring(
  d: DragResize,
  node: SceneNode | undefined
): { start: Turn; turn: Turn } | null {
  const start = startingTurn(d)
  if (!start || !node) return null
  const turn = turnOf(node)
  return isEqual(start, turn) ? null : { start, turn }
}

/** The layer's box and its own geometry scaled from the drag's start to `newRect`. */
export function scaledChanges(
  d: DragResize,
  type: SceneNode['type'],
  newRect: Rect
): Partial<SceneNode> {
  // Back at its starting size, the layer takes back the geometry it started with, which an
  // earlier step of the drag scaled.
  if (newRect.width === d.origRect.width && newRect.height === d.origRect.height) {
    return { ...newRect, ...startingGeometry(d) }
  }
  return {
    ...newRect,
    ...scaledGeometryChanges(
      {
        type,
        vectorNetwork: d.origVectorNetwork,
        fillGeometry: d.origFillGeometry,
        strokeGeometry: d.origStrokeGeometry,
        derivedTextGlyphs: d.origDerivedTextGlyphs,
        strokes: d.origStrokes,
        textPathData: d.origTextPathData,
        textPathBox: d.origTextPathBox
      },
      d.origRect.width,
      d.origRect.height,
      newRect.width,
      newRect.height
    )
  }
}

/**
 * Re-apply the root resize to descendants through the constraint engine, then
 * layer path-text reflow on top: constrained children get their own before/after
 * box, and path text must re-place glyphs along its path rather than scale as a
 * blob (see reflowedPathTextChanges).
 */
function applyConstrainedChildren(
  d: DragResize,
  newRect: Pick<SceneNode, 'width' | 'height'>,
  editor: Editor
) {
  if (!d.origChildren || d.origRect.width <= 0 || d.origRect.height <= 0) return
  const changes = computeConstrainedResizeChanges(
    editor.graph,
    d.nodeId,
    d.origRect,
    newRect,
    d.origChildren
  )
  for (const [childId, childChanges] of changes) {
    const orig = d.origChildren.get(childId)
    if (orig && orig.width > 0 && orig.height > 0) {
      const width = childChanges.width ?? orig.width
      const height = childChanges.height ?? orig.height
      const reflow = reflowedPathTextChanges(
        editor.graph.getNode(childId),
        orig,
        width / orig.width,
        height / orig.height
      )
      if (reflow) Object.assign(childChanges, reflow)
    }
    editor.graph.withLayoutMutations(() =>
      d.preview?.update(childId, childChanges, { deferLayout: true })
    )
    editor.renderer?.invalidateVectorPath(childId)
  }
}

/** The layer's own geometry as the drag found it. */
function startingGeometry(d: DragResize): Partial<SceneNode> {
  return {
    vectorNetwork: d.origVectorNetwork,
    fillGeometry: d.origFillGeometry,
    strokeGeometry: d.origStrokeGeometry,
    derivedTextGlyphs: d.origDerivedTextGlyphs,
    strokes: d.origStrokes,
    textPathData: d.origTextPathData,
    textPathBox: d.origTextPathBox
  }
}

/** Control both frees a locked ratio and turns snapping off, as in Figma. */
export function applyResize(
  dragState: DragResize,
  cx: number,
  cy: number,
  shiftKey: boolean,
  editor: Editor,
  ctrlKey = false
) {
  // Drag state lives in Vue-reactive input state; nested arrays read through
  // it are reactive proxies. Writing those into the graph poisons it for
  // structuredClone consumers (export subgraph clone, undo snapshots) with
  // DataCloneError. Unwrap once — also keeps the drag hot path off proxies.
  const d = toRaw(dragState)
  if (d.preview?.closed) return
  const node = editor.graph.getNode(d.nodeId)
  if (!node) return
  d.origPlacement ??= selectionPlacement(node, editor.graph)
  const { rotation, flipX, flipY, ...newRect } = resizedPlacement(
    d,
    d.origPlacement,
    cx,
    cy,
    shiftKey,
    editor,
    ctrlKey
  )
  const changes = { ...scaledChanges(d, node.type, newRect), rotation, flipX, flipY }
  applyResizedRect(d, node, newRect, changes, editor)
  editor.requestRepaint()
}

function resizePathTextPatch(d: DragResize, node: SceneNode, rect: Rect) {
  if (!(d.origRect.width > 0 && d.origRect.height > 0)) return undefined
  return reflowedPathTextChanges(
    node,
    {
      textPathData: d.origTextPathData,
      textPathBox: d.origTextPathBox,
      derivedTextGlyphs: d.origDerivedTextGlyphs,
      strokes: d.origStrokes
    },
    rect.width / d.origRect.width,
    rect.height / d.origRect.height
  )
}

/**
 * Previews a layer resized to `newRect`: its box and geometry (`changes`), its sizing, path text
 * and constrained children, laid out around it. The caller requests the repaint.
 */
export function applyResizedRect(
  d: DragResize,
  node: SceneNode,
  newRect: Rect,
  changes: Partial<SceneNode>,
  editor: Editor
) {
  if (d.preview?.closed) return
  if (
    !d.resizeStarted &&
    sameRect(newRect, d.origRect) &&
    isEqual(
      turnOf(node),
      turnOf({
        rotation: changes.rotation ?? node.rotation,
        flipX: changes.flipX ?? node.flipX,
        flipY: changes.flipY ?? node.flipY
      })
    )
  )
    return
  d.preview ??= editor.beginNodePreview('Resize', { preserveSourceMetadata: true })
  d.resizeStarted = true
  d.appliedRect = { ...newRect }
  const parent = node.parentId ? (editor.graph.getNode(node.parentId) ?? null) : null
  Object.assign(changes, resizeSizingPatch(d, node, parent, newRect))
  const dimensionEdits = (['width', 'height'] as const).filter(
    (key) => newRect[key] !== d.origRect[key] && !node.source.editedFields.includes(key)
  )
  if (dimensionEdits.length) {
    changes.source = {
      ...node.source,
      editedFields: [...node.source.editedFields, ...dimensionEdits]
    }
  }
  const reflow = resizePathTextPatch(d, node, newRect)
  if (reflow) Object.assign(changes, reflow)
  d.preview.update(d.nodeId, changes, { deferLayout: node.type !== 'TEXT' || !!node.textPathData })
  if (changes.fillGeometry || changes.strokeGeometry || changes.vectorNetwork) {
    editor.renderer?.invalidateVectorPath(d.nodeId)
  }

  for (let pass = 0; pass < 2; pass++) {
    applyConstrainedChildren(d, node, editor)
    d.preview.update(d.nodeId, {})
  }
  d.appliedRect = { x: node.x, y: node.y, width: node.width, height: node.height }
}

type ResizeGesture = Pick<DragResize, 'preview' | 'nodeId' | 'originalSizing' | 'freesLock'>

export function commitResizeTransaction(
  gestures: readonly ResizeGesture[],
  editor: Editor,
  fitGroups = true
): void {
  optionalEditorState(editor)?.snapGuides.splice(0)
  const preview = gestures.find((gesture) => gesture.preview)?.preview
  if (!preview || preview.closed) return
  const roots = new Map(gestures.map((gesture) => [gesture.nodeId, gesture]))
  const parents = new Set<string>()
  const sections: string[] = []
  for (const gesture of gestures) {
    const node = editor.graph.getNode(gesture.nodeId)
    if (!node) continue
    if (node.type === 'SECTION') sections.push(node.id)
    const parent = node.parentId ? editor.graph.getNode(node.parentId) : undefined
    if (fitGroups && parent && FITTED_CONTAINER_TYPES.has(parent.type)) parents.add(parent.id)
  }
  editor.undo.runBatch('Resize', () => {
    preview.commit((node, before) => {
      const moved = (['x', 'y', 'width', 'height', 'rotation', 'flipX', 'flipY'] as const).some(
        (key) => before[key] !== undefined && before[key] !== node[key]
      )
      if (!moved) return undefined
      const root = roots.get(node.id)
      return {
        ...(root?.freesLock ? recapturedAspectRatio(node, node.width, node.height) : {}),
        source: resizedSource(node, before, root?.originalSizing)
      }
    })
    for (const section of sections) editor.adoptCoveredLayers(section)
    if (parents.size) editor.fitEnclosingGroups(parents)
  })
}

export function commitResizePreview(dragState: DragResize, editor: Editor) {
  const d = toRaw(dragState)
  if (changedNothing(d, editor.graph.getNode(d.nodeId))) {
    cancelResizePreview(d, editor)
    return
  }
  commitResizeTransaction([d], editor)
}

export function cancelResizePreview(dragState: DragResize, editor?: Editor) {
  if (editor) optionalEditorState(editor)?.snapGuides.splice(0)
  toRaw(dragState).preview?.cancel()
}

export function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}
