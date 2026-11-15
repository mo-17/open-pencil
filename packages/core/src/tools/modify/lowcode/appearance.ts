import { parse as parseCSSColor } from 'culori'

import type {
  Fill,
  SceneNode,
  StateOverride,
  StateOverrides,
  Stroke
} from '@open-pencil/scene-graph'

/**
 * Phase 3 §3 step 3 — lowcode modify tools.
 *
 * Three tools mirror the read counterparts in `tools/read/lowcode.ts`:
 *
 *   - update_lowcode_node(id, patch_json) — mega patch on a single node.
 *     Patch fields not present in the JSON are left unchanged (decision
 *     §3.2 #c); a field explicitly set to `null` clears the SceneNode
 *     property. Atomic — one graphOf(figma).updateNode call = one undo entry
 *     (decision §3.2 #6).
 *   - set_doc_states(states_json) — replace the root's
 *     lowcodeDocumentState array wholesale (decision §3.2 #b: no
 *     per-entry diff in MVP). Names starting with `$` are rejected at
 *     this entry point (decision §3.2 #h) so AI can never inject a
 *     reserved-prefix state.
 *   - set_supabase_config(config_json) — replace root.lowcodeSupabaseConfig.
 *     `null` JSON value clears the config (decision §3.2 #d).
 *     `validateSupabaseConfig` (shared with `SupabaseConfigPanel.vue`)
 *     hard-rejects a service_role JWT before it can persist (decision
 *     §3.2 #h + §2.7 risk row 1).
 *
 * Validation paths reuse `@open-pencil/lowcode`
 * (validateStateName / validateExpression / validateUrlTemplate /
 * validateSupabaseConfig) so editor + tool can never drift. Per-binding
 * and per-action shape checks live inline here for now — extraction
 * into shared `binding.ts` / `action.ts` modules waits until v2, when
 * a second consumer materializes.
 */
import { parseColor } from '#core/color'

import { type FieldResult, isPlainObject, fail, type ValueResult } from './validation'

const KNOWN_INTERACTION_STATES = new Set(['hover', 'focus', 'active', 'disabled'])

const KNOWN_STATE_OVERRIDE_KEYS = new Set([
  'fills',
  'strokes',
  'cornerRadius',
  'opacity',
  'effects'
])

const KNOWN_FILL_TYPES = new Set<Fill['type']>([
  'SOLID',
  'GRADIENT_LINEAR',
  'GRADIENT_RADIAL',
  'GRADIENT_ANGULAR',
  'GRADIENT_DIAMOND',
  'IMAGE',
  'VIDEO',
  'PATTERN',
  'NOISE',
  'CUSTOM'
])

const KNOWN_STROKE_ALIGNS = new Set<Stroke['align']>(['INSIDE', 'CENTER', 'OUTSIDE'])

const SOLID_FILL_SHORTHAND_KEYS = new Set(['type', 'color', 'opacity', 'visible'])

const SOLID_STROKE_SHORTHAND_KEYS = new Set([
  'type',
  'color',
  'weight',
  'opacity',
  'visible',
  'align'
])

type StateOverridesResult = { ok: true; value: StateOverrides } | { ok: false; error: string }

export function applyInteractivePropsField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('interactiveProps' in raw)) return { ok: true }
  if (raw.interactiveProps === null) {
    patch.interactiveProps = undefined
    return { ok: true }
  }
  if (!isPlainObject(raw.interactiveProps)) return fail('interactiveProps must be an object')
  patch.interactiveProps = raw.interactiveProps
  return { ok: true }
}

function validateUnitInterval(value: unknown, path: string): ValueResult<number> {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    return fail(`${path} must be a finite number between 0 and 1`)
  }
  return { ok: true, value }
}

function validateCanonicalColor(value: unknown, path: string): FieldResult {
  if (!isPlainObject(value)) return fail(`${path} must be an { r, g, b, a } color object`)
  const channels = ['r', 'g', 'b', 'a'] as const
  for (const channel of channels) {
    const result = validateUnitInterval(value[channel], `${path}.${channel}`)
    if (!result.ok) return result
  }
  const unknownKey = Object.keys(value).find(
    (key) => !channels.includes(key as (typeof channels)[number])
  )
  if (unknownKey) return fail(`${path}.${unknownKey} is not supported`)
  return { ok: true }
}

