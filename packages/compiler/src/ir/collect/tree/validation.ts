import { FORM_RESET_FIELD_ATTRIBUTE } from '#compiler/ir/types'
import type {
  IRControlledInput,
  IRElement,
  IRFieldValidation,
  IRFormResetField,
  IRValidationAsync,
  IRFormValidationSummary,
  IRModule,
  IRValidationCustom,
  IRValidationMessages,
  IRValidationRules,
  IRNode
} from '#compiler/ir/types'
import {
  containsModuleContent,
  formOwnedChildren,
  markModuleFormValidationScope
} from '#compiler/modules/content-slots'

import { type ExprAst } from '@open-pencil/lowcode'
import { type SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import type { WalkCtx } from './context'
import { resolveReactiveExpr } from './expressions'

/** Phase 4 §19: the raw validation config a controlled input may carry on its
 *  `interactiveProps.validation` (rides round-trip in the JSON blob, zero
 *  codec). Values are untyped — parsed/validated by `resolveValidationRules`. */
interface ValidationConfig {
  required?: unknown
  pattern?: unknown
  minLength?: unknown
  maxLength?: unknown
  min?: unknown
  max?: unknown
  customExpr?: unknown
  async?: unknown
  messages?: Record<string, unknown>
}

interface ValidationAsyncConfig {
  url?: unknown
  urlExpr?: unknown
  method?: unknown
  message?: unknown
}

interface ValidationSummaryConfig {
  enabled?: unknown
  title?: unknown
}

/** §19 follow-up: a FORM may opt into a top-level error summary via
 *  `interactiveProps.validationSummary`. `true` uses the default title; an
 *  object may set `{ enabled, title }`. */
function resolveFormValidationSummary(node: SceneNode): IRFormValidationSummary | undefined {
  const ip = node.interactiveProps as { validationSummary?: unknown } | undefined
  const raw = ip?.validationSummary
  if (raw === true) return { title: 'Please fix the highlighted fields.' }
  if (!raw || typeof raw !== 'object') return undefined
  const cfg = raw as ValidationSummaryConfig
  if (cfg.enabled === false) return undefined
  const title =
    typeof cfg.title === 'string' && cfg.title.trim() !== ''
      ? cfg.title
      : 'Please fix the highlighted fields.'
  return { title }
}

/** Phase 4 §19: true when a node declares any validation config — used to warn
 *  when it sits on an input with no controlled value source to validate. */
export function hasValidationConfig(node: SceneNode): boolean {
  const ip = node.interactiveProps as { validation?: unknown } | undefined
  return ip?.validation != null && typeof ip.validation === 'object'
}

const NUMERIC_RULE_KEYS = ['minLength', 'maxLength', 'min', 'max'] as const

type NumericRuleKey = (typeof NUMERIC_RULE_KEYS)[number]

const MESSAGE_KEYS: (keyof IRValidationMessages)[] = [
  'required',
  'pattern',
  'minLength',
  'maxLength',
  'min',
  'max'
]

export function applyModuleFieldValidation(
  node: SceneNode,
  module: IRModule | null,
  ctx: WalkCtx
): void {
  if (
    !module?.valueFields ||
    module.payload.disabled === true ||
    module.payload.readOnly === true ||
    node.interactiveProps?.readOnly === true
  )
    return
  for (const field of module.valueFields) {
    if (!field.write) continue
    const validation =
      node.interactiveProps?.[field.key === 'value' ? 'validation' : 'endValidation']
    const projected = {
      ...node,
      id: field.key === 'value' ? node.id : `${node.id}:endValue`,
      interactiveProps: { ...node.interactiveProps, validation }
    }
    field.validation = applyValidation(projected, ctx, {
      read: field.write.name,
      write: field.write
    })
    if (module.moduleType === 'rating' && field.validation?.rules.required) {
      field.validation.rules.min = Math.max(
        module.payload.allowHalf === true ? 0.5 : 1,
        field.validation.rules.min ?? 0
      )
    }
  }
}

/** Phase 4 §19: resolve a controlled field's `interactiveProps.validation` into
 *  an IRFieldValidation. The field's value is read fresh from its controlled
 *  doc-/page-state at validate time; core rules JSON-serialize into the page
 *  validators map, the optional `customExpr` parses through the shared reactive
 *  resolver (a boolean expression over doc-state; true ≡ valid). §28 lets a
 *  user-defined onBlur coexist: emit validates first, then runs the user chain.
 *  Returns undefined when there's no usable rule. Pushes onto the page's
 *  `validatedFields` accumulator as a side effect. */
export function applyValidation(
  node: SceneNode,
  ctx: WalkCtx,
  controlled: IRControlledInput
): IRFieldValidation | undefined {
  const ip = node.interactiveProps as { validation?: ValidationConfig } | undefined
  // Native disabled/read-only controls cannot be corrected by the user and do not
  // participate in constraint validation. Keep their binding and authored value intact.
  if (node.interactiveProps?.disabled === true) return undefined
  if (
    ['INPUT', 'TEXTAREA', 'DATEPICKER'].includes(node.type) &&
    node.interactiveProps?.readOnly === true
  )
    return undefined
  const colorInput = node.type === 'INPUT' && node.interactiveProps?.inputType === 'color'
  const cfg = ip?.validation ?? (colorInput ? {} : undefined)
  if (!cfg || typeof cfg !== 'object') return undefined
  const rules = resolveValidationRules(node, cfg, ctx)
  applyColorInputValidationRules(node, rules)
  const custom = resolveValidationCustom(node, cfg, ctx)
  const async = resolveValidationAsync(node, cfg, ctx)
  if (!hasAnyRule(rules) && !custom && !async) return undefined
  const validation: IRFieldValidation = {
    key: node.id,
    stateName: controlled.write.name,
    stateKind: controlled.write.kind,
    rules,
    ...(custom ? { custom } : {}),
    ...(async ? { async } : {})
  }
  ctx.validatedFields?.push(validation)
  return validation
}

function applyColorInputValidationRules(node: SceneNode, rules: IRValidationRules): void {
  if (node.type === 'INPUT' && node.interactiveProps?.inputType === 'color') {
    // Validate the editable hex business value independently from the nameless native
    // picker, preserving partial drafts instead of coercing its fallback black.
    rules.pattern = rules.pattern
      ? `^(?=#[0-9a-fA-F]{6}$)[\\s\\S]*?(?:${rules.pattern})`
      : '^#[0-9a-fA-F]{6}$'
    if (node.interactiveProps.required === true) rules.required = true
  }
}

/** §19: parse the data-driven core rules — `required`, a compiling `pattern`,
 *  finite numeric length/range bounds, and per-rule custom messages. Each
 *  malformed rule is warned + dropped (the rest survive). */
function resolveValidationRules(
  node: SceneNode,
  cfg: ValidationConfig,
  ctx: WalkCtx
): IRValidationRules {
  const rules: IRValidationRules = {}
  if (cfg.required === true) rules.required = true
  const pattern = typeof cfg.pattern === 'string' ? cfg.pattern : ''
  if (pattern !== '') {
    if (isValidRegex(pattern)) rules.pattern = pattern
    else
      ctx.warnings.push({
        code: 'validation-invalid-pattern',
        message: `${node.type} ${node.id} validation pattern "${pattern}" is not a valid regular expression; dropped`,
        nodeId: node.id
      })
  }
  for (const key of NUMERIC_RULE_KEYS) assignNumericRule(rules, key, cfg[key], node, ctx)
  const messages = resolveValidationMessages(cfg.messages)
  if (messages) rules.messages = messages
  return rules
}

/** §19: assign a finite-number rule, warning + dropping a non-finite value. */
function assignNumericRule(
  rules: IRValidationRules,
  key: NumericRuleKey,
  raw: unknown,
  node: SceneNode,
  ctx: WalkCtx
): void {
  if (raw == null) return
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    rules[key] = raw
    return
  }
  ctx.warnings.push({
    code: 'validation-invalid-number',
    message: `${node.type} ${node.id} validation ${key} must be a finite number; dropped`,
    nodeId: node.id
  })
}

