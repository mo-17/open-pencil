import { selectPlaceholder } from '#compiler/ir/select'
import type {
  IRAttrValue,
  IRControlledInput,
  IRElement,
  IRModule,
  IRUpload,
  IRNode
} from '#compiler/ir/types'

import {
  DEFAULT_LOWCODE_SELECT_PLACEHOLDER,
  LOWCODE_AUTOCOMPLETE_VALUES,
  LOWCODE_INPUT_MODES,
  LOWCODE_INPUT_TYPES,
  isIsoTime,
  isIsoLocalDateTime,
  validateDateTimeInputProps,
  validateTimeInputProps,
  isLowcodeControlChoice,
  isLowcodeNumberValue,
  validateInteractiveProps,
  type DatePickerIssueCode,
  type ExprAst,
  validateDatePickerProps
} from '@open-pencil/lowcode'
import { type NodeType, type SceneNode } from '@open-pencil/scene-graph'

import { resolveTextBinding, resolveValueBinding } from '../bindings'
import { isCheckboxGroup, type WalkCtx } from './context'
import { CURRENT_USER_IDENT } from './document'
import { resolveReactiveExpr } from './expressions'
import { displayAttr, displayText } from './messages'
import { applyCheckboxGroupOptions, applySelectOptions, applyRadioOptions } from './options'
import { applyValidation, hasValidationConfig } from './validation'

// Phase 3 §3.v4: form-control types eligible for `bindings.value` controlled
// wiring. Per-type allowed targetType (string / number / boolean) is enforced
// inside `resolveValueBinding`.
export const CONTROLLED_NODE_TYPES: ReadonlySet<SceneNode['type']> = new Set([
  'INPUT',
  'TEXTAREA',
  'CHECKBOX',
  'SWITCH',
  'SELECT',
  'RADIO',
  'DATEPICKER'
])

/** Phase 3 §15 Phase B / Phase 4 §15 Phase C — map a form-control SceneNode to
 *  its `controlKind` hint (consumed only by a UI-kit adapter; null = no hint).
 *  SWITCH and single CHECKBOX both emit `<input type=checkbox>` but a SWITCH
 *  carries `role=switch` (applyToggleProps) — here we split them by node type
 *  directly. The array multi-select CHECKBOX group (options[] → `checkbox-group`)
 *  is marked since §15 Phase C; the adapter emits N `<Checkbox>` rows + manual
 *  array toggle (no native shadcn group component). */
function controlKindFor(node: SceneNode): IRElement['controlKind'] {
  switch (node.type) {
    case 'SELECT':
      return 'select'
    case 'SWITCH':
      return 'switch'
    case 'RADIO':
      return 'radio-group'
    case 'CHECKBOX':
      return isCheckboxGroup(node) ? 'checkbox-group' : 'checkbox'
    default:
      return undefined
  }
}

/** §18/§3.x/§15: resolve an element's mutually-exclusive interactive control
 *  descriptors. A file-upload INPUT (§18) is uncontrolled and not a UI-kit
 *  control, so its presence suppresses the controlled-value wiring and the
 *  control-kind hint. Returns only the present keys (each helper has its own
 *  collect side effects). Extracted to keep `nodeToIR` under the complexity gate. */
