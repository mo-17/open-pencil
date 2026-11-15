import { appendAll } from '@open-pencil/scene-graph/arrays'

import { inferStateExpressionType } from '../state-values'
import { registerDocStateReads, unknownIdentifiers } from './expression-scope'
export {
  ROUTE_PARAMS_IDENT,
  QUERY_PARAMS_IDENT,
  registerDocStateReads,
  unknownIdentifiers
} from './expression-scope'
import {
  type ExprAst,
  lowcodeInputRequiresString,
  hasPrevReference,
  normalizeSupabaseMutationPayloadJSON,
  parseExpression,
  parseTemplate,
  PAYLOAD_ENTRY_KEY_RE,
  PREV_IDENT,
  substitutePrev,
  validateInvokeServerWorkflowAction,
  validateLowcodeBackFallback,
  validateLowcodeNavigationHistory,
  validateLowcodeNavigationTarget
} from '@open-pencil/lowcode'
import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import type {
  ActionDef,
  CallWorkflowAction,
  EventName,
  SceneGraph,
  SceneNode,
  WorkflowDef
} from '@open-pencil/scene-graph'
import { validateMotionSpec } from '@open-pencil/scene-graph/motion'

import type {
  IRBackendCommandHandler,
  IRBackendCommandRecoveryHandler,
  IRBackendRequestHandler
} from '../backend-types'
import type {
  IRAPICallHandler,
  IRAwaitMotionHandler,
  IRClipboardHandler,
  IRConditionalHandler,
  IRConfirmHandler,
  IRControlledInput,
  IRDelayHandler,
  IRDocStateDecl,
  IREventHandler,
  IREventName,
  IRExpression,
  IRInvokeServerWorkflowHandler,
  IRNavigateParam,
  IRPlayMotionHandler,
  IRSetVariableHandler,
  IRStateDecl,
  IRStripeCheckoutHandler,
  IRStripeCustomerPortalHandler,
  IRServerWorkflow,
  IRStopMotionHandler,
  IRToggleMotionHandler,
  IRSupabaseAuthHandler,
  IRSupabaseFilter,
  IRSupabaseMutationHandler,
  IRSupabasePayloadEntry,
  IRSupabaseQueryHandler,
  IRTrackEventHandler,
  IRToastHandler,
  IRWarning,
  ValueUpdateMode
} from '../types'
import { collectBackendClientAction } from './backend-client'
import { substituteHandler } from './substitute'

/** Phase 2 §2: the formal parameter the adapter binds inside a functional
 *  updater (`setX((prev) => ...)`). Collector rewrites `$prev` → this name
 *  in the AST so emit can splice the AST verbatim. */
const PREV_FORMAL = 'prev'

/** Build IR for a node's text binding. Returns null when the node has no
 *  text binding or the binding is unresolvable; the caller falls back to the
 *  static literal. Warnings are pushed for partial failures.
 *
 *  Phase 2 §9: when `bindings.text.kind === 'expr'`, the expression is parsed
 *  and its referenced identifiers are validated against the union of declared
 *  page states, in-scope identifiers (e.g. `item` / `index` inside a LIST
 *  template), and — Phase 2 §4 — Document State names. Unknown identifiers
 *  fall back to a literal text and warn. */
