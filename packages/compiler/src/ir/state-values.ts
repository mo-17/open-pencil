import type { ExprAst } from '@open-pencil/lowcode'

import type { IRStateDecl } from './types'

type StateType = IRStateDecl['type']

/** Infer only expression results whose scalar/container type is statically known. */
export function inferStateExpressionType(
  ast: ExprAst,
  identifierType: (name: string) => StateType | undefined
): StateType | undefined {
  const type = (value: ExprAst) => inferStateExpressionType(value, identifierType)
  if (ast.kind === 'number' || ast.kind === 'string') return ast.kind
  if (ast.kind === 'template') return 'string'
  if (ast.kind === 'ident') {
    if (['true', 'false'].includes(ast.name)) return 'boolean'
    return identifierType(ast.name)
  }
  if (ast.kind === 'member') {
    const parent = type(ast.object)
    return ast.property === 'length' && (parent === 'string' || parent === 'array')
      ? 'number'
      : undefined
  }
  if (ast.kind === 'unary') {
    if (ast.op === '!') return 'boolean'
    return type(ast.arg) === 'number' ? 'number' : undefined
  }
  if (ast.kind === 'ternary') {
    const consequent = type(ast.consequent)
    return consequent === type(ast.alternate) ? consequent : undefined
  }
  return binaryStateExpressionType(ast, type(ast.left), type(ast.right))
}

function binaryStateExpressionType(
  ast: Extract<ExprAst, { kind: 'binary' }>,
  left: StateType | undefined,
  right: StateType | undefined
): StateType | undefined {
  if (ast.op === '&&' || ast.op === '||') return left === right ? left : undefined
  if (['===', '!==', '==', '!=', '<', '>', '<=', '>='].includes(ast.op)) return 'boolean'
  if (ast.op === '+' && (left === 'string' || right === 'string')) return 'string'
  return left === 'number' && right === 'number' ? 'number' : undefined
}

export function stateValueTypeGuard(target: StateType, value: string): string {
  if (target === 'array') return `Array.isArray(${value})`
  if (target === 'object')
    return `${value} !== null && typeof ${value} === 'object' && !Array.isArray(${value}) && [Object.prototype, null].includes(Object.getPrototypeOf(${value}))`
  return `typeof ${value} === '${target}'`
}
