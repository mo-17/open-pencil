import { describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import { pageWithInterpolation, compileI18n } from './fixture'

describe('compile — i18n ICU interpolation (Phase 3 §9 v4)', () => {
  test('a state-interpolated text → ICU message + values prop + ICU catalog entry', () => {
    const { graph, pageId } = pageWithInterpolation('Welcome, ${userName}!', { state: 'userName' })
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    expect(app).toMatch(
      /<FormattedMessage id="m[a-z0-9]+" defaultMessage=\{"Welcome, \{userName\}!"\} values=\{\{ userName: userName \}\} \/>/
    )
    const catalog = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    expect(Object.values(catalog)).toContain('Welcome, {userName}!')
  })

  test('a docState interpolation registers a useDocState read', () => {
    const { graph, pageId } = pageWithInterpolation('Hi ${name}', { docState: 'name' })
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain('const name = useDocState("name")')
    expect(app).toContain('values={{ name: name }}')
  })

  test('multiple interpolations: member leaf name + numeric de-dup (§9 v9: same expr shares one placeholder)', () => {
    const { graph, pageId } = pageWithInterpolation('${greeting} ${greeting} for ${name}', {
      state: 'greeting',
      docState: 'name'
    })
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    // §9 v9 — the two identical `${greeting}` interpolations now collapse onto
    // ONE placeholder (was `{greeting} {greeting2}` in v4) + one values entry
    expect(app).toContain('defaultMessage={"{greeting} {greeting} for {name}"}')
    expect(app).toContain('values={{ greeting: greeting, name: name }}')
  })

  test('an unknown interpolation identifier falls back to a static literal message + warns', () => {
    const { graph, pageId } = pageWithInterpolation('Hi ${mystery}')
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    // no values prop; the raw `${mystery}` survives as the static defaultMessage
    expect(app).not.toContain('values={{')
    expect(app).toContain('defaultMessage={"Hi ${mystery}"}')
    expect(out.warnings.some((w) => w.code === 'i18n-interpolation-unknown-identifier')).toBe(true)
  })

  test('plain text without ${} stays a static §9 v1 message (no values)', () => {
    const { graph, pageId } = pageWithInterpolation('No placeholders here')
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    expect(app).toMatch(
      /<FormattedMessage id="m[a-z0-9]+" defaultMessage=\{"No placeholders here"\} \/>/
    )
    expect(app).not.toContain('values={{')
  })

  test('i18n off: interpolation lowers to a JSX template expression (§9 v5)', () => {
    const { graph, pageId } = pageWithInterpolation('Welcome, ${userName}!', { state: 'userName' })
    const out = compileI18n(graph, pageId, false)
    const app = out.files.get('src/App.tsx') as string
    // §9 v5 — non-i18n interpolation emits `{`Welcome, ${userName}!`}` (no FormattedMessage).
    expect(app).toContain('{`Welcome, ${userName}!`}')
    expect(app).not.toContain('FormattedMessage')
  })
})

/**
 * Phase 3 §9 v6 — ICU plural / select. A visible text written with raw ICU
 * (`{count, plural, one {# item} other {# items}}`) is externalized as a
 * `<FormattedMessage>` whose `values` carries the plural/select argument (a
 * state / docState identifier). An unknown argument can't be satisfied at
 * runtime, so the message degrades to a plain literal with a warning; with i18n
 * off, plural syntax warns and stays literal (it needs react-intl).
 */
describe('compile — i18n ICU plural / select (Phase 3 §9 v6)', () => {
  test('a plural block passes its argument through values + keeps the ICU defaultMessage', () => {
    const { graph, pageId } = pageWithInterpolation(
      'You have {count, plural, one {# item} other {# items}}',
      { docState: 'count' }
    )
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain('const count = useDocState("count")')
    expect(app).toContain(
      'defaultMessage={"You have {count, plural, one {# item} other {# items}}"}'
    )
    expect(app).toContain('values={{ count: count }}')
    const catalog = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    expect(Object.values(catalog)).toContain(
      'You have {count, plural, one {# item} other {# items}}'
    )
  })

  test('plural composes with a §9 v4 ${} interpolation in the same message', () => {
    const { graph, pageId } = pageWithInterpolation(
      '${name}: {count, plural, one {# task} other {# tasks}}',
      { state: 'name', docState: 'count' }
    )
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain(
      'defaultMessage={"{name}: {count, plural, one {# task} other {# tasks}}"}'
    )
    expect(app).toContain('values={{ name: name, count: count }}')
  })

  test('a select block is handled the same way', () => {
    const { graph, pageId } = pageWithInterpolation(
      '{gender, select, male {He} female {She} other {They}} replied',
      { docState: 'gender' }
    )
    const app = compileI18n(graph, pageId, true).files.get('src/App.tsx') as string
    expect(app).toContain('values={{ gender: gender }}')
    expect(app).toContain('{gender, select, male {He} female {She} other {They}}')
  })

  test('an unknown plural argument degrades to a literal + warns', () => {
    const { graph, pageId } = pageWithInterpolation('{qty, plural, one {#} other {#}}')
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    expect(app).not.toContain('values={{')
    expect(out.warnings.some((w) => w.code === 'i18n-plural-unknown-identifier')).toBe(true)
  })

  test('i18n off: plural syntax warns and stays a plain literal', () => {
    const { graph, pageId } = pageWithInterpolation(
      '{count, plural, one {# item} other {# items}}',
      { docState: 'count' }
    )
    const out = compileI18n(graph, pageId, false)
    const app = out.files.get('src/App.tsx') as string
    expect(app).not.toContain('FormattedMessage')
    expect(out.warnings.some((w) => w.code === 'text-plural-requires-i18n')).toBe(true)
  })
})

/**
 * Phase 3 §9 v9 — interpolation placeholders dedupe by expression, so a variable
 * that repeats (most notably across every branch of a plural body) maps to ONE
 * ICU placeholder + one `values` entry instead of `{name} {name2}`. The numeric
 * suffix still separates *different* expressions whose leaf names collide.
 */
describe('compile — i18n placeholder de-dup by expression (Phase 3 §9 v9)', () => {
  test('a variable repeated across plural branches collapses to one placeholder', () => {
    const { graph, pageId } = pageWithInterpolation(
      '{count, plural, one {Hi ${name}, # item} other {Hi ${name}, # items}}',
      { state: 'name', docState: 'count' }
    )
    const app = compileI18n(graph, pageId, true).files.get('src/App.tsx') as string
    expect(app).toContain(
      'defaultMessage={"{count, plural, one {Hi {name}, # item} other {Hi {name}, # items}}"}'
    )
    expect(app).toContain('values={{ name: name, count: count }}')
    expect(app).not.toContain('name2')
  })

  test('the same member expression repeated shares one placeholder', () => {
    const { graph, pageId } = pageWithInterpolation('${greeting.first} hi ${greeting.first}', {
      state: 'greeting'
    })
    const app = compileI18n(graph, pageId, true).files.get('src/App.tsx') as string
    expect(app).toContain('defaultMessage={"{first} hi {first}"}')
    expect(app).toContain('values={{ first: greeting.first }}')
  })

  test('different expressions with the same leaf name stay distinct (suffix preserved)', () => {
    const { graph, pageId } = pageWithInterpolation('${greeting.name} / ${title.name}', {
      state: 'greeting',
      docState: 'title'
    })
    const app = compileI18n(graph, pageId, true).files.get('src/App.tsx') as string
    expect(app).toContain('defaultMessage={"{name} / {name2}"}')
    expect(app).toContain('values={{ name: greeting.name, name2: title.name }}')
  })
})
