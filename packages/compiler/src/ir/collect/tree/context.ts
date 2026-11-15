import type { IRBackendResourceQuery } from '#compiler/ir/backend-types'
import { type CompilerStyleOptions } from '#compiler/ir/style'
import type {
  IRAsset,
  IRDocStateDecl,
  IRFieldValidation,
  IRListQuery,
  IRStateDecl,
  IRServerWorkflow,
  IRWarning
} from '#compiler/ir/types'

import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import { type SceneGraph, type SceneNode, type WorkflowDef } from '@open-pencil/scene-graph'

import { type ComponentRegistry, type ComponentSlot } from '../components'
import { type MotionLoweringCache } from '../motion'
import { type PrototypeCollectContext } from '../prototype'

export interface WalkCtx {
  backendApplication?: BackendApplicationSpecV1
  backendQueries?: IRBackendResourceQuery[]
  graph: SceneGraph
  states: Map<string, IRStateDecl>
  applicationPageStates?: Map<string, IRStateDecl>
  applicationShellNodeIds?: ReadonlySet<string>
  /** Phase 2 §2: document-level state decls keyed by name (the same map for
   *  every page in a compile). */
  docStates: Map<string, IRDocStateDecl>
  /** Phase 2 §2: doc-state names read via `kind: 'docState'` bindings. */
  docStateReads: Set<string>
  /** Phase 2 §2: doc-state names written via setVariable handlers. */
  docStateWrites: Set<string>
  warnings: IRWarning[]
  /** Phase 2 §9: identifiers in scope at the current traversal point, in
   *  addition to declared states. Pushed when descending into a LIST template
   *  (`itemName` / `indexName`), popped when leaving. Used by expression
   *  validation in bindings + renderCondition. */
  inScope: Set<string>
  /** True while walking descendants of a FORM. Kept on the traversal context
   *  so sibling subtrees outside the form retain normal button semantics. */
  inForm: boolean
  /** Phase 3 §8: master-id → component metadata registry. A registered
   *  COMPONENT master, and every clean / text-only INSTANCE of one, emit an
   *  IRComponentRef instead of being inlined. Empty map ≡ no component
   *  extraction. */
  components: ComponentRegistry
  /** Phase 3 §10 v4: document-level named workflows keyed by id, for inline
   *  `callWorkflow` expansion (the same map for every page / component in a
   *  compile). Empty map ≡ no workflows authored. */
  workflows: ReadonlyMap<string, WorkflowDef>
  /** Strictly validated server workflows available to invoke actions. */
  serverWorkflows: ReadonlyMap<string, IRServerWorkflow>
  /** Explicit Backend bucket names and their declared result visibility. When
   *  present, legacy upload bindings may reference only these buckets. */
  storageBucketAccess?: ReadonlyMap<string, 'private' | 'public-read'>
  /** Phase 3 §8 v2/v3: when collecting a component body, the master-descendant
   *  node id → prop slot map for that component. A TEXT node whose id is a key
   *  emits `{prop}` instead of its literal (text slot); an element whose id is a
   *  key emits `className={prop}` (className slot). Undefined during page
   *  walks. */
  componentPropSlots?: Map<string, ComponentSlot>
  /** Phase 3 §9: externalize visible display strings into i18n messages. When
   *  true, `displayText` tags each literal with a content-hash `messageId` so
   *  the adapter emits `<FormattedMessage>` + a locale catalog. */
  i18n?: boolean
  /** Phase 4 §9 v15: compiler-only CSS emission options, such as gated RTL
   *  logical padding utilities. */
  styleOptions?: CompilerStyleOptions
  /** Phase 3 §8 v5: true while collecting a COMPONENT_SET variant subtree. A
   *  prop here spans multiple variant subtrees with different static defaults,
   *  so a parameterized node emits `{prop ?? ownLiteral}` / `className={prop ??
   *  "ownClasses"}` (per-variant fallback) instead of plain `{prop}`. */
  variantBody?: boolean
  /** Phase 4 §17: accumulator for LIST nodes bound to a Supabase query
   *  datasource — present only during a PAGE walk (the adapter emits the fetch
   *  hooks at the page-component level). Undefined during a component-body walk,
   *  which signals `collectListDirective` to reject a supabase-backed LIST there
   *  (a component has no page-level hook slot). */
  listQueries?: IRListQuery[]
  /** Phase 4 §19: accumulator for controlled form fields carrying validation
   *  rules. Page walks emit this glue in the page module; component walks emit
   *  component-local glue so each component instance owns its error state. */
  validatedFields?: IRFieldValidation[]
  /** Phase 4 §24 v2: binary assets referenced by image fills while walking this
   *  page or component body. */
  assets: Map<string, IRAsset>
  /** Per-compile cache for expensive path/physical-easing lowering. Validation
   *  and diagnostics still run at every node before this cache is consulted. */
  motionCache: MotionLoweringCache
  /** Node ids that need runtime markers because a continuous input owner references them. */
  motionDriverNodeIds: ReadonlySet<string>
  /** Prototype metadata is lowered while SceneGraph target lookup is still
   * available; adapters consume only the resolved IR decoration. */
  prototypeContext: PrototypeCollectContext
}

export function isCheckboxGroup(node: SceneNode): boolean {
  if (node.type !== 'CHECKBOX') return false
  const raw = node.interactiveProps?.options
  if (Array.isArray(raw) && raw.length > 0) return true
  return (
    typeof node.interactiveProps?.optionsSource === 'object' &&
    node.interactiveProps.optionsSource !== null
  )
}
