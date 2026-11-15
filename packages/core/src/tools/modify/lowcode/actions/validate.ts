import {
  normalizeSupabaseMutationPayloadJSON,
  validateInvokeServerWorkflowAction
} from '@open-pencil/lowcode'
import { parseBackendClientActionFields } from '@open-pencil/lowcode/backend'
import type {
  ActionDef,
  ActionKind,
  SupabaseFilter,
  SupabasePayloadEntry,
  ToastAction
} from '@open-pencil/scene-graph'

import { isPlainObject, failAt } from '#core/tools/modify/lowcode/validation'

import {
  validateValueExpr,
  validateNavigateAction,
  validateBackAction,
  validateSupabaseAction,
  validateSupabaseAuthAction,
  validateStripeRedirectAction,
  validateMotionAction,
  validateDelayAction,
  validateToastAction,
  validateClipboardAction,
  validateTrackEventAction,
  validateCallWorkflowAction,
  validateAPICallURL,
  isMotionActionKind,
  type MotionActionKind
} from './fields'

const KNOWN_ACTION_KINDS = new Set<ActionKind>([
  'setState',
  'navigate',
  'back',
  'setVariable',
  'apiCall',
  'backendAuth',
  'backendRequest',
  'backendCommand',
  'backendCommandRecovery',
  'supabaseQuery',
  'supabaseMutation',
  'supabaseAuth',
  // Phase 3 §10 workflow orchestration kinds
  'condition',
  'delay',
  'stop',
  // Phase 3 §10 v2 toast/notify
  'toast',
  // Phase 3 §10 v3 confirm dialog + clipboard
  'confirm',
  'clipboard',
  // Phase 5 §10 analytics event
  'trackEvent',
  // Phase 5 §12 paid app primitive
  'stripeCheckout',
  'stripeCustomerPortal',
  // Phase 3 §10 v4 named workflow invocation
  'callWorkflow',
  'invokeServerWorkflow',
  // MotionSpec playback controls
  'playMotion',
  'stopMotion',
  'toggleMotion',
  'awaitMotion'
])

export function validateActionShape(
  eventName: string,
  index: number,
  value: unknown
): { ok: true; action: ActionDef } | { ok: false; error: string } {
  return validateActionAt(`events.${eventName}[${index}]`, value)
}

/** Validate + build one ActionDef at a JSON path. Phase 3 §10: `condition`
 *  recurses into its `then` / `else` branches via this same entry point, so
 *  nested workflows are validated to arbitrary depth and the path reported on
 *  error (`events.onClick[0].then[1]`) pinpoints the offending step. */
function validateActionAt(
  where: string,
  value: unknown
): { ok: true; action: ActionDef } | { ok: false; error: string } {
  if (!isPlainObject(value)) return failAt(where, 'must be an object')
  if (typeof value.id !== 'string' || value.id === '') {
    return failAt(where, '.id must be a non-empty string')
  }
  const kind = value.kind
  if (typeof kind !== 'string' || !KNOWN_ACTION_KINDS.has(kind as ActionKind)) {
    return failAt(
      where,
      `.kind must be one of ${[...KNOWN_ACTION_KINDS].join(' / ')} (got ${JSON.stringify(kind)})`
    )
  }
  // condition / confirm build their nested branches recursively, so they return
  // directly rather than falling through to buildActionFromValidated.
  if (kind === 'condition') return validateConditionAction(where, value.id, value)
  if (kind === 'confirm') return validateConfirmAction(where, value.id, value)
  if (
    kind === 'backendAuth' ||
    kind === 'backendRequest' ||
    kind === 'backendCommand' ||
    kind === 'backendCommandRecovery'
  )
    return validateBackendClientActionAt(where, value)
  const fieldsR = validatePerKindFields(where, kind as ActionKind, value)
  if (!fieldsR.ok) return fieldsR
  return { ok: true, action: buildActionFromValidated(value.id, kind as FlatActionKind, value) }
}

