import {
  selectPlaceholder,
  selectPlaceholderOption,
  selectOptionClassName
} from '#compiler/ir/select'
import type { IRAttrValue, IRList, IRNode } from '#compiler/ir/types'

import { lowcodeSelectOptions, type ExprAst } from '@open-pencil/lowcode'
import { type SceneNode } from '@open-pencil/scene-graph'

import { isCheckboxGroup, type WalkCtx } from './context'
import { resolveReactiveExpr } from './expressions'
import type { InteractiveProps } from './input'
import { iterationIdentifiers } from './list'
import { displayText } from './messages'
import { joinClass } from './semantics'

/** Phase 3 §3.v5 — a RADIO / CHECKBOX-group wrapper that isn't already a
 *  flex/grid auto-layout gets a vertical option-stack class so the option
 *  `<label>`s don't run together inline. Extracted to keep nodeToIR under the
 *  complexity gate. */
export function applyOptionGroupWrapper(className: string, node: SceneNode): string {
  if (node.type !== 'RADIO' && !isCheckboxGroup(node)) return className
  if (/(^|\s)(flex|inline-flex|grid|inline-grid)(\s|$)/.test(className)) return className
  return joinClass(className, OPTION_GROUP_WRAPPER_CLASSES)
}

/** Phase 4 §17.4: dynamic option source for SELECT/RADIO/CHECKBOX controls.
 *  It reads an existing array-typed page state (`kind: 'ref'`) or document
 *  state (`kind: 'docStateRef'`). `valueExpr` / `labelExpr` run in the option
 *  item scope; omitted expressions fall back to the item itself. */
interface OptionsSourceConfig {
  kind?: string
  stateId?: string
  docStateName?: string
  itemName?: string
  indexName?: string
  valueExpr?: string
  labelExpr?: string
}

/** The string entries of `interactiveProps.options`, used by both SELECT and
 *  RADIO (Phase 2 §8). Non-string entries are dropped. */
function optionStrings(ip: InteractiveProps): string[] {
  const raw = Array.isArray(ip.options) ? ip.options : []
  return raw.filter((o): o is string => typeof o === 'string')
}

export function optionSource(ip: InteractiveProps): OptionsSourceConfig | null {
  return typeof ip.optionsSource === 'object' && ip.optionsSource !== null ? ip.optionsSource : null
}

function resolveOptionsArrayName(
  node: SceneNode,
  src: OptionsSourceConfig,
  ctx: WalkCtx
): string | null {
  if ((src.kind === 'ref' || src.kind === 'stateRef') && typeof src.stateId === 'string') {
    const state = ctx.states.get(src.stateId)
    if (!state) {
      ctx.warnings.push({
        code: 'options-source-unknown-state',
        message: `${node.type} ${node.id} optionsSource points to unknown state ${src.stateId}`,
        nodeId: node.id
      })
      return null
    }
    if (state.type !== 'array') {
      ctx.warnings.push({
        code: 'options-source-bad-state-type',
        message: `${node.type} ${node.id} optionsSource state ${state.name} is type ${state.type}, expected array`,
        nodeId: node.id
      })
      return null
    }
    return state.name
  }
  if (src.kind === 'docStateRef' && typeof src.docStateName === 'string') {
    const decl = ctx.docStates.get(src.docStateName)
    if (!decl) {
      ctx.warnings.push({
        code: 'options-source-unknown-docstate',
        message: `${node.type} ${node.id} optionsSource points to unknown document state ${src.docStateName}`,
        nodeId: node.id
      })
      return null
    }
    if (decl.type !== 'array') {
      ctx.warnings.push({
        code: 'options-source-bad-docstate-type',
        message: `${node.type} ${node.id} optionsSource document state ${decl.name} is type ${decl.type}, expected array`,
        nodeId: node.id
      })
      return null
    }
    ctx.docStateReads.add(decl.name)
    return decl.name
  }
  ctx.warnings.push({
    code: 'options-source-invalid',
    message: `${node.type} ${node.id} optionsSource must be kind "ref", "stateRef", or "docStateRef"`,
    nodeId: node.id
  })
  return null
}

