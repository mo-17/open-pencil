import {
  applyResponsiveSizing,
  formatColor,
  getNodeContext,
  solidFillColor,
  solidStroke,
  type JSXStyleGraph,
  type ResponsiveStyleContext
} from '@open-pencil/design-jsx'
import {
  DEFAULT_LOWCODE_PLACEHOLDER_COLOR,
  DEFAULT_LOWCODE_TEXT_COLOR,
  normalizeLowcodeTextColor
} from '@open-pencil/lowcode'
import { isAutoLayoutMode, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import { normalizeFontFamily } from '@open-pencil/scene-graph/font-style'
import { layoutSizingInParent } from '@open-pencil/scene-graph/layout'
import { formatTextLength } from '@open-pencil/scene-graph/text'

import { colorToCSSCompact } from '#core/color'
import { DEFAULT_FONT_FAMILY } from '#core/constants'
import { lowcodeTextNode } from '#core/text/lowcode'

export interface TailwindClassOptions {
  logicalProperties?: boolean
}

function px(v: number): string {
  return `${v}px`
}

const JUSTIFY_MAP: Record<string, string> = {
  CENTER: 'center',
  MAX: 'flex-end',
  SPACE_BETWEEN: 'space-between'
}

const ALIGN_MAP: Record<string, string> = {
  CENTER: 'center',
  MAX: 'flex-end',
  STRETCH: 'stretch'
}

function applyFlexStyle(style: Record<string, string>, node: SceneNode): void {
  style.display = 'flex'
  if (node.layoutMode === 'VERTICAL') style.flexDirection = 'column'
  if (node.layoutWrap === 'WRAP') style.flexWrap = 'wrap'
  if (node.itemSpacing > 0) style.gap = px(node.itemSpacing)
  if (node.layoutWrap === 'WRAP' && node.counterAxisSpacing !== null && node.counterAxisSpacing > 0)
    style.rowGap = px(node.counterAxisSpacing)
  if (JUSTIFY_MAP[node.primaryAxisAlign]) style.justifyContent = JUSTIFY_MAP[node.primaryAxisAlign]
  if (ALIGN_MAP[node.counterAxisAlign]) style.alignItems = ALIGN_MAP[node.counterAxisAlign]
}

function applyFlexSizing(style: Record<string, string>, node: SceneNode): void {
  const primaryAxis = node.layoutMode === 'HORIZONTAL' ? 'width' : 'height'
  const crossAxis = node.layoutMode === 'HORIZONTAL' ? 'height' : 'width'
  if (node.primaryAxisSizing === 'FILL') style[primaryAxis] = '100%'
  else if (node.primaryAxisSizing !== 'HUG') style[primaryAxis] = px(node[primaryAxis])
  if (node.counterAxisSizing === 'FILL') style[crossAxis] = '100%'
  else if (node.counterAxisSizing !== 'HUG') style[crossAxis] = px(node[crossAxis])
}

// Native fields use authored padding for their value/placeholder inset even
// though they have no auto-layout children. Keep ordinary free-layout nodes out.
const NATIVE_FIELD_PADDING_TYPES = new Set<SceneNode['type']>([
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'DATEPICKER',
  'SWITCH'
])

function applyPadding(
  style: Record<string, string>,
  node: SceneNode,
  options: TailwindClassOptions = {}
): void {
  const { paddingTop: pt, paddingRight: pr, paddingBottom: pb, paddingLeft: pl } = node
  if (pt === 0 && pr === 0 && pb === 0 && pl === 0 && !NATIVE_FIELD_PADDING_TYPES.has(node.type))
    return
  if (options.logicalProperties === true) {
    if (pt === pr && pr === pb && pb === pl) {
      style.padding = px(pt)
    } else if (pt === pb && pl === pr) {
      style.paddingBlock = px(pt)
      style.paddingInline = px(pl)
    } else {
      style.paddingBlockStart = px(pt)
      style.paddingInlineEnd = px(pr)
      style.paddingBlockEnd = px(pb)
      style.paddingInlineStart = px(pl)
    }
    return
  }
  if (pt === pr && pr === pb && pb === pl) style.padding = px(pt)
  else if (pt === pb && pl === pr) style.padding = `${px(pt)} ${px(pl)}`
  else style.padding = `${px(pt)} ${px(pr)} ${px(pb)} ${px(pl)}`
}

function needsLocalPositioningContext(node: SceneNode, graph: JSXStyleGraph): boolean {
  if (node.childIds.length === 0) return false
  if (!isAutoLayoutMode(node.layoutMode)) return true
  return node.childIds.some((childId) => graph.getNode(childId)?.layoutPositioning === 'ABSOLUTE')
}

function applyPositionStyle(
  style: Record<string, string>,
  node: SceneNode,
  graph: JSXStyleGraph,
  parentIsFreeLayout: boolean,
  responsive?: ResponsiveStyleContext
): void {
  if (needsLocalPositioningContext(node, graph)) style.position = 'relative'
  const canvasFlow =
    responsive?.override.layoutPositioning === 'AUTO' &&
    node.parentId !== null &&
    graph.getNode(node.parentId)?.type === 'CANVAS'
  if (canvasFlow) {
    style.position = 'relative'
    return
  }
  if (!parentIsFreeLayout && node.layoutPositioning !== 'ABSOLUTE') return
  style.position = 'absolute'
  style.left = px(node.x)
  style.top = px(node.y)
  // Absolute HUG children still need their authored box outside normal flow.
  if (!style.width) style.width = px(node.width)
  if (!style.height) style.height = px(node.height)
}

function applyLayoutStyle(
  style: Record<string, string>,
  node: SceneNode,
  graph: JSXStyleGraph,
  options: TailwindClassOptions = {},
  responsive?: ResponsiveStyleContext
): void {
  const ctx = getNodeContext(node, graph)

  if (ctx.isGrid) {
    style.display = 'grid'
    if (node.gridColumnGap > 0) style.columnGap = px(node.gridColumnGap)
    if (node.gridRowGap > 0) style.rowGap = px(node.gridRowGap)
    if (node.width > 0) style.width = px(node.width)
    if (node.gridTemplateRows.length > 0 && node.height > 0) style.height = px(node.height)
  } else if (ctx.isFlex) {
    applyFlexStyle(style, node)
    applyFlexSizing(style, node)
  } else {
    if (node.width > 0) style.width = px(node.width)
    if (node.height > 0) style.height = px(node.height)
  }

  if (ctx.parentIsAutoLayout && node.layoutGrow > 0) style.flexGrow = '1'
  if (ctx.parentIsAutoLayout) applyChildFillStyle(style, node, graph)
  if (ctx.isAutoLayout || NATIVE_FIELD_PADDING_TYPES.has(node.type))
    applyPadding(style, node, options)

  applyPositionStyle(style, node, graph, ctx.parentIsFreeLayout, responsive)
  if (responsive) applyResponsiveSizing(style, node, responsive)
}

function applyChildFillStyle(
  style: Record<string, string>,
  node: SceneNode,
  graph: JSXStyleGraph
): void {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  if (!parent || node.layoutPositioning === 'ABSOLUTE') return
  if (node.type === 'TEXT' && node.textAutoResize !== 'NONE') delete style.height
  const vertical = parent.layoutMode === 'VERTICAL'
  if (layoutSizingInParent(parent, node, vertical ? 'HORIZONTAL' : 'VERTICAL') !== 'FILL') return
  if (vertical) delete style.width
  else delete style.height
  style.alignSelf = 'stretch'
}

function applyAppearanceStyle(style: Record<string, string>, node: SceneNode): void {
  const bg = solidFillColor(node.fills)
  if (bg && node.type !== 'TEXT') style.backgroundColor = bg

  const stroke = solidStroke(node.strokes)
  if (stroke) {
    style.borderWidth = px(stroke.weight)
    style.borderColor = stroke.color
    style.borderStyle = 'solid'
  }

  if (node.cornerRadius > 0) {
    if (node.independentCorners) {
      style.borderRadius = `${px(node.topLeftRadius)} ${px(node.topRightRadius)} ${px(node.bottomRightRadius)} ${px(node.bottomLeftRadius)}`
    } else {
      style.borderRadius = node.cornerRadius >= 9999 ? '9999px' : px(node.cornerRadius)
    }
  }

  if (node.opacity < 1) style.opacity = String(node.opacity)
  if (node.rotation !== 0) style.transform = `rotate(${node.rotation}deg)`
  if (node.clipsContent) style.overflow = 'hidden'

  for (const effect of node.effects) {
    if (!effect.visible) continue
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
      const inset = effect.type === 'INNER_SHADOW' ? 'inset ' : ''
      const spread = effect.spread !== 0 ? ` ${px(effect.spread)}` : ''
      const color = colorToCSSCompact(effect.color)
      style.boxShadow = `${inset}${px(effect.offset.x)} ${px(effect.offset.y)} ${px(effect.radius)}${spread} ${color}`
    } else if (effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR') {
      style.filter = `blur(${px(effect.radius)})`
    } else {
      style.backdropFilter = `blur(${px(effect.radius)})`
    }
  }
}