/** Per-kind field validation for a non-`condition` action (condition recurses
 *  separately). Each arm delegates to the kind's validator; kinds with no extra
 *  fields (navigate / stop) fall through to ok. Split out of `validateActionAt`
 *  to keep that dispatcher under the complexity cap (§10 v2 added `toast`). */
function validatePerKindFields(
  where: string,
  kind: ActionKind,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (kind === 'setState' || kind === 'setVariable') return validateValueExpr(where, value)
  if (kind === 'navigate') return validateNavigateAction(where, value)
  if (kind === 'back') return validateBackAction(where, value)
  if (kind === 'apiCall') return validateAPICallAction(where, value)
  if (kind === 'supabaseQuery' || kind === 'supabaseMutation') {
    const r = validateSupabaseAction(where, kind, value)
    if (!r.ok) return r
    return validateResultBranches(where, value)
  }
  if (kind === 'supabaseAuth') return validateSupabaseAuthAction(where, value)
  if (UTILITY_ACTION_KINDS.has(kind)) return validateUtilityActionFields(where, kind, value)
  if (kind === 'stripeCheckout' || kind === 'stripeCustomerPortal') {
    return validateStripeRedirectAction(where, value)
  }
  if (kind === 'callWorkflow' || kind === 'invokeServerWorkflow') {
    return validateWorkflowInvocationAction(where, kind, value)
  }
  if (
    kind === 'playMotion' ||
    kind === 'stopMotion' ||
    kind === 'toggleMotion' ||
    kind === 'awaitMotion'
  ) {
    return validateMotionAction(where, value)
  }
  return { ok: true }
}

const UTILITY_ACTION_KINDS = new Set<ActionKind>(['delay', 'toast', 'clipboard', 'trackEvent'])

function validateBackendClientActionAt(
  where: string,
  value: Record<string, unknown>
): { ok: true; action: ActionDef } | { ok: false; error: string } {
  const parsed = parseBackendClientActionFields(value)
  if (!parsed.ok) return failAt(where, parsed.diagnostics.map((entry) => entry.message).join(' '))
  if (parsed.value.kind === 'backendAuth') return { ok: true, action: parsed.value }
  const branches = validateResultBranches(where, value)
  if (!branches.ok) return branches
  const onSuccess = builtBranch(value, 'onSuccess')
  const onError = builtBranch(value, 'onError')
  return {
    ok: true,
    action: {
      ...parsed.value,
      ...(onSuccess === undefined ? {} : { onSuccess }),
      ...(onError === undefined ? {} : { onError })
    }
  }
}

function validateUtilityActionFields(
  where: string,
  kind: ActionKind,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (kind === 'delay') return validateDelayAction(where, value)
  if (kind === 'toast') return validateToastAction(where, value)
  if (kind === 'clipboard') return validateClipboardAction(where, value)
  return validateTrackEventAction(where, value)
}

function validateWorkflowInvocationAction(
  where: string,
  kind: 'callWorkflow' | 'invokeServerWorkflow',
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (kind === 'callWorkflow') return validateCallWorkflowAction(where, value)
  const validated = validateInvokeServerWorkflowAction(value)
  if (!validated.ok) return failAt(where, validated.reason)
  return validateResultBranches(where, value)
}

/** Validate the `consequent` (required) / `alternate` (optional) branch arrays
 *  shared by `condition` and `confirm`, building each branch's nested actions
 *  recursively. Split out so the two validators stay clone-free (jscpd 0). */
function validateActionBranches(
  where: string,
  value: Record<string, unknown>
):
  | { ok: true; consequent: ActionDef[]; alternate: ActionDef[] | undefined }
  | { ok: false; error: string } {
  const consequentR = validateActionArray(`${where}.consequent`, value.consequent, true)
  if (!consequentR.ok) return consequentR
  let alternate: ActionDef[] | undefined
  if (value.alternate !== undefined) {
    const alternateR = validateActionArray(`${where}.alternate`, value.alternate, false)
    if (!alternateR.ok) return alternateR
    alternate = alternateR.actions
  }
  return { ok: true, consequent: consequentR.actions, alternate }
}

