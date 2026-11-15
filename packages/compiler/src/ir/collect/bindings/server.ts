import type {
  IRAPICallHandler,
  IRDocStateDecl,
  IRInvokeServerWorkflowHandler,
  IRStateDecl,
  IRStripeCheckoutHandler,
  IRStripeCustomerPortalHandler,
  IRSupabasePayloadEntry,
  IRWarning
} from '#compiler/ir/types'

import {
  parseExpression,
  parseTemplate,
  PAYLOAD_ENTRY_KEY_RE,
  PREV_IDENT,
  validateInvokeServerWorkflowAction
} from '@open-pencil/lowcode'
import type { ActionDef, EventName, SceneNode } from '@open-pencil/scene-graph'

import { registerDocStateReads, unknownIdentifiers } from '../expression-scope'
import type { ResolveCtx } from './context'
import { checkExprRefs, resolveDocStateTarget } from './targets'

export function resolveInvokeServerWorkflow(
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

/** Phase 2 §3 + §4: resolve an `apiCall` action into an `IRApiCallHandler`.
 *  Validation gates — non-empty URL, the URL parses as a `${}` template
 *  (§4) whose identifiers all resolve (page state / docState / in-scope),
 *  target resolves to a declared Document State, and (POST only) the body
 *  parses as JSON. Any failure drops the handler with a warning so the
 *  emitted code stays compilable. The stored `body` is the re-serialised
 *  (compact, guaranteed-valid) JSON so emit can splice it as a JS literal. */
export function resolveAPICall(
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

export function resolveStripeRedirect(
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
