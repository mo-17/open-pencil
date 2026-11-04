import { parse, type Node } from 'acorn'
import { transform } from 'sucrase'

import { REKA_ELEMENTS } from './behaviours'
import { DESIGN_JSX_ELEMENTS } from './elements'
import { designJSXHelpers } from './helpers'
import * as React from './mini-react'
import { designVar, defineVars } from './variables'

type ASTNode = Node & Record<string, unknown>

interface SafeEvaluatedObject {
  [key: string]: unknown
}

const MAX_SAFE_EXPRESSION_DEPTH = 128
const MAX_SAFE_LAYER_REFS = 4096
const RESERVED_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const TAG_ALIASES = new Map<string, string>([
  ...DESIGN_JSX_ELEMENTS.map(({ name, runtimeType }): [string, string] => [name, runtimeType]),
  ['Frame', 'frame'],
  ['Text', 'text'],
  ['Span', 'text-span'],
  ['Paragraph', 'text-paragraph'],
  ['Rectangle', 'rectangle'],
  ['Ellipse', 'ellipse'],
  ['Line', 'line'],
  ['Star', 'star'],
  ['Polygon', 'polygon'],
  ['Vector', 'vector'],
  ['Group', 'group'],
  ['Section', 'section'],
  ['View', 'frame'],
  ['Rect', 'rectangle'],
  ['Component', 'component'],
  ['ComponentSet', 'component-set'],
  ['Instance', 'instance'],
  ['Button', 'button'],
  ['Input', 'input'],
  ['Select', 'select'],
  ['Checkbox', 'checkbox'],
  ['Form', 'form'],
  ['List', 'list'],
  ['Radio', 'radio'],
  ['Textarea', 'textarea'],
  ['DatePicker', 'datepicker'],
  ['Switch', 'switch'],
  ['Icon', 'icon'],
  ['__frag', '']
])

const TRANSFORM_OPTIONS = {
  transforms: ['typescript', 'jsx'] as Array<'typescript' | 'jsx'>,
  jsxPragma: '__h',
  jsxFragmentPragma: '__frag',
  production: true
}

function unsafe(reason: string): never {
  throw new TypeError(`Design JSX is unsafe: ${reason}`)
}

function isNode(value: unknown): value is ASTNode {
  return value !== null && typeof value === 'object' && typeof (value as ASTNode).type === 'string'
}

function requireNode(value: unknown, field: string): ASTNode {
  if (!isNode(value)) unsafe(`${field} is malformed`)
  return value
}

function identifierName(node: ASTNode): string {
  if (node.type !== 'Identifier' || typeof node.name !== 'string') {
    return unsafe('identifier is malformed')
  }
  return node.name
}

function literalValue(node: ASTNode): unknown {
  if (node.type !== 'Literal') unsafe('literal is malformed')
  const value = node.value
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return value
  }
  return unsafe('only finite JSON-like literals are allowed')
}

function objectKey(node: ASTNode): string {
  let value: unknown
  if (node.type === 'Identifier') {
    value = identifierName(node)
  } else if (node.type === 'Literal') {
    value = literalValue(node)
  } else {
    return unsafe('object key must be a literal or identifier')
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return unsafe('object key must be text or a number')
  }
  const key = String(value)
  if (RESERVED_OBJECT_KEYS.has(key)) unsafe(`reserved object key "${key}" is not allowed`)
  return key
}

function transformedExpression(source: string): string {
  return transform(`return (${source})`, TRANSFORM_OPTIONS).code
}

function transformSafeInput(source: string): string {
  try {
    return transformedExpression(source)
  } catch (expressionError) {
    const fragment = () => {
      try {
        return transformedExpression(`<>${source}</>`)
      } catch {
        throw expressionError
      }
    }
    try {
      const code = transform(source, TRANSFORM_OPTIONS).code
      const program = parse(code, { allowReturnOutsideFunction: true, ecmaVersion: 'latest' })
      if (program.body.some((statement) => statement.type !== 'ExpressionStatement')) return code
    } catch {
      return fragment()
    }
    return fragment()
  }
}

class SafeExpressionEvaluator {
  #depth = 0
  constructor(
    private readonly helpers: ReturnType<typeof designJSXHelpers> & {
      designVar: typeof designVar
      defineVars: typeof defineVars
    },
    private readonly layerRefs: ReadonlyMap<string, unknown> = new Map()
  ) {}