export function resolveTextBinding(
  node: SceneNode,
  states: Map<string, IRStateDecl>,
  warnings: IRWarning[],
  inScope: ReadonlySet<string> = EMPTY_SCOPE,
  docStates: ReadonlyMap<string, IRDocStateDecl> = EMPTY_DOCSTATES,
  docStateReads?: Set<string>
): IRExpression | null {
  const binding = node.bindings?.text
  if (!binding) return null
  if (binding.kind === 'literal') return null
  if (binding.kind === 'docState') {
    const name = binding.docStateName ?? ''
    if (name === '') {
      warnings.push({
        code: 'binding-docstate-missing-name',
        message: `node ${node.id} text binding has no docStateName`,
        nodeId: node.id
      })
      return null
    }
    if (!docStates.has(name)) {
      warnings.push({
        code: 'binding-docstate-unknown-name',
        message: `node ${node.id} text binding references unknown document state "${name}"`,
        nodeId: node.id
      })
      return null
    }
    docStateReads?.add(name)
    return {
      kind: 'expression',
      ast: { kind: 'ident', name },
      references: [name]
    }
  }
  if (binding.kind === 'expr') {
    const src = binding.expr ?? ''
    if (src === '') return null
    const parsed = parseExpression(src)
    if (!parsed.ok) {
      warnings.push({
        code: 'binding-invalid-expression',
        message: `node ${node.id} text binding expression "${src}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    if (parsed.references.has(PREV_IDENT)) {
      warnings.push({
        code: 'expression-prev-out-of-context',
        message: `node ${node.id} text binding expression references ${PREV_IDENT}; ${PREV_IDENT} is only valid inside setState / setVariable valueExpr`,
        nodeId: node.id
      })
      return null
    }
    const unknown = unknownIdentifiers(parsed.references, states, inScope, docStates)
    if (unknown.length > 0) {
      warnings.push({
        code: 'binding-unknown-identifier',
        message: `node ${node.id} text binding expression references unknown identifier(s): ${unknown.join(', ')}`,
        nodeId: node.id
      })
      return null
    }
    // Phase 2 §4: a docState referenced inside the expression needs a
    // `useDocState` local on the page.
    registerDocStateReads(parsed.references, docStates, docStateReads)
    return {
      kind: 'expression',
      ast: parsed.ast,
      references: [...parsed.references]
    }
  }
  // kind === 'ref'
  if (!binding.stateId) {
    warnings.push({
      code: 'binding-missing-state',
      message: `node ${node.id} text binding has no stateId`,
      nodeId: node.id
    })
    return null
  }
  const state = states.get(binding.stateId)
  if (!state) {
    warnings.push({
      code: 'binding-unknown-state',
      message: `node ${node.id} text binding references unknown state ${binding.stateId}`,
      nodeId: node.id
    })
    return null
  }
  return {
    kind: 'expression',
    ast: { kind: 'ident', name: state.name },
    references: [state.name]
  }
}

/** Phase 3 §3.v4: per-node valid `targetType` constraint for a controlled
 *  form control. INPUT supports both string and number; the text-like
 *  family (TEXTAREA / SELECT / RADIO / DATEPICKER) is string only;
 *  SWITCH is boolean only. CHECKBOX depends on `interactiveProps.options`
 *  presence — step 8: with options it becomes a multi-select group bound
 *  to an `array<string>` state; without options it stays a single boolean
 *  toggle (back-compat with §3.x). Returns the legal set; mismatches go
 *  through `binding-value-bad-state-type` (sourced from `resolveValueBinding`). */
type CtrlTargetType = 'string' | 'number' | 'boolean' | 'array'

function checkboxHasOptions(node: SceneNode): boolean {
  const raw = node.interactiveProps?.options
  if (Array.isArray(raw) && raw.length > 0) return true
  return (
    typeof node.interactiveProps?.optionsSource === 'object' &&
    node.interactiveProps.optionsSource !== null
  )
}

function allowedTargetTypes(node: SceneNode): ReadonlySet<CtrlTargetType> {
  if (node.type === 'INPUT' && !lowcodeInputRequiresString(node.interactiveProps))
    return new Set(['string', 'number'])
  if (node.type === 'SWITCH') return new Set(['boolean'])
  if (node.type === 'SELECT' && node.interactiveProps?.multiple === true) return new Set(['array'])
  if (node.type === 'CHECKBOX') {
    return new Set([checkboxHasOptions(node) ? 'array' : 'boolean'])
  }
  return new Set(['string'])
}

function asCtrlTargetType(
  t: 'string' | 'number' | 'boolean' | 'object' | 'array'
): CtrlTargetType | null {
  return t === 'string' || t === 'number' || t === 'boolean' || t === 'array' ? t : null
}

/** Phase 3 §3.x + §3.v4: resolve a form control's `bindings.value` to a
 *  controlled descriptor the adapter can emit as a two-way binding.
 *  Returns null when there is no value binding or the binding cannot be
 *  wired (kind / type validation failures push a warning and fall back to
 *  the uncontrolled emit path).
 *
 *  Supported `kind`s: `'docState'` (write through `setDocState`), `'ref'`
 *  (write through the page-state setter). `'literal'` and `'expr'` are
 *  rejected because the writer needs an addressable target. The resolved
 *  state type must be in `allowedTargetTypes(node)`: INPUT accepts
 *  string|number; TEXTAREA/SELECT/RADIO/DATEPICKER accept string only;
 *  SWITCH accepts boolean only; CHECKBOX accepts boolean (single mode)
 *  or array (group mode — when `interactiveProps.options` is set).
 *  Mismatches fall back to uncontrolled with `binding-value-bad-state-type`.
 *  Resolving against a
 *  docState additionally registers a read + write so the page scaffolds
 *  `useDocState` / `setDocState` imports. */
export function resolveValueBinding(
  node: SceneNode,
  states: Map<string, IRStateDecl>,
  warnings: IRWarning[],
  docStates: ReadonlyMap<string, IRDocStateDecl> = EMPTY_DOCSTATES,
  docStateReads?: Set<string>,
  docStateWrites?: Set<string>
): IRControlledInput | null {
  const binding = node.bindings?.value
  if (!binding) return null
  if (binding.kind === 'literal' || binding.kind === 'expr') {
    warnings.push({
      code: 'binding-value-unsupported-kind',
      message: `node ${node.id} bindings.value kind "${binding.kind}" is not addressable; only docState / ref are supported for controlled inputs`,
      nodeId: node.id
    })
    return null
  }
  const allowed = allowedTargetTypes(node)
  const allowedList = [...allowed].join('|')
  if (binding.kind === 'docState') {
    const name = binding.docStateName ?? ''
    if (name === '') {
      warnings.push({
        code: 'binding-value-docstate-missing-name',
        message: `node ${node.id} bindings.value has no docStateName`,
        nodeId: node.id
      })
      return null
    }
    const decl = docStates.get(name)
    if (!decl) {
      warnings.push({
        code: 'binding-value-docstate-unknown-name',
        message: `node ${node.id} bindings.value references unknown document state "${name}"`,
        nodeId: node.id
      })
      return null
    }
    const ctrlType = asCtrlTargetType(decl.type)
    if (ctrlType === null || !allowed.has(ctrlType)) {
      warnings.push({
        code: 'binding-value-bad-state-type',
        message: `node ${node.id} (${node.type}) bindings.value docState "${name}" is type ${decl.type}; controlled ${node.type} requires type=${allowedList}`,
        nodeId: node.id
      })
      return null
    }
    docStateReads?.add(name)
    docStateWrites?.add(name)
    return { read: name, write: { kind: 'docState', name, targetType: ctrlType } }
  }
  // kind === 'ref'
  if (!binding.stateId) {
    warnings.push({
      code: 'binding-value-missing-state',
      message: `node ${node.id} bindings.value has no stateId`,
      nodeId: node.id
    })
    return null
  }
  const state = states.get(binding.stateId)
  if (!state) {
    warnings.push({
      code: 'binding-value-unknown-state',
      message: `node ${node.id} bindings.value references unknown state ${binding.stateId}`,
      nodeId: node.id
    })
    return null
  }
  if (isComputedState(state)) {
    warnings.push({
      code: 'binding-value-computed-state',
      message: `node ${node.id} bindings.value state "${state.name}" is computed and read-only; controlled inputs require writable state`,
      nodeId: node.id
    })
    return null
  }
  const ctrlType = asCtrlTargetType(state.type)
  if (ctrlType === null || !allowed.has(ctrlType)) {
    warnings.push({
      code: 'binding-value-bad-state-type',
      message: `node ${node.id} (${node.type}) bindings.value state "${state.name}" is type ${state.type}; controlled ${node.type} requires type=${allowedList}`,
      nodeId: node.id
    })
    return null
  }
  return { read: state.name, write: { kind: 'state', name: state.name, targetType: ctrlType } }
}

const EMPTY_SCOPE: ReadonlySet<string> = new Set()
const EMPTY_DOCSTATES: ReadonlyMap<string, IRDocStateDecl> = new Map()
const EMPTY_WORKFLOWS: ReadonlyMap<string, WorkflowDef> = new Map()
const EMPTY_SERVER_WORKFLOWS: ReadonlyMap<string, IRServerWorkflow> = new Map()

const EVENT_NAMES_TO_RESOLVE: EventName[] = ['onClick', 'onChange', 'onSubmit', 'onFocus', 'onBlur']

const EVENT_LOCAL_IDENTS = ['$event', '$value'] as const

/** Translate a node's `events` map into IR event handlers, resolving each
 *  ActionDef into a fully-validated handler. Invalid handlers are dropped
 *  with a warning so the emitted code stays compilable. */
export function resolveEvents(
  node: SceneNode,
  states: Map<string, IRStateDecl>,
  warnings: IRWarning[],
  docStates: ReadonlyMap<string, IRDocStateDecl> = EMPTY_DOCSTATES,
  docStateWrites?: Set<string>,
  inScope: ReadonlySet<string> = EMPTY_SCOPE,
  docStateReads?: Set<string>,
  workflows: ReadonlyMap<string, WorkflowDef> = EMPTY_WORKFLOWS,
  serverWorkflows: ReadonlyMap<string, IRServerWorkflow> = EMPTY_SERVER_WORKFLOWS,
  graph?: Pick<SceneGraph, 'getNode'>,
  backendApplication?: BackendApplicationSpecV1
): Partial<Record<IREventName, IREventHandler[]>> | undefined {
  if (!node.events) return undefined
  const out: Partial<Record<IREventName, IREventHandler[]>> = {}
  for (const name of EVENT_NAMES_TO_RESOLVE) {
    const actions = node.events[name]
    if (!actions || actions.length === 0) continue
    const handlers = resolveActions(
      node,
      name,
      actions,
      states,
      warnings,
      docStates,
      docStateWrites,
      inScope,
      docStateReads,
      workflows,
      serverWorkflows,
      graph,
      backendApplication
    )
    if (handlers.length > 0) out[name] = handlers
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function resolveActions(
  node: SceneNode,
  eventName: EventName,
  actions: ActionDef[],
  states: Map<string, IRStateDecl>,
  warnings: IRWarning[],
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateWrites: Set<string> | undefined,
  inScope: ReadonlySet<string>,
  docStateReads: Set<string> | undefined,
  workflows: ReadonlyMap<string, WorkflowDef>,
  serverWorkflows: ReadonlyMap<string, IRServerWorkflow>,
  graph?: Pick<SceneGraph, 'getNode'>,
  backendApplication?: BackendApplicationSpecV1
): IREventHandler[] {
  const eventScope = hasEventLocals(eventName)
    ? new Set([...inScope, ...EVENT_LOCAL_IDENTS])
    : inScope
  const ctx: ResolveCtx = {
    node,
    eventName,
    states,
    warnings,
    docStates,
    docStateWrites,
    inScope: eventScope,
    docStateReads,
    workflows,
    serverWorkflows,
    graph,
    backendApplication,
    // Phase 3 §10 v4: the call stack of currently-expanding workflow ids, for
    // cycle detection. Fresh per top-level event chain.
    workflowStack: []
  }
  return resolveBranch(actions, ctx)
}

function hasEventLocals(eventName: EventName): boolean {
  return eventName === 'onChange' || eventName === 'onFocus' || eventName === 'onBlur'
}

/** Phase 3 §10: lower one ActionDef chain into IR handlers, dropping invalid
 *  ones with a warning and recording the docState each writes. Used for both
 *  the top-level event chain and the nested `then` / `else` branches of a
 *  `condition` handler, so workflows nest through the same pipeline. Phase 3
 *  §10 v4: a `callWorkflow` action is expanded **inline** here — the referenced
 *  workflow's chain is lowered through this same pipeline with the caller's
 *  context, so its handlers splice into the current chain (and their docState
 *  writes are recorded by the recursive call, hence no re-record on the outer
 *  push). */
function resolveBranch(actions: ActionDef[], ctx: ResolveCtx): IREventHandler[] {
  const out: IREventHandler[] = []
  for (const action of actions) {
    if (action.kind === 'callWorkflow') {
      appendAll(out, expandWorkflow(action, ctx))
      continue
    }
    const handler = dispatchAction(action, ctx)
    if (handler) {
      out.push(handler)
      recordWrites(handler, ctx.docStateWrites)
    }
  }
  return out
}

/** Phase 3 §10 v9: lower an API action's `onSuccess` / `onError` result-branch
 *  sub-workflows (recursively, through the same `resolveBranch` pipeline, so
 *  they nest and their docState reads/writes register as a side effect). The
 *  resolved chains attach to the handler; the adapter emits them where `data` /
 *  the error are fresh locals — no render-snapshot staleness. Empty / fully
 *  dropped branches stay unset → byte-identical to a branch-less action. */
function withResultBranches<
  H extends
    | IRAPICallHandler
    | IRBackendRequestHandler
    | IRBackendCommandHandler
    | IRBackendCommandRecoveryHandler
    | IRSupabaseQueryHandler
    | IRSupabaseMutationHandler
    | IRInvokeServerWorkflowHandler
>(
  handler: H | null,
  action: { onSuccess?: ActionDef[]; onError?: ActionDef[] },
  ctx: ResolveCtx,
  successLocals: readonly string[] = [],
  errorLocals: readonly string[] = []
): H | null {
  if (!handler) return null
  if (action.onSuccess && action.onSuccess.length > 0) {
    const successCtx = branchContext(ctx, successLocals)
    const branch = resolveBranch(action.onSuccess, successCtx)
    if (branch.length > 0) handler.onSuccess = branch
  }
  if (action.onError && action.onError.length > 0) {
    const branch = resolveBranch(action.onError, branchContext(ctx, errorLocals))
    if (branch.length > 0) handler.onError = branch
  }
  return handler
}

function branchContext(ctx: ResolveCtx, locals: readonly string[]): ResolveCtx {
  return locals.length === 0 ? ctx : { ...ctx, inScope: new Set([...ctx.inScope, ...locals]) }
}

/** Phase 3 §10 v4: expand a `callWorkflow` inline. Looks the workflow up by id,
 *  rejecting (with a warning, returning no handlers) when the id is missing /
 *  unknown / already on the expansion stack (a cycle). Otherwise lowers the
 *  workflow's actions through `resolveBranch` with the caller's ctx, pushing /
 *  popping the id so nested calls and cycles are tracked.
 *
 *  Phase 3 §10 v6: if the workflow declares `params`, the call-site `args`
 *  expressions are parsed + validated in the **caller's** scope (`bindWorkflowArgs`),
 *  the parameter names are added to `inScope` so the workflow-body expressions
 *  that reference them survive validation, and the expanded handlers are walked
 *  once (`substituteHandler`) to replace each parameter identifier with its
 *  argument AST. Substitution at this boundary (outermost-first as the recursion
 *  unwinds) keeps nested-workflow parameter scopes correct. */
function expandWorkflow(action: CallWorkflowAction, ctx: ResolveCtx): IREventHandler[] {
  const id = action.workflowId
  if (typeof id !== 'string' || id === '') {
    ctx.warnings.push({
      code: 'action-call-workflow-missing-id',
      message: `node ${ctx.node.id} ${ctx.eventName} callWorkflow action has no workflowId`,
      nodeId: ctx.node.id
    })
    return []
  }
  const workflow = ctx.workflows.get(id)
  if (!workflow) {
    ctx.warnings.push({
      code: 'action-call-workflow-unknown',
      message: `node ${ctx.node.id} ${ctx.eventName} callWorkflow references unknown workflow "${id}"`,
      nodeId: ctx.node.id
    })
    return []
  }
  if (ctx.workflowStack.includes(id)) {
    ctx.warnings.push({
      code: 'action-call-workflow-cycle',
      message: `workflow cycle detected: ${[...ctx.workflowStack, id].join(' → ')}`,
      nodeId: ctx.node.id
    })
    return []
  }
  const bindings = bindWorkflowArgs(action, workflow, ctx)
  if (bindings === null) return [] // a missing / invalid argument already warned
  const params = workflow.params ?? []
  const bodyCtx: ResolveCtx =
    params.length === 0 ? ctx : { ...ctx, inScope: new Set([...ctx.inScope, ...params]) }
  ctx.workflowStack.push(id)
  const expanded = resolveBranch(workflow.actions, bodyCtx)
  ctx.workflowStack.pop()
  return bindings.size === 0
    ? expanded
    : expanded.map((handler) => substituteHandler(handler, bindings))
}

/** Phase 3 §10 v8: the AST an omitted optional parameter binds to — the literal
 *  `undefined` identifier, which `emitExpression` renders verbatim. */
const UNDEFINED_AST: ExprAst = { kind: 'ident', name: 'undefined' }

/** Phase 3 §10 v6: bind a workflow's formal `params` to the call-site `args`
 *  expressions, parsed + validated in the caller's scope. Returns the binding
 *  map (empty for a parameterless workflow, preserving §10 v4 behaviour), or
 *  `null` when a parameter has no argument / the argument is unparseable /
 *  references an unknown identifier — in which case the whole `callWorkflow` is
 *  dropped (a warning was pushed). docState reads in argument expressions are
 *  registered against the caller so the page emits `useDocState`. */
function bindWorkflowArgs(
  action: CallWorkflowAction,
  workflow: WorkflowDef,
  ctx: ResolveCtx
): Map<string, ExprAst> | null {
  const params = workflow.params ?? []
  const args = action.args ?? {}
  for (const key of Object.keys(args)) {
    if (!params.includes(key)) {
      ctx.warnings.push({
        code: 'action-call-workflow-extra-arg',
        message: `node ${ctx.node.id} ${ctx.eventName} callWorkflow "${workflow.id}" passes arg "${key}" that is not a workflow parameter`,
        nodeId: ctx.node.id
      })
    }
  }
  const bindings = new Map<string, ExprAst>()
  for (const param of params) {
    // Phase 3 §10 v7: an omitted / blank arg falls back to the workflow's
    // `paramDefaults` expression for that parameter (parsed in the caller scope,
    // same path as an explicit arg). Only when neither exists is the call dropped.
    let src: string | undefined = args[param]
    if (typeof src !== 'string' || src.trim() === '') {
      src = workflow.paramDefaults?.[param]
    }
    if (typeof src !== 'string' || src.trim() === '') {
      // Phase 3 §10 v8: a parameter listed in `optionalParams` may be omitted
      // even without a default — it resolves to the literal `undefined` in the
      // inlined body instead of dropping the whole call (§10 v6 behaviour for a
      // required parameter).
      if (workflow.optionalParams?.includes(param) === true) {
        bindings.set(param, UNDEFINED_AST)
        continue
      }
      ctx.warnings.push({
        code: 'action-call-workflow-missing-arg',
        message: `node ${ctx.node.id} ${ctx.eventName} callWorkflow "${workflow.id}" missing arg for parameter "${param}"`,
        nodeId: ctx.node.id
      })
      return null
    }
    const parsed = parseExpression(src.trim())
    if (!parsed.ok) {
      ctx.warnings.push({
        code: 'action-call-workflow-invalid-arg',
        message: `node ${ctx.node.id} ${ctx.eventName} callWorkflow "${workflow.id}" arg "${param}" "${src}" → ${parsed.error}`,
        nodeId: ctx.node.id
      })
      return null
    }
    const refCtx = `${ctx.eventName} callWorkflow "${workflow.id}" arg "${param}"`
    if (
      !checkExprRefs(
        parsed.references,
        ctx.states,
        ctx.inScope,
        ctx.docStates,
        ctx.node,
        refCtx,
        'action-call-workflow-arg',
        ctx.warnings
      )
    ) {
      return null
    }
    registerDocStateReads(parsed.references, ctx.docStates, ctx.docStateReads)
    bindings.set(param, parsed.ast)
  }
  return bindings
}

interface ResolveCtx {
  backendApplication?: BackendApplicationSpecV1
  node: SceneNode
  eventName: EventName
  states: Map<string, IRStateDecl>
  warnings: IRWarning[]
  docStates: ReadonlyMap<string, IRDocStateDecl>
  docStateWrites: Set<string> | undefined
  inScope: ReadonlySet<string>
  docStateReads: Set<string> | undefined
  /** Phase 3 §10 v4: document-level named workflows, for `callWorkflow`. */
  workflows: ReadonlyMap<string, WorkflowDef>
  /** Validated server workflows keyed by id for client invocation checks. */
  serverWorkflows: ReadonlyMap<string, IRServerWorkflow>
  /** Optional graph access lets target-bearing actions diagnose stale node and
   *  track references without coupling the emitter to SceneGraph. */
  graph?: Pick<SceneGraph, 'getNode'>
  /** Phase 3 §10 v4: ids of workflows currently being expanded (cycle guard). */
  workflowStack: string[]
}

type MotionActionDef = Extract<
  ActionDef,
  { kind: 'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion' }
>

function isMotionAction(action: ActionDef): action is MotionActionDef {
  return (
    action.kind === 'playMotion' ||
    action.kind === 'stopMotion' ||
    action.kind === 'toggleMotion' ||
    action.kind === 'awaitMotion'
  )
}

type ResultBranchAction = Extract<
  ActionDef,
  {
    kind:
      | 'apiCall'
      | 'invokeServerWorkflow'
      | 'supabaseQuery'
      | 'supabaseMutation'
      | 'backendRequest'
      | 'backendCommand'
      | 'backendCommandRecovery'
  }
>

const RESULT_BRANCH_ACTION_KINDS = new Set<ActionDef['kind']>([
  'backendRequest',
  'backendCommand',
  'backendCommandRecovery',
  'apiCall',
  'invokeServerWorkflow',
  'supabaseQuery',
  'supabaseMutation'
])

function isResultBranchAction(action: ActionDef): action is ResultBranchAction {
  return RESULT_BRANCH_ACTION_KINDS.has(action.kind)
}

function dispatchResultBranchAction(
  action: ResultBranchAction,
  ctx: ResolveCtx
): IREventHandler | null {
  switch (action.kind) {
    case 'backendCommand':
    case 'backendCommandRecovery':
    case 'backendRequest': {
      const handler = collectBackendClientAction(action, ctx)
      if (
        handler.kind !== 'backendRequest' &&
        handler.kind !== 'backendCommand' &&
        handler.kind !== 'backendCommandRecovery'
      )
        throw new Error('Unexpected Backend action.')
      return withResultBranches(handler, action, ctx, ['data'], ['error', 'err'])
    }
    case 'apiCall':
      return withResultBranches(
        resolveAPICall(
          ctx.node,
          ctx.eventName,
          action,
          ctx.states,
          ctx.inScope,
          ctx.docStates,
          ctx.docStateReads,
          ctx.warnings
        ),
        action,
        ctx,
        ['data'],
        ['err', 'error']
      )
    case 'invokeServerWorkflow': {
      const handler = resolveInvokeServerWorkflow(action, ctx)
      return withResultBranches(
        handler,
        action,
        ctx,
        handler?.resultName ? [handler.resultName] : []
      )
    }
    case 'supabaseQuery':
      return withResultBranches(
        resolveSupabaseQuery(
          ctx.node,
          ctx.eventName,
          action,
          ctx.states,
          ctx.inScope,
          ctx.docStates,
          ctx.docStateReads,
          ctx.warnings
        ),
        action,
        ctx,
        ['data'],
        ['error']
      )
    case 'supabaseMutation':
      return withResultBranches(
        resolveSupabaseMutation(
          ctx.node,
          ctx.eventName,
          action,
          ctx.states,
          ctx.inScope,
          ctx.docStates,
          ctx.docStateReads,
          ctx.warnings
        ),
        action,
        ctx,
        ['data'],
        ['error']
      )
  }
  const exhaustive: never = action
  throw new Error(`unhandled result-branch action kind: ${JSON.stringify(exhaustive)}`)
}

/** Exhaustive dispatch on the discriminated union (Phase 1 §7.4). Adding a
 *  kind without a case here is a tsgo error — the silent-drop hole that
 *  Phase 0 had is closed. */
function dispatchAction(action: ActionDef, ctx: ResolveCtx): IREventHandler | null {
  if (isMotionAction(action)) return resolveMotionAction(action, ctx)
  if (isResultBranchAction(action)) return dispatchResultBranchAction(action, ctx)
  switch (action.kind) {
    case 'backendAuth':
      return collectBackendClientAction(action, ctx)
    case 'setState':
      return resolveSetState(
        ctx.node,
        ctx.eventName,
        action,
        ctx.states,
        ctx.inScope,
        ctx.docStates,
        ctx.docStateReads,
        ctx.warnings
      )
    case 'back':
      return resolveBack(action, ctx)
    case 'navigate':
      return resolveNavigate(
        ctx.node,
        ctx.eventName,
        action,
        ctx.states,
        ctx.inScope,
        ctx.docStates,
        ctx.docStateReads,
        ctx.warnings
      )
    case 'setVariable':
      return resolveSetVariable(
        ctx.node,
        ctx.eventName,
        action,
        ctx.states,
        ctx.inScope,
        ctx.docStates,
        ctx.warnings
      )
    case 'supabaseAuth':
      return resolveSupabaseAuth(
        ctx.node,
        ctx.eventName,
        action,
        ctx.states,
        ctx.inScope,
        ctx.docStates,
        ctx.docStateReads,
        ctx.warnings
      )
    case 'condition':
      return resolveCondition(action, ctx)
    case 'delay':
      return resolveDelay(ctx.node, ctx.eventName, action, ctx.warnings)
    case 'stop':
      return { kind: 'stop' }
    case 'toast':
      return resolveToast(action, ctx)
    case 'confirm':
      return resolveConfirm(action, ctx)
    case 'clipboard':
      return resolveClipboard(action, ctx)
    case 'trackEvent':
      return resolveTrackEvent(action, ctx)
    case 'stripeCheckout':
      return resolveStripeRedirect(
        ctx.node,
        ctx.eventName,
        action,
        'stripeCheckout',
        ctx.states,
        ctx.inScope,
        ctx.docStates,
        ctx.docStateReads,
        ctx.warnings
      )
    case 'stripeCustomerPortal':
      return resolveStripeRedirect(
        ctx.node,
        ctx.eventName,
        action,
        'stripeCustomerPortal',
        ctx.states,
        ctx.inScope,
        ctx.docStates,
        ctx.docStateReads,
        ctx.warnings
      )
    case 'callWorkflow':
      // Phase 3 §10 v4: expanded inline by resolveBranch before it reaches
      // dispatchAction, so this arm is unreachable — present only to keep the
      // switch total over the ActionDef union.
      return null
    default: {
      // `action satisfies never` would be ideal here, but the cast keeps
      // older .fig files (saved with an unknown future kind) loadable.
      const unknown = action as { kind: string }
      ctx.warnings.push({
        code: 'action-unsupported-kind',
        message: `node ${ctx.node.id} ${ctx.eventName} has unsupported action kind "${unknown.kind}"`,
        nodeId: ctx.node.id
      })
      return null
    }
  }
}

function resolveInvokeServerWorkflow(
  action: Extract<ActionDef, { kind: 'invokeServerWorkflow' }>,
  ctx: ResolveCtx
): IRInvokeServerWorkflowHandler | null {
  const validated = validateInvokeServerWorkflowAction(action)
  if (!validated.ok) {
    ctx.warnings.push({
      code: 'action-invoke-server-workflow-invalid',
      message: `node ${ctx.node.id} ${ctx.eventName} invokeServerWorkflow is invalid: ${validated.reason}`,
      nodeId: ctx.node.id
    })
    return null
  }
  const workflow = ctx.serverWorkflows.get(validated.value.workflowId)
  if (!workflow) {
    ctx.warnings.push({
      code: 'action-invoke-server-workflow-unknown',
      message: `node ${ctx.node.id} ${ctx.eventName} invokeServerWorkflow references an unavailable workflow`,
      nodeId: ctx.node.id
    })
    return null
  }
  const rawArgs = validated.value.args ?? {}
  const expected = new Set(workflow.params)
  if (Object.keys(rawArgs).some((name) => !expected.has(name))) {
    ctx.warnings.push({
      code: 'action-invoke-server-workflow-args-mismatch',
      message: `node ${ctx.node.id} ${ctx.eventName} invokeServerWorkflow arguments do not match the workflow parameters`,
      nodeId: ctx.node.id
    })
    return null
  }
  if (workflow.params.some((name) => !(name in rawArgs))) {
    ctx.warnings.push({
      code: 'action-invoke-server-workflow-args-mismatch',
      message: `node ${ctx.node.id} ${ctx.eventName} invokeServerWorkflow arguments do not match the workflow parameters`,
      nodeId: ctx.node.id
    })
    return null
  }
  const args: IRSupabasePayloadEntry[] = []
  for (const name of workflow.params) {
    const parsed = parseExpression(rawArgs[name])
    if (!parsed.ok) return null
    if (
      !checkExprRefs(
        parsed.references,
        ctx.states,
        ctx.inScope,
        ctx.docStates,
        ctx.node,
        `${ctx.eventName} invokeServerWorkflow arg "${name}"`,
        'action-invoke-server-workflow-arg',
        ctx.warnings
      )
    ) {
      return null
    }
    registerDocStateReads(parsed.references, ctx.docStates, ctx.docStateReads)
    args.push({ key: name, ast: parsed.ast, references: [...parsed.references] })
  }
  const resultName = validated.value.resultName
  if (resultName && resultNameCollides(resultName, ctx)) {
    ctx.warnings.push({
      code: 'action-invoke-server-workflow-result-shadow',
      message: `node ${ctx.node.id} ${ctx.eventName} invokeServerWorkflow resultName shadows an existing value`,
      nodeId: ctx.node.id
    })
    return null
  }
  return {
    kind: 'invokeServerWorkflow',
    workflowId: workflow.id,
    args,
    ...(resultName ? { resultName } : {})
  }
}

function resultNameCollides(name: string, ctx: ResolveCtx): boolean {
  if (ctx.inScope.has(name) || ctx.docStates.has(name)) return true
  for (const state of ctx.states.values()) {
    if (state.name === name) return true
  }
  return false
}

function resolveMotionAction(
  action: MotionActionDef,
  ctx: ResolveCtx
): IRPlayMotionHandler | IRStopMotionHandler | IRToggleMotionHandler | IRAwaitMotionHandler | null {
  const code = motionActionCode(action.kind)
  const targetNodeId =
    typeof action.targetNodeId === 'string' ? action.targetNodeId.trim() : undefined
  if (!targetNodeId) {
    ctx.warnings.push({
      code: `action-${code}-invalid-target`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${action.kind} targetNodeId must be a non-empty string`,
      nodeId: ctx.node.id
    })
    return null
  }

  const trackId = typeof action.trackId === 'string' ? action.trackId.trim() : undefined
  if (action.trackId !== undefined && !trackId) {
    ctx.warnings.push({
      code: `action-${code}-invalid-track`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${action.kind} trackId must be a non-empty string when provided`,
      nodeId: ctx.node.id
    })
    return null
  }

  warnMotionActionTarget(action.kind, targetNodeId, trackId, ctx)

  const reference = { targetNodeId, ...(trackId ? { trackId } : {}) }
  if (action.kind === 'playMotion') return { kind: 'playMotion', ...reference }
  if (action.kind === 'stopMotion') return { kind: 'stopMotion', ...reference }
  if (action.kind === 'toggleMotion') return { kind: 'toggleMotion', ...reference }
  const timeoutMs = action.timeoutMs
  if (
    timeoutMs !== undefined &&
    (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 120_000)
  ) {
    ctx.warnings.push({
      code: 'action-await-motion-invalid-timeout',
      message: `node ${ctx.node.id} ${ctx.eventName} awaitMotion timeoutMs must be from 0 to 120000`,
      nodeId: ctx.node.id
    })
    return null
  }
  return {
    kind: 'awaitMotion',
    ...reference,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    stopOnTimeout: action.stopOnTimeout === true
  }
}

function warnMotionActionTarget(
  kind: 'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion',
  targetNodeId: string,
  trackId: string | undefined,
  ctx: ResolveCtx
): void {
  if (!ctx.graph) return
  const target = ctx.graph.getNode(targetNodeId)
  const prefix = `action-${motionActionCode(kind)}`
  if (!target) {
    ctx.warnings.push({
      code: `${prefix}-unreachable-target`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} references missing target node "${targetNodeId}"`,
      nodeId: ctx.node.id
    })
    return
  }
  const sourcePageId = containingPageId(ctx.node, ctx.graph)
  const targetPageId = containingPageId(target, ctx.graph)
  if (
    sourcePageId &&
    targetPageId !== sourcePageId &&
    !isInstanceSourceTarget(ctx.node, target, ctx.graph)
  ) {
    ctx.warnings.push({
      code: `${prefix}-target-outside-page`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} target "${targetNodeId}" is not rendered on the current output page`,
      nodeId: ctx.node.id
    })
    return
  }
  if (target.motion === undefined) {
    ctx.warnings.push({
      code: `${prefix}-target-without-motion`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} target "${targetNodeId}" has no MotionSpec`,
      nodeId: ctx.node.id
    })
    return
  }
  let validated: ReturnType<typeof validateMotionSpec>
  try {
    validated = validateMotionSpec(target.motion)
  } catch {
    validated = { success: false, issues: [] }
  }
  if (!validated.success) {
    ctx.warnings.push({
      code: `${prefix}-target-invalid-motion`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} target "${targetNodeId}" has an invalid MotionSpec`,
      nodeId: ctx.node.id
    })
    return
  }
  if (trackId && !validated.value.tracks.some((track) => track.id === trackId)) {
    ctx.warnings.push({
      code: `${prefix}-stale-track`,
      message: `node ${ctx.node.id} ${ctx.eventName} ${kind} target "${targetNodeId}" has no motion track "${trackId}"`,
      nodeId: ctx.node.id
    })
  }
}

function motionActionCode(
  kind: 'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion'
): 'play-motion' | 'stop-motion' | 'toggle-motion' | 'await-motion' {
  if (kind === 'playMotion') return 'play-motion'
  if (kind === 'stopMotion') return 'stop-motion'
  if (kind === 'toggleMotion') return 'toggle-motion'
  return 'await-motion'
}

function containingPageId(node: SceneNode, graph: Pick<SceneGraph, 'getNode'>): string | undefined {
  const visited = new Set<string>()
  let current: SceneNode | undefined = node
  while (current && !visited.has(current.id)) {
    if (current.type === 'CANVAS') return current.id
    visited.add(current.id)
    current = current.parentId ? graph.getNode(current.parentId) : undefined
  }
  return undefined
}

/** A clean INSTANCE renders its source component subtree locally even though
 * the source nodes live under the component master's authoring page. */
function isInstanceSourceTarget(
  source: SceneNode,
  target: SceneNode,
  graph: Pick<SceneGraph, 'getNode'>
): boolean {
  if (source.type !== 'INSTANCE' || !source.componentId) return false
  if (target.id === source.componentId) return true
  const visited = new Set<string>()
  let parentId = target.parentId
  while (parentId && !visited.has(parentId)) {
    if (parentId === source.componentId) return true
    visited.add(parentId)
    parentId = graph.getNode(parentId)?.parentId ?? null
  }
  return false
}

/** Mirror what each handler kind writes into docState so the page emits the
 *  matching `setDocState` import. apiCall + setVariable both write a single
 *  target; supabase handlers may write a result and/or error target. */
function recordWrites(handler: IREventHandler, docStateWrites: Set<string> | undefined): void {
  if (!docStateWrites) return
  switch (handler.kind) {
    case 'setVariable':
      docStateWrites.add(handler.docStateName)
      return
    case 'apiCall':
      docStateWrites.add(handler.docStateName)
      // Phase 3 §10 v9: error capture target (nested onSuccess/onError writes
      // were recorded per-handler while their branches resolved).
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      return
    case 'supabaseQuery':
      docStateWrites.add(handler.resultTarget)
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      return
    case 'backendCommand':
    case 'backendCommandRecovery':
    case 'backendRequest':
      recordBackendWrites(handler, docStateWrites)
      return
    case 'supabaseMutation':
      if (handler.resultTarget) docStateWrites.add(handler.resultTarget)
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      return
    case 'backendAuth':
    case 'supabaseAuth':
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      return
    case 'stripeCheckout':
    case 'stripeCustomerPortal':
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      break
    default:
      // Non-writing handlers either read state only, write page-local state, or
      // have nested branches whose writes were recorded during resolveBranch.
      break
  }
}

/**
 * Phase 2 §2: derive the AST + references that emit a (functional-or-absolute)
 * setX call. `$prev` triggers functional mode; in functional mode the AST is
 * rewritten so `$prev` becomes the formal parameter `prev` and `$prev` is
 * stripped from the references list (it isn't a state name — it's a closure
 * argument). `extraScope` provides identifiers the adapter binds for free in
 * a functional updater body (currently just the formal parameter itself, used
 * only for setState's stateName when relevant).
 */
function buildValueUpdate(parsed: { ast: ExprAst; references: Set<string> }): {
  ast: ExprAst
  references: string[]
  mode: ValueUpdateMode
} {
  if (!hasPrevReference(parsed.ast)) {
    return {
      ast: parsed.ast,
      references: [...parsed.references],
      mode: 'absolute'
    }
  }
  const stripped = new Set(parsed.references)
  stripped.delete(PREV_IDENT)
  return {
    ast: substitutePrev(parsed.ast, PREV_FORMAL),
    references: [...stripped],
    mode: 'functional'
  }
}

function hasAmbiguousFunctionalPrevious(
  node: SceneNode,
  eventName: EventName,
  update: ReturnType<typeof buildValueUpdate>,
  warnings: IRWarning[]
): boolean {
  if (update.mode !== 'functional' || !update.references.includes(PREV_FORMAL)) return false
  warnings.push({
    code: 'action-functional-prev-ambiguous',
    message: `node ${node.id} ${eventName} valueExpr cannot reference both ${PREV_IDENT} and an in-scope identifier named "${PREV_FORMAL}"`,
    nodeId: node.id
  })
  return true
}

function resolveSetState(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'setState' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IREventHandler | null {
  if (!action.targetStateId) {
    warnings.push({
      code: 'action-missing-target',
      message: `node ${node.id} ${eventName} setState has no targetStateId`,
      nodeId: node.id
    })
    return null
  }
  const target = states.get(action.targetStateId)
  if (!target) {
    warnings.push({
      code: 'action-unknown-state',
      message: `node ${node.id} ${eventName} setState references unknown state ${action.targetStateId}`,
      nodeId: node.id
    })
    return null
  }
  if (isComputedState(target)) {
    warnings.push({
      code: 'action-setstate-computed-target',
      message: `node ${node.id} ${eventName} setState target "${target.name}" is computed and read-only`,
      nodeId: node.id
    })
    return null
  }
  const src = action.valueExpr ?? ''
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    warnings.push({
      code: 'action-invalid-expression',
      message: `node ${node.id} ${eventName} setState valueExpr "${src}" → ${parsed.error}`,
      nodeId: node.id
    })
    return null
  }
  const readableReferences = new Set(parsed.references)
  readableReferences.delete(PREV_IDENT)
  const unknown = unknownIdentifiers(readableReferences, states, inScope, docStates)
  if (unknown.length > 0) {
    warnings.push({
      code: 'action-setstate-unknown-identifier',
      message: `node ${node.id} ${eventName} setState valueExpr references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return null
  }
  registerDocStateReads(readableReferences, docStates, docStateReads)
  const update = buildValueUpdate(parsed)
  if (hasAmbiguousFunctionalPrevious(node, eventName, update, warnings)) return null
  const { ast, references, mode } = update
  const inferred = inferStateExpressionType(ast, (name) => {
    if (mode === 'functional' && name === 'prev') return target.type
    if (inScope.has(name)) return undefined
    return (
      [...states.values()].find((state) => state.name === name)?.type ?? docStates.get(name)?.type
    )
  })
  return {
    kind: 'setState',
    stateName: target.name,
    ...(inferred === target.type ? {} : { validatedType: target.type }),
    ast,
    references,
    mode
  }
}

function isComputedState(state: IRStateDecl): boolean {
  return state.computed !== undefined || state.computedInvalid === true
}

function resolveSetVariable(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'setVariable' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  warnings: IRWarning[]
): IRSetVariableHandler | null {
  const name = action.targetName ?? ''
  if (name === '') {
    warnings.push({
      code: 'action-setvariable-missing-target',
      message: `node ${node.id} ${eventName} setVariable has no targetName`,
      nodeId: node.id
    })
    return null
  }
  if (!docStates.has(name)) {
    warnings.push({
      code: 'action-setvariable-unknown-target',
      message: `node ${node.id} ${eventName} setVariable references unknown document state "${name}"`,
      nodeId: node.id
    })
    return null
  }
  const src = action.valueExpr ?? ''
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    warnings.push({
      code: 'action-setvariable-invalid-expression',
      message: `node ${node.id} ${eventName} setVariable valueExpr "${src}" → ${parsed.error}`,
      nodeId: node.id
    })
    return null
  }
  // Decision §2.2 #h: setVariable.valueExpr is identifier-resolved against
  // page states only (plus `$prev`). It does NOT resolve identifiers against
  // other doc-state names — that would invite docState→docState reference
  // graphs we don't want to validate this phase. `$prev` is removed by
  // `buildValueUpdate` (it's the closure parameter, not a real reference).
  const refsExcludingPrev = new Set(parsed.references)
  refsExcludingPrev.delete(PREV_IDENT)
  const stateNames = new Set<string>()
  for (const s of states.values()) stateNames.add(s.name)
  const unknown: string[] = []
  for (const ref of refsExcludingPrev) {
    if (!stateNames.has(ref) && !inScope.has(ref)) unknown.push(ref)
  }
  if (unknown.length > 0) {
    warnings.push({
      code: 'action-setvariable-unknown-identifier',
      message: `node ${node.id} ${eventName} setVariable valueExpr references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return null
  }
  const update = buildValueUpdate(parsed)
  if (hasAmbiguousFunctionalPrevious(node, eventName, update, warnings)) return null
  const { ast, references, mode } = update
  return {
    kind: 'setVariable',
    docStateName: name,
    ast,
    references,
    mode
  }
}

/** Phase 2 §3 + §4: resolve an `apiCall` action into an `IRApiCallHandler`.
 *  Validation gates — non-empty URL, the URL parses as a `${}` template
 *  (§4) whose identifiers all resolve (page state / docState / in-scope),
 *  target resolves to a declared Document State, and (POST only) the body
 *  parses as JSON. Any failure drops the handler with a warning so the
 *  emitted code stays compilable. The stored `body` is the re-serialised
 *  (compact, guaranteed-valid) JSON so emit can splice it as a JS literal. */
function resolveAPICall(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'apiCall' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRAPICallHandler | null {
  const rawURL = action.url.trim()
  if (rawURL === '') {
    warnings.push({
      code: 'action-apicall-missing-url',
      message: `node ${node.id} ${eventName} apiCall has no url`,
      nodeId: node.id
    })
    return null
  }
  // Phase 2 §4: the URL is a `${}` template. A static URL is a degenerate
  // zero-expression template.
  const urlTemplate = parseTemplate(rawURL)
  if (!urlTemplate.ok) {
    warnings.push({
      code: 'action-apicall-invalid-url',
      message: `node ${node.id} ${eventName} apiCall url "${rawURL}" → ${urlTemplate.error}`,
      nodeId: node.id
    })
    return null
  }
  if (urlTemplate.references.has(PREV_IDENT)) {
    warnings.push({
      code: 'expression-prev-out-of-context',
      message: `node ${node.id} ${eventName} apiCall url references ${PREV_IDENT}; ${PREV_IDENT} is only valid inside setState / setVariable valueExpr`,
      nodeId: node.id
    })
    return null
  }
  const unknown = unknownIdentifiers(urlTemplate.references, states, inScope, docStates)
  if (unknown.length > 0) {
    warnings.push({
      code: 'action-apicall-unknown-identifier',
      message: `node ${node.id} ${eventName} apiCall url references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return null
  }
  const name = action.targetName
  if (name === '') {
    warnings.push({
      code: 'action-apicall-missing-target',
      message: `node ${node.id} ${eventName} apiCall has no targetName`,
      nodeId: node.id
    })
    return null
  }
  if (!docStates.has(name)) {
    warnings.push({
      code: 'action-apicall-unknown-target',
      message: `node ${node.id} ${eventName} apiCall references unknown document state "${name}"`,
      nodeId: node.id
    })
    return null
  }
  // POST body is a JSON literal. GET ignores it entirely. An empty / absent
  // body on POST is allowed (a bodyless POST is valid).
  let body: string | undefined
  if (action.method === 'POST') {
    const raw = (action.bodyJson ?? '').trim()
    if (raw !== '') {
      try {
        body = JSON.stringify(JSON.parse(raw))
      } catch (err) {
        warnings.push({
          code: 'action-apicall-invalid-body',
          message: `node ${node.id} ${eventName} apiCall body is not valid JSON: ${
            err instanceof Error ? err.message : String(err)
          }`,
          nodeId: node.id
        })
        return null
      }
    }
  }
  // Phase 3 §10 v9: optional errorTarget (parity with the supabase actions) —
  // a known docState the caught error is written into.
  const errorTarget =
    action.errorTarget === undefined
      ? undefined
      : resolveDocStateTarget(
          node,
          eventName,
          'action-apicall',
          action.errorTarget,
          docStates,
          warnings,
          false
        )
  if (errorTarget === null) return null
  // Phase 2 §4: a docState referenced inside the URL template needs a
  // `useDocState` local on the page.
  registerDocStateReads(urlTemplate.references, docStates, docStateReads)
  return {
    kind: 'apiCall',
    method: action.method,
    url: urlTemplate.ast,
    body,
    docStateName: name,
    errorTarget
  }
}

type StripeRedirectAction = Extract<ActionDef, { kind: 'stripeCheckout' | 'stripeCustomerPortal' }>
type IRStripeRedirectHandler = IRStripeCheckoutHandler | IRStripeCustomerPortalHandler

function stripeRedirectCode(kind: StripeRedirectAction['kind']): string {
  return kind === 'stripeCheckout' ? 'action-stripe-checkout' : 'action-stripe-customer-portal'
}

function resolveStripeRedirect(
  node: SceneNode,
  eventName: EventName,
  action: StripeRedirectAction,
  kind: StripeRedirectAction['kind'],
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRStripeRedirectHandler | null {
  const code = stripeRedirectCode(kind)
  const rawEndpoint = action.endpoint?.trim() ?? ''
  if (rawEndpoint === '') {
    warnings.push({
      code: `${code}-missing-endpoint`,
      message: `node ${node.id} ${eventName} ${kind} has no endpoint`,
      nodeId: node.id
    })
    return null
  }
  const endpoint = parseTemplate(rawEndpoint)
  if (!endpoint.ok) {
    warnings.push({
      code: `${code}-invalid-endpoint`,
      message: `node ${node.id} ${eventName} ${kind} endpoint "${rawEndpoint}" → ${endpoint.error}`,
      nodeId: node.id
    })
    return null
  }
  if (endpoint.references.has(PREV_IDENT)) {
    warnings.push({
      code: 'expression-prev-out-of-context',
      message: `node ${node.id} ${eventName} ${kind} endpoint references ${PREV_IDENT}; ${PREV_IDENT} is only valid inside setState / setVariable valueExpr`,
      nodeId: node.id
    })
    return null
  }
  const unknown = unknownIdentifiers(endpoint.references, states, inScope, docStates)
  if (unknown.length > 0) {
    warnings.push({
      code: `${code}-unknown-identifier`,
      message: `node ${node.id} ${eventName} ${kind} endpoint references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return null
  }
  if (action.includeAuthToken === true && !docStates.has('$currentUser')) {
    warnings.push({
      code: `${code}-auth-token-without-supabase`,
      message: `node ${node.id} ${eventName} ${kind} includeAuthToken requires a valid document Supabase config`,
      nodeId: node.id
    })
    return null
  }
  const payloadEntries = resolveStripeRedirectPayloadEntries(
    node,
    eventName,
    action,
    kind,
    states,
    inScope,
    docStates,
    docStateReads,
    warnings
  )
  if (payloadEntries === null) return null
  const errorTarget =
    action.errorTarget === undefined
      ? undefined
      : resolveDocStateTarget(node, eventName, code, action.errorTarget, docStates, warnings, false)
  if (errorTarget === null) return null
  registerDocStateReads(endpoint.references, docStates, docStateReads)
  return {
    kind,
    endpoint: endpoint.ast,
    ...(payloadEntries.length > 0 ? { payloadEntries } : {}),
    ...(action.includeAuthToken === true ? { includeAuthToken: true } : {}),
    errorTarget
  }
}

function resolveBack(
  action: Extract<ActionDef, { kind: 'back' }>,
  ctx: ResolveCtx
): IREventHandler | null {
  const fallback = typeof action.fallback === 'string' ? action.fallback.trim() : ''
  const validation = validateLowcodeBackFallback(
    typeof action.fallback === 'string' ? action.fallback : ''
  )
  if (!validation.ok) {
    ctx.warnings.push({
      code: 'action-back-invalid-fallback',
      message: `Back fallback is invalid: ${validation.reason ?? 'unsupported target'}`,
      nodeId: ctx.node.id
    })
    return null
  }
  return { kind: 'back', fallback }
}

function resolveNavigate(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'navigate' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IREventHandler | null {
  const to = action.to?.trim() ?? ''
  if (to === '') {
    warnings.push({
      code: 'action-navigate-missing-to',
      message: `node ${node.id} ${eventName} navigate has no target path`,
      nodeId: node.id
    })
    return null
  }
  const targetValidation = validateLowcodeNavigationTarget(to)
  if (!targetValidation.ok) {
    warnings.push({
      code: 'action-navigate-invalid-to',
      message: `node ${node.id} ${eventName} navigate target is invalid: ${targetValidation.reason ?? 'unsupported target'}`,
      nodeId: node.id
    })
    return null
  }
  if (!validateLowcodeNavigationHistory(action.history).ok) {
    warnings.push({
      code: 'action-navigate-invalid-history',
      message: 'Unknown navigation history mode was omitted.',
      nodeId: node.id
    })
    return null
  }
  // Phase 4 §16.2: resolve route params (param name → value expression). A bad
  // param expr drops the whole navigate handler (same posture as supabase
  // filters) — a broken target link is worse than no navigation.
  const params: IRNavigateParam[] = []
  for (const [name, rawExpr] of Object.entries(action.params ?? {})) {
    const expr = rawExpr.trim()
    if (expr === '') {
      warnings.push({
        code: 'action-navigate-param-missing-value',
        message: `node ${node.id} ${eventName} navigate param "${name}" has no value expression`,
        nodeId: node.id
      })
      return null
    }
    const parsed = parseExpression(expr)
    if (!parsed.ok) {
      warnings.push({
        code: 'action-navigate-param-invalid-value',
        message: `node ${node.id} ${eventName} navigate param "${name}" "${expr}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    if (
      !checkExprRefs(
        parsed.references,
        states,
        inScope,
        docStates,
        node,
        `${eventName} navigate param "${name}"`,
        'action-navigate-param',
        warnings
      )
    ) {
      return null
    }
    registerDocStateReads(parsed.references, docStates, docStateReads)
    params.push({ name, ast: parsed.ast, references: [...parsed.references] })
  }
  return {
    kind: 'navigate',
    to,
    ...(params.length > 0 ? { params } : {}),
    ...(action.history !== undefined ? { history: action.history } : {})
  }
}

/** Phase 3 §10: lower a `condition` action. Parses the condition expression
 *  (read-context: page state / docState / in-scope identifiers, `$prev`
 *  rejected) and recursively lowers the `then` / `else` branches through the
 *  same pipeline (`resolveBranch`), so workflows nest. An empty / unparseable
 *  condition drops the whole handler with a warning. The `else` branch is
 *  omitted when the source had none or it resolves to no handlers. */
/** Describes one expression-bearing action kind so `lowerActionExpr` can parse
 *  + validate its expression while keeping each kind's exact warning codes /
 *  messages (the IR-collect tests pin them). Shared by condition / toast /
 *  confirm / clipboard so resolveX stay clone-free (jscpd 0). */
interface ExprActionDesc {
  /** Short label in human messages, e.g. 'toast' / 'condition'. */
  label: string
  /** Source field name, e.g. 'messageExpr' / 'condExpr'. */
  field: string
  /** Warning-code stem passed to checkExprRefs + the ref context, e.g. 'action-toast'. */
  code: string
  /** Warning code when the expression is empty. */
  missingCode: string
  /** Warning code when the expression fails to parse. */
  invalidCode: string
}

const CONDITION_DESC: ExprActionDesc = {
  label: 'condition',
  field: 'condExpr',
  code: 'action-condition',
  missingCode: 'action-condition-missing-expression',
  invalidCode: 'action-condition-invalid-expression'
}

const TOAST_DESC: ExprActionDesc = {
  label: 'toast',
  field: 'messageExpr',
  code: 'action-toast',
  missingCode: 'action-toast-missing-message',
  invalidCode: 'action-toast-invalid-message'
}

const CONFIRM_DESC: ExprActionDesc = {
  label: 'confirm',
  field: 'messageExpr',
  code: 'action-confirm',
  missingCode: 'action-confirm-missing-message',
  invalidCode: 'action-confirm-invalid-message'
}

const CLIPBOARD_DESC: ExprActionDesc = {
  label: 'clipboard',
  field: 'valueExpr',
  code: 'action-clipboard',
  missingCode: 'action-clipboard-missing-value',
  invalidCode: 'action-clipboard-invalid-value'
}

const TRACK_EVENT_DESC: ExprActionDesc = {
  label: 'trackEvent',
  field: 'eventNameExpr',
  code: 'action-track-event',
  missingCode: 'action-track-event-missing-name',
  invalidCode: 'action-track-event-invalid-name'
}

/** Parse + validate the read-context expression carried by an
 *  expression-bearing action (condition condExpr / toast messageExpr / confirm
 *  messageExpr / clipboard valueExpr) and register its docState reads. Returns
 *  the parsed AST + references, or null (after pushing the kind's matching
 *  warning) when empty / unparseable / referencing an unresolved name. */
function lowerActionExpr(
  raw: string | undefined,
  ctx: ResolveCtx,
  desc: ExprActionDesc
): { ast: ExprAst; references: string[] } | null {
  const src = (raw ?? '').trim()
  if (src === '') {
    ctx.warnings.push({
      code: desc.missingCode,
      message: `node ${ctx.node.id} ${ctx.eventName} ${desc.label} has no ${desc.field}`,
      nodeId: ctx.node.id
    })
    return null
  }
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    ctx.warnings.push({
      code: desc.invalidCode,
      message: `node ${ctx.node.id} ${ctx.eventName} ${desc.label} ${desc.field} "${src}" → ${parsed.error}`,
      nodeId: ctx.node.id
    })
    return null
  }
  if (
    !checkExprRefs(
      parsed.references,
      ctx.states,
      ctx.inScope,
      ctx.docStates,
      ctx.node,
      `${ctx.eventName} ${desc.code} ${desc.field}`,
      desc.code,
      ctx.warnings
    )
  ) {
    return null
  }
  registerDocStateReads(parsed.references, ctx.docStates, ctx.docStateReads)
  return { ast: parsed.ast, references: [...parsed.references] }
}

/** Lower a branching action's `consequent` / `alternate` chains through the
 *  same pipeline (`resolveBranch`), so condition / confirm nest identically.
 *  The `alternate` is dropped when the source had none or it resolves empty. */
function lowerActionBranches(
  consequentActions: ActionDef[],
  alternateActions: ActionDef[] | undefined,
  ctx: ResolveCtx
): { consequent: IREventHandler[]; alternate: IREventHandler[] | undefined } {
  const consequent = resolveBranch(consequentActions, ctx)
  const alternate = resolveBranch(alternateActions ?? [], ctx)
  return { consequent, alternate: alternate.length > 0 ? alternate : undefined }
}

function resolveCondition(
  action: Extract<ActionDef, { kind: 'condition' }>,
  ctx: ResolveCtx
): IRConditionalHandler | null {
  const lowered = lowerActionExpr(action.condExpr, ctx, CONDITION_DESC)
  if (!lowered) return null
  const { consequent, alternate } = lowerActionBranches(action.consequent, action.alternate, ctx)
  return {
    kind: 'condition',
    condAst: lowered.ast,
    references: lowered.references,
    consequent,
    alternate
  }
}

/** Phase 3 §10: lower a `delay` action. `ms` must be a finite, non-negative
 *  number; anything else drops the handler with a warning. */
function resolveDelay(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'delay' }>,
  warnings: IRWarning[]
): IRDelayHandler | null {
  const ms = action.ms
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    warnings.push({
      code: 'action-delay-invalid-ms',
      message: `node ${node.id} ${eventName} delay ms must be a finite non-negative number (got ${JSON.stringify(ms)})`,
      nodeId: node.id
    })
    return null
  }
  return { kind: 'delay', ms }
}

/** Phase 3 §10 v2: lower a `toast` action. `messageExpr` is parsed like a
 *  setState value (read context — `$prev` is rejected) so the message can
 *  interpolate state / docState / `$currentUser`; an empty or unparseable
 *  expression, or an unresolved reference, drops the handler with a warning.
 *  `variant` defaults to `info`. */
function resolveToast(
  action: Extract<ActionDef, { kind: 'toast' }>,
  ctx: ResolveCtx
): IRToastHandler | null {
  const lowered = lowerActionExpr(action.messageExpr, ctx, TOAST_DESC)
  if (!lowered) return null
  return {
    kind: 'toast',
    ast: lowered.ast,
    references: lowered.references,
    variant: action.variant ?? 'info',
    position: action.position,
    // Phase 3 §10 v5: an invalid duration warns but keeps the toast (the runtime
    // falls back to its default), unlike `delay` where ms is the whole action.
    durationMs: resolveToastDuration(action.durationMs, ctx)
  }
}

/** Phase 3 §10 v5: validate a toast's optional `durationMs`. Returns the value
 *  when it's a finite non-negative number, else `undefined` (the runtime
 *  applies its 3000ms default) after a warning. */
function resolveToastDuration(durationMs: number | undefined, ctx: ResolveCtx): number | undefined {
  if (durationMs === undefined) return undefined
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    ctx.warnings.push({
      code: 'action-toast-invalid-duration',
      message: `node ${ctx.node.id} ${ctx.eventName} toast durationMs must be a finite non-negative number (got ${JSON.stringify(durationMs)}); using the default`,
      nodeId: ctx.node.id
    })
    return undefined
  }
  return durationMs
}

