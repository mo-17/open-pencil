/**
 * Framework-neutral IR. Modules under `ir/` MUST NOT import from
 * `adapters/**`; the data flow is one-way (SceneGraph → IR → adapter).
 */
import type { ExprAst, InputControlConfig } from '@open-pencil/lowcode'

import type { IRComponentRef } from './component'
import type { IRMotionDriverSpec } from './drivers'
import type { IREventName, IREventHandler } from './events'
import type {
  IRControlledInput,
  IRFieldValidation,
  IRFormResetField,
  IRFormValidationSummary
} from './forms'
import type { IRGeneratedEffect } from './generated-effect'
import type { IRLayout, IRResponsiveLayout } from './layout'
import type { IRList } from './list'
import type { IRMotion, IRMotionScene } from './motion'
import type { IRPrototypeDecoration } from './prototype'
export { type IRList, type IRListOrder, type IRListQuery } from './list'

export {
  type IREventName,
  type IREventHandler,
  type ValueUpdateMode,
  type IRSetStateHandler,
  type IRNavigateHandler,
  type IRBackHandler,
  type IRNavigateParam,
  type IRSetVariableHandler,
  type IRAPICallHandler,
  type IRInvokeServerWorkflowHandler,
  type IRSupabaseFilter,
  type IRSupabaseQueryHandler,
  type IRSupabasePayloadEntry,
  type IRSupabaseMutationHandler,
  type IRSupabaseAuthHandler,
  type IRConditionalHandler,
  type IRDelayHandler,
  type IRStopHandler,
  type IRPlayMotionHandler,
  type IRStopMotionHandler,
  type IRToggleMotionHandler,
  type IRAwaitMotionHandler,
  type IRToastHandler,
  type IRConfirmHandler,
  type IRClipboardHandler,
  type IRTrackEventHandler,
  type IRTrackEventProperty,
  type IRStripeCheckoutHandler,
  type IRStripeCustomerPortalHandler
} from './events'

export {
  type IRComponentRef,
  type ComponentPropKind,
  type ComponentRefProp,
  type ComponentProp,
  type ComponentDef,
  type VariantAxis,
  type VariantCase
} from './component'

export {
  type IRStateDecl,
  type IRDocStateDecl,
  type IRTree,
  type IRTranslations,
  type IRAnalyticsProvider,
  type IRAnalyticsConsentRegionPreset,
  type IRAnalyticsConfig,
  type IRAnalyticsConsentCopy,
  type IRSupabaseConfig,
  type IRWarning
} from './tree'

export {
  type IRControlledInput,
  type IRFormResetField,
  FORM_RESET_FIELD_ATTRIBUTE,
  type IRFieldValidation,
  type IRValidationRules,
  type IRValidationMessages,
  type IRValidationCustom,
  type IRValidationAsync,
  type IRFormValidationSummary
} from './forms'

export {
  type IRServerValueSource,
  type IRServerHeader,
  type IRServerSupabaseFilter,
  type IRServerPayloadEntry,
  type IRServerHttpRequestAction,
  type IRServerSupabaseQueryAction,
  type IRServerSupabaseMutationAction,
  type IRServerConditionAction,
  type IRServerReturnAction,
  type IRServerCallWorkflowAction,
  type IRServerAction,
  type IRServerWorkflow
} from './server-actions'

export type {
  IRBackendAuthHandler,
  IRBackendCommandHandler,
  IRBackendCommandRecoveryHandler,
  IRBackendRequestHandler,
  IRBackendClientConfig,
  IRBackendResourceQuery
} from './backend-types'

export type {
  IRMotionDriver,
  IRMotionDriverAxis,
  IRMotionDriverSource,
  IRMotionDriverSpec
} from './drivers'

export type { IRGeneratedEffect } from './generated-effect'

export type { IRLayout, IRPageViewport, IRResponsiveLayout } from './layout'