export function resolveControlDescriptors(
  node: SceneNode,
  ctx: WalkCtx,
  attrs: Record<string, IRAttrValue>,
  children: IRNode[],
  module: IRModule | null
): Pick<IRElement, 'controlled' | 'upload' | 'controlKind' | 'validation'> {
  const upload = applyUploadInput(node, ctx, attrs)
  if (upload) return { upload }
  const out: Pick<IRElement, 'controlled' | 'controlKind' | 'validation'> = {}
  const resolved = applyControlledInput(node, ctx, attrs, children)
  if (resolved) {
    if (resolved.attachToWrapper) out.controlled = resolved.controlled
    // §19: a controlled field may carry validation rules — its value is read
    // fresh from `controlled.write.name` at validate time.
    const validation = applyValidation(node, ctx, resolved.controlled)
    if (validation) {
      out.validation = validation
      if (!resolved.attachToWrapper) resolved.controlled.validationKey = validation.key
      if (validation.rules.required && !isCheckboxGroup(node)) attrs['aria-required'] = 'true'
    }
  } else if (hasValidationConfig(node) && !module?.valueFields) {
    // §19: validation needs a controlled value source (the field's doc-state);
    // an uncontrolled input (or a radio/checkbox group, whose value lives on
    // the leaves) has none → skip with a warning. v1 boundary.
    ctx.warnings.push({
      code: 'validation-not-controlled',
      message: `${node.type} ${node.id} has a validation config but is not a single controlled field (no bindings.value); validation skipped`,
      nodeId: node.id
    })
  }
  const controlKind = controlKindFor(node)
  if (controlKind) out.controlKind = controlKind
  return out
}

interface AppliedControlledInput {
  controlled: IRControlledInput
  /** Option groups place their controlled wiring on child inputs, not the div wrapper. */
  attachToWrapper: boolean
}

function applyControlledInput(
  node: SceneNode,
  ctx: WalkCtx,
  attrs: Record<string, IRAttrValue>,
  children: IRNode[]
): AppliedControlledInput | undefined {
  if (!CONTROLLED_NODE_TYPES.has(node.type)) return undefined
  const controlled = resolveValueBinding(
    node,
    ctx.states,
    ctx.warnings,
    ctx.docStates,
    ctx.docStateReads,
    ctx.docStateWrites
  )
  if (!controlled) return undefined
  // §28: preserve user-defined onChange. The React adapter composes the
  // synthesized controlled writer first, then runs the user action chain in
  // the same event handler.
  // Drop uncontrolled fallback attrs per node type — text-like writes through
  // `value=`, boolean through `checked=`; either way the uncontrolled
  // counterpart on the same control would race with React's value reconciler.
  delete attrs.defaultValue
  delete attrs.defaultChecked
  // RADIO: the parent <div> wrapper isn't the interactive element — each
  // child <input type="radio"> is. Copy the controlled descriptor onto every
  // radio leaf so the emit pass picks up `checked={read === <opt>}` +
  // shared onChange at the leaf, drop the per-radio uncontrolled
  // `defaultChecked`, and return undefined so the wrapper itself doesn't
  // emit `value=` / `onChange=` (div has no such semantics). docState
  // reads/writes were already registered as a side effect inside
  // `resolveValueBinding` so the page scaffold imports are unaffected.
  if (node.type === 'RADIO') {
    patchOptionLeafControlled(children, 'radio', controlled)
    return { controlled, attachToWrapper: false }
  }
  // CHECKBOX group (§3.v4 step 8): same wrapper-vs-leaf split as RADIO.
  // Per-child checkbox gets the controlled descriptor; emit branches on
  // `attrs.type === 'checkbox' && targetType === 'array'` to produce the
  // array-includes/toggle pair.
  if (isCheckboxGroup(node)) {
    patchOptionLeafControlled(children, 'checkbox', controlled)
    return { controlled, attachToWrapper: false }
  }
  return { controlled, attachToWrapper: true }
}

/** Phase 4 §18: resolve an INPUT's file-upload config (`interactiveProps.upload`)
 *  into an IRUpload. Requires Supabase configured (`$currentUser` proxy, same as
 *  §16.3/§17), a non-empty bucket, and a valid `resultTarget` doc-state (the
 *  public URL lands there — registered as a write so the page imports
 *  setDocState). The optional `pathExpr` resolves through the shared reactive
 *  resolver. Returns undefined when the INPUT isn't an upload; null on a config
 *  error (caller leaves it a plain input). */
