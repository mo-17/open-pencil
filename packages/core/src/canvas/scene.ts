import type { Canvas, Path } from 'canvaskit-wasm'

import {
  MOTION_VISUAL_IDENTITY,
  type MotionVisualState,
  projectMotionAdvancedChannels
} from '@open-pencil/motion'
import type { Fill, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  arrowCapOverflow,
  collectArrowEndpoints,
  hasTrimmedShaft,
  trimArrowShafts
} from '@open-pencil/scene-graph/arrow-caps'
import { polygonVertices } from '@open-pencil/scene-graph/geometry'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Color, Rect } from '@open-pencil/scene-graph/primitives'
import { shaderContentNode } from '@open-pencil/scene-graph/shaders'

import { DEFAULT_SHADOW_COLOR, TRANSPARENT } from '#core/constants'
import { createSceneGeometry, nodeOrientationMatrix, projectedNode } from '#core/geometry'
import { modalHidesContent } from '#core/plugins/content/modal'
import { resolveTabsContent } from '#core/plugins/content/tabs'
import { tabsPreviewNode } from '#core/plugins/content/tabs/preview'
import { shownText } from '#core/text/case'
import { mayHoldEmoji } from '#core/text/emoji'
import { fontManager } from '#core/text/fonts'
import {
  addStrokeRunToPath,
  strokeRuns,
  vectorNetworkToCenterlinePath,
  vectorNetworkToPath
} from '#core/vector'
import { evalCubic, isLineSegment, segmentToAbsolute } from '#core/vector/curve-math'

/* eslint-disable max-lines -- scene dispatch stays together while shape domains live in sibling modules */
import { figmaBlendModeToSkia, needsIsolatedBlendLayer } from './blend'
import { renderBooleanOperation } from './boolean'
import { renderCheckboxContent } from './checkbox'
import { controlDesignDependencies } from './control-state'
import { renderDatePickerContent } from './datepicker'
import { blurSigma } from './effects'
import { drawVectorMultiStyleFills, paintFills } from './fills'
import { drawGeneratedEffect } from './generated-effect'
import { drawLayoutGrids } from './layout-grids'
import { renderButtonLabel, renderTextInputContent } from './lowcode'
import { renderMaskedChildIds } from './masks'
import { renderModulePreview } from './modules'
import { avatarOwnsFills } from './modules/avatar'
import {
  hasMotionDynamicStroke,
  measurePathLength,
  motionDashPhase,
  motionProjectionFlags,
  motionTrimProjection
} from './motion-projection'
import { renderRadioContent } from './radio'
import type { RenderOverlays, SkiaRenderer } from './renderer'
import {
  canCacheEffectRaster,
  effectRasterScale,
  effectRasterScaleMatches
} from './renderer/effect-raster-cache'
import { mapVisualBounds, subtreeVisualBounds } from './renderer/visual-bounds'
import { renderSelectContent } from './select'
import { isolatesInnerShadows, renderLayerShadows } from './shadows'
import { isLayerContainer } from './shadows/silhouette'
import {
  applyStrokeShader,
  configureStrokePaint,
  drawArrowHeads,
  drawDashedRRectWithSolidCorners,
  drawStyledRRectStroke,
  getStrokeCapEntity,
  getStrokeJoinEntity,
  normalizeDashPattern
} from './strokes'
import { drawLineStroke } from './strokes/line'
import { drawOutlinedDashes } from './strokes/outlined-dashes'
import { drawDashedRectStroke, strokeDashesByOutline, strokeSideWeights } from './strokes/sides'
import { renderSwitchContent, withSwitchSurface } from './switch'
import { textVerticalOffset, withTextParagraph } from './text'
import { drawTextLayout } from './text/decorations'
import {
  canDrawSavedText,
  drawDerivedText,
  drawReflowedPathTextSilhouettes,
  drawsSavedText,
  isReflowedPathText
} from './text/derived'
import { drawLaidOutEmoji, drawSavedEmoji } from './text/emoji'
import { stickyPlaceholderNode } from './text/sticky-placeholder'

function drawVisibleFills(
  r: SkiaRenderer,
  node: SceneNode,
  graph: SceneGraph,
  draw: (fill: Fill) => void
): void {
  // SWITCH uses the shared native-control palette, independent of authored fill bindings.
  paintFills(r, node.fills, node, graph, draw, {
    bindToNodeFills: node.type !== 'SWITCH'
  })
}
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

