import type { IRControlledInput, IRElement, IRLink, IROverlay } from '#compiler/ir/types'
import lucideIcons from '@iconify-json/lucide/icons.json' with { type: 'json' }

import { type SceneNode } from '@open-pencil/scene-graph'

import type { WalkCtx } from './context'
import { resolveReactiveExpr } from './expressions'

const LUCIDE_ICON_NAMES: ReadonlySet<string> = new Set(Object.keys(lucideIcons.icons))

/** Phase 4 §15.1 — heuristic: a container FRAME that looks like a card surface
 *  (visible background fill + rounded corners) gets the `card` container hint so
 *  a UI-kit adapter can wrap it in `<Card>`. Restricted to FRAME (GROUP has no
 *  surface; a bare rounded RECTANGLE is decorative, not a content container).
 *  Consumed only by a UI-kit adapter — the plain emit ignores it. */
function containerKindFor(node: SceneNode): IRElement['containerKind'] {
  if (node.type !== 'FRAME') return undefined
  const hasVisibleFill = node.fills.some((f) => f.visible && f.opacity > 0)
  if (hasVisibleFill && node.cornerRadius > 0) return 'card'
  return undefined
}

export function resolveElementSemantics(
  node: SceneNode,
  ctx: WalkCtx
): Pick<IRElement, 'containerKind' | 'displayKind' | 'display' | 'overlay' | 'link' | 'icon'> {
  const containerKind = containerKindFor(node)
  const display = resolveDisplayPrimitive(node, ctx)
  const overlay = resolveOverlay(node, ctx)
  const link = resolveLink(node, ctx)
  const icon = resolveLucideIcon(node, ctx)
  return {
    ...(containerKind ? { containerKind } : {}),
    ...(display ? { displayKind: display.kind, display: display.config } : {}),
    ...(overlay ? { overlay } : {}),
    ...(link ? { link } : {}),
    ...(icon ? { icon } : {})
  }
}

interface UIKitPrimitiveConfig {
  primitive?: unknown
  kind?: unknown
  component?: unknown
  variant?: unknown
  value?: unknown
  src?: unknown
  alt?: unknown
  fallback?: unknown
  defaultValue?: unknown
  valueBinding?: unknown
  type?: unknown
  collapsible?: unknown
  items?: unknown
}

interface UIKitValueBindingConfig {
  kind?: unknown
  stateId?: unknown
  docStateName?: unknown
}

const DISPLAY_PRIMITIVES: ReadonlySet<NonNullable<IRElement['displayKind']>> = new Set([
  'badge',
  'alert',
  'separator',
  'skeleton',
  'progress',
  'avatar',
  'tabs',
  'accordion'
])

/** Phase 4 §22: display-only shadcn primitives are authorized through
 *  `interactiveProps.uiKit = { primitive: "badge" | ... }`. This keeps the
 *  design model unchanged and lets plain HTML emit ignore the hint entirely. */
function resolveDisplayPrimitive(
  node: SceneNode,
  ctx: WalkCtx
):
  | { kind: NonNullable<IRElement['displayKind']>; config: NonNullable<IRElement['display']> }
  | undefined {
  const ip = node.interactiveProps as { uiKit?: UIKitPrimitiveConfig } | undefined
  const raw = ip?.uiKit
  if (!raw || typeof raw !== 'object') return undefined
  const kind = displayPrimitiveKind(raw.primitive ?? raw.kind ?? raw.component)
  if (!kind) {
    const label = displayPrimitiveLabel(raw.primitive ?? raw.kind ?? raw.component)
    if (label !== '') {
      ctx.warnings.push({
        code: 'ui-kit-primitive-unknown',
        message: `node ${node.id} references unknown UI-kit primitive ${label}`,
        nodeId: node.id
      })
    }
    return undefined
  }
  const itemConfig = displayItemsProp(raw.items, kind, node, ctx)
  if ((kind === 'tabs' || kind === 'accordion') && itemConfig.items === undefined) return undefined
  const type = typeof raw.type === 'string' ? raw.type : undefined
  const valueBinding = resolveDisplayValueBinding(raw.valueBinding, kind, type, node, ctx)
  return {
    kind,
    config: {
      ...stringProp(raw.variant, 'variant'),
      ...finiteNumberProp(raw.value, 'value'),
      ...stringProp(raw.src, 'src'),
      ...stringProp(raw.alt, 'alt'),
      ...stringProp(raw.fallback, 'fallback'),
      ...stringProp(raw.defaultValue, 'defaultValue'),
      ...stringProp(type, 'type'),
      ...(valueBinding ? { valueBinding } : {}),
      ...(typeof raw.collapsible === 'boolean' ? { collapsible: raw.collapsible } : {}),
      ...itemConfig
    }
  }
}

