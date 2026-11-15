import { formatTrack, getNodeContext, responsiveStyleVariants } from '@open-pencil/design-jsx'
import type {
  Fill,
  GridTrack,
  InteractionState,
  SceneGraph,
  SceneNode,
  StateOverride,
  Stroke
} from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import { resolveNodeTextDirection } from '@open-pencil/scene-graph/text/direction'

import { colorToFill } from '#core/color'

import {
  collectGradientClasses,
  collectShapeExtraClasses,
  collectTextInputExtraClasses,
  nodeToStyle,
  type TailwindClassOptions
} from './style'
import { tailwindClassesFromStyle } from './utilities'

export { gradientFillCSS, type TailwindClassOptions } from './style'
export { collectLayoutPrimitiveClasses } from './utilities'

function gridTemplateTw(tracks: GridTrack[]): string {
  const allEqual1Fr = tracks.every((t) => t.sizing === 'FR' && t.value === 1)
  if (allEqual1Fr) return String(tracks.length)
  return `[${tracks.map(formatTrack).join('_')}]`
}

function collectGridClasses(node: SceneNode): string[] {
  const classes = ['grid']
  if (node.gridTemplateColumns.length > 0)
    classes.push(`grid-cols-${gridTemplateTw(node.gridTemplateColumns)}`)
  if (node.gridTemplateRows.length > 0)
    classes.push(`grid-rows-${gridTemplateTw(node.gridTemplateRows)}`)
  return classes
}

function collectGridPositionClasses(node: SceneNode): string[] {
  if (!node.gridPosition) return []
  const classes: string[] = []
  const pos = node.gridPosition
  if (pos.column > 0) classes.push(`col-start-${pos.column}`)
  if (pos.row > 0) classes.push(`row-start-${pos.row}`)
  if (pos.columnSpan > 1) classes.push(`col-span-${pos.columnSpan}`)
  if (pos.rowSpan > 1) classes.push(`row-span-${pos.rowSpan}`)
  return classes
}

const MIX_BLEND_CLASS: Record<string, string> = {
  DARKEN: 'mix-blend-darken',
  MULTIPLY: 'mix-blend-multiply',
  COLOR_BURN: 'mix-blend-color-burn',
  LIGHTEN: 'mix-blend-lighten',
  SCREEN: 'mix-blend-screen',
  COLOR_DODGE: 'mix-blend-color-dodge',
  OVERLAY: 'mix-blend-overlay',
  SOFT_LIGHT: 'mix-blend-soft-light',
  HARD_LIGHT: 'mix-blend-hard-light',
  DIFFERENCE: 'mix-blend-difference',
  EXCLUSION: 'mix-blend-exclusion',
  HUE: 'mix-blend-hue',
  SATURATION: 'mix-blend-saturation',
  COLOR: 'mix-blend-color',
  LUMINOSITY: 'mix-blend-luminosity'
}

function collectBlendModeClasses(node: SceneNode): string[] {
  const cls = MIX_BLEND_CLASS[node.blendMode]
  return cls ? [cls] : []
}

// CSS values the canvas style object OMITS at their default — when a breakpoint
// override clears one of these layout properties (e.g. VERTICAL→HORIZONTAL drops
// `flexDirection`), we re-assert the default so `twirl` emits the explicit reset
// utility. Without this, `flex-col` would linger at every breakpoint because the
// removal of a class can't be expressed by adding one (`md:flex-row` is needed).
const LAYOUT_STYLE_RESET: Record<string, string> = {
  flexDirection: 'row',
  flexWrap: 'nowrap',
  gap: '0px',
  rowGap: '0px',
  justifyContent: 'flex-start',
  alignItems: 'stretch',
  alignContent: 'normal',
  paddingTop: '0px',
  paddingRight: '0px',
  paddingBottom: '0px',
  paddingLeft: '0px',
  paddingBlock: '0px',
  paddingInline: '0px',
  paddingBlockStart: '0px',
  paddingInlineEnd: '0px',
  paddingBlockEnd: '0px',
  paddingInlineStart: '0px',
  width: 'auto',
  height: 'auto',
  flexGrow: '0',
  display: 'block',
  position: 'static',
  left: 'auto',
  top: 'auto',
  right: 'auto',
  bottom: 'auto',
  gridTemplateColumns: 'none',
  gridTemplateRows: 'none',
  columnGap: '0px',
  minWidth: '0px',
  maxWidth: 'none',
  minHeight: '0px',
  maxHeight: 'none',
  overflow: 'visible',
  lineHeight: 'normal',
  borderWidth: '0px',
  borderColor: 'transparent',
  borderRadius: '0px'
}