/** Phase 3 §10 v3: lower a `confirm` action — a `condition` whose predicate is
 *  a runtime user choice. The prompt `messageExpr` is parsed like a toast
 *  message (read context); `consequent` / `alternate` lower through the same
 *  branch pipeline so confirms nest. An empty / unparseable message drops the
 *  whole handler with a warning. */
function resolveConfirm(
  action: Extract<ActionDef, { kind: 'confirm' }>,
  ctx: ResolveCtx
): IRConfirmHandler | null {
  const lowered = lowerActionExpr(action.messageExpr, ctx, CONFIRM_DESC)
  if (!lowered) return null
  const { consequent, alternate } = lowerActionBranches(action.consequent, action.alternate, ctx)
  return {
    kind: 'confirm',
    ast: lowered.ast,
    references: lowered.references,
    consequent,
    alternate,
    confirmLabel: action.confirmLabel,
    cancelLabel: action.cancelLabel
  }
}

/** Phase 3 §10 v3: lower a `clipboard` action. `valueExpr` is parsed like a
 *  toast message (read context) so the copied text can interpolate state /
 *  docState / `$currentUser`; an empty / unparseable value drops the handler
 *  with a warning. */
function resolveClipboard(
  action: Extract<ActionDef, { kind: 'clipboard' }>,
  ctx: ResolveCtx
): IRClipboardHandler | null {
  const lowered = lowerActionExpr(action.valueExpr, ctx, CLIPBOARD_DESC)
  if (!lowered) return null
  return {
    kind: 'clipboard',
    ast: lowered.ast,
    references: lowered.references
  }
}