function withOptionScope<T>(ctx: WalkCtx, itemName: string, indexName: string, run: () => T): T {
  const hadItem = ctx.inScope.has(itemName)
  const hadIndex = ctx.inScope.has(indexName)
  ctx.inScope.add(itemName)
  ctx.inScope.add(indexName)
  const result = run()
  if (!hadItem) ctx.inScope.delete(itemName)
  if (!hadIndex) ctx.inScope.delete(indexName)
  return result
}

function resolveOptionExpr(
  node: SceneNode,
  src: string,
  code: string,
  ctx: WalkCtx
): { kind: 'expression'; ast: ExprAst; references: string[] } | null {
  const resolved = resolveReactiveExpr(node, src, code, ctx)
  if (resolved === null) return null
  return { kind: 'expression', ast: resolved.ast, references: resolved.references }
}

function optionSourceExpressions(
  node: SceneNode,
  src: OptionsSourceConfig,
  itemName: string,
  ctx: WalkCtx
): { value: IRAttrValue; label: IRNode } | null {
  const valueSrc =
    typeof src.valueExpr === 'string' && src.valueExpr.trim() !== ''
      ? src.valueExpr.trim()
      : itemName
  const labelSrc =
    typeof src.labelExpr === 'string' && src.labelExpr.trim() !== ''
      ? src.labelExpr.trim()
      : valueSrc
  const valueResolved = resolveReactiveExpr(node, valueSrc, 'options-source-value', ctx)
  if (valueResolved === null) return null
  const label = resolveOptionExpr(node, labelSrc, 'options-source-label', ctx)
  if (label === null) return null
  return { value: { kind: 'exprAttr', ast: valueResolved.ast }, label }
}

function dynamicOptionsList(
  node: SceneNode,
  src: OptionsSourceConfig,
  ctx: WalkCtx,
  makeTemplate: (value: IRAttrValue, label: IRNode) => IRNode
): IRList | null {
  const arrayName = resolveOptionsArrayName(node, src, ctx)
  if (arrayName === null) return null
  const { itemName, indexName } = iterationIdentifiers(
    node,
    src.itemName,
    src.indexName,
    'options-source',
    ctx
  )
  return withOptionScope(ctx, itemName, indexName, () => {
    const expressions = optionSourceExpressions(node, src, itemName, ctx)
    if (expressions === null) return null
    return {
      kind: 'list',
      arrayName,
      itemName,
      indexName,
      template: makeTemplate(expressions.value, expressions.label)
    }
  })
}

/** SELECT — one `<option>` child per string in `interactiveProps.options`. The
 *  option's display label is translatable (§9); its `value=` attr stays the
 *  literal form value. */
export function applySelectOptions(
  node: SceneNode,
  ip: InteractiveProps,
  children: IRNode[],
  ctx: WalkCtx
): void {
  const placeholder = ip.multiple === true ? undefined : selectPlaceholder(ip)
  const className = selectOptionClassName(node)
  const src = optionSource(ip)
  if (src) {
    const list = dynamicOptionsList(node, src, ctx, (value, label) => ({
      kind: 'element',
      sourceId: node.id,
      tag: 'option',
      className,
      attrs: { value },
      children: [label]
    }))
    if (placeholder !== undefined)
      children.push(selectPlaceholderOption(node, displayText(placeholder, ctx), list ?? undefined))
    if (list) children.push(list)
    return
  }
  const options = lowcodeSelectOptions(ip.options)
  if (placeholder !== undefined && !options.some((option) => option.value === ''))
    children.push(selectPlaceholderOption(node, displayText(placeholder, ctx)))
  for (const opt of options) {
    children.push({
      kind: 'element',
      sourceId: node.id,
      tag: 'option',
      className,
      attrs: { value: opt.value, ...(opt.disabled ? { disabled: true } : {}) },
      children: [displayText(opt.label, ctx)]
    })
  }
}

// Phase 3 §3.v5 — option-list visual polish for RADIO + CHECKBOX-group.
// The wrapper fallback only applies to FREE-positioned wrappers (auto-layout
// keeps the user's direction); the label/input classes always apply so the
// control + its text align with a small gap instead of butting together.
const OPTION_GROUP_WRAPPER_CLASSES = 'flex flex-col gap-2'