/**
 * Phase 3 §7 — responsive (breakpoint-prefixed) Tailwind classes for a node's
 * `responsiveOverrides`. For each breakpoint we shallow-merge the override onto
 * the node and its parent context, re-derive CSS via {@link nodeToStyle}, and
 * compare consecutive min-width breakpoints. compact is a max-xl delta from
 * the authored base, preserving desktop geometry above that boundary.
 *
 * Diffing at the style level (not the class level) is what makes column→row and
 * other "back to default" changes work: a property the breakpoint resets to its
 * CSS initial re-asserts that value (see LAYOUT_STYLE_RESET) so twirl emits the
 * explicit reset utility instead of silently dropping the class.
 *
 * Visibility is handled explicitly (nodeToStyle ignores `visible`): a
 * base-visible node hidden at a breakpoint emits `${bp}:hidden`; a base-hidden
 * node re-shown at a breakpoint (§7 v2) emits `${bp}:<display>` to re-assert its
 * display, overriding the base `hidden` (the compiler's `tailwindClassName`
 * appends `hidden` for an invisible node, and the tree walk now keeps a
 * base-hidden node that carries a responsive re-show). Tailwind orders
 * breakpoint variants after base utilities, so `hidden md:flex` shows at ≥md.
 */
export function collectResponsiveTailwindClasses(
  node: SceneNode,
  graph: SceneGraph,
  options: TailwindClassOptions = {}
): string[] {
  return responsiveStyleVariants(node, graph, (current, contextGraph, responsive) =>
    nodeToStyle(current, contextGraph, options, responsive)
  ).flatMap(({ prefix, previous, style }) =>
    tailwindClassesFromStyle(styleDelta(previous, style, LAYOUT_STYLE_RESET)).map(
      (value) => `${prefix}:${value}`
    )
  )
}

// Appearance-only interaction-state variants (Phase 4 §20) — the smallest set
// of CSS pseudo-states that cover hover/focus/active/disabled feedback.
const INTERACTION_STATES: readonly InteractionState[] = ['hover', 'focus', 'active', 'disabled']

// Appearance defaults re-asserted when a state override CLEARS a prop the base
// style sets (mirrors LAYOUT_STYLE_RESET, but for the appearance props a state
// override can touch) — e.g. removing a shadow on hover emits `hover:shadow-none`.
const STATE_STYLE_RESET: Record<string, string> = {
  backgroundColor: 'transparent',
  borderWidth: '0px',
  borderColor: 'transparent',
  borderRadius: '0px',
  opacity: '1',
  boxShadow: 'none'
}

const LEGACY_STATE_HEX_COLOR = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i
const LEGACY_STATE_FILL_KEYS = new Set(['type', 'color', 'opacity', 'visible'])
const LEGACY_STATE_STROKE_KEYS = new Set(['type', 'color', 'weight', 'opacity', 'visible', 'align'])
const LEGACY_STATE_STROKE_ALIGNS = new Set<Stroke['align']>(['INSIDE', 'CENTER', 'OUTSIDE'])

interface LegacyStatePaintRecord {
  [key: string]: unknown
  type?: unknown
  color?: unknown
  weight?: unknown
  opacity?: unknown
  visible?: unknown
  align?: unknown
}

