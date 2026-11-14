import type { Canvas } from '@open-pencil/canvaskit'
import {
  MOTION_VISUAL_IDENTITY,
  type MotionVisualState,
  projectMotionAdvancedChannels
} from '@open-pencil/motion'
import { type SceneNode, type SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { cubicPoint, intersectVisualBounds, polygonVertices, type VisualBounds } from '@open-pencil/scene-graph/geometry'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import { clipsChildren, isLayerContainer } from '@open-pencil/scene-graph/node-defaults'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { shaderContentNode } from '@open-pencil/scene-graph/shaders'

import { drawIndividualSideStrokes } from '#core/canvas/strokes/sides'
import { DEFAULT_SHADOW_COLOR, TRANSPARENT } from '#core/constants'
import { createSceneGeometry, nodeOrientationMatrix, projectedNode } from '#core/geometry'
import { drawnLayerBlurReach, mapVisualBounds } from '#core/geometry/render-bounds'
import { modalHidesContent } from '#core/plugins/content/modal'
import { resolveTabsContent } from '#core/plugins/content/tabs'
import { tabsPreviewNode } from '#core/plugins/content/tabs/preview'
import { fontManager } from '#core/text/font/manager'
import { isLineSegment, segmentToAbsolute } from '#core/vector/curve-math'

import { needsIsolatedBlendLayer, setPaintBlendMode } from './blend'
import { blurredContent, layerBlurFilter } from './blur/layer'
import { renderBooleanOperation } from './boolean'
import { renderCheckboxContent } from './checkbox'
import { controlDesignDependencies } from './control-state'
import { renderDatePickerContent } from './datepicker'
import { drawVectorMultiStyleFills, paintFills } from './fills'
import { drawGeneratedEffect } from './generated-effect'
import { drawLayoutGrids } from './layout-grids'
import { renderButtonLabel, renderTextInputContent } from './lowcode'
import { renderMaskedChildIds } from './masks'
import { renderModulePreview } from './modules'
import { avatarOwnsFills } from './modules/avatar'
import { motionProjectionFlags, hasMotionDynamicStroke } from './motion-projection'
import { renderRadioContent } from './radio'
import { type SkiaRenderer, type RenderOverlays } from './renderer'
import { drawShapeThroughNodePicture } from './renderer/node-pictures'
import {
  mapLayerBounds,
  subtreeVisualRectInParent,
  visibleLayerBlur
} from './renderer/visual-bounds'
import { renderSelectContent } from './select'
import { isolatesInnerShadows, renderLayerShadows } from './shadows'
import {
  configureStrokePaint,
  drawDashedRRectWithSolidCorners,
  drawRRectStrokeWithAlign,
  drawStyledRRectStroke,
  forVisibleStrokes
} from './strokes'
import {
  drawFigmaDashes,
  isPathTextWithStrokeGeometry,
  paintNodeStrokes,
  vectorStrokePaths
} from './strokes/dispatch'
import { renderSwitchContent, withSwitchSurface } from './switch'
import { drawReflowedPathTextSilhouettes, isReflowedPathText } from './text/derived'
import { stickyPlaceholderNode } from './text/placeholder'
import { drawTextEmoji, hasOverflowPathTextPaint, renderText } from './text/render'

function drawVisibleFills(
  r: SkiaRenderer,
  node: SceneNode,
  graph: SceneGraph,
  draw: (fill: Fill) => void
): void {
  paintFills(r, node.fills, node, graph, draw)
}

function hasNodeTransform(node: SceneNode): boolean {
  return node.rotation !== 0 || node.flipX || node.flipY
}

/**
 * The frame a node's children are placed in, composed on the way down: null while every ancestor
 * is an unrotated, unflipped translation, which `absX`/`absY` carry more cheaply; from the first
 * transformed layer on, its world matrix, so no node below it walks to the root to find its own.
 */

function isCulled(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode,
  absX: number,
  absY: number,
  visual: MotionVisualState,
  effectiveRotation: number,
  hasTransformedAncestor: boolean,
  hasTransientTransformedAncestor: boolean,
  preview?: RenderOverlays['rotationPreview']
): boolean {
  const canCull = node.childIds.length === 0 || clipsChildren(node)
  if (!canCull || hasOverflowPathTextPaint(node)) return false

  const vp = r.worldViewport
  // The authored world matrix cannot represent ancestor Motion/preview transforms. Culling is an
  // optimization, so retain correctness by drawing the subtree while such a transform is active.
  if (hasTransientTransformedAncestor) return false
  if (hasTransformedAncestor) {
    if (hasMotionScaleOrRotation(visual) || effectiveRotation !== node.rotation) return false
    const transformedNode =
      visual.x === 0 && visual.y === 0
        ? node
        : { ...node, x: node.x + visual.x, y: node.y + visual.y }
    const bounds = createSceneGeometry(graph, preview).bounds(transformedNode)
    return isRectOutsideViewport(vp, bounds.x, bounds.y, bounds.width, bounds.height)
  }
  const bw = node.width * Math.abs(visual.scaleX)
  const bh = node.height * Math.abs(visual.scaleY)
  const scaledX = absX + (node.width - bw) / 2
  const scaledY = absY + (node.height - bh) / 2
  if (effectiveRotation + visual.rotate !== 0) {
    const diag = Math.hypot(bw, bh)
    const cx = absX + node.width / 2
    const cy = absY + node.height / 2
    return isRectOutsideViewport(vp, cx - diag / 2, cy - diag / 2, diag, diag)
  }
  return isRectOutsideViewport(vp, scaledX, scaledY, bw, bh)
}

function applyNodeTransforms(
  _r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  _nodeId: string,
  overlays: RenderOverlays,
  visual: MotionVisualState
): void {
  canvas.concat(nodeOrientationMatrix(node, overlays.rotationPreview))

  const originX = node.width * (visual.originX ?? 0.5)
  const originY = node.height * (visual.originY ?? 0.5)
  if (visual.rotate !== 0) {
    canvas.rotate(visual.rotate, originX, originY)
  }
  if (visual.scaleX !== 1 || visual.scaleY !== 1) {
    canvas.translate(originX, originY)
    canvas.scale(visual.scaleX, visual.scaleY)
    canvas.translate(-originX, -originY)
  }
}
function renderNodeContent(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  overlays: RenderOverlays
): void {
  if (node.type === 'SECTION') {
    r.renderSection(canvas, node, graph)
  } else if (node.type === 'COMPONENT_SET' && !overlays.playing) {
    // A previewing canvas draws a set as a plain frame.
    r.renderComponentSet(canvas, node, graph)
  } else if (node.type === 'BOOLEAN_OPERATION') {
    renderBooleanOperation(r, canvas, node, graph)
  } else {
    r.renderShape(canvas, node, graph)
  }
}

function renderMaskNodeContent(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  overlays: RenderOverlays,
  absX: number,
  absY: number
): void {
  const authoredNode = node
  const nodeId = node.id
  node = motionLayoutNode(authoredNode, overlays)
  const visual = motionVisual(overlays, nodeId)
  const renderedNode = motionNode(node, visual)
  const opacity = Math.min(1, Math.max(0, renderedNode.opacity * visual.opacity))
  canvas.save()
  canvas.translate(node.x + visual.x, node.y + visual.y)
  const blur = visibleLayerBlur(renderedNode)
  const layered = opacity < 1 || blur !== undefined
  if (layered) {
    r.opacityPaint.setAlphaf(opacity)
    r.opacityPaint.setBlendMode(r.ck.BlendMode.SrcOver)
    const content = blurredContent(graph, renderedNode, overlays)
    r.opacityPaint.setImageFilter(
      blur ? layerBlurFilter(r, renderedNode, blur, overlays, content) : null
    )
    const padding = (blur?.radius ?? 0) * 2
    canvas.saveLayer(
      r.opacityPaint,
      r.ck.LTRBRect(-padding, -padding, renderedNode.width + padding, renderedNode.height + padding)
    )
    r.opacityPaint.setImageFilter(null)
  }
  applyNodeTransforms(r, canvas, renderedNode, nodeId, overlays, visual)
  applyIntrinsicGeometryScale(canvas, authoredNode, renderedNode)
  renderNodeContent(
    r,
    canvas,
    graph,
    renderedNode.maskType === 'VECTOR' ? opaqueFills(renderedNode) : renderedNode,
    {}
  )
  renderChildren(
    r,
    canvas,
    graph,
    renderedNode,
    overlays,
    absX + node.x + visual.x,
    absY + node.y + visual.y,
    true,
    true
  )
  if (layered) {
    canvas.restore()
    r.opacityPaint.setAlphaf(1)
  }
  canvas.restore()
}

/** An outline mask masks with its shape alone, so Figma ignores how opaque its fills are. */
function opaqueFills(node: SceneNode): SceneNode {
  return {
    ...node,
    fills: node.fills.map((fill) => ({ ...fill, opacity: 1, color: { ...fill.color, a: 1 } }))
  }
}

function renderChildIds(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  childIds: string[],
  overlays: RenderOverlays,
  absX: number,
  absY: number,
  hasTransformedAncestor: boolean,
  hasTransientTransformedAncestor: boolean
): void {
  renderMaskedChildIds(
    r,
    canvas,
    childIds,
    (childId) => {
      const child = graph.getNode(childId)
      return child?.visible && child.isMask ? child.maskType : null
    },
    (childId) =>
      r.renderNode(
        canvas,
        graph,
        childId,
        overlays,
        absX,
        absY,
        hasTransformedAncestor,
        hasTransientTransformedAncestor
      ),
    (childId) => {
      const child = graph.getNode(childId)
      if (child) renderMaskNodeContent(r, canvas, graph, child, overlays, absX, absY)
    },
    (childId) => {
      const child = graph.getNode(childId)
      if (!child) return null
      if (subtreeHasMotionGeometry(graph, child.id, overlays)) return motionBounds(child, overlays)
      return subtreeVisualRectInParent(r.renderedBounds, graph, child, overlays.rotationPreview)
    }
  )
}

function renderChildren(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  overlays: RenderOverlays,
  absX: number,
  absY: number,
  hasTransformedAncestor: boolean,
  hasTransientTransformedAncestor: boolean
): void {
  if (node.type === 'BOOLEAN_OPERATION') return
  if (modalHidesContent(node)) return
  const tabsContent = resolveTabsContent(graph, node)
  if (tabsContent) {
    const { body, activeChildId } = tabsContent
    if (!activeChildId || body.width <= 0 || body.height <= 0) return
    canvas.save()
    try {
      if (node.clipsContent) {
        r.clipNodeShape(canvas, node)
      }
      canvas.clipRect(
        r.ck.LTRBRect(body.x, body.y, body.x + body.width, body.y + body.height),
        r.ck.ClipOp.Intersect,
        true
      )
      renderChildIds(
        r,
        canvas,
        graph,
        [activeChildId],
        overlays,
        absX,
        absY,
        hasTransformedAncestor,
        hasTransientTransformedAncestor
      )
    } finally {
      canvas.restore()
    }
    return
  }
  if (clipsChildren(node) && node.childIds.length > 0) {
    canvas.save()
    r.clipNodeShape(canvas, node)
    renderChildIds(
      r,
      canvas,
      graph,
      node.childIds,
      overlays,
      absX,
      absY,
      hasTransformedAncestor,
      hasTransientTransformedAncestor
    )
    canvas.restore()
  } else {
    renderChildIds(
      r,
      canvas,
      graph,
      node.childIds,
      overlays,
      absX,
      absY,
      hasTransformedAncestor,
      hasTransientTransformedAncestor
    )
  }
}
export function renderNodeSelf(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  nodeId: string,
  overlays: RenderOverlays = {}
): void {
  const authoredNode = graph.getNode(nodeId)
  if (
    !authoredNode ||
    authoredNode.internalOnly ||
    !authoredNode.visible ||
    authoredNode.isMask ||
    fontManager.isNodeBlocked(graph, nodeId)
  ) {
    return
  }
  const node = shaderContentNode(
    graph,
    motionLayoutNode(tabsPreviewNode(authoredNode, overlays.tabsPreview), overlays)
  )
  const visual = motionVisual(overlays, nodeId)
  const renderedNode = motionNode(node, visual)
  canvas.save()
  canvas.translate(node.x + visual.x, node.y + visual.y)
  applyNodeTransforms(r, canvas, renderedNode, nodeId, overlays, visual)
  applyIntrinsicGeometryScale(canvas, authoredNode, renderedNode)
  renderNodeContent(r, canvas, graph, renderedNode, overlays)
  drawLayoutGrids(r, canvas, renderedNode)
  canvas.restore()
}

/**
 * The viewport in the axes a node's layers open in, `world` without its `orientation`, grown by
 * `padding` so ink blurred in from past it stays.
 */
function viewportLayerBounds(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode,
  padding: number,
  preview?: RenderOverlays['rotationPreview']
): VisualBounds | null {
  if (!r.boundEffectLayersToViewport) return null
  const orientation = nodeOrientationMatrix(node, preview)
  const world = createSceneGeometry(graph, preview).worldMatrix(node)
  const inverseOrientation = Matrix.invert(orientation)
  const layerWorld = inverseOrientation ? Matrix.multiply(world, inverseOrientation) : world
  const inverse = Matrix.invert(layerWorld)
  if (!inverse) return null
  const viewport = r.worldViewport
  const bounds = mapVisualBounds(inverse, {
    minX: viewport.x,
    minY: viewport.y,
    maxX: viewport.x + viewport.w,
    maxY: viewport.y + viewport.h
  })
  return {
    minX: bounds.minX - padding,
    minY: bounds.minY - padding,
    maxX: bounds.maxX + padding,
    maxY: bounds.maxY + padding
  }
}

const NOTHING: VisualBounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 }