function resolveDisplayValueBinding(
  raw: unknown,
  kind: NonNullable<IRElement['displayKind']>,
  type: string | undefined,
  node: SceneNode,
  ctx: WalkCtx
): IRControlledInput | undefined {
  if (raw === undefined) return undefined
  if (kind !== 'tabs' && kind !== 'accordion') {
    ctx.warnings.push({
      code: 'ui-kit-primitive-binding-unsupported',
      message: `${node.type} ${node.id} ${kind} primitive does not support valueBinding`,
      nodeId: node.id
    })
    return undefined
  }
  if (!raw || typeof raw !== 'object') {
    ctx.warnings.push({
      code: 'ui-kit-primitive-binding-invalid',
      message: `${node.type} ${node.id} ${kind} primitive valueBinding must be an object`,
      nodeId: node.id
    })
    return undefined
  }
  const binding = raw as UIKitValueBindingConfig
  const targetType = kind === 'accordion' && type === 'multiple' ? 'array' : 'string'
  if (binding.kind === 'docState') {
    const name = typeof binding.docStateName === 'string' ? binding.docStateName : ''
    if (name === '') {
      ctx.warnings.push({
        code: 'ui-kit-primitive-binding-missing-target',
        message: `${node.type} ${node.id} ${kind} primitive docState valueBinding has no docStateName`,
        nodeId: node.id
      })
      return undefined
    }
    const decl = ctx.docStates.get(name)
    if (!decl) {
      ctx.warnings.push({
        code: 'ui-kit-primitive-binding-unknown-target',
        message: `${node.type} ${node.id} ${kind} primitive valueBinding references unknown document state "${name}"`,
        nodeId: node.id
      })
      return undefined
    }
    if (decl.type !== targetType) {
      ctx.warnings.push({
        code: 'ui-kit-primitive-binding-bad-state-type',
        message: `${node.type} ${node.id} ${kind} primitive valueBinding docState "${name}" is type ${decl.type}; expected ${targetType}`,
        nodeId: node.id
      })
      return undefined
    }
    ctx.docStateReads.add(name)
    ctx.docStateWrites.add(name)
    return { read: name, write: { kind: 'docState', name, targetType } }
  }
  if (binding.kind !== 'ref') {
    ctx.warnings.push({
      code: 'ui-kit-primitive-binding-unsupported-kind',
      message: `${node.type} ${node.id} ${kind} primitive valueBinding kind must be docState or ref`,
      nodeId: node.id
    })
    return undefined
  }
  const stateId = typeof binding.stateId === 'string' ? binding.stateId : ''
  if (stateId === '') {
    ctx.warnings.push({
      code: 'ui-kit-primitive-binding-missing-target',
      message: `${node.type} ${node.id} ${kind} primitive ref valueBinding has no stateId`,
      nodeId: node.id
    })
    return undefined
  }
  const state = ctx.states.get(stateId)
  if (!state) {
    ctx.warnings.push({
      code: 'ui-kit-primitive-binding-unknown-target',
      message: `${node.type} ${node.id} ${kind} primitive valueBinding references unknown state ${stateId}`,
      nodeId: node.id
    })
    return undefined
  }
  if (state.computed !== undefined || state.computedInvalid === true) {
    ctx.warnings.push({
      code: 'ui-kit-primitive-binding-computed-state',
      message: `${node.type} ${node.id} ${kind} primitive valueBinding state "${state.name}" is computed and read-only`,
      nodeId: node.id
    })
    return undefined
  }
  if (state.type !== targetType) {
    ctx.warnings.push({
      code: 'ui-kit-primitive-binding-bad-state-type',
      message: `${node.type} ${node.id} ${kind} primitive valueBinding state "${state.name}" is type ${state.type}; expected ${targetType}`,
      nodeId: node.id
    })
    return undefined
  }
  return { read: state.name, write: { kind: 'state', name: state.name, targetType } }
}

