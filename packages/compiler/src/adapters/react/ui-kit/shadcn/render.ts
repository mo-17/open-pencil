import { validationErrorExpression } from '#compiler/adapters/form-validation'
import { controlledWriteCall } from '#compiler/adapters/react/emit/element'
import { emitEventHandler } from '#compiler/adapters/react/emit/event'
import { VALIDATION_INVALID_FIELD_CLASS } from '#compiler/adapters/react/lowcode/validation'
import { motionDriverToken } from '#compiler/adapters/react/motion/drivers'
import { motionToken } from '#compiler/adapters/react/motion/key'
import type { IRAttrValue, IRControlledInput, IRElement, IRNode } from '#compiler/ir/types'

import { emitExpression } from '@open-pencil/lowcode'

import type { KitEmitCtx } from '../types'
import { controlAttrParts } from './control-attrs'

/** Space-prefixed attribute list, or '' when empty. */
function attrSuffix(parts: readonly string[]): string {
  return parts.length > 0 ? ' ' + parts.join(' ') : ''
}

interface SelectOption {
  className?: string
  disabled?: boolean
  value: string
  valueExpr?: string
  labelNode: IRNode | undefined
}

function optionValue(value: IRAttrValue | undefined): { value: string; valueExpr?: string } {
  if (typeof value === 'string') return { value }
  if (typeof value === 'object' && value.kind === 'exprAttr') {
    return { value: '', valueExpr: emitExpression(value.ast) }
  }
  return { value: '' }
}

function optionValueCode(o: SelectOption): string {
  return o.valueExpr ?? JSON.stringify(o.value)
}

function selectItemValueAttr(o: SelectOption, ctx: KitEmitCtx): string {
  const value =
    o.valueExpr !== undefined ? `value={${o.valueExpr}}` : `value="${ctx.escapeAttr(o.value)}"`
  return (
    value +
    (o.disabled ? ' disabled' : '') +
    (o.className ? ` className="${ctx.escapeAttr(o.className)}"` : '')
  )
}

/** SELECT children are `<option value>{label}</option>` — extract value + label. */
function selectOptions(children: readonly IRNode[]): SelectOption[] {
  const out: SelectOption[] = []
  for (const child of children) {
    if (child.kind !== 'element' || child.tag !== 'option') continue
    out.push({
      ...optionValue(child.attrs.value),
      className: child.className,
      disabled: child.attrs.disabled === true,
      labelNode: child.children[0]
    })
  }
  return out
}

function selectOptionFromTemplate(node: IRNode): SelectOption | null {
  if (node.kind !== 'element' || node.tag !== 'option') return null
  return {
    ...optionValue(node.attrs.value),
    disabled: node.attrs.disabled === true,
    labelNode: node.children[0]
  }
}

function selectOptionLists(children: readonly IRNode[], ctx: KitEmitCtx, pad: string): string[] {
  const out: string[] = []
  const innerPad = `${pad}  `
  for (const child of children) {
    if (child.kind !== 'list') continue
    const option = selectOptionFromTemplate(child.template)
    if (!option) continue
    const label = option.labelNode ? ctx.emitChild(option.labelNode, 0) : ''
    out.push(
      `${pad}{(${child.arrayName}).map((${child.itemName}, ${child.indexName}) => (`,
      `${innerPad}<SelectItem key={${child.indexName}} ${selectItemValueAttr(option, ctx)}>${label}</SelectItem>`,
      `${pad}))}`
    )
  }
  return out
}

interface OptionLeaf extends SelectOption {
  defaultChecked: boolean
  controlled: IRControlledInput | undefined
}

function optionLeafFromLabel(label: IRNode): OptionLeaf | null {
  if (label.kind !== 'element' || label.tag !== 'label') return null
  const input = label.children.find(
    (c): c is IRElement => c.kind === 'element' && c.tag === 'input'
  )
  if (!input) return null
  return {
    ...optionValue(input.attrs.value),
    disabled: input.attrs.disabled === true,
    labelNode: label.children.find((c) => c !== input),
    defaultChecked: input.attrs.defaultChecked === true,
    controlled: input.controlled
  }
}