/**
 * The bounds every layer a node opens shares: what its subtree puts on screen, cut to the
 * viewport when the renderer bounds layers to it. The layers open after the node's x/y
 * translation and before its rotation and flips, so the subtree is measured through its
 * orientation matrix, and the viewport through the world matrix without it.
 */
function nodeLayerBounds(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode,
  preview: RenderOverlays['rotationPreview']
): Float32Array {
  const orientation = nodeOrientationMatrix(node, preview)
  const subtree = mapLayerBounds(orientation, r.renderedBounds.ownAxes(graph, node, preview))
  if (!r.boundEffectLayersToViewport) {
    return r.ck.LTRBRect(subtree.minX, subtree.minY, subtree.maxX, subtree.maxY)
  }
  const viewport = viewportLayerBounds(r, graph, node, drawnLayerBlurReach(node), preview)
  const bounds = viewport ? (intersectVisualBounds(viewport, subtree) ?? NOTHING) : subtree
  return r.ck.LTRBRect(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY)
}

/**
 * Whether the canvas draws a node itself: not hidden, a mask, blocked on fonts, drawn live by
 * node-edit mode, or left to a live island while the canvas previews.
 */
function drawsNode(graph: SceneGraph, node: SceneNode, overlays: RenderOverlays): boolean {
  if (
    node.internalOnly ||
    !node.visible ||
    node.isMask ||
    fontManager.isNodeBlocked(graph, node.id)
  )
    return false
  return overlays.nodeEditState?.nodeId !== node.id && !overlays.playIslands?.has(node.id)
}