export type {
  IRMotion,
  IRMotionDirection,
  IRMotionEasing,
  IRMotionExit,
  IRMotionFill,
  IRMotionKeyframe,
  IRMotionRenderTarget,
  IRMotionScene,
  IRMotionSceneCue,
  IRMotionSceneSequence,
  IRMotionSceneTrigger,
  IRMotionTiming,
  IRMotionTrack,
  IRMotionTrigger,
  IRReducedMotion
} from './motion'

export type {
  IRPrototypeAction,
  IRPrototypeConnection,
  IRPrototypeDecoration,
  IRPrototypeNode,
  IRPrototypeTarget,
  IRPrototypeTransition,
  IRPrototypeTransitionDirection,
  IRPrototypeTrigger
} from './prototype'

export type IRNode = IRElement | IRText | IRExpression | IRConditional | IRList | IRComponentRef

export interface IRElement extends IRPrototypeDecoration {
  kind: 'element'
  /** Measured, framework-neutral layout; native adapters need no CSS prefix parsing. */
  layout?: IRLayout
  responsiveLayout?: IRResponsiveLayout[]
  /** SceneNode id this IR node was derived from. Adapters may emit this as a
   *  `data-node-id` attribute later for canvas↔preview highlighting. */
  sourceId: string
  /** Validated, framework-neutral motion behavior for this element. */
  motion?: IRMotion
  /** Validated choreography owned by this FRAME boundary. */
  motionScene?: IRMotionScene
  /** Validated owner-scoped continuous input mappings. */
  motionDrivers?: IRMotionDriverSpec
  /** Emit a stable marker because a reachable driver references this node. */
  motionDriverMarker?: true
  /** Strict allowlisted generated visual layer, sampled by adapter-owned runtimes. */
  generatedEffect?: IRGeneratedEffect
  /** Lowercase HTML tag for the adapter to emit (e.g. 'div', 'input'). */
  tag: string
  /** Space-separated Tailwind class string. Empty string when no classes.
   *  Stays populated even when `classNameProp` is set — it is the prop's
   *  default and the value Tailwind safelisting walks. */
  className: string
  /** Phase 3 §8 v3 — when set, this element is a component-body child whose
   *  className comes from a prop (`className={<classNameProp>}`) so a fill
   *  override on an instance can re-style it. The static `className` above is
   *  the default. Only set inside a component body. */
  classNameProp?: string
  /** Phase 5 §5 follow-up — when set, this component-body child receives
   *  token-bound inline style declarations from a usage-site prop. The static
   *  `attrs.style` remains the fallback/default. */
  styleProp?: string
  /** Phase 3 §8 v5 — inside a COMPONENT_SET variant subtree, a single
   *  className prop spans multiple variant subtrees with different static
   *  defaults, so the adapter emits `className={<classNameProp> ?? "<className>"}`
   *  (the static `className` is this variant's own fallback). Set only
   *  alongside `classNameProp` in a variant body. */
  classNamePropFallback?: true
  /** Emit `style={<styleProp> ?? <attrs.style>}` when the component prop spans
   *  variant subtrees or when the master child has its own static token style. */
  stylePropFallback?: true
  /** Static JSX attributes. Adapters quote/escape per their syntax. */
  attrs: Record<string, IRAttrValue>
  children: IRNode[]
  /** Event handlers. Phase 0 only emits `onClick` (BUTTON) and `onSubmit` (FORM). */
  events?: Partial<Record<IREventName, IREventHandler[]>>
  /** Phase 3 §3.x: controlled-input two-way wiring for INPUT nodes that bind
   *  `bindings.value` to a string-typed docState or page-state. Adapter emits
   *  `value={<read>}` plus a synthesized `onChange` writer; uncontrolled
   *  `defaultValue` and any user-defined `onChange` are dropped (the latter
   *  is composed after the synthesized writer in the same handler (§28). */
  controlled?: IRControlledInput
  /** Phase 4 §18 — file-upload wiring for an INPUT carrying
   *  `interactiveProps.upload`. The adapter emits `<input type="file">` + an
   *  onChange that uploads to Supabase Storage and writes either the private
   *  object path or a public-read URL into a doc-state. Mutually exclusive with `controlled` (a file input is
   *  uncontrolled); collect skips controlled wiring when this is set. */
  upload?: IRUpload
  /** Phase 3 §15 Phase B — semantic hint identifying an interactive form
   *  control whose plain-HTML emit a UI-kit adapter may replace with a
   *  composed component (shadcn `<Select>`, `<Checkbox>`, `<Switch>`,
   *  `<RadioGroup>`). Set on the control's root element by collect; the plain
   *  React adapter ignores it (→ byte-identical output), the kit's
   *  `emitControl` hook consumes it. `radio-group` / `checkbox-group` mark the
   *  wrapper `<div>` whose `<input type=radio>` / `<input type=checkbox>` leaves
   *  carry the `controlled` descriptor. Phase 4 §15 Phase C: the array
   *  multi-select checkbox-group is `checkbox-group` (shadcn has no native group
   *  component, so the adapter emits N `<Checkbox>` rows + manual array toggle).
   *  Phase 4 §17.4 adds dynamic data-bound option lists via `optionsSource`. */
  controlKind?: 'select' | 'checkbox' | 'switch' | 'radio-group' | 'checkbox-group'
  /** Dynamic option values may be empty; UI kits must retain native SELECT semantics. */
  selectOptionsSource?: true
  /** Opt-in web combobox features; plain SELECT output remains native by default. */
  selectFeatures?: { showSearch: boolean; virtual: boolean }
  /** Validated local suggestions for a free-text INPUT; the field value stays scalar. */
  inputSuggestions?: string[]
  /** Authored number steppers or password reveal controls; never a different value binding. */
  inputControl?: InputControlConfig
  /** Authored array data, kept outside the scalar expression language. */
  selectDefaultValues?: string[]
  /** Compiler-owned guard on a synthetic option; never hides authored business options. */
  selectEmptyOptionGuard?: {
    arrayName: string
    itemName: string
    indexName: string
    value: ExprAst
  }
  /** Phase 4 §15.1 — semantic hint identifying a card-like container FRAME whose
   *  plain `<div>` emit a UI-kit adapter may replace with a `<Card>` wrapper.
   *  Set on the element by collect via a heuristic (FRAME + visible background
   *  fill + rounded corners). Unlike `controlKind`, a card WRAPS its children
   *  (they emit normally inside `<Card>`); the plain React adapter ignores this
   *  hint (→ byte-identical output). */
  containerKind?: 'card'
  /** Phase 4 §22 — semantic hint for shadcn display primitives. Set from
   *  `interactiveProps.uiKit.primitive`; plain emit ignores it, while a UI-kit
   *  adapter may map it to Badge/Alert/Separator/Skeleton/Progress/Avatar and
   *  the v2 composed Tabs/Accordion primitives. */
  displayKind?:
    | 'badge'
    | 'alert'
    | 'separator'
    | 'skeleton'
    | 'progress'
    | 'avatar'
    | 'tabs'
    | 'accordion'
  /** Phase 4 §22 — optional primitive-specific props for displayKind. */
  display?: IRDisplayPrimitive
  /** Phase 4 §21 — overlay container metadata lifted from
   *  `interactiveProps.overlay`. The element itself is the overlay panel; the
   *  React adapter wraps it in a fixed-position conditional shell with an
   *  optional backdrop close handler. */
  overlay?: IROverlay
  /** Phase 4 §25 — external link metadata lifted from `interactiveProps.link`
   *  or direct `interactiveProps.href/target`. The adapter emits this element
   *  as an `<a>` with href/target/rel, separate from internal navigate actions. */
  link?: IRLink
  /** Phase 4 §23 — named lucide-react icon lifted from
   *  `interactiveProps.icon`. The React adapter emits the named lucide
   *  component and imports it from `lucide-react`; existing vector SVG icon
   *  folding remains the fallback for path-based icon artwork. */
  icon?: IRLucideIcon
  /** Phase 4 §19 — client-side validation for a controlled form field carrying
   *  `interactiveProps.validation`. The adapter emits `aria-invalid` + an
   *  `onBlur` that validates the field, and wraps the input with a per-field
   *  error `<p>`. Set only on a controlled field (the value is read fresh from
   *  the field's doc-state at validate time); a validation config on an
   *  uncontrolled input is skipped with a warning. */
  validation?: IRFieldValidation
  /** A module-owning form uses this fixed DOM marker for mounted-field validation. */
  validationScopeMarker?: true
  /** Phase 4 §19 — set on a `<form>` element with ≥1 validated descendant
   *  field. The adapter wraps the form's `onSubmit` so it `preventDefault()`s,
   *  validates every listed field key, and aborts (skipping the user's submit
   *  actions) when any field is invalid. The keys are the descendant fields'
   *  SceneNode ids. */
  formValidationKeys?: string[]
  /** Writable, mounted descendant fields restored by this FORM's reset. */
  formResetFields?: IRFormResetField[]
  /** Module panels/portals validate only fields mounted in this actual DOM form. */
  formValidationMountedOnly?: true
  /** Phase 4 §19 follow-up — opt-in FORM-level summary for the field errors
   *  listed in `formValidationKeys`. Disabled by default for byte stability. */
  formValidationSummary?: IRFormValidationSummary
  /** Phase 4 §24.1 — set when a node carries `interactiveProps.image`. The node
   *  emits a void `<img>` (its `tag` is already `'img'`) with this src + alt;
   *  the `object-fit` / `aspect-[…]` utilities ride `className`. The `src` is a
   *  literal URL (`srcLiteral`) or an expression (`srcExpr`, e.g. a doc-state
   *  binding to a §18 upload result). */
  image?: IRImage
  /** Trusted declarative module lowered from `interactiveProps.module`.
   * Framework adapters dispatch this validated payload by pluginId/moduleType;
   * raw document module JSON never reaches source emission. */
  module?: IRModule
  /** Raw inner HTML to emit verbatim via `dangerouslySetInnerHTML` instead of
   *  `children`. Set for vector-shape nodes (VECTOR / BOOLEAN_OPERATION / STAR /
   *  POLYGON / LINE) whose appearance IS the path geometry: the wrapper keeps
   *  its layout/size classes and this holds the inline `<svg>` rendered from the
   *  node's geometry. Mutually exclusive with `children` (emit ignores children
   *  when set). */
  rawHtml?: string
}