function parseShorthandColor(value: unknown, path: string): ValueResult<Fill['color']> {
  if (typeof value !== 'string' || value.trim() === '' || !parseCSSColor(value)) {
    return fail(`${path} must be a valid CSS color string`)
  }
  const color = parseColor(value)
  const validation = validateCanonicalColor(color, path)
  return validation.ok ? { ok: true, value: color } : validation
}

function normalizeSolidFillShorthand(
  raw: Record<string, unknown>,
  path: string
): ValueResult<Fill> {
  const unknownKey = Object.keys(raw).find((key) => !SOLID_FILL_SHORTHAND_KEYS.has(key))
  if (unknownKey) return fail(`${path}.${unknownKey} is not supported by solid fill shorthand`)
  if ('type' in raw && raw.type !== 'SOLID') {
    return fail(`${path}.type must be SOLID when color is a string`)
  }
  const color = parseShorthandColor(raw.color, `${path}.color`)
  if (!color.ok) return color
  const opacity = validateUnitInterval(raw.opacity ?? 1, `${path}.opacity`)
  if (!opacity.ok) return opacity
  const visible = raw.visible ?? true
  if (typeof visible !== 'boolean') return fail(`${path}.visible must be a boolean`)
  return {
    ok: true,
    value: { type: 'SOLID', color: color.value, opacity: opacity.value, visible }
  }
}

function normalizeStateFill(raw: unknown, path: string): ValueResult<Fill> {
  if (!isPlainObject(raw)) return fail(`${path} must be a fill object`)
  if (typeof raw.color === 'string') return normalizeSolidFillShorthand(raw, path)
  if (typeof raw.type !== 'string' || !KNOWN_FILL_TYPES.has(raw.type as Fill['type'])) {
    return fail(`${path}.type must be a supported fill type`)
  }
  const color = validateCanonicalColor(raw.color, `${path}.color`)
  if (!color.ok) return color
  const opacity = validateUnitInterval(raw.opacity, `${path}.opacity`)
  if (!opacity.ok) return opacity
  if (typeof raw.visible !== 'boolean') return fail(`${path}.visible must be a boolean`)
  return {
    ok: true,
    value: {
      ...raw,
      type: raw.type as Fill['type'],
      color: raw.color as Fill['color'],
      opacity: opacity.value,
      visible: raw.visible
    }
  }
}

function normalizeStateFills(raw: unknown, path: string): ValueResult<Fill[]> {
  if (!Array.isArray(raw)) return fail(`${path} must be an array`)
  const normalized: Fill[] = []
  let changed = false
  for (const [index, value] of raw.entries()) {
    const result = normalizeStateFill(value, `${path}[${index}]`)
    if (!result.ok) return result
    normalized.push(result.value)
    changed ||= result.value !== value
  }
  return { ok: true, value: changed ? normalized : (raw as Fill[]) }
}

function normalizeSolidStrokeShorthand(
  raw: Record<string, unknown>,
  path: string
): ValueResult<Stroke> {
  const unknownKey = Object.keys(raw).find((key) => !SOLID_STROKE_SHORTHAND_KEYS.has(key))
  if (unknownKey) return fail(`${path}.${unknownKey} is not supported by solid stroke shorthand`)
  if ('type' in raw && raw.type !== 'SOLID') {
    return fail(`${path}.type must be SOLID when color is a string`)
  }
  const color = parseShorthandColor(raw.color, `${path}.color`)
  if (!color.ok) return color
  const weight = raw.weight ?? 1
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) {
    return fail(`${path}.weight must be a non-negative finite number`)
  }
  const opacity = validateUnitInterval(raw.opacity ?? 1, `${path}.opacity`)
  if (!opacity.ok) return opacity
  const visible = raw.visible ?? true
  if (typeof visible !== 'boolean') return fail(`${path}.visible must be a boolean`)
  const align = raw.align ?? 'INSIDE'
  if (typeof align !== 'string' || !KNOWN_STROKE_ALIGNS.has(align as Stroke['align'])) {
    return fail(`${path}.align must be INSIDE, CENTER, or OUTSIDE`)
  }
  return {
    ok: true,
    value: {
      color: color.value,
      weight,
      opacity: opacity.value,
      visible,
      align: align as Stroke['align']
    }
  }
}