export function renderNode(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  nodeId: string,
  overlays: RenderOverlays,
  parentAbsX = 0,
  parentAbsY = 0,
  parentFrame: Mat3 | boolean | null = null,
  hasTransientTransformedAncestor = false
): void {
  const hasTransformedAncestor = parentFrame !== null && parentFrame !== false
  const authoredNode = graph.getNode(nodeId)
  if (!authoredNode || !drawsNode(graph, authoredNode, overlays)) return
  const node = shaderContentNode(
    graph,
    motionLayoutNode(
      tabsPreviewNode(
        stickyPlaceholderNode(graph, authoredNode, r.stickyPlaceholder) ?? authoredNode,
        overlays.tabsPreview
      ),
      overlays
    )
  )

  r.drawCounts.nodes++

  const visual = motionVisual(overlays, nodeId)
  const renderedNode = motionNode(node, visual)
  const absX = parentAbsX + node.x + visual.x
  const absY = parentAbsY + node.y + visual.y
  const effectiveRotation = effectiveNodeRotation(renderedNode, nodeId, overlays)

  if (
    isCulled(
      r,
      graph,
      renderedNode,
      absX,
      absY,
      visual,
      effectiveRotation,
      hasTransformedAncestor,
      hasTransientTransformedAncestor,
      overlays.rotationPreview
    )
  ) {
    r.drawCounts.culled++
    return
  }

  canvas.save()
  canvas.translate(node.x + visual.x, node.y + visual.y)

  const hasNodeLayer = beginNodeOpacityLayer(
    r,
    canvas,
    graph,
    renderedNode,
    nodeId,
    overlays,
    visual
  )
  const hasBlurLayer = beginNodeBlurLayer(r, canvas, graph, renderedNode, nodeId, overlays)

  applyNodeTransforms(r, canvas, renderedNode, nodeId, overlays, visual)
  applyIntrinsicGeometryScale(canvas, authoredNode, renderedNode)
  renderLayerShadows(r, canvas, graph, renderedNode, 'behind')
  renderNodeContent(r, canvas, graph, renderedNode, overlays)
  drawLayoutGrids(r, canvas, renderedNode)
  renderChildren(
    r,
    canvas,
    graph,
    renderedNode,
    overlays,
    absX,
    absY,
    hasTransformedAncestor ||
      hasNodeTransform(projectedNode(renderedNode, overlays.rotationPreview)),
    hasTransientTransformedAncestor ||
      hasTransientNodeTransform(authoredNode, renderedNode, nodeId, overlays, visual)
  )
  renderLayerShadows(r, canvas, graph, renderedNode, 'front')
  drawGeneratedEffect(r, canvas, renderedNode, overlays)

  endNodeBlurLayer(r, canvas, hasBlurLayer)
  endNodeOpacityLayer(r, canvas, hasNodeLayer)
  canvas.restore()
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
  if (node.type === 'TEXT') drawTextEmoji(r, canvas, node)
  renderModulePreview(r, canvas, node, graph)
  afterFills?.()
  if (isolated) canvas.restore()

  if (!pathTextStrokeFirst && !reflowedPathText) {
    paintNodeStrokes(r, canvas, node, graph, sg, vectorPaths, vectorStroke)
  }
  paintInteractiveContent(r, canvas, node, graph)
}

