/**
 * Framework-neutral IR. Modules under `ir/` MUST NOT import from
 * `adapters/**`; the data flow is one-way (SceneGraph → IR → adapter).
 */
import type { ExprAst } from '@open-pencil/lowcode'

/** Phase 3 §3.x + §3.v4: descriptor for a controlled form control — both
 *  halves of the two-way binding the adapter emits. `read` is the JS
 *  identifier the value attribute references (already in scope as a
 *  `useState` local or a `useDocState` hoist from the scaffold). `write`
 *  identifies the writer the synthesized `onChange` calls; `targetType`
 *  selects the read attr + coercion + onChange source:
 *   - string  → `value={read}` + `e.target.value` (pass-through)
 *   - number  → finite, complete number drafts write business state; empty or
 *     incomplete DOM text stays local to that input until resolved or reset
 *   - boolean → `checked={read}` + `e.target.checked` (no coerce; §3.v4
 *     CHECKBOX / SWITCH, single mode)
 *   - array   → per-child `checked={read.includes(<opt>)}` + onChange that
 *     toggles `<opt>` in/out of the array (§3.v4 step 8 CHECKBOX group
 *     mode — only meaningful when the parent has `interactiveProps.options`
 *     so we know which option each child represents).
 *  Per-node-type targetType constraint lives in `resolveValueBinding`. */
export interface IRControlledInput {
  read: string
  /** Option leaves validate their parent group's next value without duplicating error markup. */
  validationKey?: string
  write: {
    kind: 'docState' | 'state'
    name: string
    targetType: 'string' | 'number' | 'boolean' | 'array'
  }
}

/** A FORM restores each writable business state once even when several mounted
 * controls display it. Source ids keep conditional or removed fields out of a
 * reset without depending on translated names or validation rules. */
export interface IRFormResetField {
  write: IRControlledInput['write']
  defaultValue: string | number | boolean | string[]
  sourceIds: string[]
}

export const FORM_RESET_FIELD_ATTRIBUTE = 'data-openpencil-form-reset-node'

/** Phase 4 §19: a controlled form field's client-side validation rules, lifted
 *  from `interactiveProps.validation`. The data-driven core rules (required /
 *  pattern / length / numeric range) evaluate in the `validateValue` runtime
 *  helper; `custom` is an expression over doc-state (true ≡ valid) evaluated
 *  inline in the page component; `async` calls a remote custom validator. */
export interface IRFieldValidation {
  /** Error-map key + the `onBlur` / `onSubmit` validate argument — the field's
   *  SceneNode id (unique across the page). */
  key: string
  /** The doc-/page-state the controlled field writes; this name is read for the
   *  field's value at validate time. */
  stateName: string
  /** Whether `stateName` is a doc-state (read fresh via `getDocStateSnapshot`,
   *  dodging the render-snapshot staleness) or a page-state (read from its
   *  hoisted `useState` local). */
  stateKind: 'docState' | 'state'
  /** Data-driven core rules, JSON-serialized into the page's validators map. */
  rules: IRValidationRules
  /** Optional custom rule: a boolean expression (true ≡ valid) + its message. */
  custom?: IRValidationCustom
  /** Optional asynchronous custom rule, run after core + sync custom pass. */
  async?: IRValidationAsync
}

/** Phase 4 §19: the data-driven core validation rules. Each present rule is
 *  checked in order; the first failure's message (custom or default) is shown.
 *  An empty optional field skips every rule except `required`. */
export interface IRValidationRules {
  required?: boolean
  /** Regular-expression source (validated to compile at collect time). */
  pattern?: string
  minLength?: number
  maxLength?: number
  min?: number
  max?: number
  /** Per-rule custom messages; a missing message falls back to a default. */
  messages?: IRValidationMessages
}

export interface IRValidationMessages {
  required?: string
  pattern?: string
  minLength?: string
  maxLength?: string
  min?: string
  max?: string
}

/** Phase 4 §19: a custom validation rule — a boolean expression (over the
 *  field's bound doc-state and other page/doc state; true ≡ valid) plus the
 *  message shown when it fails. */
export interface IRValidationCustom {
  ast: ExprAst
  references: string[]
  message: string
}

/** Phase 4 §19 follow-up: asynchronous custom validation against a remote
 *  endpoint. The endpoint returns JSON `{ valid: boolean, message?: string }`.
 *  GET appends `value` as a query param; POST sends `{ value }` JSON. */
export interface IRValidationAsync {
  urlLiteral?: string
  urlAst?: ExprAst
  method: 'GET' | 'POST'
  message: string
}

/** Phase 4 §19 follow-up: FORM-level validation summary metadata, lifted from
 *  `FORM.interactiveProps.validationSummary`. */
export interface IRFormValidationSummary {
  title: string
}