function hasNodeTransform(node: SceneNode): boolean {
  return node.rotation !== 0 || node.flipX || node.flipY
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

function hasOverflowPathTextPaint(node: SceneNode): boolean {
  return (
    node.textPathData != null &&
    ((node.derivedTextGlyphs?.length ?? 0) > 0 ||
      (Array.isArray(node.strokeGeometry) && node.strokeGeometry.length > 0))
  )
}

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
  const canCull =
    node.childIds.length === 0 ||
    ((node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'INSTANCE') &&
      node.clipsContent)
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
      const point = evalCubic(
        curve.p0.x,
        curve.p0.y,
        curve.cp1.x,
        curve.cp1.y,
        curve.cp2.x,
        curve.cp2.y,
        curve.p3.x,
        curve.p3.y,
        sample / 24
      )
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

function motionCounterAxisGap(node: SceneNode, visual: MotionVisualState): number {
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
    visual = supportedVisual as MotionVisualState
    if (node.fillGeometry.length === 0) {
      const { fillColor: _fillColor, ...fillSupportedVisual } = visual
      visual = fillSupportedVisual as MotionVisualState
    }
    if (node.strokeGeometry.length === 0) {
      const { strokeColor: _strokeColor, ...strokeSupportedVisual } = visual
      visual = strokeSupportedVisual as MotionVisualState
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
  const blur = renderedNode.effects.find(
    (effect) =>
      effect.visible && (effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR')
  )
  const layered = opacity < 1 || blur !== undefined
  if (layered) {
    r.opacityPaint.setAlphaf(opacity)
    r.opacityPaint.setBlendMode(r.ck.BlendMode.SrcOver)
    r.opacityPaint.setImageFilter(blur ? r.getCachedBlur(blurSigma(blur.radius)) : null)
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

/** An outline mask masks with its shape alone, so Figma ignores how opaque its fills are. */
function opaqueFills(node: SceneNode): SceneNode {
  return {
    ...node,
    fills: node.fills.map((fill) => ({
      ...fill,
      opacity: 1,
      color: { ...fill.color, a: 1 }
    }))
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
      return motionBounds(child, overlays)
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
  const isClippableContainer =
    node.type === 'FRAME' ||
    node.type === 'COMPONENT' ||
    node.type === 'INSTANCE' ||
    node.type === 'FORM' ||
    node.type === 'LIST'
  if (isClippableContainer && node.clipsContent && node.childIds.length > 0) {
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
    fontManager.isNodeBlocked(nodeId)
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

function viewportLayerBounds(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode,
  padding: number,
  preview?: RenderOverlays['rotationPreview']
): Float32Array | null {
  if (!r.boundEffectLayersToViewport) return null
  const inverse = Matrix.invert(createSceneGeometry(graph, preview).worldMatrix(node))
  if (!inverse) return null
  const viewport = r.worldViewport
  const bounds = mapVisualBounds(inverse, {
    minX: viewport.x,
    minY: viewport.y,
    maxX: viewport.x + viewport.w,
    maxY: viewport.y + viewport.h
  })
  return r.ck.LTRBRect(
    bounds.minX - padding,
    bounds.minY - padding,
    bounds.maxX + padding,
    bounds.maxY + padding
  )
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
  const hasAnimatedGeometry = subtreeHasMotionGeometry(graph, nodeId, overlays)
  const viewportBounds = hasAnimatedGeometry
    ? null
    : viewportLayerBounds(r, graph, node, 0, overlays.rotationPreview)
  let layerBounds: Parameters<Canvas['saveLayer']>[1]
  if (hasAnimatedGeometry) {
    layerBounds = null
  } else if (viewportBounds) {
    layerBounds = viewportBounds
  } else {
    const bounds = subtreeVisualBounds(
      graph,
      node,
      nodeOrientationMatrix(node, overlays.rotationPreview),
      overlays.rotationPreview
    )
    layerBounds = r.ck.LTRBRect(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY)
  }
  r.opacityPaint.setAlphaf(effectiveOpacity)
  r.opacityPaint.setBlendMode(figmaBlendModeToSkia(r.ck, node.blendMode))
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
  const layerBlur = node.effects.find(
    (effect) =>
      effect.visible && (effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR')
  )
  if (!layerBlur) return false

  r.effectLayerPaint.setImageFilter(null)
  r.effectLayerPaint.setColorFilter(null)
  r.effectLayerPaint.setBlendMode(r.ck.BlendMode.SrcOver)
  r.effectLayerPaint.setImageFilter(r.getCachedBlur(blurSigma(layerBlur.radius)))
  const blurPadding = layerBlur.radius * 2
  const blurBounds = subtreeHasMotionGeometry(graph, nodeId, overlays)
    ? null
    : (viewportLayerBounds(r, graph, node, blurPadding, overlays.rotationPreview) ??
      r.ck.LTRBRect(
        -blurPadding,
        -blurPadding,
        node.width + blurPadding,
        node.height + blurPadding
      ))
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

/**
 * Whether the canvas draws a node itself: not hidden, a mask, blocked on fonts, drawn live by
 * node-edit mode, or left to a live island while the canvas previews.
 */
function drawsNode(node: SceneNode, overlays: RenderOverlays): boolean {
  if (node.internalOnly || !node.visible || node.isMask || fontManager.isNodeBlocked(node.id))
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
  hasTransformedAncestor = false,
  hasTransientTransformedAncestor = false
): void {
  const authoredNode = graph.getNode(nodeId)
  if (!authoredNode || !drawsNode(authoredNode, overlays)) return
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

  r._nodeCount++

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
    r._culledCount++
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

/**
 * Every stroke a node draws passes through here, so a gradient or image stroke gets its shader
 * here rather than in each draw helper, and the shader is cleared before the next stroke.
 */
function forVisibleStrokes(
  r: SkiaRenderer,
  node: SceneNode,
  graph: SceneGraph,
  draw: (stroke: SceneNode['strokes'][number], color: Color) => void
): void {
  for (let index = 0; index < node.strokes.length; index++) {
    const stroke = node.strokes[index]
    if (!stroke.visible) continue
    const draws = applyStrokeShader(r, stroke, index, node, graph)
    try {
      if (draws) draw(stroke, r.resolveStrokeColor(stroke, index, node, graph))
    } finally {
      r.strokePaint.setShader(null)
      r.fillPaint.setShader(null)
    }
  }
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

    if (node.independentStrokeWeights) r.drawIndividualSideStrokes(canvas, node, stroke)
    else if (!drawFigmaDashes(r, canvas, node, stroke)) {
      r.drawRRectStrokeWithAlign(canvas, rrect, node, stroke)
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

function getShadowShapeChild(node: SceneNode, graph: SceneGraph): SceneNode | undefined {
  if (node.fills.some((fill) => fill.visible) || node.strokes.some((stroke) => stroke.visible))
    return undefined
  return graph.getNode(node.childIds[0])
}

function canRasterCacheEffects(node: SceneNode): boolean {
  const visibleEffects = shapeEffects(node)
  return (
    visibleEffects.length > 0 &&
    visibleEffects.every(
      (effect) => effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW'
    )
  )
}

function drawCachedEffectRaster(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  targetScale: number
): boolean {
  const cachedRaster = r.effectRasterCache.get(node.id)
  if (!cachedRaster) return false
  if (
    cachedRaster.fontGeneration !== r.fontGeneration ||
    !effectRasterScaleMatches(cachedRaster.scale, targetScale)
  ) {
    r.effectRasterCache.delete(node.id)
    return false
  }
  canvas.drawImageRectOptions(
    cachedRaster.image,
    r.ck.LTRBRect(0, 0, cachedRaster.image.width(), cachedRaster.image.height()),
    r.ck.LTRBRect(
      cachedRaster.left,
      cachedRaster.top,
      cachedRaster.left + cachedRaster.width,
      cachedRaster.top + cachedRaster.height
    ),
    r.ck.FilterMode.Linear,
    r.ck.MipmapMode.None,
    null
  )
  return true
}

function vectorNetworkIsProjected(node: SceneNode, authoredNode: SceneNode | undefined): boolean {
  return (
    node.type === 'VECTOR' &&
    authoredNode?.vectorNetwork !== undefined &&
    authoredNode.vectorNetwork !== node.vectorNetwork
  )
}

export function renderShape(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph
): void {
  const authoredNode = graph.getNode(node.id)
  const hasProjectedVectorNetwork = vectorNetworkIsProjected(node, authoredNode)
  if (hasProjectedVectorNetwork) r.invalidateVectorPath(node.id)
  const hasEffects = shapeEffects(node).length > 0
  const isMotionProjection = authoredNode !== node

  try {
    if (r.viewportImageRendering || !hasEffects) {
      r.renderShapeUncached(canvas, node, graph)
      return
    }

    const canRasterCache =
      !isMotionProjection && r.renderingSceneBacking && canRasterCacheEffects(node)
    const targetScale = effectRasterScale(r.zoom * r.dpr)
    if (canRasterCache && drawCachedEffectRaster(r, canvas, node, targetScale)) return

    const margin = Math.max(
      r.effectOverflow(node),
      arrowCapOverflow(node.strokes, node.strokeCap, node.vectorNetwork)
    )
    const width = node.width + margin * 2
    const height = node.height + margin * 2
    const scale = targetScale
    if (canRasterCache && canCacheEffectRaster(width, height, scale)) {
      const surface = r.surface.makeSurface({
        width: Math.ceil(width * scale),
        height: Math.ceil(height * scale),
        colorType: r.ck.ColorType.RGBA_8888,
        alphaType: r.ck.AlphaType.Premul,
        colorSpace: r.ck.ColorSpace.SRGB
      })
      const rasterCanvas = surface.getCanvas()
      try {
        rasterCanvas.clear(r.ck.TRANSPARENT)
        rasterCanvas.scale(scale, scale)
        rasterCanvas.translate(margin, margin)
        r.renderShapeUncached(rasterCanvas, node, graph)
        surface.flush()
        const image = surface.makeImageSnapshot()
        const shadowChild = getShadowShapeChild(node, graph)
        const retained = r.effectRasterCache.set(node.id, {
          image,
          left: -margin,
          top: -margin,
          width,
          height,
          scale,
          pixels: image.width() * image.height(),
          fontGeneration: r.fontGeneration,
          dependencyIds: [
            ...(shadowChild ? [shadowChild.id] : []),
            ...controlDesignDependencies(graph, node)
          ]
        })
        try {
          canvas.drawImageRectOptions(
            image,
            r.ck.LTRBRect(0, 0, image.width(), image.height()),
            r.ck.LTRBRect(-margin, -margin, node.width + margin, node.height + margin),
            r.ck.FilterMode.Linear,
            r.ck.MipmapMode.None,
            null
          )
        } finally {
          if (!retained) image.delete()
        }
        return
      } finally {
        surface.delete()
      }
    }

    if (isMotionProjection) {
      r.renderShapeUncached(canvas, node, graph)
      return
    }

    const cached = r.nodePictureCache.get(node.id)
    const cachedGeneration = r.nodePictureCacheGenerations.get(node.id)
    if (cached && cachedGeneration === r.fontGeneration) {
      canvas.drawPicture(cached)
      return
    }
    if (cached) cached.delete()
    r.nodePictureCache.delete(node.id)
    r.nodePictureCacheGenerations.delete(node.id)
    r.nodePictureCacheDependencies.delete(node.id)

    const bounds = r.ck.LTRBRect(-margin, -margin, node.width + margin, node.height + margin)
    const recorder = new r.ck.PictureRecorder()
    try {
      const recCanvas = recorder.beginRecording(bounds)
      r.renderShapeUncached(recCanvas, node, graph)
      const picture = recorder.finishRecordingAsPicture()
      r.nodePictureCache.set(node.id, picture)
      r.nodePictureCacheGenerations.set(node.id, r.fontGeneration)
      const shadowChild = getShadowShapeChild(node, graph)
      r.nodePictureCacheDependencies.set(node.id, [
        ...(shadowChild ? [shadowChild.id] : []),
        ...controlDesignDependencies(graph, node)
      ])
      canvas.drawPicture(picture)
    } finally {
      recorder.delete()
    }
  } finally {
    // Projected vertices change every frame. Keep cache ownership bounded and
    // prevent the last preview/export frame from leaking into static rendering.
    if (hasProjectedVectorNetwork) r.invalidateVectorPath(node.id)
  }
}

function drawVectorStrokeGeometry(
  r: SkiaRenderer,
  canvas: Canvas,
  sg: Path[],
  sc: Color,
  opacity: number
): void {
  r.fillPaint.setColor(r.ck.Color4f(sc.r, sc.g, sc.b, sc.a))
  r.fillPaint.setAlphaf(opacity)
  for (const p of sg) canvas.drawPath(p, r.fillPaint)
}

function vectorStrokePaths(r: SkiaRenderer, node: SceneNode): Path[] | null {
  if (!node.vectorNetwork) return null
  const cached = r.nodePaths.vectorStroke.get(node.id)
  if (cached) return cached

  // A path per run, so the corners inside a run join and only its open ends take caps.
  const { segments, vertices } = node.vectorNetwork
  const paths = strokeRuns(segments).map((run) => {
    const path = new r.ck.PathBuilder()
    addStrokeRunToPath(path, run, segments, vertices)
    return path.detachAndDelete()
  })

  if (paths.length === 0) return null
  r.nodePaths.store(r.nodePaths.vectorStroke, node.id, paths)
  return paths
}

/** Stroke outlines are cached under `<nodeId>|…`, which `NodePathCaches.invalidate` removes. */
function strokeOutlineKey(
  node: SceneNode,
  stroke: SceneNode['strokes'][0],
  source: 'runs' | 'regions'
): string {
  return `${node.id}|${source}|${stroke.weight}|${stroke.cap ?? node.strokeCap}|${stroke.join ?? node.strokeJoin}|${node.strokeMiterLimit}`
}

function drawVectorPathStrokes(
  r: SkiaRenderer,
  canvas: Canvas,
  vectorPaths: Path[],
  stroke: SceneNode['strokes'][0],
  sc: Color,
  miterLimit: number,
  outlineCacheKey?: string,
  dashPhase = 0,
  projectedNode?: SceneNode
): void {
  const trim = projectedNode ? motionTrimProjection(projectedNode) : undefined
  const dash = normalizeDashPattern(stroke.dashPattern)
  if (trim) {
    drawTrimmedVectorPaths(r, canvas, vectorPaths, stroke, sc, miterLimit, trim)
    return
  }
  if (dash.length > 0) {
    drawDashedVectorPaths(r, canvas, vectorPaths, stroke, sc, miterLimit, dash, dashPhase)
    return
  }
  drawVectorStrokeOutlines(r, canvas, vectorPaths, stroke, sc, miterLimit, outlineCacheKey)
}

function configureVectorStrokePaint(
  r: SkiaRenderer,
  stroke: SceneNode['strokes'][0],
  color: Color,
  miterLimit: number
): void {
  r.strokePaint.setColor(r.ck.Color4f(color.r, color.g, color.b, color.a))
  r.strokePaint.setAlphaf(stroke.opacity)
  r.strokePaint.setStrokeWidth(stroke.weight)
  r.strokePaint.setStrokeCap(getStrokeCapEntity(r, stroke.cap ?? 'NONE'))
  r.strokePaint.setStrokeJoin(getStrokeJoinEntity(r, stroke.join ?? 'MITER'))
  r.strokePaint.setStrokeMiter(miterLimit)
}

function drawTrimmedVectorPaths(
  r: SkiaRenderer,
  canvas: Canvas,
  vectorPaths: Path[],
  stroke: SceneNode['strokes'][0],
  color: Color,
  miterLimit: number,
  trim: NonNullable<ReturnType<typeof motionTrimProjection>>
): void {
  configureVectorStrokePaint(r, stroke, color, miterLimit)
  if (trim.visibleFraction >= 1 - 1e-6) {
    r.strokePaint.setPathEffect(null)
    for (const path of vectorPaths) canvas.drawPath(path, r.strokePaint)
    return
  }
  // SVG pathLength normalization restarts trim for every emitted geometry.
  // Mirror that contract by measuring and dashing each CanvasKit Path
  // independently rather than sharing one aggregate length across siblings.
  for (const path of vectorPaths) {
    const length = measurePathLength(r.ck, [path])
    const effect = r.ck.PathEffect.MakeDash(
      [trim.visibleFraction * length, (1 - trim.visibleFraction) * length],
      -trim.phase * length
    )
    r.strokePaint.setPathEffect(effect)
    try {
      canvas.drawPath(path, r.strokePaint)
    } finally {
      r.strokePaint.setPathEffect(null)
      effect.delete()
    }
  }
}

function drawDashedVectorPaths(
  r: SkiaRenderer,
  canvas: Canvas,
  vectorPaths: Path[],
  stroke: SceneNode['strokes'][0],
  color: Color,
  miterLimit: number,
  dash: readonly number[],
  dashPhase: number
): void {
  configureVectorStrokePaint(r, stroke, color, miterLimit)
  const effect = r.ck.PathEffect.MakeDash([...dash], dashPhase)
  r.strokePaint.setPathEffect(effect)
  try {
    for (const path of vectorPaths) canvas.drawPath(path, r.strokePaint)
  } finally {
    r.strokePaint.setPathEffect(null)
    effect.delete()
  }
}

function drawVectorStrokeOutlines(
  r: SkiaRenderer,
  canvas: Canvas,
  vectorPaths: Path[],
  stroke: SceneNode['strokes'][0],
  color: Color,
  miterLimit: number,
  outlineCacheKey: string | undefined
): void {
  const strokeOpts = {
    width: stroke.weight,
    miter_limit: miterLimit,
    cap: getStrokeCapEntity(r, stroke.cap ?? 'NONE'),
    join: getStrokeJoinEntity(r, stroke.join ?? 'MITER')
  }
  r.fillPaint.setColor(r.ck.Color4f(color.r, color.g, color.b, color.a))
  r.fillPaint.setAlphaf(stroke.opacity)

  const cached = outlineCacheKey ? r.nodePaths.strokeOutline.get(outlineCacheKey) : undefined
  if (cached) {
    for (const outline of cached) canvas.drawPath(outline, r.fillPaint)
    return
  }
  const outlines: Path[] = []
  for (const vp of vectorPaths) {
    const outline = vp.makeStroked(strokeOpts)
    if (outline) outlines.push(outline)
  }
  for (const outline of outlines) canvas.drawPath(outline, r.fillPaint)
  // Drawing copies the outline, so one without a cache key is done with here.
  if (outlineCacheKey) r.nodePaths.store(r.nodePaths.strokeOutline, outlineCacheKey, outlines)
  else for (const outline of outlines) outline.delete()
}

/**
 * Draws a dashed stroke on a rectangle, frame, section, or component set with Figma's dash
 * layout, and returns false when the stroke has no dashes or has round or square dash ends on
 * sides of their own weights, which that layout does not cover.
 */
function drawFigmaDashes(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  stroke: SceneNode['strokes'][0]
): boolean {
  const dash = normalizeDashPattern(stroke.dashPattern)
  if (dash.length === 0) return false
  if (strokeDashesByOutline(node, stroke)) {
    drawDashedRectStroke(r, canvas, node, stroke, strokeSideWeights(node, stroke), dash)
  } else if (node.independentStrokeWeights) {
    return false
  } else {
    drawOutlinedDashes(r, canvas, node, stroke, dash)
  }
  return true
}

function dynamicVectorStrokePaths(
  node: SceneNode,
  vectorPaths: Path[] | null,
  vectorStroke: Path[] | null
): Path[] | null {
  if (node.type !== 'VECTOR' || !hasMotionDynamicStroke(node)) return null
  return vectorPaths ?? vectorStroke
}

function isVectorCenterlineStroke(
  node: SceneNode,
  stroke: SceneNode['strokes'][0],
  vectorStroke: Path[] | null
): vectorStroke is Path[] {
  return Boolean(
    vectorStroke &&
    stroke.align === 'CENTER' &&
    node.cornerRadius === 0 &&
    node.type === 'VECTOR' &&
    !node.fills.some((fill) => fill.visible)
  )
}

function drawRegularStroke(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  stroke: SceneNode['strokes'][0],
  sc: Color
): void {
  configureStrokePaint(r, node, stroke, sc)
  const dash = normalizeDashPattern(stroke.dashPattern)
  r.strokePaint.setPathEffect(
    dash.length > 0 ? r.ck.PathEffect.MakeDash(dash, motionDashPhase(node)) : null
  )

  if (node.independentStrokeWeights && r.isRectangularType(node.type)) {
    r.drawIndividualSideStrokes(canvas, node, stroke)
  } else if (!r.isRectangularType(node.type) || !drawFigmaDashes(r, canvas, node, stroke)) {
    r.drawStrokeWithAlign(canvas, node, stroke.align)
  }
}

function drawNodeStroke(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  stroke: SceneNode['strokes'][0],
  sc: Color,
  sg: Path[] | null,
  vectorPaths: Path[] | null,
  vectorStroke: Path[] | null
): void {
  const motionPaths = dynamicVectorStrokePaths(node, vectorPaths, vectorStroke)
  if (motionPaths) {
    // `getVectorPaths` groups paths the same way as SVG geometry emission
    // (one per region / imported geometry, one aggregate open-network path).
    // Keep trim reset boundaries identical across Canvas and compiled SVG.
    drawVectorPathStrokes(
      r,
      canvas,
      motionPaths,
      stroke,
      sc,
      node.strokeMiterLimit,
      undefined,
      motionDashPhase(node),
      node
    )
    return
  }
  if (isVectorCenterlineStroke(node, stroke, vectorStroke)) {
    const outlineKey = `${node.id}|${stroke.weight}|${stroke.cap ?? node.strokeCap}|${stroke.join ?? node.strokeJoin}|${node.strokeMiterLimit}`
    drawVectorPathStrokes(
      r,
      canvas,
      vectorStroke,
      stroke,
      sc,
      node.strokeMiterLimit,
      outlineKey,
      motionDashPhase(node),
      node
    )
    return
  }
  if (!sg) {
    if (vectorPaths) {
      drawVectorPathStrokes(
        r,
        canvas,
        vectorPaths,
        stroke,
        sc,
        node.strokeMiterLimit,
        strokeOutlineKey(node, stroke, 'regions'),
        motionDashPhase(node),
        node
      )
    } else drawRegularStroke(r, canvas, node, stroke, sc)
    return
  }
  if (stroke.align !== 'INSIDE') {
    if (node.type === 'VECTOR' || node.type === 'TEXT') {
      drawVectorStrokeGeometry(r, canvas, sg, sc, stroke.opacity)
    } else drawRegularStroke(r, canvas, node, stroke, sc)
    return
  }

  const clipPaths = node.type === 'VECTOR' ? r.getFillGeometry(node) : null
  if (node.type === 'VECTOR' && !clipPaths) {
    drawVectorStrokeGeometry(r, canvas, sg, sc, stroke.opacity)
    return
  }

  canvas.save()
  if (clipPaths) {
    for (const path of clipPaths) canvas.clipPath(path, r.ck.ClipOp.Intersect, true)
  } else {
    r.clipNodeShape(canvas, node)
  }
  drawVectorStrokeGeometry(r, canvas, sg, sc, stroke.opacity)
  canvas.restore()
}

function isPathTextWithStrokeGeometry(node: SceneNode): boolean {
  return (
    node.type === 'TEXT' &&
    node.textPathData !== null &&
    (node.derivedTextGlyphs?.length ?? 0) > 0 &&
    node.strokeGeometry.length > 0
  )
}

/**
 * Draws arrow-cap heads for a stroke on a vector's open path ends. Runs after the shaft
 * regardless of which branch painted it, so heads survive fills, non-center alignment, corner
 * radii, and dashed shafts.
 */
function drawNodeArrowHeads(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  stroke: SceneNode['strokes'][0],
  color: Color
): void {
  if (node.type !== 'VECTOR' || !node.vectorNetwork) return
  const endpoints = collectArrowEndpoints(node.vectorNetwork, stroke.cap ?? node.strokeCap)
  if (endpoints.length > 0) {
    drawArrowHeads(r, canvas, endpoints, stroke.weight, color, stroke.opacity)
  }
}

function paintNodeStrokes(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph,
  sg: Path[] | null,
  vectorPaths: Path[] | null,
  vectorStroke: Path[] | null
): void {
  forVisibleStrokes(r, node, graph, (stroke, color) => {
    if (node.type === 'LINE') {
      drawLineStroke(r, canvas, node, stroke, color)
      return
    }
    if (
      stroke.dashPattern &&
      stroke.dashPattern.length > 0 &&
      node.type === 'VECTOR' &&
      node.vectorNetwork &&
      !motionTrimProjection(node)
    ) {
      const centerline = vectorNetworkToCenterlinePath(r.ck, node.vectorNetwork, node.cornerRadius)
      drawVectorPathStrokes(
        r,
        canvas,
        [centerline],
        stroke,
        color,
        node.strokeMiterLimit,
        undefined,
        motionDashPhase(node),
        node
      )
      centerline.delete()
      drawNodeArrowHeads(r, canvas, node, stroke, color)
      return
    }
    const cap = stroke.cap ?? node.strokeCap
    if (
      !sg &&
      stroke.align === 'CENTER' &&
      node.type === 'VECTOR' &&
      node.vectorNetwork &&
      hasTrimmedShaft(node.vectorNetwork, cap)
    ) {
      // The line stops short of a triangle or equilateral head, so it is stroked from its own
      // pulled-back copy rather than the cached paths; saved stroke geometry is already trimmed.
      const network = trimArrowShafts(node.vectorNetwork, cap, stroke.weight)
      const paths = vectorNetworkToPath(r.ck, network, node.cornerRadius)
      drawVectorPathStrokes(r, canvas, paths, stroke, color, node.strokeMiterLimit)
      for (const path of paths) path.delete()
      drawNodeArrowHeads(r, canvas, node, stroke, color)
      return
    }
    drawNodeStroke(r, canvas, node, stroke, color, sg, vectorPaths, vectorStroke)
    drawNodeArrowHeads(r, canvas, node, stroke, color)
  })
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

/** Draws a shape's fills and strokes without its effects; `afterFills` runs between the two. */
export function paintShapeContent(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  graph: SceneGraph,
  afterFills?: () => void
): void {
  const sg = node.strokeGeometry.length > 0 ? r.getStrokeGeometry(node) : null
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

function hasComplexTextFill(fill?: Fill): boolean {
  return fill !== undefined && fill.type !== 'SOLID'
}

function drawPaintedText(r: SkiaRenderer, canvas: Canvas, node: SceneNode): boolean {
  if (!r.fontsLoaded || !r.fontProvider) return false
  // Apply the shader directly to native glyphs: coverage layers add another rounding pass.
  return withTextParagraph(
    r,
    node,
    r.ck.Color4f(0, 0, 0, 1),
    {
      halfLeading: true,
      foregroundPaint: r.fillPaint
    },
    (paragraph, prepared) => {
      const y = textVerticalOffset(node, paragraph.getHeight())
      drawTextLayout(r.ck, canvas, node, prepared, y, r.fillPaint)
      return true
    }
  )
}

function shouldClipTextToLayoutBox(node: SceneNode): boolean {
  return (
    !hasOverflowPathTextPaint(node) &&
    (node.textAutoResize === 'NONE' || node.textAutoResize === 'TRUNCATE')
  )
}

function drawResolvedPathText(
  r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  fontReadiness: ReturnType<SkiaRenderer['nodeFontReadiness']>,
  fill?: Fill
): boolean {
  return (
    // Resolving the exact face must not replace curved glyph placement with a straight paragraph.
    fontReadiness !== 'exhausted' &&
    (node.textPathData != null || node.textPathBox != null) &&
    drawDerivedText(r, canvas, node, fill)
  )
}

/** Whether the text is drawn from the editor's own layout, which leaves its emoji to be drawn. */
function drawsLaidOutText(r: SkiaRenderer, node: SceneNode): boolean {
  if (!r.fontsLoaded || !r.fontProvider || node.textPathData !== null) return false
  const readiness = r.nodeFontReadiness(node)
  return readiness !== 'pending' && readiness !== 'exhausted' && mayHoldEmoji(shownText(node))
}

/**
 * The emoji of a text, once whatever fills it has, clipped as its glyphs are: over its saved
 * glyphs' placeholder squares, or over the blank squares the editor's layout gives them.
 */
function drawTextEmoji(r: SkiaRenderer, canvas: Canvas, node: SceneNode): void {
  const saved = drawsSavedText(node)
  if (!saved && !drawsLaidOutText(r, node)) return
  canvas.save()
  if (shouldClipTextToLayoutBox(node)) {
    canvas.clipRect(r.ck.LTRBRect(0, 0, node.width, node.height), r.ck.ClipOp.Intersect, false)
  }
  if (saved) drawSavedEmoji(r, canvas, node)
  else {
    withTextParagraph(r, node, r.ck.BLACK, { halfLeading: true }, (paragraph) =>
      drawLaidOutEmoji(r, canvas, node, paragraph, textVerticalOffset(node, paragraph.getHeight()))
    )
  }
  canvas.restore()
}

function drawSavedText(r: SkiaRenderer, canvas: Canvas, node: SceneNode, fill?: Fill): boolean {
  return canDrawSavedText(node, fill) && drawDerivedText(r, canvas, node, fill)
}

export function renderText(r: SkiaRenderer, canvas: Canvas, node: SceneNode, fill?: Fill): void {
  const text = node.text
  if (!text) return

  canvas.save()
  if (shouldClipTextToLayoutBox(node)) {
    canvas.clipRect(r.ck.LTRBRect(0, 0, node.width, node.height), r.ck.ClipOp.Intersect, false)
  }

  if (drawSavedText(r, canvas, node, fill)) {
    canvas.restore()
    return
  }
  const fontReadiness = r.nodeFontReadiness(node)
  if (fontReadiness === 'pending') {
    canvas.restore()
    return
  }
  if (drawResolvedPathText(r, canvas, node, fontReadiness, fill)) {
    canvas.restore()
    return
  }
  if (fontReadiness === 'exhausted') {
    if (node.textPicture && r.isTextPictureCurrent(node)) {
      const pic = r.ck.MakePicture(node.textPicture)
      if (pic) {
        canvas.drawPicture(pic)
        pic.delete()
        canvas.restore()
        return
      }
    }
    if (drawDerivedText(r, canvas, node, fill)) {
      canvas.restore()
      return
    }
    canvas.restore()
    return
  }
  if (hasComplexTextFill(fill) && drawPaintedText(r, canvas, node)) {
    canvas.restore()
    return
  }
  if (r.fontsLoaded && r.fontProvider) {
    withTextParagraph(
      r,
      node,
      r.fillPaint.getColor(),
      { halfLeading: true },
      (paragraph, prepared) => {
        const paragraphY = textVerticalOffset(node, paragraph.getHeight())
        drawTextLayout(r.ck, canvas, node, prepared, paragraphY, r.fillPaint)
      }
    )
  } else if (r.textFont) {
    const fontSize = node.fontSize || r.DEFAULT_FONT_SIZE
    const paragraphY = textVerticalOffset(node, fontSize)
    canvas.drawText(shownText(node), 0, paragraphY + fontSize, r.fillPaint, r.textFont)
  }

  canvas.restore()
}
