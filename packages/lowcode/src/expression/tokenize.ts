export type Token =
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'punc'; value: '(' | ')' | '?' | ':' | '.' | ',' }

// `$` is allowed in identifiers (standard JS rule). Phase 2 §2 introduces the
// reserved identifier `$prev` for functional setState / setVariable updates;
// callers (`hasPrevReference` / `substitutePrev`) decide whether a `$`-prefixed
// reference is contextually valid. Other `$<name>` parses fine here but is
// flagged at IR-collect / validate time as an unknown identifier.
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*/

const NUM_RE = /^\d+(?:\.\d+)?/

// Longest-match-first so multi-char ops win over their prefixes.
const OPS = [
  '===',
  '!==',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '<',
  '>',
  '+',
  '-',
  '*',
  '/',
  '%',
  '!'
]

const PUNC_CHARS: ReadonlySet<string> = new Set(['(', ')', '?', ':', '.', ','])

const WHITESPACE: ReadonlySet<string> = new Set([' ', '\t', '\n', '\r'])

export function tokenize(src: string): Token[] | string {
  const tokens: Token[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (WHITESPACE.has(ch)) {
      i++
      continue
    }
    if (PUNC_CHARS.has(ch)) {
      tokens.push({ type: 'punc', value: ch as '(' | ')' | '?' | ':' | '.' | ',' })
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      const result = readString(src, i)
      if (typeof result === 'string') return result
      tokens.push({ type: 'string', value: result.value })
      i = result.next
      continue
    }
    if (tryReadNumber(src, i, tokens)) {
      i += tokens[tokens.length - 1].value.toString().length
      continue
    }
    if (tryReadIdent(src, i, tokens)) {
      i += (tokens[tokens.length - 1] as { value: string }).value.length
      continue
    }
    const op = matchOperator(src, i)
    if (op) {
      tokens.push({ type: 'op', value: op })
      i += op.length
      continue
    }
    return `unexpected character '${ch}' at ${i}`
  }
  return tokens
}

/** Read a quoted string literal. Returns `{ value, next }` or an error string. */
function readString(src: string, start: number): { value: string; next: number } | string {
  const quote = src[start]
  let j = start + 1
  let value = ''
  while (j < src.length && src[j] !== quote) {
    if (src[j] === '\\' && j + 1 < src.length) {
      const next = src[j + 1]
      if (next === 'n') value += '\n'
      else if (next === 't') value += '\t'
      else if (next === '\\' || next === quote) value += next
      else return `unsupported escape \\${next} at ${j}`
      j += 2
      continue
    }
    value += src[j]
    j++
  }
  if (j >= src.length) return `unterminated string starting at ${start}`
  return { value, next: j + 1 }
}

function tryReadNumber(src: string, i: number, tokens: Token[]): boolean {
  const m = NUM_RE.exec(src.slice(i))
  if (!m) return false
  tokens.push({ type: 'number', value: Number(m[0]) })
  return true
}

function tryReadIdent(src: string, i: number, tokens: Token[]): boolean {
  const m = IDENT_RE.exec(src.slice(i))
  if (!m) return false
  tokens.push({ type: 'ident', value: m[0] })
  return true
}

function matchOperator(src: string, i: number): string | null {
  for (const op of OPS) {
    if (src.startsWith(op, i)) return op
  }
  return null
}