export { renderText }

function motionVisual(overlays: RenderOverlays, nodeId: string): MotionVisualState {
  return overlays.motionVisualStates?.get(nodeId) ?? MOTION_VISUAL_IDENTITY
}

function motionLayoutNode(node: SceneNode, overlays: RenderOverlays): SceneNode {
  const layout = overlays.motionLayoutNodes?.get(node.id)
  return layout ? { ...node, ...layout } : node
}

function hasMotionGeometry(visual: MotionVisualState): boolean {
  return (
    visual.x !== 0 ||
    visual.y !== 0 ||
    visual.scaleX !== 1 ||
    visual.scaleY !== 1 ||
    visual.rotate !== 0 ||
    visual.width !== undefined ||
    visual.height !== undefined ||
    visual.pathProgress !== undefined ||
    visual.trimStart !== undefined ||
    visual.trimEnd !== undefined
  )
}

function hasMotionScaleOrRotation(visual: MotionVisualState): boolean {
  return visual.scaleX !== 1 || visual.scaleY !== 1 || visual.rotate !== 0
}

function subtreeHasMotionGeometry(
  graph: SceneGraph,
  nodeId: string,
  overlays: RenderOverlays
): boolean {
  const states = overlays.motionVisualStates
  if (!states || states.size === 0) return false
  for (const [targetId, visual] of states) {
    if (!hasMotionGeometry(visual)) continue
    let current = graph.getNode(targetId)
    while (current) {
      if (current.id === nodeId) return true
      current = current.parentId ? graph.getNode(current.parentId) : undefined
    }
  }
  return false
}

