import type { NodeType } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { parseBackendResourceDataSource } from './backend/client-bindings/shape'
import { validateColorInputProps } from './color-input'
import {
  LOWCODE_AUTOCOMPLETE_VALUES,
  LOWCODE_INPUT_MODES,
  LOWCODE_INPUT_TYPES,
  isLowcodeControlChoice,
  isLowcodeNumberValue,
  parseLowcodeSelectOption
} from './control-props'
import { validateDateTimeInputProps } from './date-time-input'
import { validateDatePickerProps } from './datepicker-props'
import { validateInputAffordances } from './input-affordances'
import { validateInputSuggestions } from './input-suggestions'
import { validateTimeInputProps } from './time-input'
import { validateExpression } from './validate'

export type InteractivePropsIssueSeverity = 'error' | 'warning'

export interface InteractivePropsIssue {
  code: string
  path: string
  severity: InteractivePropsIssueSeverity
  reason: string
}

const KNOWN_VALIDATION_KEYS = new Set([
  'required',
  'pattern',
  'minLength',
  'maxLength',
  'min',
  'max',
  'customExpr',
  'messages',
  'async'
])

const KNOWN_VALIDATION_MESSAGE_KEYS = new Set([
  'required',
  'pattern',
  'minLength',
  'maxLength',
  'min',
  'max',
  'custom'
])

const KNOWN_VALIDATION_ASYNC_KEYS = new Set(['url', 'urlExpr', 'method', 'message'])
const KNOWN_VALIDATION_SUMMARY_KEYS = new Set(['enabled', 'title'])

export const DEFAULT_LOWCODE_TEXT_COLOR = '#111827'
export const DEFAULT_LOWCODE_PLACEHOLDER_COLOR = '#6B7280'

const LOWCODE_TEXT_COLOR_RE = /^#[\dA-Fa-f]{6}$/

/** Lowcode control text colors are stored as canonical, injection-safe CSS hex values. */
export function isLowcodeTextColor(value: unknown): value is string {
  return typeof value === 'string' && LOWCODE_TEXT_COLOR_RE.test(value)
}

export function normalizeLowcodeTextColor(value: unknown, fallback: string): string {
  return isLowcodeTextColor(value) ? value.toUpperCase() : fallback
}

type KnownInteractivePropKind =
  | 'string'
  | 'boolean'
  | 'string-array'
  | 'color'
  | 'text-input-type'
  | 'input-mode'
  | 'autocomplete'
  | 'accessible-name'
  | 'number'
  | 'length'
  | 'step'
  | 'select-options'

const CONTROL_FIELDS = { disabled: 'boolean', ariaLabel: 'accessible-name' } as const
const TEXT_FIELDS = {
  ...CONTROL_FIELDS,
  readOnly: 'boolean',
  inputMode: 'input-mode',
  autoComplete: 'autocomplete',
  minLength: 'length',
  maxLength: 'length'
} as const

const KNOWN_INTERACTIVE_PROP_TYPES: Partial<
  Record<NodeType, Readonly<Record<string, KnownInteractivePropKind>>>
> = {
  BUTTON: { ...CONTROL_FIELDS, text: 'string', textColor: 'color' },
  INPUT: {
    ...TEXT_FIELDS,
    placeholder: 'string',
    value: 'string',
    inputType: 'text-input-type',
    textColor: 'color',
    placeholderColor: 'color',
    min: 'number',
    max: 'number',
    step: 'step'
  },
  TEXTAREA: {
    ...TEXT_FIELDS,
    placeholder: 'string',
    value: 'string',
    textColor: 'color',
    placeholderColor: 'color'
  },
  SELECT: {
    ...CONTROL_FIELDS,
    options: 'select-options',
    multiple: 'boolean',
    value: 'string',
    placeholder: 'string',
    allowClear: 'boolean',
    showSearch: 'boolean',
    virtual: 'boolean',
    textColor: 'color',
    placeholderColor: 'color',
    autoComplete: 'autocomplete'
  },
  RADIO: { ...CONTROL_FIELDS, options: 'string-array', value: 'string', groupName: 'string' },
  CHECKBOX: { ...CONTROL_FIELDS, options: 'string-array', checked: 'boolean' },
  SWITCH: { ...CONTROL_FIELDS, checked: 'boolean' },
  DATEPICKER: {
    ...CONTROL_FIELDS,
    readOnly: 'boolean',
    value: 'string',
    min: 'string',
    max: 'string'
  }
}

