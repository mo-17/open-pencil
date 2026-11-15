import { emitVueBackendListStatus } from '#compiler/adapters/backend-client/list-status'
import type { IRElement, IRNode } from '#compiler/ir/types'

import { appendAll } from '@open-pencil/scene-graph/arrays'

import { emitVueElementAttributes, emitVueStyleExpression } from '../element-attributes'
import { emitEventAttributes } from '../events'
import { safeVueTag, VUE_VOID_TAGS } from '../html'
import { vueValidationErrorExpression, vueValidationKeyBinding } from '../lowcode/validation'
import { emitVueValidationSummary } from '../lowcode/validation/summary'
import { emitVueModuleElement } from '../modules/emit'
import { findVueModuleAdapter } from '../modules/registry'
import { vueSelectOptionsBinding } from '../select/options'
import {
  componentPropAlias,
  createLocalBinding,
  escapeAttr,
  escapeStaticText,
  scopedIdentifier,
  scriptExpression,
  scriptJSON,
  templateExpression,
  withLocalAliases,
  type VueEmitContext,
  type VueLocalBinding
} from '../shared'

export function emitNodes(
  nodes: readonly IRNode[],
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  return nodes.map((node) => emitNode(node, context, indent, locals)).join('')
}

function emitNode(
  node: IRNode,
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  const pad = '  '.repeat(indent)
  switch (node.kind) {
    case 'text':
      return `${pad}${escapeStaticText(node.value)}\n`
    case 'expression': {
      context.expressionIndex += 1
      const name = `__opTextExpr_${context.expressionIndex}`
      const fallback = node.fallback === undefined ? '' : ` ?? ${scriptJSON(node.fallback)}`
      const aliases = withLocalAliases(context.identAliases, locals)
      const expression = scriptExpression(node.ast, context.refNames, aliases)
      if (locals.length === 0) {
        context.templateBindings.push(
          `const ${name} = __vueComputed(() => ${expression}${fallback})`
        )
        return `${pad}{{ ${name} }}\n`
      }
      const params = locals.map((local) => `${local.alias}: any`).join(', ')
      const args = locals.map((local) => local.alias).join(', ')
      context.templateBindings.push(`const ${name} = (${params}) => ${expression}${fallback}`)
      return `${pad}{{ ${name}(${args}) }}\n`
    }
    case 'conditional':
      return `${pad}<template v-if="${escapeAttr(templateExpression(node.ast, context.identAliases, locals))}">\n${emitNode(
        node.consequent,
        context,
        indent + 1,
        locals
      )}${pad}</template>\n`
    case 'list': {
      const item = createLocalBinding(node.itemName, locals.length)
      const index = createLocalBinding(node.indexName, locals.length + 1)
      index.iterationIndex = true
      const nextLocals = [...locals, item, index]
      const arrayName =
        context.listAliases.get(node.arrayName) ??
        scopedIdentifier(node.arrayName, context.identAliases, locals)
      const expression = `(${arrayName} ?? [])`
      return (
        emitVueBackendListStatus(node, arrayName, indent) +
        `${pad}<template v-for="(${item.alias}, ${index.alias}) in ${escapeAttr(expression)}" :key="${escapeAttr(index.alias)}">\n${emitNode(
          node.template,
          context,
          indent + 1,
          nextLocals
        )}${pad}</template>\n`
      )
    }
    case 'componentRef': {
      const attrs: string[] = []
      if (node.className) attrs.push(`class="${escapeAttr(node.className)}"`)
      if (node.styleAttr)
        attrs.push(`:style="${escapeAttr(emitVueStyleExpression(node.styleAttr, context))}"`)
      if (context.devMode) attrs.push(`data-node-id="${escapeAttr(node.sourceId)}"`)
      for (const prop of node.props) {
        const propName = componentPropAlias(prop.name)
        if (typeof prop.value === 'string') {
          attrs.push(`${propName}="${escapeAttr(prop.value)}"`)
        } else if (prop.kind === 'style') {
          attrs.push(
            `:${propName}="${escapeAttr(
              emitVueStyleExpression({ kind: 'styleAttr', declarations: prop.value }, context)
            )}"`
          )
        } else {
          attrs.push(`:${propName}="${escapeAttr(scriptJSON(prop.value))}"`)
        }
      }
      appendAll(attrs, emitEventAttributes(node.events, context, node.sourceId, locals))
      const component = context.componentAliases.get(node.name) ?? node.name
      return `${pad}<${component}${attrs.length ? ` ${attrs.join(' ')}` : ''} />\n`
    }
    case 'element':
      return emitElement(node, context, indent, locals)
  }
  throw new Error('Unsupported Vue IR node')
}