function applyUploadInput(
  node: SceneNode,
  ctx: WalkCtx,
  attrs: Record<string, IRAttrValue>
): IRUpload | undefined {
  if (node.type !== 'INPUT') return undefined
  const ip = node.interactiveProps as { upload?: UploadConfig } | undefined
  const upload = ip?.upload
  if (!upload || typeof upload !== 'object') return undefined
  if (!ctx.docStates.has(CURRENT_USER_IDENT)) {
    ctx.warnings.push({
      code: 'upload-no-supabase',
      message: `INPUT ${node.id} has an upload config but the document has no Supabase config; upload disabled`,
      nodeId: node.id
    })
    return undefined
  }
  const bucket = typeof upload.bucket === 'string' ? upload.bucket.trim() : ''
  if (bucket === '') {
    ctx.warnings.push({
      code: 'upload-missing-bucket',
      message: `INPUT ${node.id} upload config has no bucket`,
      nodeId: node.id
    })
    return undefined
  }
  const resultAccess = ctx.storageBucketAccess?.get(bucket)
  if (ctx.storageBucketAccess && !resultAccess) {
    ctx.warnings.push({
      code: 'upload-backend-bucket-unavailable',
      message: `INPUT ${node.id} upload bucket is not declared by the authoritative Backend application; upload disabled`,
      nodeId: node.id
    })
    return undefined
  }
  const resultTarget = typeof upload.resultTarget === 'string' ? upload.resultTarget.trim() : ''
  if (resultTarget === '' || !ctx.docStates.has(resultTarget)) {
    ctx.warnings.push({
      code: 'upload-bad-result-target',
      message: `INPUT ${node.id} upload resultTarget "${resultTarget}" is not a known document state`,
      nodeId: node.id
    })
    return undefined
  }
  ctx.docStateWrites.add(resultTarget)
  // A file input is uncontrolled and types itself — drop any text-input
  // fallback attrs so it doesn't carry a stray placeholder / value / type.
  delete attrs.placeholder
  delete attrs.value
  delete attrs.defaultValue
  delete attrs.type
  let pathAst: ExprAst | undefined
  const pathSrc = typeof upload.pathExpr === 'string' ? upload.pathExpr.trim() : ''
  if (pathSrc !== '') {
    const resolved = resolveReactiveExpr(node, pathSrc, 'upload-path', ctx)
    if (resolved === null) return undefined
    pathAst = resolved.ast
  }
  return {
    bucket,
    resultTarget,
    ...(resultAccess ? { resultAccess } : {}),
    pathAst,
    accept:
      typeof upload.accept === 'string' && upload.accept.trim() !== ''
        ? upload.accept.trim()
        : undefined
  }
}

/** Shared: walk a wrapper's `<label><input.../></label>` children, find the
 *  per-option <input> leaves matching `inputType`, drop their uncontrolled
 *  `defaultChecked` fallback, and attach the parent's controlled descriptor.
 *  Used by both RADIO (inputType='radio') and CHECKBOX group (='checkbox'). */
function patchOptionLeafControlled(
  children: IRNode[],
  inputType: 'radio' | 'checkbox',
  controlled: IRControlledInput
): void {
  for (const child of children) {
    if (child.kind === 'list') {
      patchOptionLeafControlled([child.template], inputType, controlled)
      continue
    }
    if (child.kind !== 'element' || child.tag !== 'label') continue
    for (const inner of child.children) {
      if (inner.kind === 'element' && inner.tag === 'input' && inner.attrs.type === inputType) {
        delete inner.attrs.defaultChecked
        inner.controlled = controlled
      }
    }
  }
}

/** Phase 4 §18: an INPUT's file-upload config, carried on its interactiveProps
 *  blob (rides round-trip, zero codec). `bucket` + `resultTarget` are required;
 *  `pathExpr` is an optional reactive folder-prefix expression. */
interface UploadConfig {
  bucket?: string
  resultTarget?: string
  pathExpr?: string
  accept?: string
}