/** RADIO / CHECKBOX-group wrapper children are
 *  `<label><input type=radio|checkbox value/> {label}</label>` — extract the
 *  per-option value, label, default-selection and controlled wiring (the collect
 *  pass copies the descriptor onto the option leaf, not the wrapper). Shared by
 *  `emitRadioGroup` (§15 Phase B) and `emitCheckboxGroup` (§15 Phase C). */
function optionLeaves(children: readonly IRNode[]): OptionLeaf[] {
  const out: OptionLeaf[] = []
  for (const label of children) {
    const option = optionLeafFromLabel(label)
    if (option) out.push(option)
  }
  return out
}

function firstOptionControlled(children: readonly IRNode[]): IRControlledInput | undefined {
  for (const option of optionLeaves(children)) {
    if (option.controlled) return option.controlled
  }
  for (const child of children) {
    if (child.kind !== 'list') continue
    const option = optionLeafFromLabel(child.template)
    if (option?.controlled) return option.controlled
  }
  return undefined
}

/** A composed option row shared by RADIO + CHECKBOX-group:
 *  `<div className="flex items-center gap-2">{control}<label htmlFor>label</label></div>`.
 *  `controlLine` is the already-padded `<RadioGroupItem>` / `<Checkbox>` line. */
function emitOptionRow(
  controlLine: string,
  id: string,
  labelNode: IRNode | undefined,
  i1: string,
  i2: string,
  ctx: KitEmitCtx
): string[] {
  return [
    `${i1}<div className="flex items-center gap-2">`,
    controlLine,
    `${i2}<label htmlFor="${ctx.escapeAttr(id)}">${labelNode ? ctx.emitChild(labelNode, 0) : ''}</label>`,
    `${i1}</div>`
  ]
}

function emitDynamicOptionRow(
  controlLine: string,
  idExpr: string,
  labelNode: IRNode | undefined,
  i1: string,
  i2: string,
  ctx: KitEmitCtx
): string[] {
  return [
    `${i1}<div className="flex items-center gap-2">`,
    controlLine,
    `${i2}<label htmlFor={${idExpr}}>${labelNode ? ctx.emitChild(labelNode, 0) : ''}</label>`,
    `${i1}</div>`
  ]
}

/** Inline a controlled `string` two-way binding as shadcn's `value` +
 *  `onValueChange` (Select / RadioGroup), or fall back to `defaultValue`. */
function valueBindingParts(
  controlled: IRControlledInput | undefined,
  defaultValue: string | undefined,
  ctx: KitEmitCtx,
  validationKey?: string
): string[] {
  if (controlled) {
    return [
      `value={${controlled.read}}`,
      controlledKitChangeAttr('onValueChange', 'value', controlled, 'value', validationKey)
    ]
  }
  return defaultValue !== undefined ? [`defaultValue="${ctx.escapeAttr(defaultValue)}"`] : []
}

/** A Radix value callback receives the next value directly rather than a DOM
 * event. Keep the write and synchronous validation on that same normalized
 * value so boolean and array controls cannot accidentally validate a string. */
function controlledKitChangeAttr(
  prop: 'onCheckedChange' | 'onValueChange',
  parameter: 'checked' | 'value',
  controlled: IRControlledInput,
  valueExpr: string,
  validationKey: string | undefined
): string {
  if (validationKey === undefined) {
    return `${prop}={(${parameter}) => ${controlledWriteCall(controlled, valueExpr)}}`
  }
  const key = JSON.stringify(validationKey)
  return `${prop}={async (${parameter}) => { const __next = ${valueExpr}; ${controlledWriteCall(controlled, '__next')}; await __validateFieldValue(${key}, __next); }}`
}

