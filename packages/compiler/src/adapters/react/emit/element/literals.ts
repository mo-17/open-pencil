import type { IRAttrValue, IRExpression, IRNode, IRText } from '#compiler/ir/types'
import { compact } from 'es-toolkit'

import { emitExpression } from '@open-pencil/lowcode'

export function joinAttrs(...parts: readonly string[]): string {
  return compact(parts).join(' ')
}

/** Compact a single text/expression child onto the element's own line
 *  (`<p>{count}</p>`). Returns undefined when the children don't qualify, so
 *  the caller falls back to the multi-line form. Phase 3 §8 v5: an expression
 *  child keeps its per-variant `?? fallback`. */
export function tryInlineSingleChild(
  children: IRNode[],
  opening: string,
  pad: string,
  tag: string
): string | undefined {
  if (children.length !== 1) return undefined
  const only = children[0]
  if (only.kind === 'text') {
    // §9: a translatable text always inlines (`<FormattedMessage/>` is one
    // tag); a plain literal inlines only when single-line.
    if (only.messageId !== undefined || !only.value.includes('\n')) {
      return `${pad}${opening}>${emitText(only)}</${tag}>`
    }
    return undefined
  }
  if (only.kind === 'expression') {
    return `${pad}${opening}>{${emitExpressionWithFallback(only)}}</${tag}>`
  }
  return undefined
}

/** Phase 3 §9 — render a text node: a `<FormattedMessage>` when i18n tagged it
 *  with a `messageId`, otherwise the escaped literal. `defaultMessage` uses the
 *  JS-expression form so newlines/quotes in the source string stay valid.
 *  §9 v4 — when the message carries interpolation `values`, append a
 *  `values={{ name: <expr> }}` prop so ICU placeholders resolve at runtime. */
export function emitText(node: IRText): string {
  if (node.messageId !== undefined) {
    const valuesAttr =
      node.values && node.values.length > 0
        ? ` values={{ ${node.values.map((v) => `${v.name}: ${emitExpression(v.ast)}`).join(', ')} }}`
        : ''
    return `<FormattedMessage id="${node.messageId}" defaultMessage={${JSON.stringify(node.value)}}${valuesAttr} />`
  }
  return escapeJSXText(node.value)
}

/** Phase 3 §8 v5: an expression's JS source, with a `?? "literal"` tail when it
 *  carries a per-variant default (COMPONENT_SET text prop). */
export function emitExpressionWithFallback(node: IRExpression): string {
  const expr = emitExpression(node.ast)
  return node.fallback !== undefined ? `${expr} ?? ${JSON.stringify(node.fallback)}` : expr
}

/** Join two class strings, skipping empties (no leading/trailing space). */
export function joinClass(base: string, extra: string): string {
  if (extra === '') return base
  return base === '' ? extra : `${base} ${extra}`
}

export function formatAttr(key: string, value: IRAttrValue): string {
  if (typeof value === 'string') return `${key}="${escapeAttr(value)}"`
  if (typeof value === 'number') return `${key}={${value}}`
  // Phase 3 §9 v3: an i18n-externalized attribute (e.g. placeholder) →
  // `attr={intl.formatMessage({ id, defaultMessage })}`. The enclosing function
  // gets a `const intl = useIntl()` hook from the scaffold (driven by hasIntlAttr).
  if (typeof value === 'object') {
    if (value.kind === 'exprAttr') return `${key}={${emitExpression(value.ast)}}`
    if (value.kind === 'styleAttr') return `${key}={${formatStyleAttr(value.declarations)}}`
    return `${key}={intl.formatMessage({ id: "${value.messageId}", defaultMessage: ${JSON.stringify(value.defaultMessage)} })}`
  }
  return value ? key : `${key}={false}`
}

export function formatStyleAttr(declarations: Record<string, string>): string {
  const props = Object.keys(declarations).sort((a, b) => a.localeCompare(b))
  const body = props.reduce<string[]>((parts, prop) => {
    parts.push(`${prop}: ${JSON.stringify(declarations[prop])}`)
    return parts
  }, [])
  return `{ ${body.join(', ')} }`
}

export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

const JSX_ENTITY: Record<string, string> = {
  '{': '&#123;',
  '}': '&#125;',
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;'
}

export function escapeJSXText(text: string): string {
  return text.replace(/[{}<>&]/g, (c) => JSX_ENTITY[c])
}

/**
 * Phase 2 §9 LIST emit: insert `key={<expr>}` right after the tag name of the
 * first JSX opening element in `emitted`. Matches `<tag ` or `<tag>` or
 * `<tag/>`. No-ops if no JSX tag is found (e.g. the template emits to an
 * expression block only).
 */
export function injectKey(emitted: string, indexExpr: string): string {
  return emitted.replace(/<([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])/, `<$1 key={${indexExpr}}`)
}
