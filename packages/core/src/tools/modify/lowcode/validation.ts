import { errorMessage } from '@open-pencil/std/errors'

import type { ToolCtx } from '#core/tools/schema'

export type ModifyResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string }

export function checkExpectedSceneVersion(
  expected: number | undefined,
  ctx?: ToolCtx
): FieldResult {
  if (expected === undefined) return { ok: true }
  if (!ctx?.editor) return fail('expected_scene_version requires an editor-backed MCP host')
  const current = ctx.editor.state.sceneVersion
  return expected === current
    ? { ok: true }
    : fail(`Scene version conflict: expected ${expected}, current ${current}`)
}

export function fail(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function parseJSON(
  src: string,
  what: string
): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(src) }
  } catch (err) {
    return {
      ok: false,
      error: `${what} is not valid JSON: ${errorMessage(err)}`
    }
  }
}

export function failAt(where: string, msg: string): { ok: false; error: string } {
  return { ok: false, error: `${where} ${msg}` }
}

export type FieldResult = { ok: true } | { ok: false; error: string }

export type ValueResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** Phase 3 §10 v4: validate a named-workflow list — an array of
 *  `{ id, name, actions }` where `id` is a non-empty unique string, `name` a
 *  string, and `actions` a (possibly empty) ActionDef array validated through
 *  the same recursive pipeline as event chains. Rejects duplicate ids and any
 *  malformed action so a broken workflow never persists. Phase 4 §10 follow-up:
 *  optional `pageId` scopes editor/tool validation to a page's local state. */
/** Phase 3 §10 v6: a workflow parameter name. A plain identifier (letters /
 *  digits / underscore, not starting with a digit), deliberately excluding the
 *  `$`-prefixed reserved tokens (`$prev` / `$event` / `$currentUser` …) so a
 *  parameter can never shadow them. */
export const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