function validationRootAttrParts(node: IRElement): string[] {
  if (!node.validation) return []
  const key = JSON.stringify(node.validation.key)
  const validate = `await __validateField(${key})`
  const handlers = node.events?.onBlur
  const onBlur =
    handlers && handlers.length > 0
      ? `onBlur={${emitEventHandler(handlers, { eventLocals: true, prelude: [validate], forceAsync: true })}}`
      : `onBlur={async () => { ${validate}; }}`
  return [
    ...(node.validationScopeMarker ? [`data-openpencil-validation-key={${key}}`] : []),
    `data-openpencil-validation-field-key={${key}}`,
    `aria-invalid={__fieldErrors[${key}] != null}`,
    `aria-describedby={__fieldErrors[${key}] ? ${validationErrorExpression(node.validation.key)} : undefined}`,
    onBlur
  ]
}

function rootClassNameAttr(node: IRElement, ctx: KitEmitCtx): string | undefined {
  if (node.className === '' && !node.validation) return undefined
  if (!node.validation) return `className="${ctx.escapeAttr(node.className)}"`
  const key = JSON.stringify(node.validation.key)
  return `className={${JSON.stringify(node.className)} + (__fieldErrors[${key}] ? " ${VALIDATION_INVALID_FIELD_CLASS}" : "")}`
}

function rootAttrParts(node: IRElement, ctx: KitEmitCtx): string[] {
  const parts: string[] = []
  const className = rootClassNameAttr(node, ctx)
  if (className) parts.push(className)
  const style = node.attrs.style
  if (typeof style === 'object' && style.kind === 'styleAttr') {
    parts.push(`style={${formatStyleAttr(style.declarations)}}`)
  }
  if (
    ctx.devMode ||
    node.motion ||
    node.motionScene ||
    node.motionDriverMarker ||
    node.motionDrivers
  ) {
    parts.push(`data-node-id="${ctx.escapeAttr(node.sourceId)}"`)
  }
  if (node.motion) parts.push(`data-op-motion="${motionToken(node.motion)}"`)
  if (node.motionScene) {
    parts.push(`data-op-motion-scene-owner="${ctx.escapeAttr(node.sourceId)}"`)
  }
  if (node.motionDrivers) {
    parts.push(`data-op-motion-drivers="${motionDriverToken(node.motionDrivers)}"`)
    parts.push('data-op-motion-scope')
  }
  if (node.controlKind) {
    for (const part of controlAttrParts(node, ctx)) parts.push(part)
  }
  for (const part of validationRootAttrParts(node)) parts.push(part)
  return parts
}

function formatStyleAttr(declarations: Record<string, string>): string {
  const entries = Object.entries(declarations)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([prop, value]) => `${prop}: ${JSON.stringify(value)}`)
  return `{ ${entries.join(', ')} }`
}

/** Emit a boolean toggle (Checkbox / Switch): `checked` + `onCheckedChange`, or
 *  uncontrolled `defaultChecked`. Checkbox's change yields `boolean |
 *  'indeterminate'` so it coerces to a strict boolean. */
export function emitToggle(
  node: IRElement,
  ctx: KitEmitCtx,
  component: 'Checkbox' | 'Switch'
): string {
  const pad = '  '.repeat(ctx.indent)
  const parts = rootAttrParts(node, ctx)
  if (node.controlled) {
    const value = component === 'Checkbox' ? 'checked === true' : 'checked'
    parts.push(`checked={${node.controlled.read}}`)
    parts.push(
      controlledKitChangeAttr(
        'onCheckedChange',
        'checked',
        node.controlled,
        value,
        node.validation?.key
      )
    )
  } else if (node.attrs.defaultChecked === true) {
    parts.push('defaultChecked')
  }
  return `${pad}<${component}${attrSuffix(parts)} />`
}

/** Emit a shadcn `<Select>` composition; the design className lands on the
 *  trigger, each option becomes a `<SelectItem>` (label kept i18n-aware). */