/** §19: pick the per-rule custom messages (non-empty strings) for the core
 *  rules. The `custom` rule's message lives on IRValidationCustom, not here. */
function resolveValidationMessages(
  raw: Record<string, unknown> | undefined
): IRValidationMessages | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: IRValidationMessages = {}
  for (const key of MESSAGE_KEYS) {
    const value = raw[key]
    if (typeof value === 'string' && value.trim() !== '') out[key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** §19: resolve the optional custom rule — a boolean expression over doc-state
 *  (true ≡ valid) plus its message. Reuses the shared reactive resolver
 *  (rejects `$prev` / unknown idents; registers doc-state reads). */
function resolveValidationCustom(
  node: SceneNode,
  cfg: ValidationConfig,
  ctx: WalkCtx
): IRValidationCustom | undefined {
  const src = typeof cfg.customExpr === 'string' ? cfg.customExpr.trim() : ''
  if (src === '') return undefined
  const resolved = resolveReactiveExpr(node, src, 'validation-custom', ctx)
  if (resolved === null) return undefined
  const raw = cfg.messages?.custom
  const message = typeof raw === 'string' && raw.trim() !== '' ? raw : 'Invalid value'
  return { ast: resolved.ast, references: resolved.references, message }
}

/** §19 follow-up: resolve an optional async custom validation endpoint. This is
 *  the safe generated-app form of custom async functions: the endpoint owns the
 *  function body and returns `{ valid, message? }`. */
function resolveValidationAsync(
  node: SceneNode,
  cfg: ValidationConfig,
  ctx: WalkCtx
): IRValidationAsync | undefined {
  const raw = cfg.async
  if (!raw || typeof raw !== 'object') return undefined
  const asyncCfg = raw as ValidationAsyncConfig
  const url = typeof asyncCfg.url === 'string' ? asyncCfg.url.trim() : ''
  const urlExpr = typeof asyncCfg.urlExpr === 'string' ? asyncCfg.urlExpr.trim() : ''
  if (url !== '' && urlExpr !== '') {
    ctx.warnings.push({
      code: 'validation-async-url-conflict',
      message: `${node.type} ${node.id} validation async config must use either url or urlExpr, not both; async rule dropped`,
      nodeId: node.id
    })
    return undefined
  }
  let urlAst: ExprAst | undefined
  if (urlExpr !== '') {
    const resolved = resolveReactiveExpr(node, urlExpr, 'validation-async-url', ctx)
    if (resolved === null) return undefined
    urlAst = resolved.ast
  }
  if (url === '' && urlAst === undefined) {
    ctx.warnings.push({
      code: 'validation-async-missing-url',
      message: `${node.type} ${node.id} validation async config has no url or urlExpr; async rule dropped`,
      nodeId: node.id
    })
    return undefined
  }
  const method = validationAsyncMethod(asyncCfg.method, node, ctx)
  if (!method) return undefined
  const message =
    typeof asyncCfg.message === 'string' && asyncCfg.message.trim() !== ''
      ? asyncCfg.message
      : 'Invalid value'
  return {
    ...(url !== '' ? { urlLiteral: url } : {}),
    ...(urlAst ? { urlAst } : {}),
    method,
    message
  }
}

function validationAsyncMethod(
  raw: unknown,
  node: SceneNode,
  ctx: WalkCtx
): IRValidationAsync['method'] | undefined {
  if (raw === undefined) return 'POST'
  if (typeof raw === 'string') {
    const method = raw.trim().toUpperCase()
    if (method === 'GET' || method === 'POST') return method
  }
  ctx.warnings.push({
    code: 'validation-async-invalid-method',
    message: `${node.type} ${node.id} validation async method must be GET or POST; async rule dropped`,
    nodeId: node.id
  })
  return undefined
}

/** §19: true when a rule set has at least one checkable rule. */
function hasAnyRule(rules: IRValidationRules): boolean {
  return (
    rules.required === true ||
    rules.pattern !== undefined ||
    rules.minLength !== undefined ||
    rules.maxLength !== undefined ||
    rules.min !== undefined ||
    rules.max !== undefined
  )
}

/** §19: does `src` compile as a RegExp? (Pattern rules feed `new RegExp` at
 *  runtime, so reject an invalid one at collect time.) */
function isValidRegex(src: string): boolean {
  try {
    // eslint-disable-next-line no-new
    new RegExp(src)
    return true
  } catch {
    return false
  }
}

/** Conditional fields and module content validate only while mounted in their owning form. */
export function applyFormValidation(node: SceneNode, element: IRElement, ctx: WalkCtx): void {
  if (node.type !== 'FORM') return
  const resetFields = collectFormResetFields(element.children, ctx)
  if (resetFields.length > 0) element.formResetFields = resetFields
  const keys = collectValidationKeys(element.children)
  const mountedOnly =
    containsModuleContent(element.children) || containsConditionalValidation(element.children)
  if (keys.length === 0 && !mountedOnly) return
  element.formValidationKeys = keys
  if (mountedOnly) {
    element.formValidationMountedOnly = true
    markModuleFormValidationScope(element.children)
  }
  const summary = resolveFormValidationSummary(node)
  if (summary) element.formValidationSummary = summary
}

export function markFormManagedModuleFields(module: IRModule | null, inForm: boolean): void {
  if (!inForm) return
  for (const field of module?.valueFields ?? []) field.formResetManaged = true
}

/** Match native controlled fields and reviewed module fields to their actual
 * state declarations. One declaration receives one reset write even if several
 * controls display it; only controls mounted in this FORM receive the marker. */
function collectFormResetFields(nodes: readonly IRNode[], ctx: WalkCtx): IRFormResetField[] {
  const fields = new Map<string, IRFormResetField>()
  const pageStates = new Map([...ctx.states.values()].map((state) => [state.name, state]))
  const visit = (children: readonly IRNode[]): void => {
    for (const child of children) {
      if (child.kind === 'conditional') {
        visit([child.consequent])
        continue
      }
      if (child.kind === 'list') {
        visit([child.template])
        continue
      }
      if (child.kind !== 'element' || child.tag === 'form') continue
      const writes = formResetWrites(child)
      for (const write of writes) {
        const declaration =
          write.kind === 'docState' ? ctx.docStates.get(write.name) : pageStates.get(write.name)
        if (!declaration) continue
        const defaultValue = formResetDefault(write.targetType, declaration.defaultValue)
        if (defaultValue === undefined) {
          ctx.warnings.push({
            code: 'form-reset-invalid-default',
            nodeId: child.sourceId,
            message: `FORM cannot reset ${write.kind} ${write.name}: its declared default is not a valid ${write.targetType} value.`
          })
          continue
        }
        const key = `${write.kind}:${write.name}`
        const field = fields.get(key)
        if (field) {
          if (!field.sourceIds.includes(child.sourceId)) field.sourceIds.push(child.sourceId)
        } else {
          fields.set(key, {
            write,
            defaultValue,
            sourceIds: [child.sourceId]
          })
        }
        child.attrs[FORM_RESET_FIELD_ATTRIBUTE] = child.sourceId
      }
      visit(formOwnedChildren(child))
    }
  }
  visit(nodes)
  return [...fields.values()]
}

function formResetWrites(child: IRElement): IRControlledInput['write'][] {
  const stepper =
    child.module?.pluginId === 'open-pencil.stepper' && child.module.moduleType === 'stepper'
      ? child.module.stepper?.write
      : undefined
  return [
    child.controlled?.write,
    stepper,
    ...(child.module?.valueFields ?? []).map((field) => field.write)
  ].filter((write): write is IRControlledInput['write'] => write !== undefined)
}

function formResetDefault(
  type: IRControlledInput['write']['targetType'],
  value: unknown
): IRFormResetField['defaultValue'] | undefined {
  if (type === 'number')
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  if (type === 'string') return typeof value === 'string' ? value : undefined
  if (type === 'boolean') return typeof value === 'boolean' ? value : undefined
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? [...value]
    : undefined
}

/** A conditional field cannot block submission while its control is unmounted. */
function containsConditionalValidation(nodes: readonly IRNode[]): boolean {
  return nodes.some((node) => {
    if (node.kind === 'conditional') return collectValidationKeys([node.consequent]).length > 0
    if (node.kind === 'list') return containsConditionalValidation([node.template])
    return (
      node.kind === 'element' &&
      node.tag !== 'form' &&
      containsConditionalValidation(formOwnedChildren(node))
    )
  })
}

/** Collect validated fields owned by this form, including conditional and list templates. */
function collectValidationKeys(nodes: readonly IRNode[]): string[] {
  const keys: string[] = []
  for (const n of nodes) {
    if (n.kind === 'element') {
      if (n.tag === 'form') continue
      if (n.validation) keys.push(n.validation.key)
      for (const field of n.module?.valueFields ?? [])
        if (field.validation) keys.push(field.validation.key)
      appendAll(keys, collectValidationKeys(formOwnedChildren(n)))
    } else if (n.kind === 'conditional') {
      appendAll(keys, collectValidationKeys([n.consequent]))
    } else if (n.kind === 'list') {
      appendAll(keys, collectValidationKeys([n.template]))
    }
  }
  return keys
}