/** Phase 4 §24.1: a node rendered as an `<img>` (from `interactiveProps.image`).
 *  Exactly one of `srcExpr` / `srcLiteral` is set; `alt` defaults to '' (a valid
 *  decorative-image value). object-fit + aspect-ratio ride the element's
 *  `className`; loading is optional and omitted by default to preserve existing
 *  output. */
export interface IRImage {
  /** A literal image URL. */
  srcLiteral?: string
  /** A src expression (e.g. a doc-state binding to a §18 upload result). */
  srcExpr?: ExprAst
  alt: string
  loading?: 'lazy' | 'eager'
  /** Phase 4 §24 follow-up: optional responsive `<source>` descriptors emitted
   *  inside a `<picture>` wrapper before the fallback `<img>`. */
  sources?: IRImageSource[]
}

export interface IRImageSource {
  /** A literal `srcSet` value for a `<source>`. */
  srcLiteral?: string
  /** A bound `srcSet` expression. */
  srcExpr?: ExprAst
  media?: string
  type?: string
  sizes?: string
}

/** Reviewed Pagination reads retain presence on invalid bindings; only an explicitly
 * writable number state receives page changes. No projection writes state. */
export interface IRPaginationBindings {
  currentPage?: ExprAst
  total?: ExprAst
  pageSize?: ExprAst
  write?: IRControlledInput['write']
}