  evaluate(node: ASTNode): unknown {
    this.#depth++
    if (this.#depth > MAX_SAFE_EXPRESSION_DEPTH) unsafe('expression nesting is too deep')
    try {
      switch (node.type) {
        case 'Literal':
          return literalValue(node)
        case 'Identifier': {
          const name = identifierName(node)
          if (name === 'undefined') return undefined
          if (!this.layerRefs.has(name)) return unsafe('identifier must name a declared value')
          return this.layerRefs.get(name)
        }
        case 'TemplateLiteral': {
          if (
            !Array.isArray(node.expressions) ||
            node.expressions.length !== 0 ||
            !Array.isArray(node.quasis) ||
            node.quasis.length !== 1
          ) {
            return unsafe('template interpolation is not allowed')
          }
          const part = requireNode(node.quasis[0], 'template text')
          const value = part.value
          if (
            !value ||
            typeof value !== 'object' ||
            !('cooked' in value) ||
            typeof value.cooked !== 'string'
          )
            return unsafe('template text is malformed')
          return value.cooked
        }
        case 'ArrayExpression':
          return this.#array(node)
        case 'ObjectExpression':
          return this.#object(node)
        case 'UnaryExpression':
          return this.#unary(node)
        case 'CallExpression':
          return this.#call(node)
        case 'MemberExpression':
          return this.#member(node)
        default:
          return unsafe(`expression type ${node.type} is not allowed`)
      }
    } finally {
      this.#depth--
    }
  }

  #array(node: ASTNode): unknown[] {
    if (!Array.isArray(node.elements)) unsafe('array is malformed')
    return node.elements.map((element) => {
      if (element === null) return unsafe('array holes are not allowed')
      const child = requireNode(element, 'array element')
      if (child.type === 'SpreadElement') return unsafe('array spreads are not allowed')
      return this.evaluate(child)
    })
  }