export type InteractiveProps = Record<string, unknown>

/** INPUT / TEXTAREA — a text-entry field carrying placeholder + value. Phase 3
 *  §9 v3: the placeholder is a user-facing label → externalized to i18n when
 *  enabled (the `value`/defaultValue is user data, kept literal). */
function applyTextInputProps(
  node: SceneNode,
  ip: InteractiveProps,
  attrs: Record<string, IRAttrValue>,
  ctx: WalkCtx
): void {
  if (typeof ip.placeholder === 'string') attrs.placeholder = displayAttr(ip.placeholder, ctx)
  const initialValue = textInputDefaultValue(node, ip)
  if (initialValue !== undefined) attrs.defaultValue = initialValue
  if (node.type === 'INPUT' && typeof ip.inputType === 'string') {
    if (isLowcodeControlChoice(LOWCODE_INPUT_TYPES, ip.inputType)) {
      attrs.type = ip.inputType
    } else {
      ctx.warnings.push({
        code: 'input-type-unsupported',
        message: `INPUT ${node.id} interactiveProps.inputType must be ${LOWCODE_INPUT_TYPES.join(', ')}; type dropped`,
        nodeId: node.id
      })
    }
  }
  if (isLowcodeControlChoice(LOWCODE_INPUT_MODES, ip.inputMode)) attrs.inputMode = ip.inputMode
  for (const key of ['minLength', 'maxLength'] as const) {
    const value = ip[key]
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) attrs[key] = value
  }
  if (node.type === 'INPUT' && ip.inputType === 'number') applyNumberConstraints(ip, attrs)
  if (node.type === 'INPUT' && (ip.inputType === 'time' || ip.inputType === 'datetime-local'))
    applyTemporalConstraints(ip, attrs)
}

function textInputDefaultValue(node: SceneNode, ip: InteractiveProps): string | undefined {
  if (typeof ip.value !== 'string' || ip.value === '') return undefined
  if (node.type === 'INPUT') {
    if (ip.inputType === 'number' && !isLowcodeNumberValue(ip.value)) return undefined
    if (ip.inputType === 'time' && !isIsoTime(ip.value)) return undefined
    if (ip.inputType === 'datetime-local' && !isIsoLocalDateTime(ip.value)) return undefined
  }
  return ip.value
}

function applyTemporalConstraints(ip: InteractiveProps, attrs: Record<string, IRAttrValue>): void {
  const dateTime = ip.inputType === 'datetime-local'
  const valid = dateTime ? isIsoLocalDateTime : isIsoTime
  const issues = dateTime ? validateDateTimeInputProps(ip) : validateTimeInputProps(ip)
  // Never reinterpret an inverted authored date-time interval as a periodic time-only range.
  if (!issues.some((issue) => issue.code === 'date-time-input-range-inverted')) {
    for (const key of ['min', 'max'] as const) {
      if (valid(ip[key])) attrs[key] = ip[key]
    }
  }
  if (!issues.some((issue) => issue.key === 'step')) {
    if (typeof ip.step === 'number' || ip.step === 'any') attrs.step = ip.step
  }
}

function applyNumberConstraints(ip: InteractiveProps, attrs: Record<string, IRAttrValue>): void {
  for (const key of ['min', 'max'] as const) {
    const value = ip[key]
    if (typeof value === 'number' && Number.isFinite(value)) attrs[key] = value
  }
  if (ip.step === 'any' || (typeof ip.step === 'number' && Number.isFinite(ip.step) && ip.step > 0))
    attrs.step = ip.step
}

/** CHECKBOX / SWITCH — a checkbox input; SWITCH adds the `switch` ARIA role
 *  (Phase 2 §8 — the visual styling is the only difference). */
