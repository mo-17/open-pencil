import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import { type SceneGraph } from '@open-pencil/scene-graph'

import type { IRBackendResourceQuery } from '../backend-types'
import { type CompilerStyleOptions } from '../style'
import type {
  IRAsset,
  IRFieldValidation,
  IRListQuery,
  IRNode,
  IRServerWorkflow,
  IRTree,
  IRWarning
} from '../types'
import { backendClientConfig, backendTreeFields } from './backend-client'
import { QUERY_PARAMS_IDENT, ROUTE_PARAMS_IDENT } from './bindings'
import { type ComponentRegistry } from './components'
import { collectMotionDriverNodeIds } from './drivers'
import { type MotionLoweringCache } from './motion'
import { collectMotionScene } from './motion/scene'
import { collectPageViewport } from './page-viewport'
import {
  buildPrototypeCollectIndex,
  collectPrototypeDecoration,
  type PrototypeCollectContext
} from './prototype'
import { collectPageStates, indexStatesById, resolveComputedStates } from './state'
import type { WalkCtx } from './tree/context'
import {
  collectRootRuntime,
  collectDocStates,
  indexDocStatesByName,
  liftWorkflows,
  liftRoutePattern,
  backendStorageBucketAccess,
  liftRequiresAuth,
  collectPageMotionFields
} from './tree/document'
import { shouldEmitChild, nodeToIR } from './tree/walk'
export { collectComponents } from './tree/components'

export function collectTree(
  graph: SceneGraph,
  pageId: string,
  components: ComponentRegistry = new Map(),
  i18n = false,
  styleOptions: CompilerStyleOptions = {},
  motionCache: MotionLoweringCache = new Map(),
  prevalidatedServerWorkflows?: readonly IRServerWorkflow[] | null,
  backendApplication?: BackendApplicationSpecV1,
  applicationShellNodeIds?: ReadonlySet<string>
): IRTree {
  const page = graph.getNode(pageId)
  const warnings: IRWarning[] = []
  const collected = collectPageStates(page)
  let states = collected.states
  const { invalid } = collected
  for (const { id, name, reason } of invalid) {
    warnings.push({
      code: 'state-invalid',
      message: `state ${name} (id=${id}): ${reason}`,
      nodeId: pageId
    })
  }
  const { serverWorkflows, serverWorkflowsById, supabaseConfig, analyticsConfig, translations } =
    collectRootRuntime(graph, warnings, prevalidatedServerWorkflows)
  const docStates = collectDocStates(
    graph,
    warnings,
    Boolean(supabaseConfig ?? backendClientConfig(backendApplication)),
    states
  )
  const docStatesByName = indexDocStatesByName(docStates)
  const docStateReads = new Set<string>()
  const docStateWrites = new Set<string>()
  states = resolveComputedStates(states, warnings, pageId, docStatesByName, docStateReads)
  const stateById = indexStatesById(states)
  // Phase 3 §2: lift root-level supabaseConfig onto the tree so the React
  // adapter can decide to emit `_lowcode_supabase.ts` without re-reading
  // the SceneGraph (which it doesn't have access to from `emit(irs, opts)`).
  // Phase 3 §10 v4: index root-level named workflows by id for inline
  // `callWorkflow` expansion in the bindings pass.
  const workflows = liftWorkflows(graph)
  const motionDriverNodeIds = collectMotionDriverNodeIds(graph)

  if (!page) {
    return {
      pageId,
      pageName: 'Page',
      usesRouteParams: false,
      children: [],
      states,
      docStates,
      docStateReads: [],
      docStateWrites: [],
      serverWorkflows,
      supabaseConfig,
      analyticsConfig,
      translations,
      warnings
    }
  }
  // Phase 4 §16.1: page-level dynamic route pattern (`/product/:id`), validated.
  const routePattern = liftRoutePattern(page, pageId, warnings)

  const listQueries: IRListQuery[] = []
  const backendQueries: IRBackendResourceQuery[] = []
  const validatedFields: IRFieldValidation[] = []
  const assets = new Map<string, IRAsset>()
  const prototypeContext: PrototypeCollectContext = {
    graph,
    pageId,
    warnings,
    index: buildPrototypeCollectIndex(graph),
    components,
    componentBody: false
  }
  const ctx: WalkCtx = {
    graph,
    states: stateById,
    ...(applicationShellNodeIds
      ? { applicationPageStates: stateById, applicationShellNodeIds }
      : {}),
    docStates: docStatesByName,
    docStateReads,
    docStateWrites,
    warnings,
    inScope: new Set(),
    inForm: false,
    components,
    workflows,
    serverWorkflows: serverWorkflowsById,
    storageBucketAccess: backendStorageBucketAccess(backendApplication),
    backendApplication,
    i18n,
    styleOptions,
    listQueries,
    backendQueries,
    validatedFields,
    assets,
    motionCache,
    motionDriverNodeIds,
    prototypeContext
  }
  const children: IRNode[] = []
  for (const child of graph.getChildren(pageId)) {
    if (!shouldEmitChild(child, ctx)) continue
    const ir = nodeToIR(child, ctx)
    if (ir) children.push(ir)
  }

  // Phase 4 §16.1: `$params` rode `docStateReads` during the walk (the single
  // expression chokepoint). Extract it out into a flag so `docStateReads` stays
  // pure doc-states for the emit consumers. `Set.delete` returns whether it was
  // present.
  const usesRouteParams = docStateReads.delete(ROUTE_PARAMS_IDENT)
  // Phase 4 §16.4: `$query` rode the same chokepoint; extract it into its own
  // flag so docStateReads stays pure doc-states for the emit consumers.
  const usesQueryParams = docStateReads.delete(QUERY_PARAMS_IDENT)

  // Phase 4 §16.3: auth guard. Lifted after the walk so it can register a
  // `$currentUser` read into the (now-finalized) docStateReads set.
  const { requiresAuth, authRedirect } = liftRequiresAuth(
    graph,
    page,
    pageId,
    docStatesByName,
    docStateReads,
    warnings
  )
  const pagePrototype = collectPrototypeDecoration(
    page,
    prototypeContext,
    (page.events?.onClick?.length ?? 0) > 0
  )
  const motionScene = collectMotionScene(graph, page, warnings)
  const pageMotionFields = collectPageMotionFields(
    graph,
    page,
    warnings,
    motionCache,
    motionDriverNodeIds
  )
  const pageViewport = collectPageViewport(page, graph, warnings)

  return {
    pageId,
    pageName: page.name || 'Page',
    ...(pageViewport ? { pageViewport } : {}),
    ...backendTreeFields(backendApplication, backendQueries),
    ...pageMotionFields,
    motionScene,
    ...pagePrototype,
    routePattern,
    usesRouteParams,
    usesQueryParams,
    requiresAuth,
    authRedirect,
    children,
    states,
    docStates,
    docStateReads: [...docStateReads],
    docStateWrites: [...docStateWrites],
    serverWorkflows,
    listQueries: listQueries.length > 0 ? listQueries : undefined,
    validatedFields: validatedFields.length > 0 ? validatedFields : undefined,
    supabaseConfig,
    analyticsConfig,
    translations,
    warnings,
    ...(assets.size > 0 ? { assets: [...assets.values()] } : {})
  }
}