/**
 * Round to 3 decimals; trailing zeros stripped. Keeps clip-path values
 * stable and short in the emitted Tailwind class.
 */
function roundPct(n: number): string {
  return Number(n.toFixed(3)).toString()
}

/**
 * Tailwind v4 silently drops `clip-path-[polygon(...)]` (the value the v3
 * `clip-path-*` utility expects); only the arbitrary-property form
 * `[clip-path:polygon(...)]` survives `@source inline(...)`. We bypass
 * twirl for this CSS prop and emit the class directly. Inside the brackets
 * Tailwind reads `_` as a space, so we never emit literal whitespace there.
 */
function polygonClipPathClass(pointCount: number): string {
  const n = pointCount >= 3 ? pointCount : 3
  const points: string[] = []
  for (let i = 0; i < n; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n
    points.push(`${roundPct(50 + 50 * Math.cos(angle))}%_${roundPct(50 + 50 * Math.sin(angle))}%`)
  }
  return `[clip-path:polygon(${points.join(',_')})]`
}

function starClipPathClass(pointCount: number, innerRatio: number): string {
  const n = pointCount >= 3 ? pointCount : 5
  const inner = innerRatio > 0 && innerRatio < 1 ? innerRatio : 0.38
  const points: string[] = []
  for (let i = 0; i < 2 * n; i++) {
    const r = i % 2 === 0 ? 50 : 50 * inner
    const angle = -Math.PI / 2 + (i * Math.PI) / n
    points.push(`${roundPct(50 + r * Math.cos(angle))}%_${roundPct(50 + r * Math.sin(angle))}%`)
  }
  return `[clip-path:polygon(${points.join(',_')})]`
}

