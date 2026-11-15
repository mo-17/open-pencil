import { validationErrorExpression } from '#compiler/adapters/form-validation'
import { previewDebugStep } from '#compiler/adapters/preview-debug/instrument'
import { emitEventHandler } from '#compiler/adapters/react/emit/event'
import { setterName } from '#compiler/adapters/react/emit/state'
import type { IRAttrValue, IRControlledInput, IREventHandler, IRUpload } from '#compiler/ir/types'

import { emitExpression } from '@open-pencil/lowcode'

import { eventHandlerOptions, eventRequestTiming } from './events'
import { escapeAttr } from './literals'

export function controlledAttrParts(
  controlled: IRControlledInput,
  attrs: Record<string, IRAttrValue>,
  onChangeHandlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string[] {
  // §3.v4 dispatch:
  //  - type="radio" → per-option `checked={read === <opt>}`.
  //  - type="checkbox" + targetType=array → group/multi-select.
  //  - targetType=boolean → `checked={read}` + e.target.checked.
  //  - text-like → `value={read}` + e.target.value.
  if (attrs.type === 'radio') {
    return controlledOptionAttrParts(
      controlled,
      attrs,
      'radio',
      onChangeHandlers,
      validationKey,
      requestSourceId,
      previewDebug
    )
  }
  if (attrs.type === 'checkbox' && controlled.write.targetType === 'array') {
    return controlledOptionAttrParts(
      controlled,
      attrs,
      'checkbox-group',
      onChangeHandlers,
      validationKey,
      requestSourceId,
      previewDebug
    )
  }
  if (controlled.write.targetType === 'boolean') {
    return [
      `checked={${controlled.read}}`,
      controlledOnChangeAttr(
        controlled,
        controlledEventValue(controlled.write.targetType),
        onChangeHandlers,
        validationKey,
        requestSourceId,
        previewDebug
      )
    ]
  }
  return controlledValueAttrParts(
    controlled,
    attrs,
    onChangeHandlers,
    validationKey,
    requestSourceId,
    previewDebug
  )
}

function controlledOptionAttrParts(
  controlled: IRControlledInput,
  attrs: Record<string, IRAttrValue>,
  mode: 'radio' | 'checkbox-group',
  onChangeHandlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string[] {
  const optValue = optionValueExpression(attrs.value)
  const checked =
    mode === 'radio'
      ? `${controlled.read} === ${optValue}`
      : `${controlled.read}.includes(${optValue})`
  const value =
    mode === 'radio'
      ? controlledEventValue(controlled.write.targetType)
      : `e.target.checked ? [...${controlled.read}, ${optValue}] : ${controlled.read}.filter((v) => v !== ${optValue})`
  return controlledCheckedParts(
    controlled,
    checked,
    value,
    onChangeHandlers,
    validationKey,
    requestSourceId,
    previewDebug
  )
}

function controlledCheckedParts(
  controlled: IRControlledInput,
  checkedExpr: string,
  valueExpr: string,
  onChangeHandlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string[] {
  return [
    `checked={${checkedExpr}}`,
    controlledOnChangeAttr(
      controlled,
      valueExpr,
      onChangeHandlers,
      validationKey,
      requestSourceId,
      previewDebug
    )
  ]
}

function optionValueExpression(value: IRAttrValue | undefined): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'object' && value.kind === 'exprAttr') return emitExpression(value.ast)
  return JSON.stringify('')
}

function controlledValueAttrParts(
  controlled: IRControlledInput,
  attrs: Record<string, IRAttrValue>,
  onChangeHandlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string[] {
  const parts: string[] = []
  if (controlled.write.targetType === 'number' && !('type' in attrs)) {
    parts.push('type="number"')
  }
  parts.push(`value={${controlled.read}}`)
  parts.push(
    controlledOnChangeAttr(
      controlled,
      controlledEventValue(controlled.write.targetType),
      onChangeHandlers,
      validationKey,
      requestSourceId,
      previewDebug
    )
  )
  return parts
}

/** Phase 4 §19: a validated field's `aria-invalid` + validate-on-blur attrs. */
export function validationFieldParts(
  key: string,
  handlers: IREventHandler[] | undefined,
  controlled: IRControlledInput | undefined,
  scopeMarker: boolean
): string[] {
  const k = JSON.stringify(key)
  // RADIO / CHECKBOX-group validation belongs to their div wrapper while the
  // controlled writers live on option leaves. A bubbled blur target's `value`
  // is only one option, not the group's current state, so read the bound state.
  let eventValue: string | undefined
  if (controlled?.write.targetType === 'boolean') {
    eventValue = '(e.target as HTMLInputElement).checked'
  } else if (controlled?.write.targetType === 'array') {
    eventValue =
      'Array.from((e.target as HTMLSelectElement).selectedOptions, option => option.value)'
  } else if (controlled) {
    eventValue = '(e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value'
  }
  let validate = eventValue
    ? `await __validateFieldValue(${k}, ${eventValue}, true)`
    : `await __validateField(${k})`
  if (controlled?.write.targetType === 'number') validate = numericDraftValidation(k, true)
  const onBlur =
    handlers && handlers.length > 0
      ? `onBlur={${emitEventHandler(handlers, { eventLocals: true, prelude: [validate], forceAsync: true })}}`
      : `onBlur={async (e) => { ${validate}; }}`
  return [
    ...(scopeMarker ? [`data-openpencil-validation-key={${k}}`] : []),
    `data-openpencil-validation-field-key={${k}}`,
    `aria-invalid={__fieldErrors[${k}] != null}`,
    `aria-describedby={__fieldErrors[${k}] ? ${validationErrorExpression(key)} : undefined}`,
    onBlur
  ]
}

function numericDraftValidation(key: string, includeAsync: boolean): string {
  const input = '(e.target as HTMLInputElement)'
  return `if (${input}.validity.badInput || ${input}.validity.customError) { __resetFieldValidation(${key}); __setFieldErrors((prev) => ({ ...prev, [${key}]: ${input}.validationMessage || 'Invalid number' })); } else { await __validateFieldValue(${key}, ${input}.value${includeAsync ? ', true' : ''}); }`
}

/** Phase 4 §18: the JSX attrs for a file-upload INPUT — `type="file"`, an
 *  optional `accept`, and the upload onChange. Split out to keep `formatAttrs`
 *  under the complexity gate. */
export function uploadAttrParts(upload: IRUpload): string[] {
  const parts = ['type="file"']
  if (upload.accept) parts.push(`accept="${escapeAttr(upload.accept)}"`)
  parts.push(`onChange={${emitUploadHandler(upload)}}`)
  return parts
}

/** Phase 4 §18: the async onChange for a file-upload INPUT. Reads the chosen
 *  file, uploads it to `storage.from(bucket).upload(path, file, { upsert: true })`
 *  (path = `<pathExpr>/<filename>` when a prefix is set, else the bare file
 *  name), then writes either the private object path or the public bucket URL
 *  into the result doc-state. Legacy uploads without authoritative bucket
 *  metadata retain their historical public-URL behavior. */
function emitUploadHandler(u: IRUpload): string {
  const bucket = JSON.stringify(u.bucket)
  const target = JSON.stringify(u.resultTarget)
  const path = u.pathAst ? '`${' + emitExpression(u.pathAst) + '}/${__file.name}`' : '__file.name'
  const result =
    u.resultAccess === 'private'
      ? '__path'
      : `getSupabaseClient().storage.from(${bucket}).getPublicUrl(__path).data.publicUrl`
  return (
    'async (e) => { ' +
    'const __file = e.target.files?.[0]; if (!__file) return; ' +
    `const __path = ${path}; ` +
    `const { error: __err } = await getSupabaseClient().storage.from(${bucket}).upload(__path, __file, { upsert: true }); ` +
    `if (!__err) setDocState(${target}, ${result}); ` +
    '}'
  )
}

/** Phase 3 §3.x: emit body for a controlled INPUT's onChange — calls the
 *  matching writer with `e.target.value` (string targets) or
 *  `Number(e.target.value)` (number targets). docState writes go through
 *  the lowcode runtime `setDocState('name', value)`; page-state writes go
 *  through the `useState` setter `setName(value)`. */
function controlledOnChangeAttr(
  c: IRControlledInput,
  valueExpr: string,
  handlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string {
  const numeric = c.write.targetType === 'number'
  const write = controlledWriteCall(c, numeric ? '__opNextNumber' : valueExpr)
  const debug =
    previewDebug && requestSourceId ? { nodeId: requestSourceId, event: 'onChange' } : undefined
  const changed = previewDebugStep(debug !== undefined, 'state', c.write.name, 'changed')
  const prelude = numeric
    ? [
        `const __opNextNumber = ${valueExpr}`,
        debug
          ? `if (__opNextNumber !== undefined) { ${write}; ${changed} }`
          : `if (__opNextNumber !== undefined) ${write}`
      ]
    : [write, ...(changed ? [changed] : [])]
  const changeValidationKey = validationKey ?? c.validationKey
  if (changeValidationKey !== undefined) {
    prelude.push(
      numeric
        ? numericDraftValidation(JSON.stringify(changeValidationKey), false)
        : `await __validateFieldValue(${JSON.stringify(changeValidationKey)}, ${valueExpr})`
    )
  }
  if (!handlers || handlers.length === 0) {
    if (!debug && prelude.length === 1) return `onChange={(e) => ${write}}`
    return `onChange={${emitEventHandler([], { debug, prelude, forceAsync: changeValidationKey !== undefined })}}`
  }
  return `onChange={${emitEventHandler(handlers, {
    debug,
    ...eventHandlerOptions('onChange', eventRequestTiming(requestSourceId, 'onChange', handlers)),
    prelude,
    forceAsync: changeValidationKey !== undefined
  })}}`
}

/** Phase 3 §3.x / §15 Phase B — the writer call for a controlled input: a
 *  docState write goes through the runtime `setDocState('name', <value>)`, a
 *  page-state write through the `useState` setter `setName(<value>)`. Shared by
 *  the plain-HTML onChange emit (formatAttrs) and the UI-kit composed-control
 *  emit (shadcn `onValueChange`/`onCheckedChange`). */
export function controlledWriteCall(c: IRControlledInput, valueExpr: string): string {
  if (c.write.kind === 'docState') {
    return `setDocState(${JSON.stringify(c.write.name)}, ${valueExpr})`
  }
  return `${setterName(c.write.name)}(${valueExpr})`
}

function controlledEventValue(targetType: IRControlledInput['write']['targetType']): string {
  if (targetType === 'boolean') return 'e.target.checked'
  if (targetType === 'number')
    return '__opParseNumericDraft(e.target.value, e.target, e.nativeEvent)'
  if (targetType === 'array')
    return 'Array.from(e.currentTarget.selectedOptions, option => option.value)'
  return 'e.target.value'
}
