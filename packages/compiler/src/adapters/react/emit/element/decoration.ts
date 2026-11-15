import { reactFormResetAttribute } from '#compiler/adapters/form-reset'
import { motionDriverToken } from '#compiler/adapters/react/motion/drivers'
import type { IRElement, IRPrototypeDecoration } from '#compiler/ir/types'

import { escapeAttr } from './literals'

export function formResetAttribute(node: IRElement): string {
  if (node.tag !== 'form') return ''
  const fields = node.formResetFields ?? []
  const validationKeys = node.formValidationKeys ?? []
  if (fields.length === 0 && validationKeys.length === 0) return ''
  return reactFormResetAttribute(fields, validationKeys)
}

export function motionSceneOwnerAttrs(node: IRElement): string {
  return node.motionScene ? `data-op-motion-scene-owner="${escapeAttr(node.sourceId)}"` : ''
}

export function motionDriverAttrs(node: IRElement): string {
  return node.motionDrivers
    ? `data-op-motion-drivers="${motionDriverToken(node.motionDrivers)}" data-op-motion-scope`
    : ''
}

export function generatedEffectAttrs(node: IRElement): string {
  if (!node.generatedEffect) return ''
  return [
    `data-op-generated-effect="${escapeAttr(JSON.stringify(node.generatedEffect))}"`,
    `data-op-generated-effect-node="${escapeAttr(node.sourceId)}"`
  ].join(' ')
}

export function prototypeAttrs(node: IRElement): string {
  const runtimeNode =
    node.prototype || node.transitionKey || node.prototypeTarget || node.prototypeOverlayTarget
  if (!runtimeNode) return ''
  const attrs = [prototypeValueAttr('data-op-prototype-node', node.sourceId, node.prototypeScope)]
  if (node.prototype) attrs.push('data-op-prototype-source')
  if (hasClickPrototype(node.prototype) && !NATIVE_CLICK_TAGS.has(node.tag)) {
    attrs.push('data-op-prototype-keyboard')
    if (!Object.hasOwn(node.attrs, 'role')) attrs.push('role="button"')
    if (!Object.hasOwn(node.attrs, 'tabIndex') && !Object.hasOwn(node.attrs, 'tabindex')) {
      attrs.push('tabIndex={0}')
    }
  }
  if (node.transitionKey) {
    attrs.push(
      prototypeValueAttr('data-op-transition-key', node.transitionKey, node.prototypeScope)
    )
  }
  if (node.prototypeOverlayTarget) {
    attrs.push('data-op-prototype-overlay-target', 'hidden')
  }
  return attrs.join(' ')
}

function prototypeValueAttr(name: string, value: string, scoped: true | undefined): string {
  return scoped
    ? `${name}={${scopedPrototypeValueExpression(value)}}`
    : `${name}="${escapeAttr(value)}"`
}

export function scopedPrototypeValueExpression(value: string): string {
  return `JSON.stringify([__opPrototypeScope, ${JSON.stringify(value)}])`
}

const NATIVE_CLICK_TAGS: ReadonlySet<string> = new Set([
  'a',
  'button',
  'input',
  'select',
  'summary',
  'textarea'
])

function hasClickPrototype(prototype: IRPrototypeDecoration['prototype']): boolean {
  return prototype?.connections.some(({ trigger }) => trigger.kind === 'click') ?? false
}

export function componentRefPrototypeAttrs(
  node: IRPrototypeDecoration & { sourceId: string }
): string[] {
  const runtimeNode =
    node.prototype || node.transitionKey || node.prototypeTarget || node.prototypeOverlayTarget
  if (!runtimeNode) return []
  return [
    componentPrototypeProp('__opPrototypeNode', node.sourceId, node.prototypeScope),
    ...(node.prototype ? ['__opPrototypeSource'] : []),
    ...(hasClickPrototype(node.prototype) ? ['__opPrototypeKeyboard'] : []),
    ...(node.transitionKey
      ? [componentPrototypeProp('__opTransitionKey', node.transitionKey, node.prototypeScope)]
      : []),
    ...(node.prototypeOverlayTarget ? ['__opPrototypeOverlayTarget'] : [])
  ]
}

function componentPrototypeProp(name: string, value: string, scoped: true | undefined): string {
  return scoped
    ? `${name}={${scopedPrototypeValueExpression(value)}}`
    : `${name}="${escapeAttr(value)}"`
}