function effectiveNodeRotation(node: SceneNode, nodeId: string, overlays: RenderOverlays): number {
  return overlays.rotationPreview?.nodeId === nodeId
    ? overlays.rotationPreview.angle
    : node.rotation
}

function hasTransientNodeTransform(
  authoredNode: SceneNode,
  renderedNode: SceneNode,
  nodeId: string,
  overlays: RenderOverlays,
  visual: MotionVisualState
): boolean {
  const previewRotation = overlays.rotationPreview?.nodeId === nodeId
  return (
    hasMotionScaleOrRotation(visual) ||
    (previewRotation && overlays.rotationPreview?.angle !== authoredNode.rotation) ||
    (hasNodeTransform(renderedNode) &&
      (renderedNode.width !== authoredNode.width || renderedNode.height !== authoredNode.height))
  )
}

function isRectOutsideViewport(
  viewport: SkiaRenderer['worldViewport'],
  x: number,
  y: number,
  width: number,
  height: number
): boolean {
  return (
    x > viewport.x + viewport.w ||
    y > viewport.y + viewport.h ||
    x + width < viewport.x ||
    y + height < viewport.y
  )
}

function replaceFirstSolidFill(
  fills: SceneNode['fills'],
  color: NonNullable<MotionVisualState['fillColor']>
): SceneNode['fills'] {
  let replaced = false
  return fills.map((fill) => {
    if (replaced || !fill.visible || fill.type !== 'SOLID') return fill
    replaced = true
    return { ...fill, color: { ...color } }
  })
}

function replaceFirstVisibleStroke(
  strokes: SceneNode['strokes'],
  visual: MotionVisualState
): SceneNode['strokes'] {
  let replaced = false
  return strokes.map((stroke) => {
    if (replaced || !stroke.visible) return stroke
    replaced = true
    return {
      ...stroke,
      ...(visual.strokeColor ? { color: { ...visual.strokeColor } } : {}),
      ...(visual.strokeWidth !== undefined ? { weight: visual.strokeWidth } : {})
    }
  })
}