/** Stepper currentIndex is workflow display state, never a FORM submission field. */
export interface IRStepperBindings {
  currentIndex: ExprAst
  write?: IRControlledInput['write']
}

/** Framework-neutral trusted-module invocation. The payload is produced by a
 * registered lowerer and therefore contains only the module's bounded data. */
export interface IRModuleValueField {
  key: 'value' | 'endValue'
  type: 'string' | 'number' | 'array'
  read: ExprAst
  write?: IRControlledInput['write']
  defaultValue?: unknown
  /** The owning compiled FORM restores this business state on accepted reset. */
  formResetManaged?: true
  name?: string
  validation?: IRFieldValidation
  validationScopeMarker?: true
}

export interface IRModule {
  pluginId: string
  moduleType: string
  configVersion: number
  payload: Record<string, unknown>
  /** Compiler-owned mapping to existing direct children; presence disables legacy child fallback. */
  contentSlots?: { name: string; sourceId: string | null; childIndex?: number }[]
  /** Reviewed VR-only read binding. Present invalid bindings lower to undefined,
   * so a selected listing never silently loads an authored fallback panorama. */
  panoramaUrlExpr?: ExprAst
  /** Presence keeps failed video bindings distinct from static authored media. */
  videoSrcExpr?: ExprAst
  videoPosterExpr?: ExprAst
  /** Reviewed Upload-only boolean read; invalid authored bindings lower to true. */
  uploadDisabledExpr?: ExprAst
  /** Reviewed read-only data sources; presence preserves failed/empty bound values. */
  dataGridRowsExpr?: ExprAst
  chartDataExpr?: ExprAst
  pagination?: IRPaginationBindings
  stepper?: IRStepperBindings
  valueFields?: IRModuleValueField[]
}

