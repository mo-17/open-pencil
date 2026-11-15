import {
  LOWCODE_APPLICATION_PLUGIN_KEY,
  LOWCODE_APPLICATION_PAGE_PLUGIN_KEY,
  LOWCODE_PAGE_VIEWPORT_PLUGIN_KEY
} from '@open-pencil/lowcode'
import type { NodeType } from '@open-pencil/scene-graph'

import { LOWCODE_CONTROL_TYPOGRAPHY_KEY } from '#core/kiwi/fig/node-change/control-typography-plugin-data'
import { LOWCODE_GRID_LAYOUT_KEY } from '#core/kiwi/fig/node-change/grid-layout-plugin-data'

export const LOWCODE_STATE_KEY = 'lowcode/state'

export const LOWCODE_BINDINGS_KEY = 'lowcode/bindings'

export const LOWCODE_EVENTS_KEY = 'lowcode/events'

export const LOWCODE_INTERACTIVE_PROPS_KEY = 'lowcode/interactiveProps'

/** Phase 2 §9: optional per-node render-condition expression string. */
export const LOWCODE_RENDER_CONDITION_KEY = 'lowcode/renderCondition'

/** Phase 2 §2: document-level state declarations, attached to the root node only. */
export const LOWCODE_DOCUMENT_STATE_KEY = 'lowcode/documentState'

/** Phase 0 NodeType extensions that are NOT in the vendored Figma schema —
 *  kiwi serializes them as 'RECTANGLE' via `mapToFigmaType`'s default arm,
 *  so without this side-channel they all become rectangles after a save. */
export const LOWCODE_NODE_TYPE_KEY = 'lowcode/nodeType'

/** Phase 2 §6: `layoutMode: 'FREE'` is also outside the vendored Figma
 *  enum (`stackMode` carries HORIZONTAL/VERTICAL/undefined only — see
 *  `serialize.ts:285 serializeLayoutProps`). Presence of this flag (value
 *  must be boolean `true`) overrides the kiwi-restored `layoutMode` from
 *  whatever stack mode the schema gave back (typically NONE) to FREE. */
export const LOWCODE_FREE_LAYOUT_KEY = 'lowcode/freeLayout'

/** Phase 3 §2: Supabase connection settings carried on the root node only.
 *  Value is the JSON-encoded SupabaseConfig object ({ url, anonKey, schema? }).
 *  Absent ≡ no Supabase wiring → compiler skips the `_lowcode_supabase.ts`
 *  emit and `$currentUser` auto-registration. */
export const LOWCODE_SUPABASE_CONFIG_KEY = 'lowcode/supabaseConfig'

/** Phase 5 §3: static SEO metadata for compiler HTML output. Root node carries
 *  document defaults; page CANVAS nodes may carry single-page overrides. */
export const LOWCODE_SEO_METADATA_KEY = 'lowcode/seoMetadata'

/** Phase 5 §10: document-level analytics provider config. Root node only.
 *  Value is the JSON-encoded AnalyticsConfig object with public ids only. */
export const LOWCODE_ANALYTICS_CONFIG_KEY = 'lowcode/analyticsConfig'

/** Phase 5 §11: controlled custom head metadata. Root node only; structured
 *  whitelist for <meta>, <link>, and <style>, never raw script/html. */
export const LOWCODE_HEAD_METADATA_KEY = 'lowcode/headMetadata'

/** Phase 5 §11: generated-app custom CSS appended to src/index.css. */
export const LOWCODE_CUSTOM_CSS_KEY = 'lowcode/customCss'

/** Round-trip fix: `LayoutSizing` carries `'FILL'`, but the vendored Figma
 *  `StackSize` enum only has FIXED / RESIZE_TO_FIT(+implicit) — so on save
 *  `serialize.ts` collapses HUG→RESIZE_TO_FIT and **everything else (incl.
 *  FILL) → FIXED**, silently dropping FILL on every reload. Same bypass as
 *  `lowcode/freeLayout`: persist the FILL axes out-of-band. Value is a JSON
 *  object `{ primary?: 'FILL', counter?: 'FILL' }` carrying only the FILL axes;
 *  absent ≡ neither axis is FILL → legacy .fig files stay byte-identical. */
export const LOWCODE_AXIS_SIZING_KEY = 'lowcode/axisSizing'

/** Round-trip fix: `counterAxisAlignContent: 'SPACE_BETWEEN'` (wrap cross-axis
 *  distribution) has no representable field in the vendored schema
 *  (`StackCounterAlign` lacks SPACE_BETWEEN and there is no
 *  `stackCounterAlignContent`), so it was never serialized and every reload
 *  reset it to 'AUTO', shifting WRAP rows. Value is the literal string
 *  `'SPACE_BETWEEN'`; absent ≡ 'AUTO'. */
export const LOWCODE_COUNTER_ALIGN_CONTENT_KEY = 'lowcode/counterAxisAlignContent'