const OPTION_LABEL_CLASSES = 'inline-flex items-center gap-2 cursor-pointer'

const OPTION_INPUT_CLASSES = 'shrink-0 accent-primary'

/** Shared per-option emit for RADIO + CHECKBOX-group wrappers. Each option
 *  becomes a `<label><input ...> opt</label>` child of the wrapper div.
 *  `makeInputAttrs(opt)` lets the caller specialize the input attrs
 *  (type, name, value, defaultChecked). */
function appendOptionInputs(
  node: SceneNode,
  ip: InteractiveProps,
  children: IRNode[],
  makeInputAttrs: (opt: string) => Record<string, IRAttrValue>,
  ctx: WalkCtx
): void {
  for (const opt of optionStrings(ip)) {
    children.push({
      kind: 'element',
      sourceId: node.id,
      tag: 'label',
      className: OPTION_LABEL_CLASSES,
      attrs: {},
      children: [
        {
          kind: 'element',
          sourceId: node.id,
          tag: 'input',
          className: OPTION_INPUT_CLASSES,
          attrs: { ...makeInputAttrs(opt), ...(ip.disabled === true ? { disabled: true } : {}) },
          children: []
        },
        displayText(opt, ctx)
      ]
    })
  }
}

function appendDynamicOptionInputs(
  node: SceneNode,
  ip: InteractiveProps,
  children: IRNode[],
  makeInputAttrs: (value: IRAttrValue) => Record<string, IRAttrValue>,
  ctx: WalkCtx
): boolean {
  const src = optionSource(ip)
  if (!src) return false
  const list = dynamicOptionsList(node, src, ctx, (value, label) => ({
    kind: 'element',
    sourceId: node.id,
    tag: 'label',
    className: OPTION_LABEL_CLASSES,
    attrs: {},
    children: [
      {
        kind: 'element',
        sourceId: node.id,
        tag: 'input',
        className: OPTION_INPUT_CLASSES,
        attrs: { ...makeInputAttrs(value), ...(ip.disabled === true ? { disabled: true } : {}) },
        children: []
      },
      label
    ]
  }))
  if (list) children.push(list)
  return true
}

/** CHECKBOX group (Phase 3 §3.v4 step 8) — when `interactiveProps.options`
 *  is set, the CHECKBOX node renders as a wrapper div with one
 *  `<label><input type="checkbox" value={opt}/> opt</label>` per option,
 *  bound to an array<string> state (each option toggles in/out). Mirrors
 *  RADIO's option emit; the uncontrolled fallback path doesn't pre-check
 *  any option (multi-select has no single "selected" concept). */
export function applyCheckboxGroupOptions(
  node: SceneNode,
  ip: InteractiveProps,
  children: IRNode[],
  ctx: WalkCtx
): void {
  if (
    appendDynamicOptionInputs(node, ip, children, (value) => ({ type: 'checkbox', value }), ctx)
  ) {
    return
  }
  appendOptionInputs(node, ip, children, (opt) => ({ type: 'checkbox', value: opt }), ctx)
}

/** RADIO — a radio-group div (Phase 2 §8). Each option becomes a
 *  `<label><input type="radio" name={groupName} value={opt}/> opt</label>`;
 *  the option matching `interactiveProps.value` is `defaultChecked`. */
export function applyRadioOptions(
  node: SceneNode,
  ip: InteractiveProps,
  children: IRNode[],
  ctx: WalkCtx
): void {
  const groupName = typeof ip.groupName === 'string' ? ip.groupName : ''
  if (
    appendDynamicOptionInputs(
      node,
      ip,
      children,
      (value) => {
        const inputAttrs: Record<string, IRAttrValue> = { type: 'radio', value }
        if (groupName !== '') inputAttrs.name = groupName
        return inputAttrs
      },
      ctx
    )
  ) {
    return
  }
  const selected = typeof ip.value === 'string' ? ip.value : ''
  appendOptionInputs(
    node,
    ip,
    children,
    (opt) => {
      const inputAttrs: Record<string, IRAttrValue> = { type: 'radio', value: opt }
      if (groupName !== '') inputAttrs.name = groupName
      if (selected !== '' && opt === selected) inputAttrs.defaultChecked = true
      return inputAttrs
    },
    ctx
  )
}