/** Phase 4 §24 v2: binary asset emitted by the compiler project. */
export interface IRAsset {
  path: string
  bytes: Uint8Array
}

/** Phase 4 §21: a FRAME rendered as a user-authored overlay. `openRef` is a
 *  boolean doc-state name; the page hoists it via `useDocState`. When
 *  `closeOnBackdrop` is true, the backdrop writes `false` to the same doc-state
 *  through `setDocState`. */
export interface IROverlay {
  kind: 'modal' | 'drawer' | 'popover' | 'tooltip'
  openRef: string
  closeOnBackdrop: boolean
}

/** Phase 4 §25: external link attrs. Exactly one of `hrefLiteral` /
 *  `hrefExpr` is set. */
export interface IRLink {
  hrefLiteral?: string
  hrefExpr?: ExprAst
  target: '_self' | '_blank' | '_parent' | '_top'
}

/** Phase 4 §23: named lucide-react icon metadata. `name` is the React export
 *  name (PascalCase, e.g. `CameraOff`) after collect validates and normalizes
 *  the authored value against the bundled lucide icon set. */
export interface IRLucideIcon {
  name: string
  size?: number
  color?: string
  strokeWidth?: number
  ariaLabel?: string
}

export interface IRDisplayPrimitive {
  variant?: string
  value?: number
  src?: string
  alt?: string
  fallback?: string
  defaultValue?: string
  /** Phase 4 §22 stateful primitives — optional controlled value wiring for
   *  Tabs / Accordion. Tabs and single Accordion bind a string state; multiple
   *  Accordion binds an array state. */
  valueBinding?: IRControlledInput
  type?: string
  collapsible?: boolean
  items?: IRDisplayItem[]
}

export interface IRDisplayItem {
  value: string
  label: string
  content: string
}

export interface IRText {
  kind: 'text'
  /** Literal text content. Adapters apply framework-specific escaping. When
   *  `values` is set (§9 v4 interpolation) this is the ICU message form, e.g.
   *  `Welcome, {name}!`, with `value` doubling as the `defaultMessage`. */
  value: string
  /** Phase 3 §9 — when i18n is enabled, the stable message id this string was
   *  externalized under. The adapter emits `<FormattedMessage id defaultMessage/>`
   *  (with `value` as the default) instead of the literal, and `value` is added
   *  to the locale catalog under this id. Unset when i18n is off. */
  messageId?: string
  /** Phase 3 §9 v4 — interpolation arguments for an ICU message. When the
   *  source text contained `${expr}` placeholders, each is lowered to a named
   *  ICU argument (`{name}` in `value`) plus the expression that fills it. The
   *  adapter emits `<FormattedMessage … values={{ name: <expr> }} />`. Unset for
   *  plain (non-interpolated) messages and when i18n is off. */
  values?: IRMessageValue[]
}