/**
 * Vector shapes (ELLIPSE / LINE / POLYGON / STAR) need overrides on top
 * of the generic <div> styling because Figma represents them geometrically,
 * not via CSS box properties. Runs after `applyAppearanceStyle` so it can
 * supersede the border / radius emit when needed.
 *
 *   ELLIPSE  → border-radius: 50%
 *   LINE     → stroke becomes background; height becomes stroke weight
 *   POLYGON  → clip-path: regular polygon with `pointCount` vertices
 *   STAR     → clip-path: star with `pointCount` outer points
 *
 * Stroke→border emit is suppressed for clip-pathed shapes because a CSS
 * border on the bounding box would be clipped to the polygon shape and
 * read as a thick fill, not an outline. A true outline would require SVG.
 */
function applyShapeStyle(style: Record<string, string>, node: SceneNode): void {
  if (node.type === 'ELLIPSE') {
    // ELLIPSE is intrinsically round in Figma; cornerRadius doesn't apply.
    // '50%' (not '9999px') so width≠height nodes become true ellipses, not
    // pill shapes.
    style.borderRadius = '50%'
    return
  }

  if (node.type === 'LINE') {
    // OpenPencil stores LINE as the diagonal vector from (0, 0) to
    // (width, height) in local coords (canvas renders it via
    // `canvas.drawLine(0, 0, node.width, node.height, r.fillPaint)`).
    // The diagonal angle is encoded into the bounding box geometry — not
    // into `node.rotation` — so we have to convert (w, h) into
    //   length = sqrt(w² + h²)
    //   angle  = atan2(h, w)
    // and render a thin horizontal bar of that length, rotated around the
    // first endpoint.
    //
    // Colour: canvas uses `fillPaint` (default 1px hairline) — fill drives
    // the visible line. If a real stroke is present, it takes precedence
    // (Figma-imported files store the colour there). `applyAppearanceStyle`
    // has already pushed the fill colour onto backgroundColor, so we only
    // override when a stroke is present.
    delete style.borderWidth
    delete style.borderColor
    delete style.borderStyle

    const stroke = solidStroke(node.strokes)
    if (stroke) style.backgroundColor = stroke.color
    if (!style.backgroundColor) return

    const weight = stroke?.weight ?? 1
    const length = Math.hypot(node.width, node.height)
    const angleDeg = (Math.atan2(node.height, node.width) * 180) / Math.PI
    const totalRotation = node.rotation + angleDeg

    style.width = px(length)
    style.height = px(weight)
    // Centreline alignment: lift `top` by half the line weight so the
    // visible centreline coincides with node.y. Only fires when canvas-
    // direct positioning is in effect.
    if (style.top) style.top = px(node.y - weight / 2)
    // Pivot at the first endpoint on the centreline; combine the diagonal-
    // encoded angle with any user-applied rotation. Override the rotation
    // value that `applyAppearanceStyle` may have already written for plain
    // `node.rotation`.
    if (totalRotation !== 0) {
      style.transform = `rotate(${totalRotation}deg)`
    } else {
      delete style.transform
    }
    style.transformOrigin = '0 50%'
    return
  }

  if (node.type === 'POLYGON' || node.type === 'STAR') {
    // The clip-path class itself is appended later in
    // `collectTailwindClasses` (see `collectShapeExtraClasses`) so it
    // bypasses twirl. Here we only suppress the box-model border, which
    // would otherwise be clipped to the polygon and read as a thick fill.
    delete style.borderWidth
    delete style.borderColor
    delete style.borderStyle
  }
}