function vectorLength(node: SceneNode): number {
  if (node.type === 'STAR' || node.type === 'POLYGON') {
    const points = polygonVertices(node)
    let length = 0
    for (let index = 0; index < points.length; index++) {
      const from = points[index]
      const to = points[(index + 1) % points.length]
      length += Math.hypot(to.x - from.x, to.y - from.y)
    }
    return Math.max(1, length)
  }
  if (!node.vectorNetwork) return Math.max(1, Math.hypot(node.width, node.height))
  let length = 0
  for (let index = 0; index < node.vectorNetwork.segments.length; index++) {
    const segment = node.vectorNetwork.segments[index]
    const curve = segmentToAbsolute(node.vectorNetwork, index)
    if (isLineSegment(segment)) {
      length += Math.hypot(curve.p3.x - curve.p0.x, curve.p3.y - curve.p0.y)
      continue
    }
    // A fixed, bounded subdivision keeps preview cost deterministic while
    // avoiding the severe chord-length error on curved vector segments.
    let previous = curve.p0
    for (let sample = 1; sample <= 24; sample++) {
      const point = cubicPoint(curve.p0, curve.cp1, curve.cp2, curve.p3, sample / 24)
      length += Math.hypot(point.x - previous.x, point.y - previous.y)
      previous = point
    }
  }
  return Math.max(1, length)
}

function trimProjection(
  node: SceneNode,
  visual: MotionVisualState
): {
  pattern?: number[]
  phase?: number
  hide?: boolean
  normalized?: { visibleFraction: number; phase: number }
} {
  if (visual.trimStart === undefined && visual.trimEnd === undefined) return {}
  const start = Math.min(1, Math.max(0, visual.trimStart ?? 0))
  const end = Math.min(1, Math.max(start, visual.trimEnd ?? 1))
  const total = vectorLength(node)
  const visibleFraction = end - start
  const phase = (((start + (visual.trimOffset ?? 0)) % 1) + 1) % 1
  // Once a trim channel is authored it owns dash visibility for the whole
  // track. A full interval is therefore a solid revealed stroke (matching the
  // compiler's normalized `1 0` SVG dash), not a return to authored dashes.
  if (visibleFraction >= 1 - 1e-6) {
    return { pattern: [], normalized: { visibleFraction: 1, phase } }
  }
  if (visibleFraction <= 1e-6) return { hide: true }
  const visible = visibleFraction * total
  return {
    pattern: [visible, total - visible],
    phase: -phase * total,
    normalized: { visibleFraction, phase }
  }
}

function applyMotionBlur(effects: SceneNode['effects'], visual: MotionVisualState): void {
  if (visual.blur === undefined) return
  const index = effects.findIndex(
    (effect) => effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR'
  )
  if (index !== -1) {
    effects[index] = { ...effects[index], radius: visual.blur, visible: true }
  } else if (visual.blur > 0) {
    effects.push({
      type: 'LAYER_BLUR',
      color: { ...TRANSPARENT },
      offset: { x: 0, y: 0 },
      radius: visual.blur,
      spread: 0,
      visible: true
    })
  }
}

function applyMotionShadow(effects: SceneNode['effects'], visual: MotionVisualState): void {
  if (
    visual.shadowX === undefined &&
    visual.shadowY === undefined &&
    visual.shadowBlur === undefined &&
    visual.shadowSpread === undefined &&
    !visual.shadowColor
  ) {
    return
  }
  const index = effects.findIndex((effect) => effect.type === 'DROP_SHADOW')
  const authored = index === -1 ? undefined : effects[index]
  const shadow = {
    type: 'DROP_SHADOW' as const,
    color: {
      ...valueOr(visual.shadowColor, valueOr(authored?.color, DEFAULT_SHADOW_COLOR))
    },
    offset: {
      x: valueOr(visual.shadowX, valueOr(authored?.offset.x, 0)),
      y: valueOr(visual.shadowY, valueOr(authored?.offset.y, 0))
    },
    radius: valueOr(visual.shadowBlur, valueOr(authored?.radius, 0)),
    spread: valueOr(visual.shadowSpread, valueOr(authored?.spread, 0)),
    visible: true,
    ...motionShadowExtras(authored)
  }
  if (index !== -1) effects[index] = shadow
  else effects.push(shadow)
}