/** Phase 3 §9 v4 — one ICU interpolation argument: the placeholder `name` used
 *  in the message (`{name}`) and the `ast` whose emitted expression fills it at
 *  runtime. */
export interface IRMessageValue {
  name: string
  ast: ExprAst
}

/** A dynamic text node — the adapter emits this as `{<expr>}` rather than a
 *  string literal. Used when a TEXT node's `text` is bound to a state ref or
 *  formula expression. */
export interface IRExpression {
  kind: 'expression'
  /** Pre-parsed AST so the adapter does not re-parse. */
  ast: ExprAst
  /** Identifier names this expression depends on (state variables). */
  references: string[]
  /** Phase 3 §8 v5 — per-variant default literal for a COMPONENT_SET text
   *  prop. When set, the adapter emits `{<expr> ?? "<fallback>"}` so an
   *  un-passed prop falls back to *this* variant subtree's own text (a single
   *  prop spans multiple variant subtrees that may each have a different
   *  default). Unset for normal bindings / plain-component props. */
  fallback?: string
}

/** Phase 3 §9 v3 — an i18n-externalized attribute value (e.g. an INPUT's
 *  `placeholder`). `<FormattedMessage>` is a JSX element and can't sit in an
 *  attribute, so the adapter emits `attr={intl.formatMessage({ id, defaultMessage })}`
 *  and the enclosing function gets a `const intl = useIntl()` hook. `messageId`
 *  is the same content-hash as visible text (`IRText.messageId`) so an identical
 *  string shares one catalog entry. Only produced when i18n is enabled. */
export interface IRIntlAttr {
  kind: 'intlMessage'
  messageId: string
  defaultMessage: string
}

/** A JSX attribute backed by a lowcode expression, e.g. `<option value={item.id}>`.
 *  Used for Phase 4 §17 dynamic control options. */
export interface IRExprAttr {
  kind: 'exprAttr'
  ast: ExprAst
}

/** A JSX style object with string literal values, emitted as
 *  `style={{ backgroundColor: "var(...)" }}`. Kept in IR (rather than raw JSX)
 *  so adapters still own escaping/formatting. */
export interface IRStyleAttr {
  kind: 'styleAttr'
  declarations: Record<string, string>
}

export type IRAttrValue = string | number | boolean | IRIntlAttr | IRExprAttr | IRStyleAttr

/** Phase 2 §9: conditional render wrapper. Adapter emits
 *  `{(<expr>) && (<consequent>)}`. Only present when the source node's
 *  `renderCondition` parses cleanly AND every referenced identifier is in
 *  scope; failures degrade to the bare `consequent` with a warning. */
export interface IRConditional {
  kind: 'conditional'
  ast: ExprAst
  references: string[]
  consequent: IRNode
}

/** Phase 4 §18: a file-upload INPUT (Supabase Storage). The adapter emits
 *  `<input type="file">` whose onChange uploads the chosen file to
 *  `storage.from(bucket).upload(path, file, { upsert: true })`. `resultAccess`
 *  is copied from the authoritative Backend application bucket declaration so
 *  adapters can keep private object paths private instead of manufacturing a
 *  public URL. `pathAst`, when set, evaluates to a folder prefix the file name
 *  is appended to (e.g. `$currentUser.id` → `<id>/<filename>`); otherwise the
 *  bare file name is used. */
export interface IRUpload {
  bucket: string
  resultTarget: string
  resultAccess?: 'private' | 'public-read'
  pathAst?: ExprAst
  accept?: string
}