function displayItemsProp(
  raw: unknown,
  kind: NonNullable<IRElement['displayKind']>,
  node: SceneNode,
  ctx: WalkCtx
): Pick<NonNullable<IRElement['display']>, 'items'> {
  if (kind !== 'tabs' && kind !== 'accordion') return {}
  if (!Array.isArray(raw) || raw.length === 0) {
    ctx.warnings.push({
      code: 'ui-kit-primitive-items-invalid',
      message: `${node.type} ${node.id} ${kind} primitive requires a non-empty items array`,
      nodeId: node.id
    })
    return {}
  }
  const items: NonNullable<IRElement['display']>['items'] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as { value?: unknown; label?: unknown; title?: unknown; content?: unknown }
    const value = typeof record.value === 'string' ? record.value.trim() : ''
    if (value === '') continue
    const labelRaw = record.label ?? record.title
    const label = typeof labelRaw === 'string' && labelRaw.trim() !== '' ? labelRaw.trim() : value
    const content = typeof record.content === 'string' ? record.content : ''
    items.push({ value, label, content })
  }
  if (items.length === 0) {
    ctx.warnings.push({
      code: 'ui-kit-primitive-items-invalid',
      message: `${node.type} ${node.id} ${kind} primitive has no valid items`,
      nodeId: node.id
    })
    return {}
  }
  return { items }
}

function displayPrimitiveLabel(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (typeof raw === 'number' || typeof raw === 'boolean') return JSON.stringify(raw)
  return ''
}

function displayPrimitiveKind(raw: unknown): NonNullable<IRElement['displayKind']> | undefined {
  if (typeof raw !== 'string') return undefined
  const normalized = raw.trim().toLowerCase().replaceAll('_', '-')
  return DISPLAY_PRIMITIVES.has(normalized as NonNullable<IRElement['displayKind']>)
    ? (normalized as NonNullable<IRElement['displayKind']>)
    : undefined
}

interface OverlayConfig {
  kind?: unknown
  openRef?: unknown
  closeOnBackdrop?: unknown
}

const OVERLAY_KINDS: ReadonlySet<IROverlay['kind']> = new Set([
  'modal',
  'drawer',
  'popover',
  'tooltip'
])

/** Phase 4 §21: FRAME `interactiveProps.overlay` turns a container into a
 *  conditional overlay panel. `openRef` must name a boolean doc-state so the
 *  runtime can read it and optionally close it from the backdrop. */
function resolveOverlay(node: SceneNode, ctx: WalkCtx): IROverlay | undefined {
  const ip = node.interactiveProps as { overlay?: OverlayConfig } | undefined
  const cfg = ip?.overlay
  if (!cfg || typeof cfg !== 'object') return undefined
  if (node.type !== 'FRAME') {
    ctx.warnings.push({
      code: 'overlay-not-frame',
      message: `${node.type} ${node.id} has interactiveProps.overlay but overlays must be FRAME containers; overlay skipped`,
      nodeId: node.id
    })
    return undefined
  }
  const kind =
    typeof cfg.kind === 'string' && OVERLAY_KINDS.has(cfg.kind as IROverlay['kind'])
      ? (cfg.kind as IROverlay['kind'])
      : 'modal'
  const openRef = typeof cfg.openRef === 'string' ? cfg.openRef.trim() : ''
  const decl = ctx.docStates.get(openRef)
  if (!decl) {
    ctx.warnings.push({
      code: 'overlay-open-ref-unknown',
      message: `FRAME ${node.id} overlay.openRef points to unknown document state ${openRef || '(empty)'}`,
      nodeId: node.id
    })
    return undefined
  }
  if (decl.type !== 'boolean') {
    ctx.warnings.push({
      code: 'overlay-open-ref-not-boolean',
      message: `FRAME ${node.id} overlay.openRef ${openRef} must be a boolean document state`,
      nodeId: node.id
    })
    return undefined
  }
  ctx.docStateReads.add(openRef)
  const closeOnBackdrop = cfg.closeOnBackdrop !== false
  if (closeOnBackdrop) ctx.docStateWrites.add(openRef)
  return { kind, openRef, closeOnBackdrop }
}

interface LinkConfig {
  href?: unknown
  hrefExpr?: unknown
  target?: unknown
}

const LINK_TARGETS: ReadonlySet<IRLink['target']> = new Set(['_self', '_blank', '_parent', '_top'])

/** Phase 4 §25: an external link rides `interactiveProps` (either
 *  `interactiveProps.link` or direct `href`/`target`). Static hrefs and bound
 *  href expressions both stay separate from internal navigate actions. */
