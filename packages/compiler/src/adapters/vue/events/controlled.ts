import { previewDebugStep } from '#compiler/adapters/preview-debug/instrument'
import type { IRElement } from '#compiler/ir/types'

import { vueValidationKeyBinding } from '../lowcode/validation'
import {
  scriptExpression,
  scriptJSON,
  withLocalAliases,
  type VueEmitContext,
  type VueLocalBinding
} from '../shared'

export function controlledWritePrelude(
  controlled: NonNullable<IRElement['controlled']>,
  raw: string,
  fieldValidationKey: string | undefined,
  context: VueEmitContext
): string[] {
  const validationKey = fieldValidationKey ?? controlled.validationKey
  const numeric = controlled.write.targetType === 'number'
  // Group toggles read the current array; evaluate before the synchronous Vue
  // write so validation does not append/remove the option a second time.
  let nextValue = raw
  const prelude: string[] = []
  if (numeric) {
    nextValue = '__opNextNumber'
    prelude.push(`const __opNextNumber = ${raw}`)
  } else if (controlled.validationKey) {
    nextValue = '__opNextValue'
    prelude.push(`const __opNextValue = ${raw}`)
  }
  const write = controlledWriteStatement(controlled, context, nextValue)
  const changed = previewDebugStep(context.devMode, 'state', controlled.write.name, 'changed')
  if (numeric) {
    prelude.push(
      context.devMode
        ? `if (__opNextNumber !== undefined) { ${write}; ${changed} }`
        : `if (__opNextNumber !== undefined) ${write}`
    )
  } else prelude.push(context.devMode ? `${write}; ${changed}` : write)
  if (validationKey) {
    const key = vueValidationKeyBinding(context, validationKey)
    prelude.push(
      numeric ? vueNumericDraftValidation(key) : `__validateFieldValue(${key}, ${nextValue})`
    )
  }
  return prelude
}

export function vueNumericDraftValidation(key: string): string {
  const input = '(__opEvent.target as HTMLInputElement)'
  return `if (${input}.validity.badInput || ${input}.validity.customError) { __fieldErrors.value = { ...__fieldErrors.value, [${key}]: ${input}.validationMessage || 'Invalid number' } } else { __validateFieldValue(${key}, ${input}.value) }`
}

function controlledWriteStatement(
  controlled: NonNullable<IRElement['controlled']>,
  context: VueEmitContext,
  raw: string
): string {
  if (controlled.write.kind === 'docState') {
    return `__setDocState(${scriptJSON(controlled.write.name)}, ${raw})`
  }
  if (!context.writableStateNames.has(controlled.write.name)) {
    context.warnings.push({
      code: 'vue-state-write-unavailable',
      message: `Vue output omitted a write to unavailable page state '${controlled.write.name}'.`
    })
    return 'void 0'
  }
  return `${context.writableStateNames.get(controlled.write.name)}.value = ${raw}`
}

export function controlledOptionValue(
  node: IRElement,
  context: VueEmitContext,
  locals: readonly VueLocalBinding[]
): { template: string; script: string } {
  const value = node.attrs.value
  context.expressionIndex += 1
  const name = `__opOption_${context.expressionIndex}`
  if (typeof value === 'object' && value.kind === 'exprAttr') {
    const aliases = withLocalAliases(context.identAliases, locals)
    const script = scriptExpression(value.ast, context.refNames, aliases)
    if (locals.length === 0) {
      context.templateBindings.push(`const ${name} = __vueComputed(() => ${script})`)
      return { template: name, script }
    }
    const params = locals.map((local) => `${local.alias}: any`).join(', ')
    const args = locals.map((local) => local.alias).join(', ')
    context.templateBindings.push(`const ${name} = (${params}) => ${script}`)
    return {
      template: `${name}(${args})`,
      script
    }
  }
  let literal: string | number | boolean = ''
  if (typeof value === 'object' && value.kind === 'intlMessage') literal = value.defaultMessage
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    literal = value
  }
  const source = scriptJSON(literal)
  context.templateBindings.push(`const ${name} = ${source}`)
  return { template: name, script: source }
}