function error(code: string, path: string, reason: string): InteractivePropsIssue {
  return { code, path, severity: 'error', reason }
}

function isNativeNumberStep(value: unknown): boolean {
  return value === 'any' || (typeof value === 'number' && Number.isFinite(value) && value > 0)
}

function matchesKnownPropKind(value: unknown, kind: KnownInteractivePropKind): boolean {
  if (kind === 'string') return typeof value === 'string'
  if (kind === 'boolean') return typeof value === 'boolean'
  if (kind === 'color') return isLowcodeTextColor(value)
  if (kind === 'text-input-type') return isLowcodeControlChoice(LOWCODE_INPUT_TYPES, value)
  if (kind === 'input-mode') return isLowcodeControlChoice(LOWCODE_INPUT_MODES, value)
  if (kind === 'autocomplete') return isLowcodeControlChoice(LOWCODE_AUTOCOMPLETE_VALUES, value)
  if (kind === 'accessible-name')
    return typeof value === 'string' && value.trim().length > 0 && value.length <= 320
  if (kind === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (kind === 'length')
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  if (kind === 'step') return isNativeNumberStep(value)
  if (kind === 'select-options')
    return (
      Array.isArray(value) && value.every((entry) => parseLowcodeSelectOption(entry) !== undefined)
    )
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function knownPropTypeIssues(
  nodeType: NodeType,
  value: Record<string, unknown>
): InteractivePropsIssue[] {
  const schema = KNOWN_INTERACTIVE_PROP_TYPES[nodeType]
  if (!schema) return []

  const issues: InteractivePropsIssue[] = []
  for (const [key, kind] of Object.entries(schema)) {
    if (
      nodeType === 'INPUT' &&
      (value.inputType === 'time' || value.inputType === 'datetime-local') &&
      ['value', 'min', 'max', 'step'].includes(key)
    )
      continue
    const expectedKind =
      nodeType === 'SELECT' && key === 'value' && value.multiple === true ? 'string-array' : kind
    if (!(key in value) || matchesKnownPropKind(value[key], expectedKind)) continue
    const path = `interactiveProps.${key}`
    let expected = `a ${expectedKind}`
    if (expectedKind === 'string-array') expected = 'an array of strings'
    if (kind === 'color') expected = 'a #RRGGBB color'
    if (kind === 'text-input-type') expected = LOWCODE_INPUT_TYPES.join(', ')
    if (kind === 'select-options') expected = 'an array of strings or label/value options'
    issues.push(error(`interactive-props-${key}-type`, path, `${path} must be ${expected}`))
  }
  return issues
}

export function isInteractivePropsObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function jsonIssue(
  value: unknown,
  path: string,
  ancestors: WeakSet<object>
): InteractivePropsIssue | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return undefined
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? undefined
      : error('interactive-props-non-finite-number', path, `${path} must be a finite number`)
  }
  if (typeof value !== 'object') {
    return error(
      'interactive-props-non-json-value',
      path,
      `${path} must contain only JSON-compatible values`
    )
  }
  if (ancestors.has(value)) {
    return error('interactive-props-cycle', path, `${path} must not contain circular references`)
  }
  if (!Array.isArray(value) && !isInteractivePropsObject(value)) {
    return error(
      'interactive-props-non-plain-object',
      path,
      `${path} must contain only plain JSON objects and arrays`
    )
  }

  ancestors.add(value)
  const entries: [string, unknown][] = Array.isArray(value)
    ? value.map((item, index) => [String(index), item])
    : Object.entries(value)
  for (const [key, child] of entries) {
    const issue = jsonIssue(
      child,
      Array.isArray(value) ? `${path}[${key}]` : `${path}.${key}`,
      ancestors
    )
    if (issue) return issue
  }
  ancestors.delete(value)
  return undefined
}