function motionShadowExtras(authored: SceneNode['effects'][number] | undefined) {
  return {
    ...(authored?.blendMode ? { blendMode: authored.blendMode } : {}),
    ...(authored?.showShadowBehindNode === undefined
      ? {}
      : { showShadowBehindNode: authored.showShadowBehindNode })
  }
}

function motionEffects(node: SceneNode, visual: MotionVisualState): SceneNode['effects'] {
  const effects = node.effects.map((effect) => ({
    ...effect,
    color: { ...effect.color },
    offset: { ...effect.offset }
  }))
  applyMotionBlur(effects, visual)
  applyMotionShadow(effects, visual)
  return effects
}

function valueOr<T>(value: T | undefined, fallback: T): T {
  return value === undefined ? fallback : value
}

function motionCornerOverrides(visual: MotionVisualState) {
  if (visual.cornerRadius === undefined) return {}
  return {
    independentCorners: false,
    topLeftRadius: visual.cornerRadius,
    topRightRadius: visual.cornerRadius,
    bottomRightRadius: visual.cornerRadius,
    bottomLeftRadius: visual.cornerRadius
  }
}

function motionStrokes(node: SceneNode, visual: MotionVisualState): SceneNode['strokes'] {
  const trim = trimProjection(node, visual)
  const pattern = trim.pattern
  if (!visual.strokeColor && visual.strokeWidth === undefined && !pattern && !trim.hide) {
    return node.strokes
  }
  let strokes = node.strokes
  if (trim.hide) {
    strokes = node.strokes.map((stroke) => (stroke.visible ? { ...stroke, opacity: 0 } : stroke))
  } else if (pattern) {
    strokes = node.strokes.map((stroke) =>
      stroke.visible ? { ...stroke, dashPattern: [...pattern] } : stroke
    )
  }
  return replaceFirstVisibleStroke(strokes, visual)
}

function motionMainAxisGap(node: SceneNode, visual: MotionVisualState): number {
  const directional = node.layoutMode === 'HORIZONTAL' ? visual.columnGap : visual.rowGap
  return valueOr(directional, valueOr(visual.gap, node.itemSpacing))
}

function motionCounterAxisGap(node: SceneNode, visual: MotionVisualState): number | null {
  const directional = node.layoutMode === 'HORIZONTAL' ? visual.rowGap : visual.columnGap
  return valueOr(directional, valueOr(visual.gap, node.counterAxisSpacing))
}

function motionNode(node: SceneNode, visual: MotionVisualState): SceneNode {
  if (node.type === 'VECTOR' && (node.vectorNetwork?.segments.length ?? 0) === 0) {
    const {
      strokeWidth: _strokeWidth,
      trimStart: _trimStart,
      trimEnd: _trimEnd,
      trimOffset: _trimOffset,
      ...supportedVisual
    } = visual
    visual = supportedVisual
    if (node.fillGeometry.length === 0) {
      const { fillColor: _fillColor, ...fillSupportedVisual } = visual
      visual = fillSupportedVisual
    }
    if (node.strokeGeometry.length === 0) {
      const { strokeColor: _strokeColor, ...strokeSupportedVisual } = visual
      visual = strokeSupportedVisual
    }
  }
  const hasV2 = Object.keys(visual).some(
    (key) =>
      !['x', 'y', 'scaleX', 'scaleY', 'rotate', 'opacity', 'originX', 'originY'].includes(key)
  )
  if (!hasV2 && visual.originX === undefined && visual.originY === undefined) return node
  const trim = trimProjection(node, visual)
  const projectedNode: SceneNode = {
    ...node,
    ...motionProjectionFlags(
      trim.phase,
      visual.strokeWidth !== undefined || trim.normalized !== undefined || trim.hide === true,
      trim.normalized
    ),
    width: valueOr(visual.width, node.width),
    height: valueOr(visual.height, node.height),
    cornerRadius: valueOr(visual.cornerRadius, node.cornerRadius),
    ...motionCornerOverrides(visual),
    fills: visual.fillColor ? replaceFirstSolidFill(node.fills, visual.fillColor) : node.fills,
    strokes: motionStrokes(node, visual),
    effects: motionEffects(node, visual),
    itemSpacing: motionMainAxisGap(node, visual),
    counterAxisSpacing: motionCounterAxisGap(node, visual),
    paddingTop: valueOr(visual.paddingTop, node.paddingTop),
    paddingRight: valueOr(visual.paddingRight, node.paddingRight),
    paddingBottom: valueOr(visual.paddingBottom, node.paddingBottom),
    paddingLeft: valueOr(visual.paddingLeft, node.paddingLeft)
  }
  return projectMotionAdvancedChannels(projectedNode, visual).node
}

