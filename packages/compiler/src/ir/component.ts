import type { IRBackendClientConfig } from './backend-types'
import type { IRMotionDriverSpec } from './drivers'
import type { IREventName, IREventHandler } from './events'
import type { IRFieldValidation } from './forms'
import type { IRLayout, IRResponsiveLayout } from './layout'
import type { IRMotion } from './motion'
import type { IRPrototypeDecoration } from './prototype'
import type { IRStyleAttr, IRNode, IRAsset } from './types'

/**
 * Phase 3 §8 — a reference to a reusable component (a Figma COMPONENT master,
 * emitted once as `src/components/<name>.tsx`). Replaces inlining the subtree
 * for the master node itself and every *clean* INSTANCE (one with no overrides);
 * instances that carry overrides fall back to inline emission to stay faithful.
 * `className` carries the ref site's own classes (size/fill/position), which the
 * component applies to its root — so each usage is positioned in its own
 * context while sharing the children subtree.
 */
export interface IRComponentRef extends IRPrototypeDecoration {
  kind: 'componentRef'
  layout?: IRLayout
  responsiveLayout?: IRResponsiveLayout[]
  /** SceneNode id of the master/instance this ref was derived from. */
  sourceId: string
  /** PascalCase component name (matches the emitted `src/components/<name>.tsx`). */
  name: string
  /** Space-separated Tailwind classes for this usage's root (empty when none). */
  className: string
  /** Inline style declarations for the usage root, e.g. bound design-token
   *  colors that cannot be represented as static Tailwind classes. */
  styleAttr?: IRStyleAttr
  /** Validated motion behavior applied to this component usage boundary. */
  motion?: IRMotion
  /** Validated owner-scoped continuous input mappings. */
  motionDrivers?: IRMotionDriverSpec
  /** Emit a stable marker because a reachable driver references this node. */
  motionDriverMarker?: true
  /** Root-level low-code events authored on the component master or instance.
   *  The React adapter forwards these to the emitted component boundary. */
  events?: Partial<Record<IREventName, IREventHandler[]>>
  /** The referenced component body owns prototype nodes/targets/transition
   * keys and therefore needs a unique runtime instance scope. */
  prototypeBody?: true
  /** This ref itself lives in a reusable component body, so its child
   * component scope is derived from the enclosing instance scope. */
  componentScope?: true
  /** Phase 3 §8 v2 — text-override prop values this usage passes
   *  (`<Name title="new" />`). Empty for the master and clean instances (they
   *  fall back to the component's per-prop defaults). */
  props: ComponentRefProp[]
}

/** Phase 3 §8 v2/v3/v4 — which override a component prop carries. `text` feeds a
 *  TEXT node's content (`{prop}`); `className` (Phase 3 §8 v3) replaces a
 *  child's whole className (`className={prop}`); `style` carries inline
 *  CSSProperties for token-bound styles; `variant` (Phase 3 §8 v4) selects a
 *  COMPONENT_SET variant subtree. Only `className` values are Tailwind-safelisted. */
export type ComponentPropKind = 'text' | 'className' | 'style' | 'variant'

/** Phase 3 §8 v2 — one override value passed at a component usage site. */
export interface ComponentRefProp {
  /** Prop name on the component (matches a `ComponentDef.props[].name`). */
  name: string
  /** The overridden value (text content, a Tailwind class string, or style declarations). */
  value: string | Record<string, string>
  /** Phase 3 §8 v3 — text content vs className (drives safelisting). */
  kind: ComponentPropKind
}

/** Phase 3 §8 v2/v3 — a prop slot on a reusable component. Derived from a
 *  `:text` (content) or `:fills` (className) override that at least one
 *  instance carries; the master child's own value is the default so clean
 *  usages render unchanged. */
export interface ComponentProp {
  /** Prop name (camel-ish, derived from the master child's layer name). */
  name: string
  /** Default value = the master child's text (text) or className (className). */
  defaultValue: string
  /** Phase 3 §8 v3 — text content vs className. */
  kind: ComponentPropKind
}

/**
 * Phase 3 §8 — a reusable component definition extracted from a COMPONENT
 * master. `children` is the master's subtree IR; the adapter wraps it in a
 * `<div className={className}>` whose class string is supplied per usage.
 */
export interface ComponentDef {
  backendClient?: IRBackendClientConfig
  /** Master COMPONENT node id (the registry key). */
  componentId: string
  /** PascalCase React component name. */
  name: string
  /** The master's child subtrees (the shared body). Empty for a COMPONENT_SET
   *  (Phase 3 §8 v4) — its subtrees live per-variant in `variants`. */
  children: IRNode[]
  /** Phase 3 §8 v2 — text prop slots (union of `:text` overrides across all
   *  instances). The adapter emits one optional prop per entry, defaulting to
   *  the master child's text. Empty when no instance overrides text. */
  props: ComponentProp[]
  /** Phase 3 §8 v4 — when set, this component is a COMPONENT_SET: it takes one
   *  string-union prop per variant axis and switches between `variants`
   *  subtrees. `children` / `props` are then empty. */
  variantAxes?: VariantAxis[]
  /** Phase 3 §8 v4 — one entry per variant (a COMPONENT child of the SET). */
  variants?: VariantCase[]
  /** Binary assets referenced by this component body. */
  assets?: IRAsset[]
  /** Document-state names read by this component body. */
  docStateReads?: string[]
  /** Document-state names written by this component body. */
  docStateWrites?: string[]
  /** Component-local validated fields. */
  validatedFields?: IRFieldValidation[]
  /** At least one reachable body node participates in prototype runtime
   * identity. The generated component requires `__opPrototypeScope`. */
  prototypeBody?: true
}

/** Phase 3 §8 v4 — one variant axis of a COMPONENT_SET (e.g. `Size`). */
export interface VariantAxis {
  /** Sanitized prop name (camel-ish, e.g. `size`). */
  name: string
  /** Raw Figma axis name as it appears in variant child names (e.g. `Size`). */
  rawName: string
  /** All values this axis takes across the SET's variants (first-seen order). */
  options: string[]
  /** Default value (the first variant's value for this axis). */
  defaultValue: string
}

/** Phase 3 §8 v4 — a single variant's subtree, keyed by its axis values joined
 *  with `|` in `variantAxes` order (e.g. `Large|Default`). */
export interface VariantCase {
  key: string
  children: IRNode[]
}
