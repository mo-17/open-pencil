import type { IRConditional, IRElement, IRModule, IRNode } from '#compiler/ir/types'

import { type ExprAst, parseExpression, PREV_IDENT } from '@open-pencil/lowcode'
import { type SceneNode } from '@open-pencil/scene-graph'

import { registerDocStateReads, unknownIdentifiers } from '../bindings'
import type { WalkCtx } from './context'

/** Phase 4 §17/§18: resolve one reactive expression (list offset / dynamic
 *  sort / upload path) through the same read-context checks as a filter — reject
 *  `$prev`, reject unknown identifiers, register doc-state reads. Returns the
 *  parsed AST + its references, or null (with a warning) on failure. */
export function collectVRTourBinding(node: SceneNode, module: IRModule | null, ctx: WalkCtx): void {
  if (module?.pluginId !== 'open-pencil.vr-tour' || module.moduleType !== 'vr-tour') return
  if (!node.bindings || !Object.hasOwn(node.bindings, 'panoramaUrl')) return
  const binding: unknown = Object.getOwnPropertyDescriptor(node.bindings, 'panoramaUrl')?.value
  // Presence is preserved even on failure: undefined is not the static URL.
  module.panoramaUrlExpr = { kind: 'ident', name: 'undefined' }
  if (
    !binding ||
    typeof binding !== 'object' ||
    !('kind' in binding) ||
    binding.kind !== 'expr' ||
    !('expr' in binding) ||
    typeof binding.expr !== 'string'
  ) {
    ctx.warnings.push({
      code: 'vr-tour-binding-invalid',
      message: 'VR panoramaUrl requires a read expression binding',
      nodeId: node.id
    })
    return
  }
  const resolved = resolveReactiveExpr(node, binding.expr, 'vr-tour-binding', ctx)
  if (resolved) module.panoramaUrlExpr = resolved.ast
}

export function resolveReactiveExpr(
  node: SceneNode,
  src: string,
  code: string,
  ctx: WalkCtx
): { ast: ExprAst; references: string[] } | null {
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    ctx.warnings.push({
      code: `${code}-invalid`,
      message: `${node.type} ${node.id} ${code} "${src}" → ${parsed.error}`,
      nodeId: node.id
    })
    return null
  }
  if (parsed.references.has(PREV_IDENT)) {
    ctx.warnings.push({
      code: `${code}-prev`,
      message: `${node.type} ${node.id} ${code} references ${PREV_IDENT}, which is only valid inside setState/setVariable`,
      nodeId: node.id
    })
    return null
  }
  const unknown = unknownIdentifiers(parsed.references, ctx.states, ctx.inScope, ctx.docStates)
  if (unknown.length > 0) {
    ctx.warnings.push({
      code: `${code}-unknown`,
      message: `${node.type} ${node.id} ${code} references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return null
  }
  registerDocStateReads(parsed.references, ctx.docStates, ctx.docStateReads)
  return { ast: parsed.ast, references: [...parsed.references] }
}

/**
 * Phase 2 §9: wrap an IRElement in an IRConditional when the source node
 * carries a non-empty `renderCondition`. Parse failures and unknown
 * identifiers degrade to the unwrapped element with a warning (decision
 * §9.2 #8 — keep the node visible so users can fix it in place).
 */
export function wrapConditional(node: SceneNode, element: IRElement, ctx: WalkCtx): IRNode {
  const src = node.renderCondition
  if (typeof src !== 'string' || src === '') return element
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    ctx.warnings.push({
      code: 'condition-invalid-expression',
      message: `node ${node.id} renderCondition "${src}" → ${parsed.error}`,
      nodeId: node.id
    })
    return element
  }
  if (parsed.references.has(PREV_IDENT)) {
    ctx.warnings.push({
      code: 'expression-prev-out-of-context',
      message: `node ${node.id} renderCondition references ${PREV_IDENT}; ${PREV_IDENT} is only valid inside setState / setVariable valueExpr`,
      nodeId: node.id
    })
    return element
  }
  const unknown = unknownIdentifiers(parsed.references, ctx.states, ctx.inScope, ctx.docStates)
  if (unknown.length > 0) {
    ctx.warnings.push({
      code: 'condition-unknown-identifier',
      message: `node ${node.id} renderCondition references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return element
  }
  // Phase 2 §4: a docState referenced by the condition needs a `useDocState`
  // local on the page.
  registerDocStateReads(parsed.references, ctx.docStates, ctx.docStateReads)
  const conditional: IRConditional = {
    kind: 'conditional',
    ast: parsed.ast,
    references: [...parsed.references],
    consequent: element
  }
  return conditional
}