function applyToggleProps(
  ip: InteractiveProps,
  attrs: Record<string, IRAttrValue>,
  role?: string
): void {
  attrs.type = 'checkbox'
  if (role !== undefined) attrs.role = role
  if (ip.checked === true) attrs.defaultChecked = true
}

// Phase 3 §3.v7 — human-readable IRWarning suffix per DATEPICKER issue
// (no-swallow, 经验 C). Keyed by code so the union stays exhaustive.
const DATEPICKER_WARNING: Record<DatePickerIssueCode, string> = {
  'datepicker-invalid-value':
    'interactiveProps.value is not a valid YYYY-MM-DD date; default date dropped',
  'datepicker-invalid-min': 'interactiveProps.min is not a valid YYYY-MM-DD date; min dropped',
  'datepicker-invalid-max': 'interactiveProps.max is not a valid YYYY-MM-DD date; max dropped',
  'datepicker-range-inverted':
    'interactiveProps.min is after max; the date input will allow no selection',
  'datepicker-value-out-of-range':
    'interactiveProps.value is outside [min, max]; kept but the browser will flag it invalid'
}

/** DATEPICKER — a native `<input type="date">` (Phase 2 §8). Phase 3 §3.v7
 *  adds `min`/`max` range attrs + ISO format validation: a format-invalid
 *  value/min/max is dropped from emit (decision §3.v7.2 e); range-inverted
 *  and out-of-range are warn-and-keep (decision §3.v7.2 h — the browser
 *  disables the invalid selection). Every issue surfaces an IRWarning. */
function applyDatePickerProps(
  node: SceneNode,
  ip: InteractiveProps,
  attrs: Record<string, IRAttrValue>,
  ctx: WalkCtx
): void {
  attrs.type = 'date'
  const badFormat = new Set<'value' | 'min' | 'max'>()
  for (const issue of validateDatePickerProps(ip)) {
    ctx.warnings.push({
      code: issue.code,
      message: `DATEPICKER ${node.id} ${DATEPICKER_WARNING[issue.code]}`,
      nodeId: node.id
    })
    if (issue.key && issue.code.startsWith('datepicker-invalid')) badFormat.add(issue.key)
  }
  if (typeof ip.value === 'string' && ip.value !== '' && !badFormat.has('value')) {
    attrs.defaultValue = ip.value
  }
  if (typeof ip.min === 'string' && ip.min !== '' && !badFormat.has('min')) attrs.min = ip.min
  if (typeof ip.max === 'string' && ip.max !== '' && !badFormat.has('max')) attrs.max = ip.max
}

/** BUTTON — explicit native types take precedence; otherwise an eventless FORM
 *  descendant submits and configured/outside buttons remain `type="button"`. */
function applyButtonProps(
  node: SceneNode,
  ip: InteractiveProps,
  attrs: Record<string, IRAttrValue>,
  children: IRNode[],
  ctx: WalkCtx
): void {
  const fallbackType = ctx.inForm && !hasConfiguredButtonInteraction(node) ? 'submit' : 'button'
  attrs.type =
    ip.type === 'button' || ip.type === 'submit' || ip.type === 'reset' ? ip.type : fallbackType
  const binding = resolveTextBinding(
    node,
    ctx.states,
    ctx.warnings,
    ctx.inScope,
    ctx.docStates,
    ctx.docStateReads
  )
  if (binding) {
    children.push(binding)
  } else {
    const text = typeof ip.text === 'string' ? ip.text : 'Button'
    children.push(displayText(text, ctx))
  }
}

function hasConfiguredEvent(node: SceneNode): boolean {
  return Object.values(node.events ?? {}).some((actions) => actions.length > 0)
}

export function hasConfiguredButtonInteraction(node: SceneNode): boolean {
  if (hasConfiguredEvent(node)) return true
  return (
    node.prototype?.connections.some((connection) => connection.trigger.kind === 'click') === true
  )
}