/** Phase 3 §10: validate a `condition` action — optional string `condExpr`,
 *  required `consequent` array, optional `alternate` array — building each
 *  branch's nested actions recursively. */
function validateConditionAction(
  where: string,
  id: string,
  value: Record<string, unknown>
): { ok: true; action: ActionDef } | { ok: false; error: string } {
  if (value.condExpr !== undefined && typeof value.condExpr !== 'string') {
    return failAt(where, '.condExpr must be a string')
  }
  const branchesR = validateActionBranches(where, value)
  if (!branchesR.ok) return branchesR
  return {
    ok: true,
    action: {
      id,
      kind: 'condition',
      condExpr: value.condExpr,
      consequent: branchesR.consequent,
      alternate: branchesR.alternate
    }
  }
}

/** Phase 3 §10 v3: validate a `confirm` action — optional string `messageExpr`,
 *  required `consequent` array, optional `alternate` array — building each
 *  branch's nested actions recursively (a `condition` gated on a user choice). */
function validateConfirmAction(
  where: string,
  id: string,
  value: Record<string, unknown>
): { ok: true; action: ActionDef } | { ok: false; error: string } {
  if (value.messageExpr !== undefined && typeof value.messageExpr !== 'string') {
    return failAt(where, '.messageExpr must be a string')
  }
  // Phase 3 §10 v5: optional static button labels.
  if (value.confirmLabel !== undefined && typeof value.confirmLabel !== 'string') {
    return failAt(where, '.confirmLabel must be a string')
  }
  if (value.cancelLabel !== undefined && typeof value.cancelLabel !== 'string') {
    return failAt(where, '.cancelLabel must be a string')
  }
  const branchesR = validateActionBranches(where, value)
  if (!branchesR.ok) return branchesR
  return {
    ok: true,
    action: {
      id,
      kind: 'confirm',
      messageExpr: value.messageExpr,
      consequent: branchesR.consequent,
      alternate: branchesR.alternate,
      confirmLabel: value.confirmLabel,
      cancelLabel: value.cancelLabel
    }
  }
}

/** Validate an array of nested actions (a `condition` branch). When `required`
 *  is false an absent value yields an empty branch. */
export function validateActionArray(
  where: string,
  value: unknown,
  required: boolean
): { ok: true; actions: ActionDef[] } | { ok: false; error: string } {
  if (value === undefined) {
    if (required) return failAt(where, 'must be an array')
    return { ok: true, actions: [] }
  }
  if (!Array.isArray(value)) return failAt(where, 'must be an array')
  const actions: ActionDef[] = []
  for (let i = 0; i < value.length; i++) {
    const r = validateActionAt(`${where}[${i}]`, value[i])
    if (!r.ok) return r
    actions.push(r.action)
  }
  return { ok: true, actions }
}

/** Phase 3 §10 v9: validate the optional `onSuccess` / `onError` result-branch
 *  arrays shared by apiCall / supabaseQuery / supabaseMutation (each a recursive
 *  ActionDef chain, like a condition branch). Absent → no branch. */
function validateResultBranches(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  for (const key of ['onSuccess', 'onError'] as const) {
    if (value[key] === undefined) continue
    const r = validateActionArray(`${where}.${key}`, value[key], false)
    if (!r.ok) return r
  }
  return { ok: true }
}

/** Phase 3 §10 v9: validate an `apiCall` action — its URL, optional string
 *  `errorTarget` (error-capture docState), and `onSuccess` / `onError`
 *  result-branches. */
function validateAPICallAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (value.errorTarget !== undefined && typeof value.errorTarget !== 'string') {
    return failAt(where, '.errorTarget must be a string')
  }
  const urlR = validateAPICallURL(where, value)
  if (!urlR.ok) return urlR
  return validateResultBranches(where, value)
}