function validationPatternIssue(raw: unknown): InteractivePropsIssue | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') {
    return error(
      'interactive-validation-pattern-type',
      'interactiveProps.validation.pattern',
      'interactiveProps.validation.pattern must be a string'
    )
  }
  try {
    // eslint-disable-next-line no-new
    new RegExp(raw)
    return undefined
  } catch {
    return error(
      'interactive-validation-pattern-invalid',
      'interactiveProps.validation.pattern',
      'interactiveProps.validation.pattern must compile as a regular expression'
    )
  }
}

function validationNumberIssue(raw: Record<string, unknown>): InteractivePropsIssue | undefined {
  for (const key of ['minLength', 'maxLength', 'min', 'max'] as const) {
    if (raw[key] === undefined || raw[key] === null) continue
    if (typeof raw[key] !== 'number' || !Number.isFinite(raw[key])) {
      const path = `interactiveProps.validation.${key}`
      return error('interactive-validation-number-type', path, `${path} must be a finite number`)
    }
  }
  return undefined
}

function validationCustomExpressionIssue(raw: unknown): InteractivePropsIssue | undefined {
  if (raw === undefined || raw === null) return undefined
  const path = 'interactiveProps.validation.customExpr'
  if (typeof raw !== 'string') {
    return error('interactive-validation-expression-type', path, `${path} must be a string`)
  }
  const result = validateExpression(raw)
  return result.ok
    ? undefined
    : error('interactive-validation-expression-invalid', path, `${path} — ${result.reason}`)
}

function validationMessagesIssue(raw: unknown): InteractivePropsIssue | undefined {
  if (raw === undefined || raw === null) return undefined
  const path = 'interactiveProps.validation.messages'
  if (!isInteractivePropsObject(raw)) {
    return error('interactive-validation-messages-type', path, `${path} must be an object`)
  }
  for (const [key, value] of Object.entries(raw)) {
    const entryPath = `${path}.${key}`
    if (!KNOWN_VALIDATION_MESSAGE_KEYS.has(key)) {
      return error(
        'interactive-validation-message-key',
        entryPath,
        `${entryPath} is not supported — allowed: ${[...KNOWN_VALIDATION_MESSAGE_KEYS].join(' / ')}`
      )
    }
    if (typeof value !== 'string') {
      return error(
        'interactive-validation-message-type',
        entryPath,
        `${entryPath} must be a string`
      )
    }
  }
  return undefined
}

function asyncValidationURLIssue(raw: Record<string, unknown>): InteractivePropsIssue | undefined {
  const path = 'interactiveProps.validation.async'
  const hasURL = typeof raw.url === 'string' && raw.url.trim() !== ''
  const hasURLExpr = typeof raw.urlExpr === 'string' && raw.urlExpr.trim() !== ''
  if (raw.url !== undefined && raw.url !== null && typeof raw.url !== 'string') {
    return error(
      'interactive-validation-async-url-type',
      `${path}.url`,
      `${path}.url must be a string`
    )
  }
  if (raw.urlExpr !== undefined && raw.urlExpr !== null && typeof raw.urlExpr !== 'string') {
    return error(
      'interactive-validation-async-url-expr-type',
      `${path}.urlExpr`,
      `${path}.urlExpr must be a string`
    )
  }
  if (hasURL && hasURLExpr) {
    return error(
      'interactive-validation-async-url-conflict',
      path,
      `${path} must use either url or urlExpr, not both`
    )
  }
  if (!hasURL && !hasURLExpr) {
    return error(
      'interactive-validation-async-url-required',
      path,
      `${path} requires a non-empty url or urlExpr`
    )
  }
  if (!hasURLExpr) return undefined
  const result = validateExpression(String(raw.urlExpr))
  return result.ok
    ? undefined
    : error(
        'interactive-validation-async-url-expr-invalid',
        `${path}.urlExpr`,
        `${path}.urlExpr — ${result.reason}`
      )
}

