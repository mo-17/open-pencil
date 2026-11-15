import { describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import { compileWithTranslations } from './fixture'

describe('compile — translation authoring data model (Phase 3 §9 v7)', () => {
  test('target stub uses authored translations; missing entries fall back to source', () => {
    const out = compileWithTranslations({ fr: { Hello: 'Bonjour' } }, ['fr'])
    const en = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/en.json') as string
    )
    const fr = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/fr.json') as string
    )
    // source catalog is unchanged (always the source strings)
    expect(Object.values(en).sort()).toEqual(['Hello', 'Submit'])
    // fr: Hello → translated, Submit → falls back to source
    expect(Object.values(fr).sort()).toEqual(['Bonjour', 'Submit'])
    expect(Object.values(fr)).not.toContain('Hello')
    // same id keys across catalogs (output is keyed by content-hash id)
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort())
  })

  test('a translation-only locale (not in options.locales) is still wired', () => {
    const out = compileWithTranslations({ es: { Hello: 'Hola', Submit: 'Enviar' } }, [])
    // es stub emitted from the union of options.locales + translation locales
    expect(out.files.has('src/locales/es.json')).toBe(true)
    const es = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/es.json') as string
    )
    expect(Object.values(es).sort()).toEqual(['Enviar', 'Hola'])
    // registered in the runtime + a switcher is emitted
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain("import es from './locales/es.json'")
    expect(runtime).toContain('{ en, es }')
    expect(out.files.has('src/components/LocaleSwitcher.tsx')).toBe(true)
  })

  test('options.locales ∪ translation locales (deduped, source excluded)', () => {
    const out = compileWithTranslations({ fr: { Hello: 'Bonjour' }, en: { Hello: 'IGNORED' } }, [
      'fr',
      'de'
    ])
    // fr (both), de (declared only), NOT en (source) → never re-emitted as a target
    expect(out.files.has('src/locales/fr.json')).toBe(true)
    expect(out.files.has('src/locales/de.json')).toBe(true)
    const runtime = out.files.get('src/_lowcode_i18n.tsx') as string
    expect(runtime).toContain('{ en, fr, de }')
    // de has no authored translations → all entries fall back to source
    const de = v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      out.files.get('src/locales/de.json') as string
    )
    expect(Object.values(de).sort()).toEqual(['Hello', 'Submit'])
  })

  test('no translations + declared locales → §9 v2 byte-identical (stub = source)', () => {
    const out = compileWithTranslations({}, ['fr'])
    const en = out.files.get('src/locales/en.json') as string
    // v2 behavior: target stub equals the source catalog verbatim
    expect(out.files.get('src/locales/fr.json')).toBe(en)
  })
})

/**
 * Phase 3 §9 v10 — build-time translation-coverage report. `_coverage.json`
 * lists, per target locale, how many of the externalized source strings have an
 * authored translation and which ones are still missing. Emitted only when ≥1
 * target locale exists.
 */

describe('compile — translation coverage report (Phase 3 §9 v10)', () => {
  test('reports per-locale translated counts + the missing source strings', () => {
    const out = compileWithTranslations({ fr: { Hello: 'Bonjour' } }, ['fr', 'de'])
    const report = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({
          sourceLocale: v.string(),
          locales: v.record(
            v.string(),
            v.looseObject({
              total: v.number(),
              translated: v.number(),
              missing: v.array(v.string())
            })
          )
        })
      ),
      out.files.get('src/locales/_coverage.json') as string
    )
    expect(report.sourceLocale).toBe('en')
    // two distinct externalized sources: 'Hello' and 'Submit'
    expect(report.locales.fr).toEqual({ total: 2, translated: 1, missing: ['Submit'] })
    // de has no authored translations → everything missing (sorted)
    expect(report.locales.de).toEqual({ total: 2, translated: 0, missing: ['Hello', 'Submit'] })
  })

  test('a fully-translated locale reports zero missing', () => {
    const out = compileWithTranslations({ es: { Hello: 'Hola', Submit: 'Enviar' } }, ['es'])
    const report = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({
          sourceLocale: v.string(),
          locales: v.record(
            v.string(),
            v.looseObject({
              total: v.number(),
              translated: v.number(),
              missing: v.array(v.string())
            })
          )
        })
      ),
      out.files.get('src/locales/_coverage.json') as string
    )
    expect(report.locales.es).toEqual({ total: 2, translated: 2, missing: [] })
  })

  test('a blank translation entry counts as missing', () => {
    const out = compileWithTranslations({ fr: { Hello: '   ', Submit: 'Envoyer' } }, ['fr'])
    const report = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({
          sourceLocale: v.string(),
          locales: v.record(
            v.string(),
            v.looseObject({
              total: v.number(),
              translated: v.number(),
              missing: v.array(v.string())
            })
          )
        })
      ),
      out.files.get('src/locales/_coverage.json') as string
    )
    expect(report.locales.fr).toEqual({ total: 2, translated: 1, missing: ['Hello'] })
  })

  test('no coverage file when there are no target locales', () => {
    const out = compileWithTranslations({}, [])
    expect(out.files.has('src/locales/_coverage.json')).toBe(false)
  })
})

describe('compile — untranslated-string warnings (Phase 3 §9 v14)', () => {
  test('a partially-translated locale produces an i18n-untranslated warning', () => {
    const out = compileWithTranslations({ fr: { Hello: 'Bonjour' } }, ['fr', 'de'])
    const warns = out.warnings.filter((w) => w.code === 'i18n-untranslated')
    // fr is missing 'Submit'; de is missing both
    const fr = warns.find((w) => w.message.includes('"fr"'))
    const de = warns.find((w) => w.message.includes('"de"'))
    expect(fr?.message).toContain('Submit')
    expect(fr?.message).not.toContain('Hello')
    expect(de?.message).toContain('Hello')
    expect(de?.message).toContain('Submit')
  })

  test('a fully-translated locale produces no warning', () => {
    const out = compileWithTranslations({ es: { Hello: 'Hola', Submit: 'Enviar' } }, ['es'])
    expect(out.warnings.filter((w) => w.code === 'i18n-untranslated')).toEqual([])
  })

  test('no target locales → no untranslated warnings', () => {
    const out = compileWithTranslations({}, [])
    expect(out.warnings.filter((w) => w.code === 'i18n-untranslated')).toEqual([])
  })
})