function normalizeStateStroke(raw: unknown, path: string): ValueResult<Stroke> {
  if (!isPlainObject(raw)) return fail(`${path} must be a stroke object`)
  if (typeof raw.color === 'string') return normalizeSolidStrokeShorthand(raw, path)
  const color = validateCanonicalColor(raw.color, `${path}.color`)
  if (!color.ok) return color
  if (typeof raw.weight !== 'number' || !Number.isFinite(raw.weight) || raw.weight < 0) {
    return fail(`${path}.weight must be a non-negative finite number`)
  }
  const opacity = validateUnitInterval(raw.opacity, `${path}.opacity`)
  if (!opacity.ok) return opacity
  if (typeof raw.visible !== 'boolean') return fail(`${path}.visible must be a boolean`)
  if (typeof raw.align !== 'string' || !KNOWN_STROKE_ALIGNS.has(raw.align as Stroke['align'])) {
    return fail(`${path}.align must be INSIDE, CENTER, or OUTSIDE`)
  }
  return {
    ok: true,
    value: {
      ...raw,
      color: raw.color as Stroke['color'],
      weight: raw.weight,
      opacity: opacity.value,
      visible: raw.visible,
      align: raw.align as Stroke['align']
    }
  }
}

function normalizeStateStrokes(raw: unknown, path: string): ValueResult<Stroke[]> {
  if (!Array.isArray(raw)) return fail(`${path} must be an array`)
  const normalized: Stroke[] = []
  let changed = false
  for (const [index, value] of raw.entries()) {
    const result = normalizeStateStroke(value, `${path}[${index}]`)
    if (!result.ok) return result
    normalized.push(result.value)
    changed ||= result.value !== value
  }
  return { ok: true, value: changed ? normalized : (raw as Stroke[]) }
}

function validateStateOverrides(raw: unknown): StateOverridesResult {
  if (!isPlainObject(raw)) return fail('stateOverrides must be an object')
  const out: StateOverrides = {}
  for (const [state, override] of Object.entries(raw)) {
    if (!KNOWN_INTERACTION_STATES.has(state)) {
      return fail(
        `stateOverrides.${state} is not supported — allowed: ${[...KNOWN_INTERACTION_STATES].join(' / ')}`
      )
    }
    if (!isPlainObject(override)) return fail(`stateOverrides.${state} must be an object`)
    const normalizedOverride: StateOverride = {}
    for (const [key, value] of Object.entries(override)) {
      if (!KNOWN_STATE_OVERRIDE_KEYS.has(key)) {
        return fail(
          `stateOverrides.${state}.${key} is not supported — allowed: ${[...KNOWN_STATE_OVERRIDE_KEYS].join(' / ')}`
        )
      }
      if (key === 'fills') {
        const result = normalizeStateFills(value, `stateOverrides.${state}.fills`)
        if (!result.ok) return result
        normalizedOverride.fills = result.value
      }
      if (key === 'strokes') {
        const result = normalizeStateStrokes(value, `stateOverrides.${state}.strokes`)
        if (!result.ok) return result
        normalizedOverride.strokes = result.value
      }
      if (key === 'effects') {
        if (!Array.isArray(value)) return fail(`stateOverrides.${state}.effects must be an array`)
        normalizedOverride.effects = value as StateOverride['effects']
      }
      if (key === 'cornerRadius' && (typeof value !== 'number' || !Number.isFinite(value))) {
        return fail(`stateOverrides.${state}.cornerRadius must be a finite number`)
      }
      if (key === 'cornerRadius') normalizedOverride.cornerRadius = value as number
      if (key === 'opacity') {
        const result = validateUnitInterval(value, `stateOverrides.${state}.opacity`)
        if (!result.ok) return result
        normalizedOverride.opacity = result.value
      }
    }
    out[state as keyof StateOverrides] = normalizedOverride
  }
  return { ok: true, value: out }
}

export function applyStateOverridesField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('stateOverrides' in raw)) return { ok: true }
  if (raw.stateOverrides === null) {
    patch.stateOverrides = undefined
    return { ok: true }
  }
  const r = validateStateOverrides(raw.stateOverrides)
  if (!r.ok) return r
  patch.stateOverrides = r.value
  return { ok: true }
}