function asyncValidationIssue(raw: unknown): InteractivePropsIssue | undefined {
  if (raw === undefined || raw === null) return undefined
  const path = 'interactiveProps.validation.async'
  if (!isInteractivePropsObject(raw)) {
    return error('interactive-validation-async-type', path, `${path} must be an object`)
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_VALIDATION_ASYNC_KEYS.has(key)) {
      const entryPath = `${path}.${key}`
      return error(
        'interactive-validation-async-key',
        entryPath,
        `${entryPath} is not supported — allowed: ${[...KNOWN_VALIDATION_ASYNC_KEYS].join(' / ')}`
      )
    }
  }
  const urlIssue = asyncValidationURLIssue(raw)
  if (urlIssue) return urlIssue
  if (raw.method !== undefined && raw.method !== null) {
    if (
      typeof raw.method !== 'string' ||
      !['GET', 'POST'].includes(raw.method.trim().toUpperCase())
    ) {
      return error(
        'interactive-validation-async-method',
        `${path}.method`,
        `${path}.method must be GET or POST`
      )
    }
  }
  if (raw.message !== undefined && raw.message !== null && typeof raw.message !== 'string') {
    return error(
      'interactive-validation-async-message-type',
      `${path}.message`,
      `${path}.message must be a string`
    )
  }
  return undefined
}

function fieldValidationIssue(raw: unknown): InteractivePropsIssue | undefined {
  if (raw === null) return undefined
  const path = 'interactiveProps.validation'
  if (!isInteractivePropsObject(raw)) {
    return error('interactive-validation-type', path, `${path} must be an object or null`)
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_VALIDATION_KEYS.has(key)) {
      const entryPath = `${path}.${key}`
      return error(
        'interactive-validation-key',
        entryPath,
        `${entryPath} is not supported — allowed: ${[...KNOWN_VALIDATION_KEYS].join(' / ')}`
      )
    }
  }
  if ('required' in raw && typeof raw.required !== 'boolean') {
    return error(
      'interactive-validation-required-type',
      `${path}.required`,
      `${path}.required must be a boolean`
    )
  }
  return (
    validationPatternIssue(raw.pattern) ??
    validationNumberIssue(raw) ??
    validationCustomExpressionIssue(raw.customExpr) ??
    validationMessagesIssue(raw.messages) ??
    asyncValidationIssue(raw.async)
  )
}

function validationSummaryIssue(raw: unknown): InteractivePropsIssue | undefined {
  if (raw === null || typeof raw === 'boolean') return undefined
  const path = 'interactiveProps.validationSummary'
  if (!isInteractivePropsObject(raw)) {
    return error(
      'interactive-validation-summary-type',
      path,
      `${path} must be a boolean, object, or null`
    )
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_VALIDATION_SUMMARY_KEYS.has(key)) {
      const entryPath = `${path}.${key}`
      return error(
        'interactive-validation-summary-key',
        entryPath,
        `${entryPath} is not supported — allowed: ${[...KNOWN_VALIDATION_SUMMARY_KEYS].join(' / ')}`
      )
    }
  }
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
    return error(
      'interactive-validation-summary-enabled-type',
      `${path}.enabled`,
      `${path}.enabled must be a boolean`
    )
  }
  if (raw.title !== undefined && raw.title !== null && typeof raw.title !== 'string') {
    return error(
      'interactive-validation-summary-title-type',
      `${path}.title`,
      `${path}.title must be a string`
    )
  }
  return undefined
}

