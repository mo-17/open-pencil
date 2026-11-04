import { previewDebugExpression } from '#compiler/adapters/preview-debug/instrument'
import { inferStateExpressionType, stateValueTypeGuard } from '#compiler/ir/state-values'
import type { IREventHandler, IRStateDecl } from '#compiler/ir/types'

import type { ExprAst } from '@open-pencil/lowcode'

import { scriptExpression, type VueEmitContext } from './shared'

type StateType = IRStateDecl['type']

function expressionType(
  ast: ExprAst,
  context: VueEmitContext,
  aliases: ReadonlyMap<string, string>,
  previousType: StateType | undefined
): StateType | undefined {
  return inferStateExpressionType(ast, (name) => {
    if (name === 'prev' && aliases.get(name) === '__opPrevious') return previousType
    if (aliases.get(name) !== context.identAliases.get(name)) return undefined
    return context.stateTypes.get(name) ?? context.docStateTypes.get(name)
  })
}

/** Unknown document/API/list values must match the declared destination before changing state. */
export function emitVueStateAssignment(
  stateName: string,
  expression: string,
  ast: ExprAst,
  target: StateType,
  context: VueEmitContext,
  aliases: ReadonlyMap<string, string>,
  functional = false
): string {
  if (expressionType(ast, context, aliases, functional ? target : undefined) === target)
    return `${stateName}.value = ${expression}`
  const value = '__opNextState'
  const valid = stateValueTypeGuard(target, value)
  const narrowed = target === 'object' ? `${value} as Record<string, unknown>` : value
  return `{ const ${value}: unknown = ${expression}; if (!(${valid})) throw new TypeError('State value does not match its declared type.'); ${stateName}.value = ${narrowed} }`
}

export function emitVueStateHandler(
  handler: Extract<IREventHandler, { kind: 'setState' }>,
  context: VueEmitContext,
  aliases: ReadonlyMap<string, string>
): string[] {
  const stateName = context.writableStateNames.get(handler.stateName)
  const targetType = context.stateTypes.get(handler.stateName)
  if (!stateName || !targetType) return []
  const expressionAliases = new Map(aliases)
  const functional = handler.mode === 'functional'
  if (functional) expressionAliases.set('prev', '__opPrevious')
  const expression = previewDebugExpression(
    scriptExpression(handler.ast, context.refNames, expressionAliases),
    context.devMode
  )
  const assignment = emitVueStateAssignment(
    stateName,
    expression,
    handler.ast,
    targetType,
    context,
    expressionAliases,
    functional
  )
  return [functional ? `{ const __opPrevious = ${stateName}.value; ${assignment} }` : assignment]
}