export function emitSelect(node: IRElement, ctx: KitEmitCtx): string {
  const pad = '  '.repeat(ctx.indent)
  const i1 = '  '.repeat(ctx.indent + 1)
  const i2 = '  '.repeat(ctx.indent + 2)
  const defaultValue =
    typeof node.attrs.defaultValue === 'string' ? node.attrs.defaultValue : undefined
  const rootParts = valueBindingParts(node.controlled, defaultValue, ctx, node.validation?.key)
  const triggerParts = rootAttrParts(node, ctx)
  const staticItems = selectOptions(node.children).map(
    (o) =>
      `${i2}<SelectItem ${selectItemValueAttr(o, ctx)}>${o.labelNode ? ctx.emitChild(o.labelNode, 0) : ''}</SelectItem>`
  )
  const dynamicItems = selectOptionLists(node.children, ctx, i2)
  return [
    `${pad}<Select${attrSuffix(rootParts)}>`,
    `${i1}<SelectTrigger${attrSuffix(triggerParts)}>`,
    `${i2}<SelectValue />`,
    `${i1}</SelectTrigger>`,
    `${i1}<SelectContent>`,
    ...staticItems,
    ...dynamicItems,
    `${i1}</SelectContent>`,
    `${pad}</Select>`
  ].join('\n')
}

/** Shared opening for the two composed option-group controls (RadioGroup +
 *  checkbox-group): indent units, the parsed option leaves + their shared
 *  controlled descriptor, and the root attrs common to both (the design
 *  `className` + dev-mode `data-node-id`). RadioGroup additionally appends the
 *  value binding; the checkbox-group uses `rootParts` as-is. */
interface OptionGroupBase {
  pad: string
  i1: string
  i2: string
  options: OptionLeaf[]
  controlled: IRControlledInput | undefined
  rootParts: string[]
}

function optionGroupBase(node: IRElement, ctx: KitEmitCtx): OptionGroupBase {
  const rootParts = rootAttrParts(node, ctx)
  const options = optionLeaves(node.children)
  return {
    pad: '  '.repeat(ctx.indent),
    i1: '  '.repeat(ctx.indent + 1),
    i2: '  '.repeat(ctx.indent + 2),
    options,
    controlled: firstOptionControlled(node.children),
    rootParts
  }
}

function optionGroupLists(
  node: IRElement,
  ctx: KitEmitCtx,
  i1: string,
  renderControl: (option: OptionLeaf, idExpr: string, controlPad: string) => string
): string[] {
  const rows: string[] = []
  const innerPad = `${i1}  `
  const controlPad = `${innerPad}  `
  for (const child of node.children) {
    if (child.kind !== 'list') continue
    const option = optionLeafFromLabel(child.template)
    if (!option) continue
    const idExpr = `${JSON.stringify(node.sourceId)} + "-" + ${child.indexName}`
    for (const row of [
      `${i1}{(${child.arrayName}).map((${child.itemName}, ${child.indexName}) => (`,
      ...emitDynamicOptionRow(
        renderControl(option, idExpr, controlPad),
        idExpr,
        option.labelNode,
        innerPad,
        controlPad,
        ctx
      ),
      `${i1}))}`
    ])
      rows.push(row)
  }
  return rows
}

/** Emit a shadcn `<RadioGroup>`; the controlled descriptor lives on the radio
 *  leaves, each option becomes a `<RadioGroupItem>` + `<label htmlFor>`. */
