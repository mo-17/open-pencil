import type {
  IRClipboardHandler,
  IRDelayHandler,
  IRTrackEventHandler,
  IRToastHandler,
  IRWarning
} from '#compiler/ir/types'

import { type ExprAst, parseExpression } from '@open-pencil/lowcode'
import type { ActionDef, EventName, SceneNode } from '@open-pencil/scene-graph'

import { registerDocStateReads } from '../expression-scope'
import type { ResolveCtx } from './context'
import { checkExprRefs } from './targets'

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

export const CONDITION_DESC: ExprActionDesc = {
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

export const CONFIRM_DESC: ExprActionDesc = {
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
export function lowerActionExpr(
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

/** Phase 3 §10: lower a `delay` action. `ms` must be a finite, non-negative
 *  number; anything else drops the handler with a warning. */
export function resolveDelay(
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
export function resolveToast(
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

/** Phase 3 §10 v3: lower a `clipboard` action. `valueExpr` is parsed like a
 *  toast message (read context) so the copied text can interpolate state /
 *  docState / `$currentUser`; an empty / unparseable value drops the handler
 *  with a warning. */
export function resolveClipboard(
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
export function resolveTrackEvent(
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
