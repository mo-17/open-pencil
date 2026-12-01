import type { Canvas } from '@open-pencil/canvaskit'
import { type SceneNode, type SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { isLayerContainer } from '@open-pencil/scene-graph/node-defaults'

import { renderCheckboxContent } from '#core/canvas/checkbox'
import { controlDesignDependencies } from '#core/canvas/control-state'
import { renderDatePickerContent } from '#core/canvas/datepicker'
import { renderLeafWithEffects } from '#core/canvas/effects'
import { drawVectorMultiStyleFills, paintFills } from '#core/canvas/fills/paint'
import { renderButtonLabel, renderTextInputContent } from '#core/canvas/lowcode'
import { renderModulePreview } from '#core/canvas/modules'
import { avatarOwnsFills } from '#core/canvas/modules/avatar'
import { hasMotionDynamicStroke } from '#core/canvas/motion-projection'
import { renderRadioContent } from '#core/canvas/radio'
import { drawShapeThroughNodePicture } from '#core/canvas/renderer/node-pictures'
import { type SkiaRenderer } from '#core/canvas/renderer/skia'
import { renderSelectContent } from '#core/canvas/select'
import { isolatesInnerShadows } from '#core/canvas/shadows/render'
import {
  drawFigmaDashes,
  isPathTextWithStrokeGeometry,
  paintNodeStrokes,
  vectorStrokePaths
} from '#core/canvas/strokes/dispatch'
import {
  configureStrokePaint,
  drawDashedRRectWithSolidCorners,
  drawRRectStrokeWithAlign,
  drawStyledRRectStroke,
  forVisibleStrokes
} from '#core/canvas/strokes/draw'
import { drawIndividualSideStrokes } from '#core/canvas/strokes/sides'
import { renderSwitchContent, withSwitchSurface } from '#core/canvas/switch'
import { drawReflowedPathTextSilhouettes, isReflowedPathText } from '#core/canvas/text/derived'
import { drawTextEmoji, drawTextOwnPaints } from '#core/canvas/text/draw/text'

function drawVisibleFills(
  r: SkiaRenderer,
  node: SceneNode,
  graph: SceneGraph,
  draw: (fill: Fill) => void
): void {
  paintFills(r, node.fills, node, graph, draw)
}

function makeNodeRRect(r: SkiaRenderer, node: SceneNode, radius: number): Float32Array {
  const rect = r.ck.LTRBRect(0, 0, node.width, node.height)
  return r.ck.RRectXY(rect, radius, radius)
}

/** Fill a section's or set's rounded bounds and return them, for its strokes to follow. */
function fillRoundedBounds(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph
): Float32Array {
  const rrect = makeNodeRRect(r, node, node.cornerRadius)
  drawVisibleFills(r, node, graph, () => canvas.drawRRect(rrect, r.fillPaint))
  return rrect
}

export function renderSection(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph
): void {
  const rrect = fillRoundedBounds(r, canvas, node, graph)
  forVisibleStrokes(r, node, graph, (stroke, color) => {
    configureStrokePaint(r, node, stroke, color)

    if (node.independentStrokeWeights) drawIndividualSideStrokes(r, canvas, node, stroke)
    else if (!drawFigmaDashes(r, canvas, node, stroke)) {
      drawRRectStrokeWithAlign(r, canvas, rrect, node, stroke)
    }
  })
}

export function renderComponentSet(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph
): void {
  const rrect = fillRoundedBounds(r, canvas, node, graph)
  // A set without a stroke gets its dashed editing border from the overlay pass.
  forVisibleStrokes(r, node, graph, (stroke, color) => {
    configureStrokePaint(r, node, stroke, color)
    if (drawFigmaDashes(r, canvas, node, stroke)) return
    const dashPhase = stroke.dashPattern?.[1] ?? 0
    if (stroke.dashPattern && stroke.dashPattern.length > 0) {
      drawDashedRRectWithSolidCorners(
        r,
        canvas,
        node,
        stroke,
        color,
        // Skia fits a rounded rect's radii to its bounds; the dashed outline must match the fill.
        Math.min(node.cornerRadius, node.width / 2, node.height / 2),
        dashPhase
      )
    } else {
      drawStyledRRectStroke(r, canvas, rrect, node, stroke, color, dashPhase)
    }
  })
}

/** The effects `renderShape` draws: a container's shadows are drawn around its children instead. */
function shapeEffects(node: SceneNode): SceneNode['effects'] {
  const ownShadows = !isLayerContainer(node)
  return node.effects.filter(
    (effect) =>
      effect.visible &&
      (ownShadows || (effect.type !== 'DROP_SHADOW' && effect.type !== 'INNER_SHADOW'))
  )
}

export function renderShape(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph
): void {
  const projected = node !== graph.getNode(node.id)
  const vectorProjection = vectorNetworkIsProjected(node, graph.getNode(node.id))
  if (vectorProjection) r.invalidateVectorPath(node.id)
  if (projected) {
    try {
      r.renderShapeUncached(canvas, node, graph)
    } finally {
      if (vectorProjection) r.invalidateVectorPath(node.id)
    }
    return
  }
  const effects = shapeEffects(node)
  if (r.viewportImageRendering || effects.length === 0) {
    r.renderShapeUncached(canvas, node, graph)
    return
  }

  const shadowChild =
    node.fills.some((fill) => fill.visible) || node.strokes.some((stroke) => stroke.visible)
      ? undefined
      : graph.getNode(node.childIds[0])
  drawShapeThroughNodePicture(
    r,
    canvas,
    node,
    (target) => r.renderShapeUncached(target, node, graph),
    [...(shadowChild ? [shadowChild.id] : []), ...controlDesignDependencies(graph, node)]
  )
}

/** Draws a shape with its own effects: Figma puts inner shadows over fills and under strokes. */
export function renderShapeUncached(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph
): void {
  if (node.type === 'SWITCH') {
    withSwitchSurface(r, canvas, node, graph, (surface) =>
      drawShapeContent(r, canvas, surface, graph)
    )
    return
  }
  drawShapeContent(r, canvas, node, graph)
}

/** Draws a shape's fills and strokes without its effects; `afterFills` runs between the two. */
export function paintShapeContent(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph,
  afterFills?: () => void
): void {
  const sg =
    node.strokeGeometry.length > 0 && !hasMotionDynamicStroke(node)
      ? r.getStrokeGeometry(node)
      : null
  const vectorPaths = node.type === 'VECTOR' ? r.getVectorPaths(node) : null
  const vectorStroke = node.type === 'VECTOR' ? vectorStrokePaths(r, node) : null
  const pathTextStrokeFirst = isPathTextWithStrokeGeometry(node)
  const reflowedPathText = isReflowedPathText(node)

  if (pathTextStrokeFirst) {
    paintNodeStrokes(r, canvas, node, graph, sg, vectorPaths, vectorStroke)
  }
  if (reflowedPathText) {
    forVisibleStrokes(r, node, graph, (stroke, color) =>
      drawReflowedPathTextSilhouettes(r, canvas, node, stroke, color)
    )
  }

  const isolated = afterFills !== undefined && isolatesInnerShadows(node)
  if (isolated) canvas.saveLayer()
  if (!avatarOwnsFills(node) && !drawVectorMultiStyleFills(r, canvas, node, graph)) {
    drawVisibleFills(r, node, graph, (fill) => r.drawNodeFill(canvas, node, fill))
  }
  if (node.type === 'TEXT') {
    drawTextOwnPaints(r, canvas, node, graph)
    drawTextEmoji(r, canvas, node)
  }
  renderModulePreview(r, canvas, node, graph)
  afterFills?.()
  if (isolated) canvas.restore()

  if (!pathTextStrokeFirst && !reflowedPathText) {
    paintNodeStrokes(r, canvas, node, graph, sg, vectorPaths, vectorStroke)
  }
  paintInteractiveContent(r, canvas, node, graph)
}

function vectorNetworkIsProjected(node: SceneNode, authoredNode: SceneNode | undefined): boolean {
  return (
    node.type === 'VECTOR' &&
    authoredNode?.vectorNetwork !== undefined &&
    authoredNode.vectorNetwork !== node.vectorNetwork
  )
}

function drawShapeContent(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph
): void {
  renderLeafWithEffects(r, canvas, node, graph, (inner) =>
    paintShapeContent(r, canvas, node, graph, inner)
  )
}

function paintInteractiveContent(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph
): void {
  if (node.type === 'BUTTON') renderButtonLabel(r, canvas, node)
  if (node.type === 'INPUT' || node.type === 'TEXTAREA')
    renderTextInputContent(r, canvas, node, graph)
  if (node.type === 'RADIO') renderRadioContent(r, canvas, node, graph)
  if (node.type === 'CHECKBOX') renderCheckboxContent(r, canvas, node, graph)
  if (node.type === 'SWITCH') renderSwitchContent(r, canvas, node, graph)
  if (node.type === 'DATEPICKER') renderDatePickerContent(r, canvas, node, graph)
  if (node.type === 'SELECT') renderSelectContent(r, canvas, node, graph)
}