export function collectShapeExtraClasses(node: SceneNode): string[] {
  if (node.type === 'POLYGON') return [polygonClipPathClass(node.pointCount)]
  if (node.type === 'STAR') return [starClipPathClass(node.pointCount, node.starInnerRadius)]
  return []
}

/**
 * Phase 4 §24.2: a gradient fill → a `bg-[linear-gradient(...)]` /
 * `bg-[radial-gradient(...)]` / `bg-[conic-gradient(...)]` arbitrary-value
 * class. twirl can't express a gradient background-image, so (like the
 * clip-path bypass) we build the CSS value and emit the class directly,
 * replacing spaces with `_` (Tailwind reads `_` as a space inside `[...]`).
 * Skipped on TEXT because a gradient there is text color, not background.
 */
export function collectGradientClasses(node: SceneNode): string[] {
  if (node.type === 'TEXT') return []
  const fill = node.fills.find(
    (f) =>
      f.visible &&
      f.opacity > 0 &&
      (f.type === 'GRADIENT_LINEAR' ||
        f.type === 'GRADIENT_RADIAL' ||
        f.type === 'GRADIENT_ANGULAR' ||
        f.type === 'GRADIENT_DIAMOND')
  )
  if (!fill) return []
  const css = gradientFillCSS(fill, node.width, node.height)
  return css === null ? [] : [`bg-[${css.replace(/ /g, '_')}]`]
}

/** Build the CSS gradient value for a linear / radial / angular / diamond fill,
 *  or null when its stops / transform are missing. Colors are hex8 (no spaces);
 *  positions are percentages. Linear/conic orientation is derived from
 *  Figma's gradientTransform. DIAMOND uses the same radial approximation as
 *  the Canvas/SVG fallback paths. */