const NATIVE_CONTROL_TYPES = new Set<NodeType>([
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'BUTTON',
  'CHECKBOX',
  'RADIO',
  'SWITCH',
  'DATEPICKER'
])

const NATIVE_CONTROL_WARNING_KEYS = new Set([
  'multiple',
  'value',
  'disabled',
  'readOnly',
  'ariaLabel',
  'inputMode',
  'autoComplete',
  'minLength',
  'maxLength',
  'step',
  'options',
  'placeholder',
  'allowClear',
  'textColor',
  'placeholderColor'
])

function applyNativeControlProps(
  node: SceneNode,
  ip: InteractiveProps,
  attrs: Record<string, IRAttrValue>,
  ctx: WalkCtx
): void {
  if (!NATIVE_CONTROL_TYPES.has(node.type)) return
  const grouped = node.type === 'RADIO' || isCheckboxGroup(node)
  if (ip.disabled === true) attrs[grouped ? 'aria-disabled' : 'disabled'] = grouped ? 'true' : true
  if (grouped) attrs.role = node.type === 'RADIO' ? 'radiogroup' : 'group'
  if (['INPUT', 'TEXTAREA', 'DATEPICKER'].includes(node.type) && ip.readOnly === true)
    attrs.readOnly = true
  if (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.type) &&
    isLowcodeControlChoice(LOWCODE_AUTOCOMPLETE_VALUES, ip.autoComplete)
  )
    attrs.autoComplete = ip.autoComplete
  if (
    typeof ip.ariaLabel === 'string' &&
    ip.ariaLabel.trim().length > 0 &&
    ip.ariaLabel.length <= 320
  )
    attrs['aria-label'] = displayAttr(ip.ariaLabel.trim(), ctx)
  for (const issue of validateInteractiveProps(node.type, ip)) {
    const key = issue.path.slice('interactiveProps.'.length)
    if (
      !NATIVE_CONTROL_WARNING_KEYS.has(key) &&
      !(node.type === 'INPUT' && ['min', 'max', 'value'].includes(key))
    )
      continue
    ctx.warnings.push({
      code: issue.code,
      message: `${node.type} ${node.id}: ${issue.reason}${issue.severity === 'error' ? '; invalid property skipped' : ''}`,
      nodeId: node.id
    })
  }
}

export function applyInteractiveProps(
  node: SceneNode,
  attrs: Record<string, IRAttrValue>,
  children: IRNode[],
  ctx: WalkCtx
): void {
  const ip = node.interactiveProps ?? {}
  applyNativeControlProps(node, ip, attrs, ctx)
  switch (node.type) {
    case 'INPUT':
    case 'TEXTAREA':
      applyTextInputProps(node, ip, attrs, ctx)
      return
    case 'CHECKBOX':
      // Phase 3 §3.v4 step 8 — options[] → multi-select group (mirrors
      // RADIO); no options → single boolean toggle (back-compat).
      if (isCheckboxGroup(node)) applyCheckboxGroupOptions(node, ip, children, ctx)
      else applyToggleProps(ip, attrs)
      return
    case 'SWITCH':
      applyToggleProps(ip, attrs, 'switch')
      return
    case 'DATEPICKER':
      applyDatePickerProps(node, ip, attrs, ctx)
      return
    case 'BUTTON':
      applyButtonProps(node, ip, attrs, children, ctx)
      return
    case 'SELECT':
      applySelectOptions(node, ip, children, ctx)
      if (ip.multiple === true) {
        attrs.multiple = true
        attrs.allowClear = ip.allowClear === true
        attrs.placeholder = selectPlaceholder(ip) ?? DEFAULT_LOWCODE_SELECT_PLACEHOLDER
      } else if (typeof ip.value === 'string') attrs.defaultValue = ip.value
      else if (selectPlaceholder(ip) !== undefined) attrs.defaultValue = ''
      return
    case 'RADIO':
      applyRadioOptions(node, ip, children, ctx)
      break
  }
}
