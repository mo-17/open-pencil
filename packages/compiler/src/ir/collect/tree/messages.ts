import type { IRAttrValue, IRExpression, IRMessageValue, IRText } from '#compiler/ir/types'

import { emitExpression, type ExprAst, parseTemplate } from '@open-pencil/lowcode'

import { registerDocStateReads, unknownIdentifiers } from '../bindings'
import type { WalkCtx } from './context'

/** Phase 3 §9 — build a text IR node, tagged with a content-hash `messageId`
 *  when i18n is enabled so the adapter externalizes it into a locale message
 *  (`<FormattedMessage>`). Off → a plain literal `{kind:'text', value}`.
 *
 *  §9 v4/v5 — when the literal carries `${expr}` interpolations, externalize
 *  them: with i18n on → an ICU message with `values` (`Welcome, {name}!`); with
 *  i18n off → a JSX template expression (`{`Welcome, ${name}!`}`). A parse
 *  failure or unknown reference falls back to the plain literal.
 *
 *  §9 v6 — with i18n on, raw ICU plural/select blocks (`{count, plural, …}`)
 *  pass their argument through `values` so react-intl can resolve the form. */
export function displayText(value: string, ctx: WalkCtx): IRText | IRExpression {
  if (ctx.i18n) return buildI18nText(value, ctx)
  // §9 v5 — non-i18n interpolation becomes a JSX template expression; emit wraps
  // it as `{`…`}` (emitExpression renders a `template` AST as a JS template
  // literal). No interpolation / invalid → plain literal text.
  if (scanPluralSelectArgs(value).length > 0) {
    ctx.warnings.push({
      code: 'text-plural-requires-i18n',
      message: `text "${value}" uses ICU plural/select but i18n is off; rendering as a literal`,
      nodeId: ''
    })
  }
  const tpl = resolveTextTemplate(value, ctx, 'text-interpolation-unknown-identifier')
  if (!tpl) return { kind: 'text', value }
  return {
    kind: 'expression',
    ast: { kind: 'template', quasis: tpl.quasis, expressions: tpl.expressions },
    references: tpl.references
  }
}

/** §9 v4/v6 — externalize a visible text literal into an i18n message: `${expr}`
 *  interpolations become `{name}` placeholders + values (v4), and raw ICU
 *  plural/select blocks pass their argument through values (v6). */
function buildI18nText(value: string, ctx: WalkCtx): IRText {
  const tpl = resolveTextTemplate(value, ctx, 'i18n-interpolation-unknown-identifier')
  const base: IRText = tpl
    ? buildIcuMessage(tpl)
    : { kind: 'text', value, messageId: messageKey(value) }
  return augmentWithPluralArgs(base, value, ctx)
}

/** §9 v6 — a raw ICU `{arg, plural|select|selectordinal, …}` block in the
 *  message references `arg` (a state / docState identifier), which react-intl
 *  needs in `values`. Detect each such argument, validate it is in scope, and
 *  append it as an identifier value. An unknown argument can't be satisfied (a
 *  missing react-intl value throws at runtime), so the message degrades to a
 *  plain literal with a warning — consistent with `${}` unknown-ref fallback. */
