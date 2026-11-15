import { describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

import { pageWithText, compileI18n, compileLocales, compileWithSource } from './i18n/fixture'

describe('compile — emitted i18n runtime (Phase 3 §9)', () => {
  test('i18n off (default): no FormattedMessage / locales / react-intl dep', () => {
    const { graph, pageId } = pageWithText()
    const out = compileI18n(graph, pageId, false)
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain('Hello world')
    expect(app).not.toContain('FormattedMessage')
    expect(out.files.has('src/locales/en.json')).toBe(false)
    expect(out.files.has('src/_lowcode_i18n.tsx')).toBe(false)
    expect(out.files.get('package.json') as string).not.toContain('react-intl')
    expect(out.files.get('src/main.tsx') as string).not.toContain('I18nProvider')
  })

  test('i18n on: text → FormattedMessage + catalog + provider + dep', () => {
    const { graph, pageId } = pageWithText()
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    // FormattedMessage with a content-hash id + the source as defaultMessage
    expect(app).toMatch(/<FormattedMessage id="m[a-z0-9]+" defaultMessage=\{"Hello world"\} \/>/)
    expect(app).toContain("import { FormattedMessage } from 'react-intl'")
    expect(app).not.toContain('>Hello world<') // literal no longer inlined

    // catalog carries the source string
    const catalog = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    expect(Object.values(catalog)).toContain('Hello world')

    // runtime + provider + dep
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain('IntlProvider')
    expect(runtime).toContain('export function I18nProvider')
    const main = out.files.get('src/main.tsx') as string
    expect(main).toContain("import { I18nProvider } from './_lowcode_i18n'")
    expect(main).toContain('<I18nProvider>')
    expect(out.files.get('package.json') as string).toContain('"react-intl"')
  })

  test('identical strings collapse onto one catalog entry (content-hash dedupe)', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const frame = graph.createNode('FRAME', pageId, {
      width: 200,
      height: 100,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('TEXT', frame.id, { text: 'Save', width: 80, height: 20 })
    graph.createNode('TEXT', frame.id, { text: 'Save', width: 80, height: 20 })
    graph.createNode('TEXT', frame.id, { text: 'Cancel', width: 80, height: 20 })

    const out = compileI18n(graph, pageId, true)
    const catalog = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    // two "Save" + one "Cancel" → 2 entries
    expect(Object.keys(catalog).length).toBe(2)
    expect(Object.values(catalog).filter((v) => v === 'Save').length).toBe(1)
  })

  test('BUTTON text and SELECT option labels are externalized', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('BUTTON', pageId, {
      width: 100,
      height: 32,
      interactiveProps: { text: 'Submit' }
    })
    graph.createNode('SELECT', pageId, {
      width: 100,
      height: 32,
      interactiveProps: { options: ['Red', 'Green'] }
    })

    const out = compileI18n(graph, pageId, true)
    const catalog = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    const values = Object.values(catalog)
    expect(values).toContain('Submit')
    expect(values).toContain('Red')
    expect(values).toContain('Green')
    const app = out.files.get('src/App.tsx') as string
    // the option's value= stays the literal form value (not translated)
    expect(app).toContain('value="Red"')
  })

  test('component-body text gets a FormattedMessage import in the component file + a catalog entry', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const master = graph.createNode('COMPONENT', pageId, {
      name: 'Card',
      width: 120,
      height: 40,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('TEXT', master.id, { text: 'Badge', width: 100, height: 20 })
    graph.createInstance(master.id, pageId)

    const out = compileI18n(graph, pageId, true)
    const comp = out.files.get('src/components/Card.tsx') as string
    expect(comp).toContain("import { FormattedMessage } from 'react-intl'")
    expect(comp).toMatch(/<FormattedMessage id="m[a-z0-9]+" defaultMessage=\{"Badge"\} \/>/)
    const catalog = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    expect(Object.values(catalog)).toContain('Badge')
  })
})

describe('compile — i18n target locales + switcher (Phase 3 §9 v2)', () => {
  test('target locales emit pre-filled stubs + a registered runtime + a switcher', () => {
    const out = compileLocales(['fr', 'es'])
    // pre-filled stubs (same content as the source catalog)
    const en = out.files.get('src/locales/en.json') as string
    expect(out.files.get('src/locales/fr.json')).toBe(en)
    expect(out.files.get('src/locales/es.json')).toBe(en)
    // runtime imports + registers all three
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain("import en from './locales/en.json'")
    expect(runtime).toContain("import fr from './locales/fr.json'")
    expect(runtime).toContain("import es from './locales/es.json'")
    expect(runtime).toContain('{ en, fr, es }')
    // switcher
    const switcher = out.files.get('src/components/LocaleSwitcher.tsx') as string
    expect(switcher).toContain("import { useLocale } from '../_lowcode_i18n'")
    expect(switcher).toContain('export function LocaleSwitcher()')
    expect(switcher).toContain('onChange={(e) => setLocale(e.target.value)}')
  })

  test('no target locales → no switcher, single-locale runtime (v1 byte-identical)', () => {
    const out = compileLocales([])
    expect(out.files.has('src/components/LocaleSwitcher.tsx')).toBe(false)
    expect(out.files.has('src/locales/fr.json')).toBe(false)
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain('{ en }')
  })

  test('duplicates, the source locale, and empties are dropped', () => {
    const out = compileLocales(['en', 'fr', 'fr', ''])
    // only one fr stub; en is the source (not a re-emitted target); no '' file
    expect(out.files.has('src/locales/fr.json')).toBe(true)
    expect(out.files.has('src/locales/.json')).toBe(false)
    // CATALOGS registers en + fr exactly once each (no duplicate fr, no empty)
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain('{ en, fr }')
  })

  test('a locale code with non-identifier chars sanitizes its import binding', () => {
    const out = compileLocales(['zh-CN'])
    expect(out.files.has('src/locales/zh-CN.json')).toBe(true)
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain("import zhCN from './locales/zh-CN.json'")
    expect(runtime).toContain('{ en, "zh-CN": zhCN }')
  })
})

describe('compile — configurable source locale (Phase 3 §9 v8)', () => {
  test('sourceLocale changes the source catalog filename + runtime default locale', () => {
    const out = compileWithSource('zh')
    expect(out.files.has('src/locales/zh.json')).toBe(true)
    expect(out.files.has('src/locales/en.json')).toBe(false)
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain("import zh from './locales/zh.json'")
    expect(runtime).toContain('export const SOURCE_LOCALE = "zh"')
    expect(runtime).toContain('{ zh }')
  })

  test('a target equal to the new sourceLocale is dropped; other targets become catalogs', () => {
    const out = compileWithSource('zh', ['zh', 'en'])
    expect(out.files.has('src/locales/zh.json')).toBe(true)
    expect(out.files.has('src/locales/en.json')).toBe(true)
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain('{ zh, en }')
    expect(out.files.has('src/components/LocaleSwitcher.tsx')).toBe(true)
  })

  test('unset / blank sourceLocale defaults to en (v7 byte-identical)', () => {
    const out = compileWithSource(undefined)
    expect(out.files.has('src/locales/en.json')).toBe(true)
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain('export const SOURCE_LOCALE = "en"')
    const blank = compileWithSource('   ')
    const blankRuntime = blank.files.get('src/_lowcode_i18n.tsx') as string
    expect(blankRuntime).toContain('export const SOURCE_LOCALE = "en"')
  })
})

/**
 * Phase 3 §9 v11 — RTL direction. When an RTL locale (Arabic, Hebrew, …) is the
 * source or any target, the i18n runtime reflects the active locale's writing
 * direction onto `document.documentElement.dir`. LTR-only apps stay byte-identical
 * to v8 (no dir machinery emitted).
 */
describe('compile — RTL direction (Phase 3 §9 v11)', () => {
  test('an RTL source locale wires document direction', () => {
    const out = compileWithSource('ar')
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain('useEffect')
    expect(runtime).toContain("document.documentElement.dir = isRtl(locale) ? 'rtl' : 'ltr'")
    expect(runtime).toContain('export function isRtl(locale: string)')
    expect(runtime).toContain('const RTL_LOCALES = new Set([')
    expect(runtime).toContain('"ar"')
  })

  test('an RTL target locale (LTR source) also wires direction', () => {
    const out = compileWithSource('en', ['he'])
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain('document.documentElement.dir')
    expect(runtime).toContain('useEffect')
  })

  test('LTR-only locales emit no direction machinery (v8 byte-identical)', () => {
    const ltr = compileWithSource('en', ['fr', 'de'])
    const runtime = ltr.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).not.toContain('document.documentElement.dir')
    expect(runtime).not.toContain('useEffect')
    expect(runtime).not.toContain('isRtl')
    // identical to the same compile through the v8 path (no targets) for the
    // shared header — the React import line is unchanged
    expect(runtime).toContain(
      'import { createContext, useContext, useMemo, useState, type ReactNode }'
    )
  })
})

/**
 * Phase 3 §9 v12 — index.html reflects the source locale on `<html lang>` (a11y /
 * SEO) and pre-sets `dir="rtl"` for an RTL source so the page doesn't flash LTR
 * before the runtime effect runs. Default ('en', LTR) stays byte-identical.
 */
describe('compile — index.html lang/dir (Phase 3 §9 v12)', () => {
  test('an RTL source locale sets lang + dir="rtl" on <html>', () => {
    const html = compileWithSource('ar').files.get('index.html') as string
    expect(html).toContain('<html lang="ar" dir="rtl">')
  })

  test('a non-en LTR source sets lang only (no dir)', () => {
    const html = compileWithSource('zh').files.get('index.html') as string
    expect(html).toContain('<html lang="zh">')
    expect(html).not.toContain('dir=')
  })

  test('the default (en) source is byte-identical (lang="en", no dir)', () => {
    const html = compileWithSource(undefined).files.get('index.html') as string
    expect(html).toContain('<html lang="en">')
    expect(html).not.toContain('dir=')
  })
})

/**
 * Phase 3 §9 v3 — attribute-string i18n. A `<FormattedMessage>` is a JSX element
 * and can't sit in an attribute, so a user-facing attribute (an INPUT's
 * `placeholder`) is emitted as `placeholder={intl.formatMessage({ id, defaultMessage })}`
 * and the enclosing function gets a `const intl = useIntl()` hook. Off, or an
 * empty placeholder, → the plain literal (byte-identical to pre-§9-v3).
 */
describe('compile — attribute-string i18n (Phase 3 §9 v3)', () => {
  function pageWithPlaceholder(placeholder: string): { graph: SceneGraph; pageId: string } {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const frame = graph.createNode('FRAME', pageId, {
      width: 200,
      height: 100,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('INPUT', frame.id, {
      width: 160,
      height: 32,
      interactiveProps: { placeholder }
    })
    return { graph, pageId }
  }

  test('i18n off: placeholder stays a literal, no useIntl', () => {
    const { graph, pageId } = pageWithPlaceholder('Email')
    const app = compileI18n(graph, pageId, false).files.get('src/App.tsx') as string
    expect(app).toContain('placeholder="Email"')
    expect(app).not.toContain('useIntl')
    expect(app).not.toContain('intl.formatMessage')
  })

  test('i18n on: placeholder → intl.formatMessage + useIntl import + hook + catalog', () => {
    const { graph, pageId } = pageWithPlaceholder('Email')
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    expect(app).toMatch(
      /placeholder=\{intl\.formatMessage\(\{ id: "m[a-z0-9]+", defaultMessage: "Email" \}\)\}/
    )
    expect(app).toContain("import { useIntl } from 'react-intl'")
    expect(app).toContain('const intl = useIntl()')
    expect(app).not.toContain('placeholder="Email"') // literal no longer emitted
    // placeholder string lands in the catalog like visible text
    const catalog = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    expect(Object.values(catalog)).toContain('Email')
  })

  test('placeholder + visible text → one combined react-intl import', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const frame = graph.createNode('FRAME', pageId, {
      width: 200,
      height: 100,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('TEXT', frame.id, { text: 'Sign in', width: 120, height: 20 })
    graph.createNode('INPUT', frame.id, {
      width: 160,
      height: 32,
      interactiveProps: { placeholder: 'Email' }
    })
    const app = compileI18n(graph, pageId, true).files.get('src/App.tsx') as string
    // both symbols, one import line (not two separate react-intl imports)
    expect(app).toContain("import { FormattedMessage, useIntl } from 'react-intl'")
    expect(app.match(/from 'react-intl'/g)?.length).toBe(1)
  })

  test('a placeholder identical to visible text shares one catalog entry', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const frame = graph.createNode('FRAME', pageId, {
      width: 200,
      height: 100,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('TEXT', frame.id, { text: 'Search', width: 120, height: 20 })
    graph.createNode('INPUT', frame.id, {
      width: 160,
      height: 32,
      interactiveProps: { placeholder: 'Search' }
    })
    const out = compileI18n(graph, pageId, true)
    const catalog = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    // same content-hash → one entry shared by the text and the placeholder
    expect(Object.keys(catalog).length).toBe(1)
    expect(Object.values(catalog)).toEqual(['Search'])
  })

  test('an empty placeholder is not externalized (stays literal, off the catalog)', () => {
    const { graph, pageId } = pageWithPlaceholder('')
    const out = compileI18n(graph, pageId, true)
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain('placeholder=""')
    expect(app).not.toContain('intl.formatMessage')
    // no translatable string at all → no i18n runtime emitted
    expect(out.files.has('src/locales/en.json')).toBe(false)
  })

  test('a placeholder inside a component body gets useIntl in the component file', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const master = graph.createNode('COMPONENT', pageId, {
      name: 'Search Box',
      width: 160,
      height: 40,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('INPUT', master.id, {
      width: 140,
      height: 32,
      interactiveProps: { placeholder: 'Find…' }
    })
    graph.createInstance(master.id, pageId)

    const out = compileI18n(graph, pageId, true)
    const comp = out.files.get('src/components/SearchBox.tsx') as string
    expect(comp).toBeDefined()
    expect(comp).toContain("import { useIntl } from 'react-intl'")
    expect(comp).toContain('const intl = useIntl()')
    expect(comp).toMatch(
      /placeholder=\{intl\.formatMessage\(\{ id: "m[a-z0-9]+", defaultMessage: "Find…" \}\)\}/
    )
  })
})
