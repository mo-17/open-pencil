import { type ExprAst, parseExpression } from '@open-pencil/lowcode'
import type { CallWorkflowAction, WorkflowDef } from '@open-pencil/scene-graph'

import { registerDocStateReads } from '../expression-scope'
import { type ResolveCtx } from './context'
import { checkExprRefs } from './targets'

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
export function bindWorkflowArgs(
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