export function emitRadioGroup(node: IRElement, ctx: KitEmitCtx): string {
  const { pad, i1, i2, options, controlled, rootParts } = optionGroupBase(node, ctx)
  const defaultValue = controlled ? undefined : options.find((o) => o.defaultChecked)?.value
  for (const part of valueBindingParts(controlled, defaultValue, ctx, node.validation?.key))
    rootParts.push(part)
  const rows = options.flatMap((o, i) => {
    const id = `${node.sourceId}-${i}`
    const control = `${i2}<RadioGroupItem ${selectItemValueAttr(o, ctx)} id="${ctx.escapeAttr(id)}" />`
    return emitOptionRow(control, id, o.labelNode, i1, i2, ctx)
  })
  const dynamicRows = optionGroupLists(
    node,
    ctx,
    i1,
    (o, idExpr, controlPad) =>
      `${controlPad}<RadioGroupItem ${selectItemValueAttr(o, ctx)} id={${idExpr}} />`
  )
  return [
    `${pad}<RadioGroup${attrSuffix(rootParts)}>`,
    ...rows,
    ...dynamicRows,
    `${pad}</RadioGroup>`
  ].join('\n')
}

/** Phase 4 §15 Phase C — emit an array multi-select CHECKBOX group. shadcn has
 *  no native group component, so the wrapper stays a plain `<div>` (keeping the
 *  design's layout className) holding one `<Checkbox>` row per option. Each
 *  option's checked state is `selected.includes(opt)`; toggling spreads/filters
 *  the bound array (mirrors the plain-HTML `arrayCheckboxOnChangeBody`, adapted
 *  to shadcn's `onCheckedChange` whose arg is `boolean | 'indeterminate'`).
 *  Uncontrolled (no value binding) → bare `<Checkbox>` (multi-select has no
 *  single default-checked concept). */
export function emitCheckboxGroup(node: IRElement, ctx: KitEmitCtx): string {
  const { pad, i1, i2, options, controlled, rootParts } = optionGroupBase(node, ctx)
  const rows = options.flatMap((o, i) => {
    const id = `${node.sourceId}-${i}`
    const idAttr = `id="${ctx.escapeAttr(id)}"${o.disabled ? ' disabled' : ''}`
    const control = controlled
      ? `${i2}<Checkbox ${idAttr} ${checkboxToggleParts(controlled, o, node.validation?.key)} />`
      : `${i2}<Checkbox ${idAttr} />`
    return emitOptionRow(control, id, o.labelNode, i1, i2, ctx)
  })
  const dynamicRows = optionGroupLists(node, ctx, i1, (o, idExpr, controlPad) =>
    controlled
      ? `${controlPad}<Checkbox id={${idExpr}}${o.disabled ? ' disabled' : ''} ${checkboxToggleParts(controlled, o, node.validation?.key)} />`
      : `${controlPad}<Checkbox id={${idExpr}}${o.disabled ? ' disabled' : ''} />`
  )
  return [`${pad}<div${attrSuffix(rootParts)}>`, ...rows, ...dynamicRows, `${pad}</div>`].join('\n')
}

export function emitProgress(node: IRElement, ctx: KitEmitCtx): string {
  const pad = '  '.repeat(ctx.indent)
  const parts = rootAttrParts(node, ctx)
  if (node.display?.value !== undefined) parts.push(`value={${node.display.value}}`)
  return `${pad}<Progress${attrSuffix(parts)} />`
}

export function emitAvatar(node: IRElement, ctx: KitEmitCtx): string {
  const pad = '  '.repeat(ctx.indent)
  const i1 = '  '.repeat(ctx.indent + 1)
  const parts = rootAttrParts(node, ctx)
  const src = node.display?.src
  const alt = node.display?.alt ?? ''
  const fallback = node.display?.fallback ?? ''
  const lines = [`${pad}<Avatar${attrSuffix(parts)}>`]
  if (src !== undefined) {
    lines.push(`${i1}<AvatarImage src="${ctx.escapeAttr(src)}" alt="${ctx.escapeAttr(alt)}" />`)
  }
  if (fallback !== '') {
    lines.push(`${i1}<AvatarFallback>{${JSON.stringify(fallback)}}</AvatarFallback>`)
  }
  lines.push(`${pad}</Avatar>`)
  return lines.join('\n')
}

function displayItems(node: IRElement): NonNullable<IRElement['display']>['items'] | null {
  const items = node.display?.items
  return items && items.length > 0 ? items : null
}

