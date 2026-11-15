import { countServerWorkflowActions, validateServerWorkflows } from '@open-pencil/lowcode'
import type { WorkflowDef } from '@open-pencil/scene-graph'

import { graphOf } from '#core/figma-api'
import { defineTool } from '#core/tools/schema'

import { validateActionArray } from './actions/validate'
import { applyPatchWithUndo } from './undo'
import {
  failAt,
  PARAM_NAME_RE,
  isPlainObject,
  type ModifyResult,
  parseJSON,
  fail
} from './validation'

/** Phase 3 §10 v6: validate a workflow's optional `params` — an array of unique
 *  identifier strings. Returns the validated list (or undefined when absent). */
function validateWorkflowParams(
  where: string,
  raw: unknown
): { ok: true; params: string[] | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, params: undefined }
  if (!Array.isArray(raw)) return failAt(where, 'must be an array of identifier strings')
  const params: string[] = []
  const seen = new Set<string>()
  for (let j = 0; j < raw.length; j++) {
    const p = raw[j]
    if (typeof p !== 'string' || !PARAM_NAME_RE.test(p)) {
      return failAt(
        `${where}[${j}]`,
        'must be a valid identifier (letters/digits/underscore, not starting with a digit or $)'
      )
    }
    if (seen.has(p)) return failAt(`${where}[${j}]`, `parameter "${p}" is duplicated`)
    seen.add(p)
    params.push(p)
  }
  return { ok: true, params }
}

/** Phase 3 §10 v7: validate a workflow's optional `paramDefaults` — a record of
 *  default argument expression strings keyed by formal parameter name. Each key
 *  must be a declared parameter; each value a non-empty string (parsed as an
 *  expression at compile time, not here). Returns the validated record (or
 *  undefined when absent). */
function validateWorkflowParamDefaults(
  where: string,
  raw: unknown,
  params: readonly string[]
): { ok: true; paramDefaults: Record<string, string> | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, paramDefaults: undefined }
  if (!isPlainObject(raw))
    return failAt(where, 'must be an object mapping parameter names to default expression strings')
  const paramDefaults: Record<string, string> = {}
  for (const key of Object.keys(raw)) {
    if (!params.includes(key)) {
      return failAt(`${where}.${key}`, `is not a declared workflow parameter`)
    }
    const value = raw[key]
    if (typeof value !== 'string' || value.trim() === '') {
      return failAt(`${where}.${key}`, 'must be a non-empty expression string')
    }
    paramDefaults[key] = value
  }
  return { ok: true, paramDefaults }
}

/** Phase 3 §10 v8: validate a workflow's optional `optionalParams` — an array of
 *  declared parameter names that may be omitted at a callWorkflow even without a
 *  default (resolving to `undefined` in the body). Each must be a unique declared
 *  parameter. Returns the validated list (or undefined when absent). */
function validateWorkflowOptionalParams(
  where: string,
  raw: unknown,
  params: readonly string[]
): { ok: true; optionalParams: string[] | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, optionalParams: undefined }
  if (!Array.isArray(raw)) return failAt(where, 'must be an array of declared parameter names')
  const optionalParams: string[] = []
  const seen = new Set<string>()
  for (let j = 0; j < raw.length; j++) {
    const p = raw[j]
    if (typeof p !== 'string' || !params.includes(p)) {
      return failAt(`${where}[${j}]`, 'must be a declared workflow parameter')
    }
    if (seen.has(p)) return failAt(`${where}[${j}]`, `parameter "${p}" is duplicated`)
    seen.add(p)
    optionalParams.push(p)
  }
  return { ok: true, optionalParams }
}