function applyIntrinsicGeometryScale(
  canvas: Canvas,
  authoredNode: SceneNode,
  renderedNode: SceneNode
): void {
  if (authoredNode.type !== 'VECTOR' && authoredNode.type !== 'BOOLEAN_OPERATION') return
  const scaleX = authoredNode.width === 0 ? 1 : renderedNode.width / authoredNode.width
  const scaleY = authoredNode.height === 0 ? 1 : renderedNode.height / authoredNode.height
  // Layout-derived FILL/stretch dimensions are just as visual as dimensions
  // authored directly on the animated child. Comparing the projected node to
  // the source covers both routes without mutating intrinsic path geometry.
  if (scaleX === 1 && scaleY === 1) return
  canvas.scale(scaleX, scaleY)
}

function motionBounds(node: SceneNode, overlays: RenderOverlays): Rect {
  node = motionLayoutNode(node, overlays)
  const visual = motionVisual(overlays, node.id)
  const renderedNode = motionNode(node, visual)
  const width = renderedNode.width * Math.abs(visual.scaleX)
  const height = renderedNode.height * Math.abs(visual.scaleY)
  const centerX = node.x + visual.x + renderedNode.width / 2
  const centerY = node.y + visual.y + renderedNode.height / 2
  if (node.rotation + visual.rotate !== 0) {
    const diagonal = Math.hypot(width, height)
    return {
      x: centerX - diagonal / 2,
      y: centerY - diagonal / 2,
      width: diagonal,
      height: diagonal
    }
  }
  return { x: centerX - width / 2, y: centerY - height / 2, width, height }
}

function beginNodeOpacityLayer(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  nodeId: string,
  overlays: RenderOverlays,
  visual: MotionVisualState
): boolean {
  const effectiveOpacity = Math.min(1, Math.max(0, node.opacity * visual.opacity))
  const needsLayer = effectiveOpacity < 1 || needsIsolatedBlendLayer(node.blendMode)
  if (!needsLayer) return false

  // Only this subtree can invalidate the authored compositing bounds. Motion elsewhere
  // on the canvas must not turn every isolated layer into an unbounded saveLayer.
  const layerBounds = subtreeHasMotionGeometry(graph, nodeId, overlays)
    ? null
    : nodeLayerBounds(r, graph, node, overlays.rotationPreview)
  r.opacityPaint.setAlphaf(effectiveOpacity)
  setPaintBlendMode(r, r.opacityPaint, node.blendMode)
  canvas.saveLayer(r.opacityPaint, layerBounds)
  return true
}

function endNodeOpacityLayer(r: SkiaRenderer, canvas: Canvas, active: boolean): void {
  if (!active) return
  canvas.restore()
  r.opacityPaint.setAlphaf(1)
  r.opacityPaint.setBlendMode(r.ck.BlendMode.SrcOver)
}

function beginNodeBlurLayer(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  nodeId: string,
  overlays: RenderOverlays
): boolean {
  const layerBlur = visibleLayerBlur(node)
  if (!layerBlur || layerBlur.radius <= 0) return false

  r.effectLayerPaint.setImageFilter(null)
  r.effectLayerPaint.setColorFilter(null)
  r.effectLayerPaint.setBlendMode(r.ck.BlendMode.SrcOver)
  const content = blurredContent(graph, node, overlays)
  r.effectLayerPaint.setImageFilter(layerBlurFilter(r, node, layerBlur, overlays, content))
  const blurBounds = subtreeHasMotionGeometry(graph, nodeId, overlays)
    ? null
    : nodeLayerBounds(r, graph, node, overlays.rotationPreview)
  canvas.saveLayer(r.effectLayerPaint, blurBounds)
  return true
}

function endNodeBlurLayer(r: SkiaRenderer, canvas: Canvas, active: boolean): void {
  if (!active) return
  canvas.restore()
  r.effectLayerPaint.setImageFilter(null)
  r.effectLayerPaint.setColorFilter(null)
  r.effectLayerPaint.setBlendMode(r.ck.BlendMode.SrcOver)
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
  r.renderEffects(canvas, node, graph, 'behind')
  paintShapeContent(r, canvas, node, graph, () => r.renderEffects(canvas, node, graph, 'inner'))
  r.renderEffects(canvas, node, graph, 'front')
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