/** Round-trip fix: a GRID child's `gridPosition` (column/row + spans) has no
 *  per-child field in the vendored schema (only container-level grid tracks /
 *  gaps / counts exist), so explicit placements were dropped and children
 *  re-flowed into auto-placement on reopen. Value is the JSON-encoded
 *  GridPosition; absent ≡ auto-placed (`gridPosition: null`). */
export const LOWCODE_GRID_POSITION_KEY = 'lowcode/gridPosition'

/** Phase 3 §7: per-breakpoint layout overrides (responsive design). Value is
 *  the JSON-encoded `ResponsiveOverrides` map (`{ md: { layoutMode, … }, … }`).
 *  Absent ≡ single (base) layout, so .fig files that never touched the
 *  responsive panel stay byte-identical. Structured field like state/bindings
 *  — restored straight onto the SceneNode, no separate codec override. */
export const LOWCODE_RESPONSIVE_OVERRIDES_KEY = 'lowcode/responsiveOverrides'

/** Phase 4 §20: per-interaction-state appearance overrides. Value is the
 *  JSON-encoded `StateOverrides` map (`{ hover: { fills, … }, … }`). Absent ≡
 *  no state styling, so .fig files that never touched the state panel stay
 *  byte-identical. Structured field like responsiveOverrides — restored straight
 *  onto the SceneNode via `...lowcodeRest`, no separate codec override. */
export const LOWCODE_STATE_OVERRIDES_KEY = 'lowcode/stateOverrides'

/** Phase 3 §9 v7: document-level translation catalog, attached to the root node
 *  only. Value is the JSON-encoded `LowcodeTranslations` map (`{ <locale>: {
 *  <sourceMessage>: <translated> } }`). Absent ≡ no authored translations, so
 *  .fig files that never touched the i18n panel stay byte-identical. */
export const LOWCODE_TRANSLATIONS_KEY = 'lowcode/translations'

/** Phase 3 §10 v4: document-level named workflows, attached to the root node
 *  only. Value is the JSON-encoded `WorkflowDef[]` array. Absent ≡ no authored
 *  workflows, so .fig files that never defined a workflow stay byte-identical. */
export const LOWCODE_WORKFLOWS_KEY = 'lowcode/workflows'

/** Document-level authenticated server workflows. Kept under a distinct key
 * so client WorkflowDef documents remain backward-compatible. */
export const LOWCODE_SERVER_WORKFLOWS_KEY = 'lowcode/serverWorkflows'

/** Phase 3 §8 v11: per-INSTANCE override table. Descendant overrides use a
 *  stable child-index path (`<path>:<prop>` → snapshot value), since instance
 *  child ids are reassigned on load. Strict Motion owner/interaction overrides
 *  use the empty path (`:motion`, `:motionScene`, `:motionDrivers`, `:prototype`,
 *  `:transitionKey`, `:generatedEffect`); other unscoped root markers are deliberately
 *  not generalized.
 *  Restored via `reapplyInstanceOverrides` after `populateInstances`. */
export const LOWCODE_OVERRIDES_KEY = 'lowcode/overrides'

/** Phase 4 §14: cross-file/team-library metadata for cached COMPONENT masters.
 *  Value is `{ key, libraryId, version, readonly }`, mirroring the explicit
 *  SceneNode fields while keeping the cached master a normal local component. */
export const LOWCODE_LIBRARY_COMPONENT_KEY = 'lowcode/libraryComponent'

/** Phase 4 §14: root-level list of imported library sources and cached component
 *  key/version pairs. Value is a JSON-encoded `LibraryRef[]`. */
export const LOWCODE_LIBRARIES_KEY = 'lowcode/libraries'

/** Marks the hidden CANVAS that stores imported library component masters. */
export const LOWCODE_LIBRARY_CACHE_KEY = 'lowcode/libraryCache'

export const LOWCODE_LIBRARY_PLUGIN_KEYS: ReadonlySet<string> = new Set([
  LOWCODE_LIBRARY_COMPONENT_KEY,
  LOWCODE_LIBRARIES_KEY,
  LOWCODE_LIBRARY_CACHE_KEY
])

/** Phase 4 §16.1: page-level (CANVAS) route pattern, e.g. `/product/:id`. A
 *  non-empty string on a page node; absent → slug-derived route. */
export const LOWCODE_ROUTE_PATTERN_KEY = 'lowcode/routePattern'

export const LOWCODE_PAGE_VIEWPORT_KEY = LOWCODE_PAGE_VIEWPORT_PLUGIN_KEY

/** Phase 4 §16.3: page-level (CANVAS) auth-guard flag. `true` on a page node
 *  emits a redirect-if-unauthenticated guard; absent ≡ public page. */
export const LOWCODE_REQUIRES_AUTH_KEY = 'lowcode/requiresAuth'

/** Phase 4 §16.3: document-level (root) login route the auth guard redirects to
 *  (e.g. `/login`). Absent ≡ the `/login` default. */