function augmentWithPluralArgs(node: IRText, sourceValue: string, ctx: WalkCtx): IRText {
  const existing = new Set((node.values ?? []).map((v) => v.name))
  const args = scanPluralSelectArgs(node.value).filter((a) => !existing.has(a))
  if (args.length === 0) return node
  const unknown = unknownIdentifiers(new Set(args), ctx.states, ctx.inScope, ctx.docStates)
  if (unknown.length > 0) {
    ctx.warnings.push({
      code: 'i18n-plural-unknown-identifier',
      message: `text "${sourceValue}" plural/select references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: ''
    })
    return { kind: 'text', value: sourceValue }
  }
  registerDocStateReads(args, ctx.docStates, ctx.docStateReads)
  const values: IRMessageValue[] = [
    ...(node.values ?? []),
    ...args.map((name) => ({ name, ast: { kind: 'ident', name } as ExprAst }))
  ]
  return { ...node, values }
}

/** §9 v6 — the distinct argument names of every top-level ICU plural / select /
 *  selectordinal block in a message (`{count, plural, …}` → `count`), in
 *  first-seen order. Nested blocks match too (the regex finds every `{ident,
 *  plural,` regardless of depth), so each referenced argument is collected. */
function scanPluralSelectArgs(message: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const match of message.matchAll(PLURAL_SELECT_RE)) {
    const arg = match[1]
    if (!seen.has(arg)) {
      seen.add(arg)
      out.push(arg)
    }
  }
  return out
}

const PLURAL_SELECT_RE = /\{\s*([A-Za-z_$][\w$]*)\s*,\s*(?:plural|selectordinal|select)\s*,/g

/** §9 v4/v5 — parse a visible text literal's `${expr}` interpolations, validate
 *  every reference is in scope (state / docState / list item) and register
 *  reachable docStates as reads. Returns the template parts, or null when there
 *  is no interpolation, the template is unparseable, or a reference is unknown
 *  (caller falls back to a plain literal; `warnCode` labels the warning). */
function resolveTextTemplate(
  value: string,
  ctx: WalkCtx,
  warnCode: string
): { quasis: string[]; expressions: ExprAst[]; references: string[] } | null {
  if (!value.includes('${')) return null
  const parsed = parseTemplate(value)
  if (!parsed.ok || parsed.ast.kind !== 'template' || parsed.ast.expressions.length === 0) {
    return null
  }
  const unknown = unknownIdentifiers(parsed.references, ctx.states, ctx.inScope, ctx.docStates)
  if (unknown.length > 0) {
    ctx.warnings.push({
      code: warnCode,
      message: `text "${value}" interpolates unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: ''
    })
    return null
  }
  registerDocStateReads(parsed.references, ctx.docStates, ctx.docStateReads)
  return {
    quasis: parsed.ast.quasis,
    expressions: parsed.ast.expressions,
    references: [...parsed.references]
  }
}

/** §9 v4/v9 — build an ICU `<FormattedMessage>` text node from parsed template
 *  parts: literal quasis interleaved with `{name}` placeholders (invariant
 *  `quasis.length === expressions.length + 1`), each backed by its expression in
 *  `values`. The hash key is the ICU form so identical messages dedupe.
 *
 *  §9 v9 — placeholders dedupe by expression: every occurrence of the *same*
 *  interpolation (`emitExpression(ast)` equal) maps to one placeholder name and
 *  one `values` entry, so `${name} … ${name}` (and the repeated variable in
 *  every branch of a plural body) emits `{name} … {name}` not `{name} {name2}`.
 *  `uniquePlaceholderName`'s numeric suffix still separates *different*
 *  expressions whose leaf names collide (`${a.name} ${b.name}` → `{name}`/`{name2}`). */
function buildIcuMessage(tpl: { quasis: string[]; expressions: ExprAst[] }): IRText {
  const usedNames = new Set<string>()
  const byExpr = new Map<string, IRMessageValue>()
  const names: string[] = []
  for (const ast of tpl.expressions) {
    const key = emitExpression(ast)
    let value = byExpr.get(key)
    if (!value) {
      value = { name: uniquePlaceholderName(ast, usedNames), ast }
      byExpr.set(key, value)
    }
    names.push(value.name)
  }
  const defaultMessage = tpl.quasis
    .map((q, i) => (i < names.length ? `${q}{${names[i]}}` : q))
    .join('')
  return {
    kind: 'text',
    value: defaultMessage,
    messageId: messageKey(defaultMessage),
    values: [...byExpr.values()]
  }
}

/** §9 v4 — a stable, readable ICU placeholder name for an interpolation
 *  expression: an identifier / member's leaf name (`$currentUser.email` → `email`),
 *  else `value`. Sanitized to a legal ICU argument name and de-duplicated with a
 *  numeric suffix so two placeholders in one message never collide. */
function uniquePlaceholderName(ast: ExprAst, used: Set<string>): string {
  let base = 'value'
  if (ast.kind === 'ident') base = ast.name
  else if (ast.kind === 'member') base = ast.property
  base = base.replace(/[^A-Za-z0-9_]/g, '').replace(/^[0-9]+/, '')
  if (base === '') base = 'value'
  let name = base
  let n = 2
  while (used.has(name)) {
    name = `${base}${n}`
    n++
  }
  used.add(name)
  return name
}

/** Phase 3 §9 v3 — externalize a user-facing *attribute* string (an INPUT's
 *  `placeholder`). Unlike `displayText` (visible JSX children → `<FormattedMessage>`),
 *  an attribute can't hold a JSX element, so this returns an `intlMessage`
 *  attr-value the adapter emits via `intl.formatMessage(...)`. i18n off, or an
 *  empty string (nothing to translate), → the plain literal. */
export function displayAttr(value: string, ctx: WalkCtx): IRAttrValue {
  if (!ctx.i18n || value === '') return value
  return { kind: 'intlMessage', messageId: messageKey(value), defaultMessage: value }
}

/** Stable, deterministic message id for a source string: fnv-1a hash → base36.
 *  Same string → same id (dedupes identical copy + keeps keys churn-free across
 *  re-compiles). No `Math.random` (CLAUDE.md). */
function messageKey(value: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `m${(h >>> 0).toString(36)}`
}