function isLegacyStatePaintRecord(value: unknown): value is LegacyStatePaintRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validUnitInterval(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function validLegacySolidPaint(
  candidate: LegacyStatePaintRecord,
  allowedKeys: ReadonlySet<string>
): boolean {
  return (
    (candidate.type === undefined || candidate.type === 'SOLID') &&
    Object.keys(candidate).every((key) => allowedKeys.has(key))
  )
}

function legacyHexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return LEGACY_STATE_HEX_COLOR.test(trimmed) ? trimmed : undefined
}

function validNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function validLegacyStrokeAlign(value: unknown): value is Stroke['align'] {
  return typeof value === 'string' && LEGACY_STATE_STROKE_ALIGNS.has(value as Stroke['align'])
}

function normalizeLegacyStateFill(fill: Fill): Fill {
  const raw: unknown = fill
  const candidate = isLegacyStatePaintRecord(raw) ? raw : undefined
  if (!candidate || !validLegacySolidPaint(candidate, LEGACY_STATE_FILL_KEYS)) return fill
  const color = legacyHexColor(candidate.color)
  if (!color) return fill
  const opacity = candidate.opacity ?? 1
  const visible = candidate.visible ?? true
  if (!validUnitInterval(opacity)) return fill
  if (typeof visible !== 'boolean') return fill
  return {
    ...colorToFill(color),
    opacity,
    visible
  }
}

function normalizeLegacyStateStroke(stroke: Stroke): Stroke {
  const raw: unknown = stroke
  const candidate = isLegacyStatePaintRecord(raw) ? raw : undefined
  if (!candidate || !validLegacySolidPaint(candidate, LEGACY_STATE_STROKE_KEYS)) return stroke
  const color = legacyHexColor(candidate.color)
  if (!color) return stroke
  const weight = candidate.weight ?? 1
  const opacity = candidate.opacity ?? 1
  const visible = candidate.visible ?? true
  const align = candidate.align ?? 'INSIDE'
  if (!validNonNegativeNumber(weight)) return stroke
  if (!validUnitInterval(opacity)) return stroke
  if (typeof visible !== 'boolean') return stroke
  if (!validLegacyStrokeAlign(align)) return stroke
  return {
    type: 'SOLID',
    color: colorToFill(color).color,
    weight,
    opacity,
    visible,
    align
  }
}

function normalizeLegacyStatePaints<T>(values: T[], normalize: (value: T) => T): T[] {
  let normalizedValues: T[] | undefined
  for (const [index, value] of values.entries()) {
    const normalized = normalize(value)
    if (normalized === value) continue
    normalizedValues ??= [...values]
    normalizedValues[index] = normalized
  }
  return normalizedValues ?? values
}

/**
 * Older MCP-authored documents may contain the shorthand
 * `{ fills: [{ type: 'SOLID', color: '#RRGGBB' }] }`. Keep that compatibility
 * local to the state-variant projection so loading/exporting never mutates the
 * SceneGraph.
 */
function normalizeLegacyStateOverride(
  override: StateOverride | undefined
): StateOverride | undefined {
  if (!override) return override
  const fills = override.fills
    ? normalizeLegacyStatePaints(override.fills, normalizeLegacyStateFill)
    : undefined
  const strokes = override.strokes
    ? normalizeLegacyStatePaints(override.strokes, normalizeLegacyStateStroke)
    : undefined
  if (fills === override.fills && strokes === override.strokes) return override
  return { ...override, ...(fills ? { fills } : {}), ...(strokes ? { strokes } : {}) }
}

/**
 * Phase 4 §20 — interaction-state (pseudo-class-prefixed) Tailwind classes for
 * a node's `stateOverrides`. Same style-level diff as the responsive emitter
 * (one source of truth via {@link collectVariantClasses} → {@link nodeToStyle}),
 * but each changed class is prefixed with the CSS state (`hover:` / `focus:` /
 * `active:` / `disabled:`) and only appearance props change. Tailwind orders
 * state variants after base utilities, so `bg-white hover:bg-gray-100` takes
 * effect on hover.
 */