  #object(node: ASTNode): SafeEvaluatedObject {
    if (!Array.isArray(node.properties)) unsafe('object is malformed')
    const result = Object.create(null) as SafeEvaluatedObject
    for (const rawProperty of node.properties) {
      const property = requireNode(rawProperty, 'object property')
      if (
        property.type !== 'Property' ||
        property.kind !== 'init' ||
        property.method === true ||
        property.computed === true ||
        property.shorthand === true
      ) {
        unsafe('only plain object fields are allowed')
      }
      const key = objectKey(requireNode(property.key, 'object key'))
      if (Object.hasOwn(result, key)) unsafe(`duplicate object key "${key}" is not allowed`)
      result[key] = this.evaluate(requireNode(property.value, 'object value'))
    }
    return result
  }

  #unary(node: ASTNode): number {
    if (node.operator !== '-' && node.operator !== '+') {
      return unsafe(`unary operator ${String(node.operator)} is not allowed`)
    }
    const value = this.evaluate(requireNode(node.argument, 'unary argument'))
    if (typeof value !== 'number') unsafe('unary signs require a numeric literal')
    const result = node.operator === '-' ? -value : value
    if (!Number.isFinite(result)) unsafe('number must be finite')
    return result
  }

  #call(node: ASTNode): unknown {
    if (node.optional === true) unsafe('optional calls are not allowed')
    const callee = requireNode(node.callee, 'call target')
    if (callee.type !== 'Identifier') unsafe('only approved helper calls are allowed')
    if (!Array.isArray(node.arguments)) unsafe('call arguments are malformed')
    const name = identifierName(callee)
    if (name === '__h' || name === 'undefined') return this.#createElement(node.arguments)

    if (!Object.hasOwn(this.helpers, name)) {
      return unsafe(`call to ${name} is not allowed`)
    }
    const args = node.arguments.map((argument) => {
      const value = requireNode(argument, 'helper argument')
      if (value.type === 'SpreadElement') unsafe('argument spreads are not allowed')
      return this.evaluate(value)
    })
    const helper = this.helpers[name as keyof SafeExpressionEvaluator['helpers']] as (
      ...values: unknown[]
    ) => unknown
    return helper(...args)
  }

  #createElement(rawArguments: unknown[]): React.ReactElement {
    if (rawArguments.length < 2) unsafe('JSX element is malformed')
    const tagNode = requireNode(rawArguments[0], 'JSX tag')
    let tagName: string
    if (tagNode.type === 'Literal') {
      const value = literalValue(tagNode)
      if (typeof value !== 'string') unsafe('JSX tag must be text')
      tagName = value
    } else if (tagNode.type === 'Identifier') {
      const alias = TAG_ALIASES.get(identifierName(tagNode))
      if (alias === undefined) unsafe(`JSX tag ${identifierName(tagNode)} is not allowed`)
      tagName = alias
    } else if (
      tagNode.type === 'MemberExpression' &&
      tagNode.computed !== true &&
      tagNode.optional !== true
    ) {
      const namespace = identifierName(requireNode(tagNode.object, 'JSX namespace'))
      const part = identifierName(requireNode(tagNode.property, 'JSX part'))
      if (!Object.hasOwn(REKA_ELEMENTS, namespace))
        unsafe(`JSX tag ${namespace}.${part} is not allowed`)
      const parts = REKA_ELEMENTS[namespace]
      if (!Object.hasOwn(parts, part)) unsafe(`JSX tag ${namespace}.${part} is not allowed`)
      tagName = `${namespace}.${part}`
    } else {
      return unsafe('dynamic JSX tags are not allowed')
    }

    const propsNode = requireNode(rawArguments[1], 'JSX props')
    const rawProps = this.evaluate(propsNode)
    if (rawProps !== null && (typeof rawProps !== 'object' || Array.isArray(rawProps))) {
      unsafe('JSX props must be a plain object')
    }
    const props = rawProps as SafeEvaluatedObject | null
    const children = rawArguments.slice(2).map((argument) => {
      const child = requireNode(argument, 'JSX child')
      if (child.type === 'SpreadElement') unsafe('JSX child spreads are not allowed')
      return this.evaluate(child) as React.ReactNode
    })
    return React.createElement(tagName, props, ...children)
  }

  #member(node: ASTNode): unknown {
    if (node.optional === true) unsafe('optional member access is not allowed')
    const ownerNode = requireNode(node.object, 'member owner')
    if (
      ownerNode.type !== 'Identifier' &&
      ownerNode.type !== 'CallExpression' &&
      ownerNode.type !== 'MemberExpression'
    )
      return unsafe('member owner is not declarative')

    const propertyNode = requireNode(node.property, 'member property')
    const key = node.computed === true ? objectKey(propertyNode) : identifierName(propertyNode)
    if (RESERVED_OBJECT_KEYS.has(key)) unsafe(`reserved member "${key}" is not allowed`)
    const owner = this.evaluate(ownerNode)
    if (owner === null || typeof owner !== 'object' || !Object.hasOwn(owner, key)) {
      return unsafe(`defineVars(...) has no own member "${key}"`)
    }
    return (owner as SafeEvaluatedObject)[key]
  }
}

export function parseSafeDesignJSX(source: string, warnings: string[] = []): unknown {
  const code = transformSafeInput(source)
  const program = parse(code, {
    allowReturnOutsideFunction: true,
    ecmaVersion: 'latest',
    sourceType: 'script'
  })
  const helpers = { ...designJSXHelpers(warnings), designVar, defineVars }
  const layerRefs = new Map<string, unknown>()
  const returned = program.body.at(-1)
  if (returned?.type !== 'ReturnStatement') return unsafe('input must return one JSX expression')
  for (const statement of program.body.slice(0, -1)) {
    const declaration = requireNode(statement, 'layer ref declaration')
    if (
      declaration.type !== 'VariableDeclaration' ||
      declaration.kind !== 'const' ||
      !Array.isArray(declaration.declarations) ||
      declaration.declarations.length !== 1
    ) {
      return unsafe('only const declarative values may precede JSX')
    }
    if (layerRefs.size >= MAX_SAFE_LAYER_REFS) return unsafe('too many layer refs')
    const entry = requireNode(declaration.declarations[0], 'layer ref binding')
    const name = identifierName(requireNode(entry.id, 'layer ref name'))
    if (
      layerRefs.has(name) ||
      RESERVED_OBJECT_KEYS.has(name) ||
      Object.hasOwn(helpers, name) ||
      TAG_ALIASES.has(name) ||
      name === '__h' ||
      name === 'undefined'
    )
      return unsafe('reserved or duplicate layer ref name')
    const init = requireNode(entry.init, 'declarative initializer')
    layerRefs.set(name, new SafeExpressionEvaluator(helpers, layerRefs).evaluate(init))
  }
  return new SafeExpressionEvaluator(helpers, layerRefs).evaluate(
    requireNode((returned as ASTNode).argument, 'return value')
  )
}