export function gradientFillCSS(fill: Fill, width: number, height: number): string | null {
  const stops = fill.gradientStops
  const t = fill.gradientTransform
  if (!stops || stops.length === 0 || !t) return null
  const stopList = stops
    .map((s) => `${formatColor(s.color, s.color.a)} ${roundPct(s.position * 100)}%`)
    .join(', ')
  if (fill.type === 'GRADIENT_RADIAL') return `radial-gradient(circle, ${stopList})`
  if (fill.type === 'GRADIENT_DIAMOND') {
    const center = gradientCenter(t)
    return `radial-gradient(circle at ${center.x}% ${center.y}%, ${stopList})`
  }
  if (fill.type === 'GRADIENT_ANGULAR') {
    const angle = cssGradientAngle(t.m00, t.m10)
    const center = gradientCenter(t)
    return `conic-gradient(from ${angle}deg at ${center.x}% ${center.y}%, ${stopList})`
  }
  // GRADIENT_LINEAR — endpoints in pixel space (mirrors canvas/fills.ts), then
  // the CSS angle (0deg = up, clockwise) from the start→end direction (y-down).
  const startX = (t.m00 + t.m02) * width
  const startY = (t.m10 + t.m12) * height
  const endX = t.m02 * width
  const endY = t.m12 * height
  const angle = cssGradientAngle(endX - startX, endY - startY)
  return `linear-gradient(${angle}deg, ${stopList})`
}

function gradientCenter(t: NonNullable<Fill['gradientTransform']>): { x: string; y: string } {
  return {
    x: roundPct((t.m00 * 0.5 + t.m01 * 0.5 + t.m02) * 100),
    y: roundPct((t.m10 * 0.5 + t.m11 * 0.5 + t.m12) * 100)
  }
}

/** CSS linear-gradient angle (degrees) for a direction vector in screen (y-down)
 *  coordinates: 0deg points up, increasing clockwise. */
function cssGradientAngle(dx: number, dy: number): number {
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI
  return Math.round(((deg % 360) + 360) % 360)
}

function applyTextStyle(style: Record<string, string>, node: SceneNode): void {
  const textNode = lowcodeTextNode(node) ?? node
  if (textNode.type !== 'TEXT') return
  style.fontSize = px(textNode.fontSize)
  const fontFamily = normalizeFontFamily(textNode.fontFamily)
  if (fontFamily && fontFamily !== DEFAULT_FONT_FAMILY) style.fontFamily = fontFamily
  if (textNode.fontWeight !== 400) style.fontWeight = String(textNode.fontWeight)
  if (textNode.italic) style.fontStyle = 'italic'
  if (textNode.lineHeight != null) style.lineHeight = formatTextLength(textNode.lineHeight)
  if (textNode.letterSpacing.value !== 0)
    style.letterSpacing = formatTextLength(textNode.letterSpacing)
  if (textNode.textAlignHorizontal !== 'LEFT')
    style.textAlign = textNode.textAlignHorizontal.toLowerCase()
  // BUTTON fills describe the control background; label color is a separate
  // interactive prop shared with the canvas and Figma-compatible projection.
  let textColor = node.type === 'TEXT' ? solidFillColor(textNode.fills) : null
  if (node.type === 'BUTTON' || node.type === 'INPUT' || node.type === 'TEXTAREA') {
    textColor = normalizeLowcodeTextColor(
      node.interactiveProps?.textColor,
      DEFAULT_LOWCODE_TEXT_COLOR
    )
  }
  if (textColor) style.color = textColor
}

export function collectTextInputExtraClasses(node: SceneNode): string[] {
  if (node.type !== 'INPUT' && node.type !== 'TEXTAREA') return []
  const placeholderColor = normalizeLowcodeTextColor(
    node.interactiveProps?.placeholderColor,
    DEFAULT_LOWCODE_PLACEHOLDER_COLOR
  )
  return [`placeholder:text-[${placeholderColor}]`]
}

export function nodeToStyle(
  node: SceneNode,
  graph: JSXStyleGraph,
  options: TailwindClassOptions = {},
  responsive?: ResponsiveStyleContext
): Record<string, string> {
  const style: Record<string, string> = {}
  applyLayoutStyle(style, node, graph, options, responsive)
  applyAppearanceStyle(style, node)
  applyShapeStyle(style, node)
  applyTextStyle(style, node)
  return style
}