function validateWorkflows(
  what: string,
  raw: unknown,
  validPageIds?: ReadonlySet<string>
): { ok: true; workflows: WorkflowDef[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return failAt(what, 'must be a JSON array of { id, name, actions }')
  const out: WorkflowDef[] = []
  const seenIds = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const wf = raw[i]
    const where = `${what}[${i}]`
    if (!isPlainObject(wf)) return failAt(where, 'must be an object')
    if (typeof wf.id !== 'string' || wf.id === '')
      return failAt(where, '.id must be a non-empty string')
    if (seenIds.has(wf.id)) return failAt(where, `.id "${wf.id}" is duplicated`)
    if (typeof wf.name !== 'string') return failAt(where, '.name must be a string')
    const pageR = validateWorkflowPageId(where, wf.pageId, validPageIds)
    if (!pageR.ok) return pageR
    const paramsR = validateWorkflowParams(`${where}.params`, wf.params)
    if (!paramsR.ok) return paramsR
    const defaultsR = validateWorkflowParamDefaults(
      `${where}.paramDefaults`,
      wf.paramDefaults,
      paramsR.params ?? []
    )
    if (!defaultsR.ok) return defaultsR
    const optionalR = validateWorkflowOptionalParams(
      `${where}.optionalParams`,
      wf.optionalParams,
      paramsR.params ?? []
    )
    if (!optionalR.ok) return optionalR
    const actionsR = validateActionArray(`${where}.actions`, wf.actions, true)
    if (!actionsR.ok) return actionsR
    seenIds.add(wf.id)
    out.push({
      id: wf.id,
      name: wf.name,
      ...(typeof wf.pageId === 'string' ? { pageId: wf.pageId } : {}),
      params: paramsR.params,
      paramDefaults: defaultsR.paramDefaults,
      optionalParams: optionalR.optionalParams,
      actions: actionsR.actions
    })
  }
  return { ok: true, workflows: out }
}

function validateWorkflowPageId(
  where: string,
  pageId: unknown,
  validPageIds: ReadonlySet<string> | undefined
): { ok: true } | { ok: false; error: string } {
  if (pageId === undefined) return { ok: true }
  if (typeof pageId !== 'string' || pageId === '') {
    return failAt(where, '.pageId must be a non-empty string when present')
  }
  if (validPageIds !== undefined && !validPageIds.has(pageId)) {
    return failAt(where, `.pageId "${pageId}" does not match an existing page`)
  }
  return { ok: true }
}

export const setWorkflows = defineTool({
  name: 'set_workflows',
  mutates: true,
  description:
    'Replace the root node\'s lowcodeWorkflows list wholesale (Phase 3 §10 v4). Workflows are named, reusable action chains that any node\'s event handler — or another workflow — invokes by id via a `callWorkflow` action; the compiler expands the chain INLINE at each call site (no emitted function), so runtime page-local state still belongs to the calling component scope. Pass the FULL list — workflows omitted from the JSON are deleted. Pass the literal string "null" or \'[]\' to clear all workflows. Shape: [{ id, name, pageId?, params?, actions }] where id is a non-empty unique string (referenced by callWorkflow.workflowId), name is a human label (editor/debug only, not emitted), pageId is an optional page scope used by editor/tool validation for page-local state, params (Phase 3 §10 v6, optional) is an array of unique identifier strings the workflow\'s expressions may reference, paramDefaults (Phase 3 §10 v7, optional) is an object mapping a subset of those parameter names to default expression strings — a callWorkflow that omits the arg for a parameter with a default uses the default (caller-scope expression) instead of being dropped, optionalParams (Phase 3 §10 v8, optional) is an array of declared parameter names that may be omitted even without a default (each resolves to the literal `undefined` in the body rather than dropping the call), and actions is an ActionDef array (same shape as a node\'s event handler chain — supports setState/navigate/setVariable/apiCall/supabase*/condition/delay/stop/toast/confirm/clipboard/trackEvent/stripeCheckout/stripeCustomerPortal and nested callWorkflow). To pass arguments, a callWorkflow action carries `args: { paramName: expressionString }` (caller-scope expressions); at compile time each parameter identifier in the workflow body is replaced by its argument expression. Every action is validated recursively; a malformed action or a duplicate id/param is rejected (no silent drops). Workflow existence + cycle (A→B→A) + missing/unknown argument checks happen at compile time (dropped with a warning), not here. One call → one undo entry. Example: set_workflows({ workflows_json: \'[{"id":"wf-notify","name":"Notify","params":["msg"],"actions":[{"id":"a1","kind":"toast","messageExpr":"msg","variant":"success"}]}]\' }) → { ok: true, data: { workflows: 1, actions: 1 } }. Clear example: set_workflows({ workflows_json: \'null\' }) → { ok: true, data: { workflows: 0, actions: 0 } }.',
  params: {
    workflows_json: {
      type: 'string',
      description:
        "JSON array [{ id, name, actions }], OR the literal string 'null' / '[]' to clear. actions may include { kind: 'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion', targetNodeId, trackId?, timeoutMs?, stopOnTimeout? }.",
      required: true
    }
  },
  execute: (figma, args, ctx): ModifyResult<{ workflows: number; actions: number }> => {
    const parsed = parseJSON(args.workflows_json, 'workflows_json')
    if (!parsed.ok) return fail(parsed.error)
    if (parsed.value === null) {
      applyPatchWithUndo(
        figma,
        graphOf(figma).rootId,
        { lowcodeWorkflows: undefined },
        'AI: set_workflows',
        ctx
      )
      return { ok: true, data: { workflows: 0, actions: 0 } }
    }
    const validPageIds = new Set(
      graphOf(figma)
        .getPages()
        .map((page) => page.id)
    )
    const r = validateWorkflows('workflows_json', parsed.value, validPageIds)
    if (!r.ok) return r
    const actions = r.workflows.reduce((n, wf) => n + wf.actions.length, 0)
    // An empty list ([]) clears the field — keep absent ≡ no workflows so .fig
    // output stays byte-identical (isNonEmpty gate on the serialize side).
    applyPatchWithUndo(
      figma,
      graphOf(figma).rootId,
      { lowcodeWorkflows: r.workflows.length > 0 ? r.workflows : undefined },
      'AI: set_workflows',
      ctx
    )
    return { ok: true, data: { workflows: r.workflows.length, actions } }
  }
})

