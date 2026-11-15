import { compact } from 'es-toolkit'
import { twirl } from 'twirlwind'

import type { SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'

interface LayoutPrimitiveConfig {
  position?: unknown
  top?: unknown
  right?: unknown
  bottom?: unknown
  left?: unknown
  inset?: unknown
  overflow?: unknown
  overflowX?: unknown
  overflowY?: unknown
  whiteSpace?: unknown
  zIndex?: unknown
}

const LAYOUT_POSITIONS = new Set(['sticky', 'fixed'])
const OVERFLOW_VALUES = new Set(['auto', 'scroll', 'hidden', 'visible'])

/** Phase 4 §26 — user-authored layout primitives that do not map cleanly to
 *  Figma's layout fields: sticky/fixed positioning, offsets, overflow, white
 *  space, and z-index. They ride `interactiveProps.layout` (or direct legacy keys) so this
 *  stays pure emit with zero scene-graph / codec changes. */
export function collectLayoutPrimitiveClasses(node: SceneNode): string[] {
  const ip = node.interactiveProps as
    | (LayoutPrimitiveConfig & { layout?: LayoutPrimitiveConfig })
    | undefined
  if (!ip) return []
  const cfg = ip.layout && typeof ip.layout === 'object' ? ip.layout : ip
  const classes: string[] = []
  if (typeof cfg.position === 'string' && LAYOUT_POSITIONS.has(cfg.position)) {
    classes.push(cfg.position)
  }
  appendAll(classes, offsetClasses(cfg))
  pushOverflow(classes, 'overflow', cfg.overflow)
  pushOverflow(classes, 'overflow-x', cfg.overflowX)
  pushOverflow(classes, 'overflow-y', cfg.overflowY)
  if (cfg.whiteSpace === 'normal' || cfg.whiteSpace === 'pre-wrap') {
    classes.push(cfg.whiteSpace === 'normal' ? 'whitespace-normal' : 'whitespace-pre-wrap')
  }
  const z = zIndexClass(cfg.zIndex)
  if (z) classes.push(z)
  return classes
}

function offsetClasses(cfg: LayoutPrimitiveConfig): string[] {
  const classes: string[] = []
  const inset = offsetClass('inset', cfg.inset)
  if (inset) classes.push(inset)
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const cls = offsetClass(side, cfg[side])
    if (cls) classes.push(cls)
  }
  return classes
}

function offsetClass(
  name: 'inset' | 'top' | 'right' | 'bottom' | 'left',
  raw: unknown
): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return arbitraryClass(name, `${raw}px`)
  if (typeof raw !== 'string') return undefined
  const value = raw.trim()
  if (value === '') return undefined
  if (value === 'auto') return `${name}-auto`
  if (/^-?\d+(\.\d+)?$/.test(value)) return arbitraryClass(name, `${value}px`)
  if (/^-?\d+(\.\d+)?(px|rem|em|vh|vw|%|cqw|cqh)$/.test(value)) return arbitraryClass(name, value)
  if (/^-?\d+\/\d+$/.test(value) || value === 'full' || value === 'px') return `${name}-${value}`
  return undefined
}

function pushOverflow(
  classes: string[],
  prefix: 'overflow' | 'overflow-x' | 'overflow-y',
  raw: unknown
): void {
  if (typeof raw === 'string' && OVERFLOW_VALUES.has(raw)) classes.push(`${prefix}-${raw}`)
}

function zIndexClass(raw: unknown): string | undefined {
  let value = Number.NaN
  if (typeof raw === 'number') value = raw
  else if (typeof raw === 'string') value = Number(raw.trim())
  if (!Number.isFinite(value)) return undefined
  return arbitraryClass('z', String(value))
}

function arbitraryClass(name: string, value: string): string {
  return `${name}-[${value.replace(/ /g, '_')}]`
}

const RADIUS_CLASS: Record<string, string> = {
  '0px': 'rounded-none',
  '2px': 'rounded-sm',
  '4px': 'rounded',
  '6px': 'rounded-md',
  '8px': 'rounded-lg',
  '12px': 'rounded-xl',
  '16px': 'rounded-2xl',
  '24px': 'rounded-3xl',
  '9999px': 'rounded-full'
}

const BORDER_WIDTH_CLASS: Record<string, string> = {
  '0px': 'border-0',
  '1px': 'border',
  '2px': 'border-2',
  '4px': 'border-4',
  '8px': 'border-8'
}

const FONT_SIZE_CLASS: Record<string, string> = {
  '12px': 'text-xs',
  '14px': 'text-sm',
  '16px': 'text-base',
  '18px': 'text-lg',
  '20px': 'text-xl',
  '24px': 'text-2xl',
  '30px': 'text-3xl',
  '36px': 'text-4xl',
  '48px': 'text-5xl',
  '60px': 'text-6xl',
  '72px': 'text-7xl',
  '96px': 'text-8xl',
  '128px': 'text-9xl'
}

function borderWidthClasses(value: string | undefined): string[] {
  if (!value) return []
  return [BORDER_WIDTH_CLASS[value] ?? arbitraryClass('border', value)]
}

function roundedClasses(value: string | undefined): string[] {
  if (!value) return []
  const radii = expandBorderRadius(value)
  if (!radii) return []
  const [tl, tr, br, bl] = radii
  if (tl === tr && tr === br && br === bl) {
    return [RADIUS_CLASS[tl] ?? arbitraryClass('rounded', tl)]
  }
  return [
    arbitraryClass('rounded-tl', tl),
    arbitraryClass('rounded-tr', tr),
    arbitraryClass('rounded-br', br),
    arbitraryClass('rounded-bl', bl)
  ]
}

function fontSizeClasses(value: string | undefined): string[] {
  if (!value) return []
  return [FONT_SIZE_CLASS[value] ?? arbitraryClass('text', value)]
}

function expandBorderRadius(value: string): [string, string, string, string] | null {
  const parts = compact(value.trim().split(/\s+/))
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]]
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]]
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]]
  if (parts.length === 4) return [parts[0], parts[1], parts[2], parts[3]]
  return null
}

export function tailwindClassesFromStyle(style: Record<string, string>): string[] {
  const twirlStyle = { ...style }
  delete twirlStyle.borderWidth
  delete twirlStyle.borderRadius
  // twirlwind treats spacing multiples as dynamic text utilities (`40px` →
  // `text-10`), but Tailwind's numeric spacing scale does not apply to
  // font-size. Emit only real default typography tokens, otherwise preserve
  // the authored value with an arbitrary utility.
  delete twirlStyle.fontSize
  // Tailwind leading-normal means 1.5, not CSS normal.
  if (style.lineHeight === 'normal') delete twirlStyle.lineHeight
  const twirled = twirl(twirlStyle)
  return [
    ...(twirled ? twirled.split(' ') : []),
    ...(style.lineHeight === 'normal' ? ['leading-[normal]'] : []),
    ...fontSizeClasses(style.fontSize),
    ...borderWidthClasses(style.borderWidth),
    ...roundedClasses(style.borderRadius)
  ]
}