/** Phase 5 §10: lower a tracking event. Provider config is emitted separately
 *  on IRTree; the runtime no-ops when a document intentionally has no provider
 *  yet, so authoring event wiring can happen before deploy config is known. */
function resolveTrackEvent(
  action: Extract<ActionDef, { kind: 'trackEvent' }>,
  ctx: ResolveCtx
): IRTrackEventHandler | null {
  const lowered = lowerActionExpr(action.eventNameExpr, ctx, TRACK_EVENT_DESC)
  if (!lowered) return null
  const properties: IRTrackEventHandler['properties'] = []
  for (const [key, expr] of Object.entries(action.properties ?? {})) {
    const prop = lowerActionExpr(expr, ctx, trackEventPropertyDesc(key))
    if (!prop) return null
    properties.push({ key, ast: prop.ast, references: prop.references })
  }
  return {
    kind: 'trackEvent',
    eventAst: lowered.ast,
    references: lowered.references,
    ...(properties.length > 0 ? { properties } : {})
  }
}

function trackEventPropertyDesc(key: string): ExprActionDesc {
  return {
    label: 'trackEvent',
    field: `properties.${key}`,
    code: 'action-track-event-property',
    missingCode: 'action-track-event-property-missing-value',
    invalidCode: 'action-track-event-property-invalid-value'
  }
}