function resolveLink(node: SceneNode, ctx: WalkCtx): IRLink | undefined {
  const ip = node.interactiveProps as (LinkConfig & { link?: LinkConfig }) | undefined
  if (!ip) return undefined
  const cfg = ip.link && typeof ip.link === 'object' ? ip.link : ip
  const hrefExprSrc = typeof cfg.hrefExpr === 'string' ? cfg.hrefExpr.trim() : ''
  const hrefLiteral = typeof cfg.href === 'string' ? cfg.href.trim() : ''
  if (hrefExprSrc === '' && hrefLiteral === '') return undefined
  const rawTarget = typeof cfg.target === 'string' ? cfg.target : '_blank'
  const target = LINK_TARGETS.has(rawTarget as IRLink['target'])
    ? (rawTarget as IRLink['target'])
    : '_blank'
  if (hrefExprSrc !== '') {
    const resolved = resolveReactiveExpr(node, hrefExprSrc, 'link-href', ctx)
    if (resolved === null) return undefined
    return { hrefExpr: resolved.ast, target }
  }
  return { hrefLiteral, target }
}

interface IconConfig {
  name?: unknown
  icon?: unknown
  size?: unknown
  color?: unknown
  strokeWidth?: unknown
  ariaLabel?: unknown
  label?: unknown
}

/** Phase 4 §23: `interactiveProps.icon` turns a node into a named lucide-react
 *  icon. The authored name can be `camera`, `lucide:camera`, or `Camera`; the
 *  IR stores the validated React export name (`Camera`). Unknown names warn and
 *  fall back to normal node emission so generated projects never import a
 *  missing lucide symbol. */
function resolveLucideIcon(node: SceneNode, ctx: WalkCtx): IRElement['icon'] {
  const ip = node.interactiveProps as IconConfig | undefined
  if (!ip) return undefined
  const cfg = ip.icon && typeof ip.icon === 'object' ? (ip.icon as IconConfig) : ip
  const rawName = typeof ip.icon === 'string' ? ip.icon : cfg.name
  if (typeof rawName !== 'string' || rawName.trim() === '') return undefined
  const normalized = normalizeLucideIconName(rawName)
  if (!normalized || !LUCIDE_ICON_NAMES.has(normalized.kebab)) {
    ctx.warnings.push({
      code: 'lucide-icon-unknown',
      message: `node ${node.id} references unknown lucide icon ${rawName}`,
      nodeId: node.id
    })
    return undefined
  }
  return {
    name: normalized.component,
    ...finitePositiveNumberProp(cfg.size, 'size'),
    ...stringProp(cfg.color, 'color'),
    ...finitePositiveNumberProp(cfg.strokeWidth, 'strokeWidth'),
    ...stringProp(cfg.ariaLabel ?? cfg.label, 'ariaLabel')
  }
}

function normalizeLucideIconName(raw: string): { kebab: string; component: string } | undefined {
  const trimmed = raw.trim()
  const hasPrefix = trimmed.includes(':')
  if (hasPrefix && !trimmed.startsWith('lucide:')) return undefined
  const base = hasPrefix ? trimmed.slice('lucide:'.length) : trimmed
  const kebab = toKebabIconName(base)
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(kebab)) return undefined
  return { kebab, component: kebabToPascal(kebab) }
}

function toKebabIconName(raw: string): string {
  return raw
    .trim()
    .replace(/_/g, '-')
    .replace(/\s+/g, '-')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
}

function kebabToPascal(kebab: string): string {
  return kebab
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

function finitePositiveNumberProp<K extends 'size' | 'strokeWidth'>(
  raw: unknown,
  key: K
): Partial<Record<K, number>> {
  if (raw === undefined) return {}
  let n = Number.NaN
  if (typeof raw === 'number') n = raw
  if (typeof raw === 'string') n = Number(raw.trim())
  return Number.isFinite(n) && n > 0 ? ({ [key]: n } as Partial<Record<K, number>>) : {}
}

function finiteNumberProp<K extends 'value'>(raw: unknown, key: K): Partial<Record<K, number>> {
  if (raw === undefined) return {}
  let n = Number.NaN
  if (typeof raw === 'number') n = raw
  if (typeof raw === 'string') n = Number(raw.trim())
  return Number.isFinite(n) ? ({ [key]: n } as Partial<Record<K, number>>) : {}
}

function stringProp<K extends string>(raw: unknown, key: K): Partial<Record<K, string>> {
  return typeof raw === 'string' && raw.trim() !== ''
    ? ({ [key]: raw.trim() } as Partial<Record<K, string>>)
    : {}
}

/** Join two class strings, skipping empties (no leading/trailing space). */
export function joinClass(base: string, extra: string): string {
  if (extra === '') return base
  return base === '' ? extra : `${base} ${extra}`
}