export function collectStateTailwindClasses(
  node: SceneNode,
  graph: SceneGraph,
  options: TailwindClassOptions = {}
): string[] {
  const overrides = node.stateOverrides
  if (!overrides) return []
  const baseStyle = nodeToStyle(node, graph, options)
  return collectVariantClasses(
    node,
    graph,
    options,
    baseStyle,
    INTERACTION_STATES,
    (state) => normalizeLegacyStateOverride(overrides[state]),
    STATE_STYLE_RESET
  )
}

/**
 * Shared core of the variant emitters (responsive breakpoints and interaction
 * states): for each variant whose override is present, shallow-merge it onto the
 * node, re-derive the FULL CSS style via {@link nodeToStyle}, diff against the
 * base style, and `twirl` the changed props — each class prefixed `${variant}:`.
 * `resetMap` re-asserts a cleared prop's CSS default so the diff emits an
 * explicit reset utility (e.g. `md:flex-row`, `hover:shadow-none`); the optional
 * `extra` hook contributes variant-specific classes (responsive visibility).
 */
function collectVariantClasses<V extends string>(
  node: SceneNode,
  graph: SceneGraph,
  options: TailwindClassOptions,
  baseStyle: Record<string, string>,
  variants: readonly V[],
  overrideFor: (variant: V) => Partial<SceneNode> | undefined,
  resetMap: Record<string, string>,
  extra?: (
    variant: V,
    override: Partial<SceneNode>,
    variantStyle: Record<string, string>
  ) => string[]
): string[] {
  const out: string[] = []
  for (const variant of variants) {
    const override = overrideFor(variant)
    if (!override) continue
    const variantStyle = nodeToStyle({ ...node, ...override }, graph, options)
    for (const cls of tailwindClassesFromStyle(styleDelta(baseStyle, variantStyle, resetMap))) {
      out.push(`${variant}:${cls}`)
    }
    if (extra) appendAll(out, extra(variant, override, variantStyle))
  }
  return out
}

/** The CSS properties that differ between `base` and a variant style, with
 *  cleared properties re-asserted to their `resetMap` default (so twirl emits an
 *  explicit reset utility instead of silently dropping the class). */
function styleDelta(
  base: Record<string, string>,
  variant: Record<string, string>,
  resetMap: Record<string, string>
): Record<string, string> {
  const delta: Record<string, string> = {}
  for (const key of new Set([...Object.keys(base), ...Object.keys(variant)])) {
    if (base[key] === variant[key]) continue
    // Present in the variant → use its value; cleared (only in base) →
    // re-assert the default so twirl emits an explicit reset utility.
    if (Object.hasOwn(variant, key)) delta[key] = variant[key]
    else if (key in resetMap) delta[key] = resetMap[key]
  }
  return delta
}

export function collectTailwindClasses(
  node: SceneNode,
  graph: SceneGraph,
  options: TailwindClassOptions = {}
): string[] {
  const style = nodeToStyle(node, graph, options)
  const ctx = getNodeContext(node, graph)

  const extraClasses: string[] = []

  if (ctx.isGrid) appendAll(extraClasses, collectGridClasses(node))
  if (ctx.parentIsGrid) appendAll(extraClasses, collectGridPositionClasses(node))
  if (node.layoutDirection === 'RTL') extraClasses.push('[direction:rtl]')
  if (node.type === 'TEXT' && resolveNodeTextDirection(node) === 'RTL')
    extraClasses.push('[direction:rtl]')
  appendAll(extraClasses, collectShapeExtraClasses(node))
  appendAll(extraClasses, collectBlendModeClasses(node))
  appendAll(extraClasses, collectTextInputExtraClasses(node))
  // Phase 4 §24.2: a gradient fill → `bg-[linear-gradient(...)]` arbitrary value
  // (twirl can't express it; mirrors the clip-path bypass).
  appendAll(extraClasses, collectGradientClasses(node))

  const combined = tailwindClassesFromStyle(style)

  if (style.display === 'grid') {
    const filtered = combined.filter((c) => c !== 'grid')
    return [...extraClasses, ...filtered]
  }

  return [...extraClasses, ...combined]
}