/** Phase 3 §2: parse `SupabaseFilter[]` into `IRSupabaseFilter[]`. Returns
 *  `null` (and warns) on the first failing filter so the whole action drops
 *  rather than silently emitting a partial chain. Validates each value
 *  expression against state / inScope / docState — same allow-set as
 *  apiCall URL templates — and records reachable docStates as reads. */
export function resolveSupabaseFilters(
  node: SceneNode,
  eventName: string,
  source: { filters?: { column: string; op: string; valueExpr: string }[] } | undefined,
  code: string,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabaseFilter[] | null {
  const raw = source?.filters ?? []
  const out: IRSupabaseFilter[] = []
  for (let i = 0; i < raw.length; i++) {
    const f = raw[i]
    if (!f.column || f.column.trim() === '') {
      warnings.push({
        code: `${code}-filter-missing-column`,
        message: `node ${node.id} ${eventName} ${code} filter[${i}] has no column`,
        nodeId: node.id
      })
      return null
    }
    const expr = f.valueExpr.trim()
    if (expr === '') {
      warnings.push({
        code: `${code}-filter-missing-value`,
        message: `node ${node.id} ${eventName} ${code} filter[${i}] "${f.column}" has no valueExpr`,
        nodeId: node.id
      })
      return null
    }
    const parsed = parseExpression(expr)
    if (!parsed.ok) {
      warnings.push({
        code: `${code}-filter-invalid-value`,
        message: `node ${node.id} ${eventName} ${code} filter[${i}] valueExpr "${expr}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    const refCtx = `${eventName} ${code} filter[${i}]`
    if (
      !checkExprRefs(parsed.references, states, inScope, docStates, node, refCtx, code, warnings)
    ) {
      return null
    }
    registerDocStateReads(parsed.references, docStates, docStateReads)
    out.push({
      column: f.column,
      op: f.op as IRSupabaseFilter['op'],
      ast: parsed.ast,
      references: [...parsed.references]
    })
  }
  return out
}

/** Phase 3 §2: shared `$prev` + unknown-identifier check. Pushes the right
 *  warning code/message on failure (callers per-context still own the gate
 *  for parse + missing-target). */
function checkExprRefs(
  references: ReadonlySet<string>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  node: SceneNode,
  ctxLabel: string,
  code: string,
  warnings: IRWarning[]
): boolean {
  if (references.has(PREV_IDENT)) {
    warnings.push({
      code: 'expression-prev-out-of-context',
      message: `node ${node.id} ${ctxLabel} references ${PREV_IDENT}; ${PREV_IDENT} is only valid inside setState / setVariable valueExpr`,
      nodeId: node.id
    })
    return false
  }
  const unknown = unknownIdentifiers(references, states, inScope, docStates)
  if (unknown.length > 0) {
    warnings.push({
      code: `${code}-unknown-identifier`,
      message: `node ${node.id} ${ctxLabel} references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return false
  }
  return true
}

function resolveDocStateTarget(
  node: SceneNode,
  eventName: EventName,
  code: string,
  name: string | undefined,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  warnings: IRWarning[],
  required: boolean
): string | undefined | null {
  const trimmed = (name ?? '').trim()
  if (trimmed === '') {
    if (!required) return undefined
    warnings.push({
      code: `${code}-missing-target`,
      message: `node ${node.id} ${eventName} ${code} has no resultTarget`,
      nodeId: node.id
    })
    return null
  }
  if (!docStates.has(trimmed)) {
    warnings.push({
      code: `${code}-unknown-target`,
      message: `node ${node.id} ${eventName} ${code} references unknown document state "${trimmed}"`,
      nodeId: node.id
    })
    return null
  }
  return trimmed
}

/** Phase 3 §2: validate + lower a `supabaseQuery` action. Mirrors
 *  `resolveApiCall`'s shape — drops the handler on any partial failure so
 *  emit stays compilable. */
function resolveSupabaseQuery(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseQuery' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabaseQueryHandler | null {
  const table = action.table.trim()
  if (table === '') {
    warnings.push({
      code: 'action-supabase-query-missing-table',
      message: `node ${node.id} ${eventName} supabaseQuery has no table`,
      nodeId: node.id
    })
    return null
  }
  const resultTarget = resolveDocStateTarget(
    node,
    eventName,
    'action-supabase-query',
    action.resultTarget,
    docStates,
    warnings,
    true
  )
  if (resultTarget === null) return null
  const errorTarget =
    action.errorTarget === undefined
      ? undefined
      : resolveDocStateTarget(
          node,
          eventName,
          'action-supabase-query',
          action.errorTarget,
          docStates,
          warnings,
          false
        )
  if (errorTarget === null) return null
  const filters = resolveSupabaseFilters(
    node,
    eventName,
    action,
    'action-supabase-query',
    states,
    inScope,
    docStates,
    docStateReads,
    warnings
  )
  if (filters === null) return null
  return {
    kind: 'supabaseQuery',
    table,
    columns: action.columns?.trim() ? action.columns.trim() : '*',
    filters,
    single: !!action.single,
    resultTarget: resultTarget as string,
    errorTarget
  }
}

/** Phase 3 §2: validate + lower a `supabaseMutation` action.
 *  - insert / upsert: payloadJson required (row to write)
 *  - update: payloadJson required + filters required (which rows)
 *  - delete: payloadJson forbidden + filters required
 *  payloadJson is re-serialised compact (same as apiCall body) so emit
 *  splices it verbatim. resultTarget / errorTarget both optional. */
function resolveSupabaseMutation(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseMutation' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabaseMutationHandler | null {
  const table = action.table.trim()
  if (table === '') {
    warnings.push({
      code: 'action-supabase-mutation-missing-table',
      message: `node ${node.id} ${eventName} supabaseMutation has no table`,
      nodeId: node.id
    })
    return null
  }
  const hasEntries = (action.payloadEntries?.length ?? 0) > 0
  const normalizedJSON = normalizeSupabaseMutationPayloadJSON(action.payloadJson)
  if (hasEntries && (normalizedJSON ?? '') !== '') {
    warnings.push({
      code: 'action-supabase-mutation-payload-source-conflict',
      message: `node ${node.id} ${eventName} supabaseMutation has both payloadEntries and payloadJson — payloadEntries wins, payloadJson dropped (decision §3.v2.2 #e)`,
      nodeId: node.id
    })
  }
  let payload: string | undefined
  let payloadEntries: IRSupabasePayloadEntry[] | undefined
  if (hasEntries) {
    const resolved = resolvePayloadEntries(
      node,
      eventName,
      action,
      states,
      inScope,
      docStates,
      docStateReads,
      warnings
    )
    if (resolved === null) return null
    payloadEntries = resolved
  } else {
    const literal = resolveMutationPayload(node, eventName, action, warnings)
    if (literal === null) return null
    payload = literal
  }
  if (!ensureMutationFilters(node, eventName, action, warnings)) return null
  const filters = resolveSupabaseFilters(
    node,
    eventName,
    action,
    'action-supabase-mutation',
    states,
    inScope,
    docStates,
    docStateReads,
    warnings
  )
  if (filters === null) return null
  const resultTarget = resolveOptionalTarget(
    node,
    eventName,
    'action-supabase-mutation',
    action.resultTarget,
    docStates,
    warnings
  )
  if (resultTarget === null) return null
  const errorTarget = resolveOptionalTarget(
    node,
    eventName,
    'action-supabase-mutation',
    action.errorTarget,
    docStates,
    warnings
  )
  if (errorTarget === null) return null
  return {
    kind: 'supabaseMutation',
    operation: action.operation,
    table,
    payload,
    payloadEntries,
    filters,
    resultTarget,
    errorTarget
  }
}

/** Phase 3 §2.v2: validate + lower a `supabaseAuth` action. §2.v3 adds signUp;
 *  §2.v4 adds resetPassword + updatePassword. Per-operation credential gating
 *  (decision §2.v4.2 b): signIn / signUp need email + password; resetPassword
 *  needs email only; updatePassword needs password only; signOut needs neither.
 *  Each required expr (same sub-language as filter values, so it can read a
 *  controlled INPUT's docState) is parsed; an empty / unparseable required
 *  expr drops the handler with a warning. No resultTarget — `$currentUser`
 *  stays synced via the runtime's `onAuthStateChange` (decision §2.v2.2 e).
 *  `errorTarget` is the only optional docState write. */
function resolveSupabaseAuth(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseAuth' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabaseAuthHandler | null {
  const errorTarget = resolveOptionalTarget(
    node,
    eventName,
    'action-supabase-auth',
    action.errorTarget,
    docStates,
    warnings
  )
  if (errorTarget === null) return null
  if (action.operation === 'signOut') {
    return { kind: 'supabaseAuth', operation: 'signOut', references: [], errorTarget }
  }
  // Per-op credential gating (§2.v4 decision b): signIn/signUp need both,
  // resetPassword needs email only, updatePassword needs password only.
  const op = action.operation
  const needsEmail = op === 'signIn' || op === 'signUp' || op === 'resetPassword'
  const needsPassword = op === 'signIn' || op === 'signUp' || op === 'updatePassword'
  const references: string[] = []
  let emailAst: ExprAst | undefined
  let passwordAst: ExprAst | undefined
  if (needsEmail) {
    const email = resolveAuthCredential(
      node,
      eventName,
      op,
      'email',
      action.emailExpr,
      states,
      inScope,
      docStates,
      docStateReads,
      warnings
    )
    if (email === null) return null
    emailAst = email.ast
    appendAll(references, email.references)
  }
  if (needsPassword) {
    const password = resolveAuthCredential(
      node,
      eventName,
      op,
      'password',
      action.passwordExpr,
      states,
      inScope,
      docStates,
      docStateReads,
      warnings
    )
    if (password === null) return null
    passwordAst = password.ast
    appendAll(references, password.references)
  }
  return { kind: 'supabaseAuth', operation: op, emailAst, passwordAst, references, errorTarget }
}

/** Parse one signIn / signUp credential expression. Empty →
 *  missing-credentials warn; bad parse / unknown reference → drop the handler. */
function resolveAuthCredential(
  node: SceneNode,
  eventName: EventName,
  operation: 'signIn' | 'signUp' | 'resetPassword' | 'updatePassword',
  which: 'email' | 'password',
  exprSrc: string | undefined,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): { ast: ExprAst; references: string[] } | null {
  const src = (exprSrc ?? '').trim()
  if (src === '') {
    warnings.push({
      code: 'action-supabase-auth-missing-credentials',
      message: `node ${node.id} ${eventName} supabaseAuth ${operation} has no ${which} expression`,
      nodeId: node.id
    })
    return null
  }
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    warnings.push({
      code: 'action-supabase-auth-invalid-credential',
      message: `node ${node.id} ${eventName} supabaseAuth ${operation} ${which} "${src}" → ${parsed.error}`,
      nodeId: node.id
    })
    return null
  }
  const refCtx = `${eventName} action-supabase-auth ${which}`
  if (
    !checkExprRefs(
      parsed.references,
      states,
      inScope,
      docStates,
      node,
      refCtx,
      'action-supabase-auth',
      warnings
    )
  ) {
    return null
  }
  registerDocStateReads(parsed.references, docStates, docStateReads)
  return { ast: parsed.ast, references: [...parsed.references] }
}

/** Phase 3 §3.v2: parse + validate `SupabaseMutationAction.payloadEntries`.
 *  Per-entry: `key` must be a JS identifier (column-safe); `valueExpr`
 *  must parse + reference only in-scope identifiers (same rules as
 *  filter values). Duplicate keys drop the whole handler. `delete` +
 *  non-empty entries reuses the existing
 *  `action-supabase-mutation-unexpected-payload` code so editor / AI
 *  tooling can surface both payload channels with one filter. */
function resolvePayloadEntries(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseMutation' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabasePayloadEntry[] | null {
  const raw = action.payloadEntries ?? []
  if (action.operation === 'delete' && raw.length > 0) {
    warnings.push({
      code: 'action-supabase-mutation-unexpected-payload',
      message: `node ${node.id} ${eventName} supabaseMutation operation "delete" must not have payloadEntries`,
      nodeId: node.id
    })
    return null
  }
  const out: IRSupabasePayloadEntry[] = []
  const seenKeys = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i]
    const key = entry.key.trim()
    if (key === '') {
      warnings.push({
        code: 'action-supabase-mutation-entry-missing-key',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] has no key`,
        nodeId: node.id
      })
      return null
    }
    if (!PAYLOAD_ENTRY_KEY_RE.test(key)) {
      warnings.push({
        code: 'action-supabase-mutation-entry-invalid-key',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] key "${key}" must be a JS identifier (column name)`,
        nodeId: node.id
      })
      return null
    }
    if (seenKeys.has(key)) {
      warnings.push({
        code: 'action-supabase-mutation-entry-duplicate-key',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] duplicates key "${key}"`,
        nodeId: node.id
      })
      return null
    }
    seenKeys.add(key)
    const exprSrc = entry.valueExpr.trim()
    if (exprSrc === '') {
      warnings.push({
        code: 'action-supabase-mutation-entry-missing-value',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] "${key}" has no valueExpr`,
        nodeId: node.id
      })
      return null
    }
    const parsed = parseExpression(exprSrc)
    if (!parsed.ok) {
      warnings.push({
        code: 'action-supabase-mutation-entry-invalid-value',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] "${key}" valueExpr "${exprSrc}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    const refCtx = `${eventName} action-supabase-mutation payloadEntries[${i}]`
    if (
      !checkExprRefs(
        parsed.references,
        states,
        inScope,
        docStates,
        node,
        refCtx,
        'action-supabase-mutation',
        warnings
      )
    ) {
      return null
    }
    registerDocStateReads(parsed.references, docStates, docStateReads)
    out.push({ key, ast: parsed.ast, references: [...parsed.references] })
  }
  return out
}

function resolveStripeRedirectPayloadEntries(
  node: SceneNode,
  eventName: EventName,
  action: StripeRedirectAction,
  kind: StripeRedirectAction['kind'],
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabasePayloadEntry[] | null {
  const code = stripeRedirectCode(kind)
  const out: IRSupabasePayloadEntry[] = []
  const seenKeys = new Set<string>()
  const raw = action.payloadEntries ?? []
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i]
    const key = entry.key.trim()
    if (key === '') {
      warnings.push({
        code: `${code}-entry-missing-key`,
        message: `node ${node.id} ${eventName} ${kind} payloadEntries[${i}] has no key`,
        nodeId: node.id
      })
      return null
    }
    if (!PAYLOAD_ENTRY_KEY_RE.test(key)) {
      warnings.push({
        code: `${code}-entry-invalid-key`,
        message: `node ${node.id} ${eventName} ${kind} payloadEntries[${i}] key "${key}" must be a JS identifier`,
        nodeId: node.id
      })
      return null
    }
    if (seenKeys.has(key)) {
      warnings.push({
        code: `${code}-entry-duplicate-key`,
        message: `node ${node.id} ${eventName} ${kind} payloadEntries[${i}] duplicates key "${key}"`,
        nodeId: node.id
      })
      return null
    }
    seenKeys.add(key)
    const exprSrc = entry.valueExpr.trim()
    if (exprSrc === '') {
      warnings.push({
        code: `${code}-entry-missing-value`,
        message: `node ${node.id} ${eventName} ${kind} payloadEntries[${i}] "${key}" has no valueExpr`,
        nodeId: node.id
      })
      return null
    }
    const parsed = parseExpression(exprSrc)
    if (!parsed.ok) {
      warnings.push({
        code: `${code}-entry-invalid-value`,
        message: `node ${node.id} ${eventName} ${kind} payloadEntries[${i}] "${key}" valueExpr "${exprSrc}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    if (
      !checkExprRefs(
        parsed.references,
        states,
        inScope,
        docStates,
        node,
        `${eventName} ${code} payloadEntries[${i}]`,
        code,
        warnings
      )
    ) {
      return null
    }
    registerDocStateReads(parsed.references, docStates, docStateReads)
    out.push({ key, ast: parsed.ast, references: [...parsed.references] })
  }
  return out
}

/** Per-operation payload rules:
 *   insert / update / upsert require a non-empty JSON literal,
 *   delete forbids one. Returns the compact JSON on success, `undefined`
 *   when no payload is expected, or `null` to abort the whole handler.
 *   Mirrors `resolveApiCall`'s POST-body re-serialisation. */
function resolveMutationPayload(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseMutation' }>,
  warnings: IRWarning[]
): string | undefined | null {
  const raw = (normalizeSupabaseMutationPayloadJSON(action.payloadJson) ?? '').trim()
  if (action.operation === 'delete') {
    if (raw !== '') {
      warnings.push({
        code: 'action-supabase-mutation-unexpected-payload',
        message: `node ${node.id} ${eventName} supabaseMutation operation "delete" must not have payloadJson`,
        nodeId: node.id
      })
      return null
    }
    return undefined
  }
  if (raw === '') {
    warnings.push({
      code: 'action-supabase-mutation-missing-payload',
      message: `node ${node.id} ${eventName} supabaseMutation operation "${action.operation}" requires payloadJson`,
      nodeId: node.id
    })
    return null
  }
  try {
    return JSON.stringify(JSON.parse(raw))
  } catch (err) {
    warnings.push({
      code: 'action-supabase-mutation-invalid-payload',
      message: `node ${node.id} ${eventName} supabaseMutation payloadJson is not valid JSON: ${
        err instanceof Error ? err.message : String(err)
      }`,
      nodeId: node.id
    })
    return null
  }
}

/** update / delete must carry at least one filter (where clause); otherwise
 *  the mutation would touch every row in the table. Returns `false` and
 *  warns to drop the handler when violated. */
function ensureMutationFilters(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseMutation' }>,
  warnings: IRWarning[]
): boolean {
  if (action.operation !== 'update' && action.operation !== 'delete') return true
  if (action.filters !== undefined && action.filters.length > 0) return true
  warnings.push({
    code: 'action-supabase-mutation-missing-filters',
    message: `node ${node.id} ${eventName} supabaseMutation operation "${action.operation}" requires filters (where clause)`,
    nodeId: node.id
  })
  return false
}

/** Wrap `resolveDocStateTarget` for optional fields so callers can chain
 *  uniform `=== null` aborts. */
function resolveOptionalTarget(
  node: SceneNode,
  eventName: EventName,
  code: string,
  name: string | undefined,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  warnings: IRWarning[]
): string | undefined | null {
  if (name === undefined) return undefined
  return resolveDocStateTarget(node, eventName, code, name, docStates, warnings, false)
}

function recordBackendWrites(
  handler: IRBackendCommandHandler | IRBackendCommandRecoveryHandler | IRBackendRequestHandler,
  writes: Set<string>
): void {
  const extra =
    handler.kind === 'backendRequest' ? handler.cursorTarget : handler.idempotencyKeyTarget
  for (const name of [extra, handler.resultTarget, handler.errorTarget]) if (name) writes.add(name)
}
