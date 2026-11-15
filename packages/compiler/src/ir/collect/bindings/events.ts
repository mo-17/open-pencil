import type {
  IRBackendCommandHandler,
  IRBackendCommandRecoveryHandler,
  IRBackendRequestHandler
} from '#compiler/ir/backend-types'
import type {
  IRAPICallHandler,
  IRConditionalHandler,
  IRConfirmHandler,
  IRDocStateDecl,
  IREventHandler,
  IREventName,
  IRInvokeServerWorkflowHandler,
  IRStateDecl,
  IRServerWorkflow,
  IRSupabaseMutationHandler,
  IRSupabaseQueryHandler,
  IRWarning
} from '#compiler/ir/types'

import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import type {
  ActionDef,
  CallWorkflowAction,
  EventName,
  SceneGraph,
  SceneNode,
  WorkflowDef
} from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { collectBackendClientAction } from '../backend-client'
import { substituteHandler } from '../substitute'
import {
  EMPTY_DOCSTATES,
  EMPTY_SCOPE,
  EMPTY_WORKFLOWS,
  EMPTY_SERVER_WORKFLOWS,
  type ResolveCtx
} from './context'
import { isMotionAction, resolveMotionAction } from './motion'
import { resolveBack, resolveNavigate } from './navigation'
import { resolveAPICall, resolveInvokeServerWorkflow, resolveStripeRedirect } from './server'
import { resolveSupabaseQuery, resolveSupabaseMutation, resolveSupabaseAuth } from './supabase'
import {
  resolveDelay,
  resolveToast,
  resolveClipboard,
  resolveTrackEvent,
  lowerActionExpr,
  CONDITION_DESC,
  CONFIRM_DESC
} from './values'
import { bindWorkflowArgs } from './workflow-arguments'
import { recordWrites, resolveSetState, resolveSetVariable } from './writes'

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