export const LOWCODE_AUTH_REDIRECT_KEY = 'lowcode/authRedirect'

/** Declarative MotionSpec v1/v2/v3 for a single node. The value is strictly
 * validated on both import and export; malformed or future-version entries
 * stay in ordinary pluginData so a newer OpenPencil can recover them. */
export const LOWCODE_MOTION_KEY = 'lowcode/motion'

/** Bounded page/frame choreography referencing node-local Motion tracks. */
export const LOWCODE_MOTION_SCENE_KEY = 'lowcode/motionScene'

/** Bounded page/frame continuous-input mappings referencing node-local tracks. */
export const LOWCODE_MOTION_DRIVERS_KEY = 'lowcode/motionDrivers'

/** Bounded OpenPencil prototype connections, separate from native Figma interaction metadata. */
export const LOWCODE_PROTOTYPE_KEY = 'lowcode/prototype'

/** Explicit stable OpenPencil Smart Match identity. */
export const LOWCODE_TRANSITION_KEY = 'lowcode/transitionKey'

/** Strict allowlisted generated visual layer; no shader/program source is accepted. */
export const LOWCODE_GENERATED_EFFECT_KEY = 'lowcode/generatedEffect'

export const PRESERVED_INVALID_MOTION_CONTRACT_KEYS: ReadonlySet<string> = new Set([
  LOWCODE_MOTION_KEY,
  LOWCODE_MOTION_SCENE_KEY,
  LOWCODE_MOTION_DRIVERS_KEY,
  LOWCODE_PROTOTYPE_KEY,
  LOWCODE_TRANSITION_KEY,
  LOWCODE_GENERATED_EFFECT_KEY
])

/** Private archival key for a conflicting active shared Motion payload. The
 *  original bytes stay recoverable without remaining executable by the Figma
 *  adapter at `openpencil/motion-v1`. */
export const LOWCODE_MOTION_SHARED_CONFLICT_KEY = 'lowcode/motionSharedConflict'

export const LOWCODE_NODE_TYPES: ReadonlySet<NodeType> = new Set<NodeType>([
  'BUTTON',
  'INPUT',
  'CHECKBOX',
  'FORM',
  'LIST',
  'SELECT',
  // Phase 2 §8
  'RADIO',
  'TEXTAREA',
  'DATEPICKER',
  'SWITCH'
])

/** Set of pluginData keys this module owns. Step 2's read side uses it to
 *  decide which entries to absorb into structured SceneNode fields. */
export const LOWCODE_PLUGIN_KEYS: ReadonlySet<string> = new Set([
  LOWCODE_STATE_KEY,
  LOWCODE_BINDINGS_KEY,
  LOWCODE_EVENTS_KEY,
  LOWCODE_INTERACTIVE_PROPS_KEY,
  LOWCODE_RENDER_CONDITION_KEY,
  LOWCODE_DOCUMENT_STATE_KEY,
  LOWCODE_NODE_TYPE_KEY,
  LOWCODE_FREE_LAYOUT_KEY,
  LOWCODE_GRID_LAYOUT_KEY,
  LOWCODE_CONTROL_TYPOGRAPHY_KEY,
  LOWCODE_SUPABASE_CONFIG_KEY,
  LOWCODE_SEO_METADATA_KEY,
  LOWCODE_ANALYTICS_CONFIG_KEY,
  LOWCODE_HEAD_METADATA_KEY,
  LOWCODE_CUSTOM_CSS_KEY,
  LOWCODE_AXIS_SIZING_KEY,
  LOWCODE_COUNTER_ALIGN_CONTENT_KEY,
  LOWCODE_GRID_POSITION_KEY,
  LOWCODE_RESPONSIVE_OVERRIDES_KEY,
  LOWCODE_STATE_OVERRIDES_KEY,
  LOWCODE_TRANSLATIONS_KEY,
  LOWCODE_WORKFLOWS_KEY,
  LOWCODE_SERVER_WORKFLOWS_KEY,
  LOWCODE_OVERRIDES_KEY,
  LOWCODE_LIBRARY_COMPONENT_KEY,
  LOWCODE_LIBRARIES_KEY,
  LOWCODE_LIBRARY_CACHE_KEY,
  LOWCODE_ROUTE_PATTERN_KEY,
  LOWCODE_PAGE_VIEWPORT_KEY,
  LOWCODE_APPLICATION_PLUGIN_KEY,
  LOWCODE_APPLICATION_PAGE_PLUGIN_KEY,
  LOWCODE_REQUIRES_AUTH_KEY,
  LOWCODE_AUTH_REDIRECT_KEY,
  LOWCODE_MOTION_KEY,
  LOWCODE_MOTION_SCENE_KEY,
  LOWCODE_MOTION_DRIVERS_KEY,
  LOWCODE_PROTOTYPE_KEY,
  LOWCODE_TRANSITION_KEY,
  LOWCODE_GENERATED_EFFECT_KEY
])