function datePickerIssues(ip: Record<string, unknown>): InteractivePropsIssue[] {
  return validateDatePickerProps(ip).map((issue) => {
    const path = issue.key ? `interactiveProps.${issue.key}` : 'interactiveProps'
    if (issue.code.startsWith('datepicker-invalid') && issue.key) {
      return error(issue.code, path, `${path} must be a valid YYYY-MM-DD date`)
    }
    const reason =
      issue.code === 'datepicker-range-inverted'
        ? 'interactiveProps.min must not be after interactiveProps.max'
        : 'interactiveProps.value is outside the configured min/max range'
    return { code: issue.code, path, severity: 'warning', reason }
  })
}

function inputTemporalIssues(value: Record<string, unknown>) {
  if (value.inputType === 'color') return validateColorInputProps(value)
  if (value.inputType === 'datetime-local') return validateDateTimeInputProps(value)
  if (value.inputType === 'time') return validateTimeInputProps(value)
  return []
}

function inputPropertyIssues(value: Record<string, unknown>): InteractivePropsIssue[] {
  const issues = validateInputSuggestions(value)
  const temporalIssues = inputTemporalIssues(value)
  for (const issue of [...temporalIssues, ...validateInputAffordances(value)])
    issues.push({
      code: issue.code,
      path: `interactiveProps.${issue.key}`,
      severity: issue.severity,
      reason: issue.reason
    })
  return issues
}

/**
 * Validate the shared lowcode `interactiveProps` boundary without rejecting
 * unknown top-level keys. The compiler intentionally supports extensible
 * namespaces such as `uiKit`, `image`, `link`, and `layout`; this validator
 * checks JSON safety, the known per-control primitive fields, and the schemas
 * it owns (`validation`, `validationSummary`, and DATEPICKER dates).
 */
export function validateInteractiveProps(
  nodeType: NodeType,
  value: unknown
): InteractivePropsIssue[] {
  if (!isInteractivePropsObject(value)) {
    return [
      error('interactive-props-type', 'interactiveProps', 'interactiveProps must be an object')
    ]
  }

  const json = jsonIssue(value, 'interactiveProps', new WeakSet())
  if (json) return [json]

  const issues: InteractivePropsIssue[] = []
  if (
    isInteractivePropsObject(value.dataSourceRef) &&
    value.dataSourceRef.kind === 'backendResource'
  ) {
    if (nodeType !== 'LIST')
      issues.push(
        error(
          'backend-client-binding-invalid',
          'interactiveProps.dataSourceRef',
          'Backend resource data sources belong to LIST controls.'
        )
      )
    const source = parseBackendResourceDataSource(value.dataSourceRef)
    if (!source.ok)
      appendAll(
        issues,
        source.diagnostics.map((entry) =>
          error(entry.code, 'interactiveProps.dataSourceRef' + entry.path.slice(1), entry.message)
        )
      )
  }
  appendAll(issues, knownPropTypeIssues(nodeType, value))
  if (
    nodeType === 'INPUT' &&
    value.inputType === 'number' &&
    typeof value.value === 'string' &&
    !isLowcodeNumberValue(value.value)
  ) {
    issues.push(
      error(
        'interactive-props-value-number',
        'interactiveProps.value',
        'Number input defaults must be empty or a finite decimal number string'
      )
    )
  }
  if ('validation' in value) {
    const issue = fieldValidationIssue(value.validation)
    if (issue) issues.push(issue)
  }
  if ('endValidation' in value) {
    const issue = fieldValidationIssue(value.endValidation)
    if (issue)
      issues.push({
        ...issue,
        path: issue.path.replace('validation', 'endValidation'),
        reason: issue.reason.replaceAll('validation', 'endValidation')
      })
  }
  if ('validationSummary' in value) {
    const issue = validationSummaryIssue(value.validationSummary)
    if (issue) issues.push(issue)
  }
  if (nodeType === 'INPUT') appendAll(issues, inputPropertyIssues(value))
  if (nodeType === 'DATEPICKER') appendAll(issues, datePickerIssues(value))
  return issues
}