export const setServerWorkflows = defineTool({
  name: 'set_server_workflows',
  mutates: true,
  description:
    'Replace the root lowcodeServerWorkflows list atomically. Prefer the native server_workflows array; server_workflows_json remains available for legacy clients, and exactly one input is required. Server workflows are separate from client workflows. Initial triggers are strictly { kind: "http", method: "POST", auth: "supabase-user" }; actions are httpRequest, supabaseQuery, supabaseMutation, condition, return, or callServerWorkflow. Runtime secrets must be referenced as { kind: "env", name: "UPPER_SNAKE_NAME" }; secret values and unknown fields are rejected. References, required call arguments, duplicate ids, and recursive call cycles are validated before mutation. Pass [] or legacy "null" to clear.',
  params: {
    server_workflows: {
      type: 'array',
      description:
        'Native array of ServerWorkflowDef objects. Prefer this form to avoid nested JSON escaping.'
    },
    server_workflows_json: {
      type: 'string',
      description:
        'Legacy JSON-string array of ServerWorkflowDef objects, or the literal null / [] to clear'
    }
  },
  execute: (figma, args, ctx): ModifyResult<{ workflows: number; actions: number }> => {
    if (args.server_workflows !== undefined && args.server_workflows_json !== undefined) {
      return fail('Provide exactly one of server_workflows or server_workflows_json, not both')
    }
    if (args.server_workflows === undefined && args.server_workflows_json === undefined) {
      return fail('Provide server_workflows or server_workflows_json')
    }
    let raw: unknown = args.server_workflows
    if (args.server_workflows_json !== undefined) {
      const parsed = parseJSON(args.server_workflows_json, 'server_workflows_json')
      if (!parsed.ok) return fail(parsed.error)
      raw = parsed.value
    }
    if (raw === null) {
      applyPatchWithUndo(
        figma,
        graphOf(figma).rootId,
        { lowcodeServerWorkflows: undefined },
        'AI: set_server_workflows',
        ctx
      )
      return { ok: true, data: { workflows: 0, actions: 0 } }
    }
    const valid = validateServerWorkflows(raw)
    if (!valid.ok) return valid
    const actionCount = valid.workflows.reduce(
      (count, workflow) => count + countServerWorkflowActions(workflow.actions),
      0
    )
    applyPatchWithUndo(
      figma,
      graphOf(figma).rootId,
      {
        lowcodeServerWorkflows: valid.workflows.length > 0 ? valid.workflows : undefined
      },
      'AI: set_server_workflows',
      ctx
    )
    return { ok: true, data: { workflows: valid.workflows.length, actions: actionCount } }
  }
})