/** Phase 3 §10 v9: re-derive a validated result-branch array for building (the
 *  shape was already checked in `validateResultBranches`, so this never errors;
 *  undefined → branch absent). */
function builtBranch(
  value: Record<string, unknown>,
  key: 'onSuccess' | 'onError'
): ActionDef[] | undefined {
  if (value[key] === undefined) return undefined
  const r = validateActionArray(key, value[key], false)
  return r.ok ? r.actions : undefined
}

/** Construct a precisely-typed `ActionDef` variant from a Record<string, unknown>
 *  whose shape has already been runtime-checked. Avoids the `as unknown as
 *  ActionDef` broad cast forbidden by the open-pencil/no-broad-double-cast
 *  rule: each variant is built via direct field reads + single casts, which
 *  TypeScript can structurally assign back into the discriminated union.
 *  Optional fields per kind pass through any value present on `raw`; the
 *  IR collect pass surfaces deeper validation issues at compile time. */
type FlatActionKind = Exclude<
  ActionKind,
  'backendAuth' | 'backendRequest' | 'backendCommand' | 'backendCommandRecovery'
>

function buildActionFromValidated(
  id: string,
  kind: FlatActionKind,
  raw: Record<string, unknown>
): ActionDef {
  if (isMotionActionKind(kind)) return buildMotionActionFromValidated(id, kind, raw)
  if (isNavigationActionKind(kind)) return buildNavigationAction(id, kind, raw)
  switch (kind) {
    case 'setState':
      return {
        id,
        kind,
        targetStateId: raw.targetStateId as string | undefined,
        valueExpr: raw.valueExpr as string | undefined
      }
    case 'setVariable':
      return {
        id,
        kind,
        targetName: raw.targetName as string | undefined,
        valueExpr: raw.valueExpr as string | undefined
      }
    case 'apiCall':
      return {
        id,
        kind,
        method: raw.method as 'GET' | 'POST',
        url: raw.url as string,
        bodyJson: raw.bodyJson as string | undefined,
        targetName: raw.targetName as string,
        errorTarget: raw.errorTarget as string | undefined,
        onSuccess: builtBranch(raw, 'onSuccess'),
        onError: builtBranch(raw, 'onError')
      }
    case 'supabaseQuery':
      return {
        id,
        kind,
        table: raw.table as string,
        columns: raw.columns as string | undefined,
        filters: raw.filters as SupabaseFilter[] | undefined,
        single: raw.single as boolean | undefined,
        resultTarget: raw.resultTarget as string,
        errorTarget: raw.errorTarget as string | undefined,
        onSuccess: builtBranch(raw, 'onSuccess'),
        onError: builtBranch(raw, 'onError')
      }
    case 'supabaseMutation':
      return {
        id,
        kind,
        operation: raw.operation as 'insert' | 'update' | 'delete' | 'upsert',
        table: raw.table as string,
        payloadJson: normalizeSupabaseMutationPayloadJSON(raw.payloadJson as string | undefined),
        payloadEntries: raw.payloadEntries as SupabasePayloadEntry[] | undefined,
        filters: raw.filters as SupabaseFilter[] | undefined,
        resultTarget: raw.resultTarget as string | undefined,
        errorTarget: raw.errorTarget as string | undefined,
        onSuccess: builtBranch(raw, 'onSuccess'),
        onError: builtBranch(raw, 'onError')
      }
    case 'supabaseAuth':
      // Phase 3 §2.v2: signIn/signOut. §2.v3 adds signUp; §2.v4 adds
      // resetPassword / updatePassword. emailExpr/passwordExpr carry through
      // verbatim; expression validation happens in validateSupabaseAuthAction.
      return {
        id,
        kind,
        operation: raw.operation as
          | 'signIn'
          | 'signOut'
          | 'signUp'
          | 'resetPassword'
          | 'updatePassword',
        emailExpr: raw.emailExpr as string | undefined,
        passwordExpr: raw.passwordExpr as string | undefined,
        errorTarget: raw.errorTarget as string | undefined
      }
    case 'condition':
      // Phase 3 §10: built in validateConditionAction (its nested then/else
      // branches need recursive validation), so this arm is never reached.
      throw new Error('condition actions are built via validateConditionAction')
    case 'delay':
      return { id, kind, ms: raw.ms as number | undefined }
    case 'stop':
      return { id, kind }
    case 'toast':
      // Phase 3 §10 v2 / v5: messageExpr + variant + position + durationMs carry
      // through verbatim; expression validation happens in IR collect
      // (resolveToast).
      return {
        id,
        kind,
        messageExpr: raw.messageExpr as string | undefined,
        variant: raw.variant as 'info' | 'success' | 'error' | undefined,
        position: raw.position as ToastAction['position'],
        durationMs: raw.durationMs as number | undefined
      }
    case 'confirm':
      // Phase 3 §10 v3: built in validateConfirmAction (its nested consequent /
      // alternate branches need recursive validation), so this arm is never
      // reached.
      throw new Error('confirm actions are built via validateConfirmAction')
    case 'clipboard':
      // Phase 3 §10 v3: valueExpr carries through verbatim; expression
      // validation happens in IR collect (resolveClipboard).
      return { id, kind, valueExpr: raw.valueExpr as string | undefined }
    case 'trackEvent':
      return {
        id,
        kind,
        eventNameExpr: raw.eventNameExpr as string | undefined,
        properties: raw.properties as Record<string, string> | undefined
      }
    case 'stripeCheckout':
    case 'stripeCustomerPortal':
      return {
        id,
        kind,
        endpoint: raw.endpoint as string | undefined,
        payloadEntries: raw.payloadEntries as SupabasePayloadEntry[] | undefined,
        includeAuthToken: raw.includeAuthToken as boolean | undefined,
        errorTarget: raw.errorTarget as string | undefined
      }
    case 'callWorkflow':
      // Phase 3 §10 v4: workflowId carries through verbatim; existence + cycle
      // checks happen at IR collect (expandWorkflow). Phase 3 §10 v6: args
      // carry through verbatim; argument parsing / substitution is collect-side.
      return {
        id,
        kind,
        workflowId: raw.workflowId as string | undefined,
        args: raw.args as Record<string, string> | undefined
      }
    case 'invokeServerWorkflow':
      return {
        id,
        kind,
        workflowId: raw.workflowId as string,
        args: raw.args as Record<string, string> | undefined,
        resultName: raw.resultName as string | undefined,
        onSuccess: builtBranch(raw, 'onSuccess'),
        onError: builtBranch(raw, 'onError')
      }
    default: {
      // Exhaustive — ActionKind covers every variant above. The assignment
      // proves it to TypeScript and the throw matches the
      // ts-eslint(consistent-return) rule for switch-based dispatch.
      const _exhaustive: never = kind
      throw new Error(`unreachable action kind: ${String(_exhaustive)}`)
    }
  }
}

function isNavigationActionKind(kind: ActionKind): kind is 'navigate' | 'back' {
  return kind === 'navigate' || kind === 'back'
}

function buildNavigationAction(
  id: string,
  kind: 'navigate' | 'back',
  raw: Record<string, unknown>
): ActionDef {
  if (kind === 'back') return { id, kind, fallback: raw.fallback as string }
  return {
    id,
    kind,
    to: raw.to as string,
    params: raw.params as Record<string, string> | undefined,
    ...(raw.history !== undefined ? { history: raw.history as 'push' | 'replace' } : {})
  }
}

function buildMotionActionFromValidated(
  id: string,
  kind: MotionActionKind,
  raw: Record<string, unknown>
): ActionDef {
  const reference = {
    id,
    kind,
    targetNodeId: raw.targetNodeId as string,
    trackId: raw.trackId as string | undefined
  }
  if (kind !== 'awaitMotion') return reference
  return {
    ...reference,
    kind,
    timeoutMs: raw.timeoutMs as number | undefined,
    stopOnTimeout: raw.stopOnTimeout as boolean | undefined
  }
}