function indentParts(ctx: KitEmitCtx): { pad: string; i1: string; i2: string; i3: string } {
  return {
    pad: '  '.repeat(ctx.indent),
    i1: '  '.repeat(ctx.indent + 1),
    i2: '  '.repeat(ctx.indent + 2),
    i3: '  '.repeat(ctx.indent + 3)
  }
}

export function emitTabs(node: IRElement, ctx: KitEmitCtx): string | null {
  const items = displayItems(node)
  if (!items) return null
  const { pad, i1, i2 } = indentParts(ctx)
  const parts = rootAttrParts(node, ctx)
  if (node.display?.valueBinding) {
    parts.push(`value={${node.display.valueBinding.read}}`)
    parts.push(
      `onValueChange={(value) => ${controlledWriteCall(node.display.valueBinding, 'value')}}`
    )
  } else {
    const defaultValue = node.display?.defaultValue ?? items[0]?.value
    if (defaultValue) parts.push(`defaultValue="${ctx.escapeAttr(defaultValue)}"`)
  }
  const lines = [`${pad}<Tabs${attrSuffix(parts)}>`]
  lines.push(`${i1}<TabsList>`)
  for (const item of items) {
    lines.push(
      `${i2}<TabsTrigger value="${ctx.escapeAttr(item.value)}">${ctx.escapeAttr(item.label)}</TabsTrigger>`
    )
  }
  lines.push(`${i1}</TabsList>`)
  for (const item of items) {
    lines.push(`${i1}<TabsContent value="${ctx.escapeAttr(item.value)}">`)
    lines.push(`${i2}{${JSON.stringify(item.content)}}`)
    lines.push(`${i1}</TabsContent>`)
  }
  lines.push(`${pad}</Tabs>`)
  return lines.join('\n')
}

export function emitAccordion(node: IRElement, ctx: KitEmitCtx): string | null {
  const items = displayItems(node)
  if (!items) return null
  const { pad, i1, i2, i3 } = indentParts(ctx)
  const parts = rootAttrParts(node, ctx)
  const type = node.display?.type === 'multiple' ? 'multiple' : 'single'
  parts.push(`type="${type}"`)
  if (type === 'single' && node.display?.collapsible !== false) parts.push('collapsible')
  if (node.display?.valueBinding) {
    parts.push(`value={${node.display.valueBinding.read}}`)
    parts.push(
      `onValueChange={(value) => ${controlledWriteCall(node.display.valueBinding, 'value')}}`
    )
  } else if (type === 'single' && node.display?.defaultValue) {
    parts.push(`defaultValue="${ctx.escapeAttr(node.display.defaultValue)}"`)
  }
  const lines = [`${pad}<Accordion${attrSuffix(parts)}>`]
  for (const item of items) {
    lines.push(`${i1}<AccordionItem value="${ctx.escapeAttr(item.value)}">`)
    lines.push(`${i2}<AccordionTrigger>${ctx.escapeAttr(item.label)}</AccordionTrigger>`)
    lines.push(`${i2}<AccordionContent>`)
    lines.push(`${i3}{${JSON.stringify(item.content)}}`)
    lines.push(`${i2}</AccordionContent>`)
    lines.push(`${i1}</AccordionItem>`)
  }
  lines.push(`${pad}</Accordion>`)
  return lines.join('\n')
}

/** The `checked` + `onCheckedChange` props for one option of a controlled
 *  array checkbox-group: read `selected.includes(opt)`, write the array with the
 *  option spread in / filtered out depending on the new checked value. */
function checkboxToggleParts(
  controlled: IRControlledInput,
  option: SelectOption,
  validationKey?: string
): string {
  const value = optionValueCode(option)
  const next = `checked === true ? [...${controlled.read}, ${value}] : ${controlled.read}.filter((v) => v !== ${value})`
  return `checked={${controlled.read}.includes(${value})} ${controlledKitChangeAttr('onCheckedChange', 'checked', controlled, next, validationKey)}`
}