function emitElement(
  node: IRElement,
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  const element = emitElementCore(node, context, indent, locals)
  if (!node.validation) return element
  return `${element}${emitValidationError(node.validation.key, context, indent, locals)}`
}

function emitElementCore(
  node: IRElement,
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  const moduleAdapter = node.module ? findVueModuleAdapter(node.module) : null
  if (moduleAdapter) {
    return emitVueModuleElement(node, moduleAdapter, context, indent, {
      locals,
      attrs: emitVueElementAttributes(node, context, locals),
      renderChildren: (nodes, childIndent) => emitNodes(nodes, context, childIndent, locals)
    })
  }
  const pad = '  '.repeat(indent)
  let tagName = node.tag
  if (node.image) tagName = 'img'
  if (node.link) tagName = 'a'
  const tag = safeVueTag(tagName)
  const attrs = emitVueElementAttributes(node, context, locals)
  const enhancedInput = emitVueEnhancedInput(node, context, pad, attrs)
  if (enhancedInput !== null) return enhancedInput
  if (node.tag === 'select' && node.selectFeatures) {
    attrs.push(
      `:options="${escapeAttr(vueSelectOptionsBinding(node, context, locals))}"`,
      `:show-search="${node.selectFeatures.showSearch}"`,
      `:virtual="${node.selectFeatures.virtual}"`
    )
    return `${pad}<OpEnhancedSelect${attrs.length ? ` ${attrs.join(' ')}` : ''} />\n`
  }
  const open = `${pad}<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}`
  if (VUE_VOID_TAGS.has(tag)) return `${open} />\n`
  if (node.rawHtml !== undefined) return `${open}></${tag}>\n`
  const children = emitNodes(node.children, context, indent + 1, locals)
  const summary =
    node.formValidationSummary && node.formValidationKeys
      ? emitVueValidationSummary(
          node.formValidationKeys,
          node.formValidationSummary.title,
          context,
          indent + 1,
          node.formValidationMountedOnly
        )
      : ''
  return `${open}>\n${summary}${children}${pad}</${tag}>\n`
}

function emitVueEnhancedInput(
  node: IRElement,
  context: VueEmitContext,
  pad: string,
  attrs: string[]
): string | null {
  if (node.tag !== 'input') return null
  let component: string
  if (node.inputControl) {
    const binding = `__opInputControl_${++context.expressionIndex}`
    context.templateBindings.push(`const ${binding} = ${scriptJSON(node.inputControl)} as const`)
    attrs.push(`:config="${binding}"`)
    component = 'OpInputControl'
  } else if (node.inputSuggestions) {
    const binding = `__opSuggestions_${++context.expressionIndex}`
    context.templateBindings.push(`const ${binding} = ${scriptJSON(node.inputSuggestions)}`)
    attrs.push(`:suggestions="${binding}"`)
    component = 'OpAutocomplete'
  } else if (node.controlled?.write.targetType === 'number') {
    component = 'OpNumberInput'
  } else return null
  appendVueInputResetProps(node, attrs)
  return `${pad}<${component}${attrs.length ? ` ${attrs.join(' ')}` : ''} />\n`
}

function appendVueInputResetProps(node: IRElement, attrs: string[]): void {
  if (node.controlled)
    attrs.push(
      `form-reset-field-key="${escapeAttr(`${node.controlled.write.kind}:${node.controlled.write.name}`)}"`
    )
  if (node.validation)
    attrs.push(
      `@external-rebase="${escapeAttr(`__resetFieldValidation(${scriptJSON(node.validation.key)})`)}"`
    )
}

function emitValidationError(
  key: string,
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  const pad = '  '.repeat(indent)
  const binding = vueValidationKeyBinding(context, key)
  const id = vueValidationErrorExpression(key, locals)
  return `${pad}<p v-if="${binding} in __fieldErrors && __fieldErrors[${binding}]" :id="${id}" class="openpencil-validation-error" role="alert">{{ __fieldErrors[${binding}] }}</p>\n`
}

export function referencedComponents(nodes: readonly IRNode[]): string[] {
  const names = new Set<string>()
  const visit = (node: IRNode): void => {
    if (node.kind === 'componentRef') {
      names.add(node.name)
      return
    }
    if (node.kind === 'conditional') return visit(node.consequent)
    if (node.kind === 'list') return visit(node.template)
    if (node.kind === 'element') node.children.forEach(visit)
  }
  nodes.forEach(visit)
  return [...names].sort((a, b) => a.localeCompare(b))
}
