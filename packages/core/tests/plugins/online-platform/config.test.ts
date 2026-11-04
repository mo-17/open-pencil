import { describe, expect, test } from 'bun:test'

import {
  COURSE_PLAYER_DEFAULT_CONFIG,
  COURSE_PLAYER_LIMITS,
  createCoursePlayerModuleInstance,
  parseCoursePlayerConfig,
  resolveCoursePlayerModule
} from '#core/plugins/course-player'
import {
  MARKETPLACE_CATALOG_DEFAULT_CONFIG,
  createMarketplaceCatalogModuleInstance,
  parseMarketplaceCatalogConfig,
  resolveMarketplaceCatalogModule
} from '#core/plugins/marketplace-catalog'

const media = 'https://kushui.shop/portal-assets/learn/media/lowcode.c8e0d69f17dc.mp4'

describe('Online platform plugin contracts', () => {
  test('keeps catalog and course identities distinct and defaults isolated', () => {
    const course = createCoursePlayerModuleInstance({ src: media })
    expect(resolveCoursePlayerModule(course)?.ok).toBe(true)
    expect(resolveMarketplaceCatalogModule(course)).toBeNull()
    expect(resolveCoursePlayerModule(createMarketplaceCatalogModuleInstance())).toBeNull()
    expect(resolveCoursePlayerModule({ ...course, configVersion: 2 })?.ok).toBe(false)
    const result = resolveCoursePlayerModule(course)
    if (!result?.ok) throw new Error('Missing course config')
    const first = result.config.chapters[0]
    if (!first) throw new Error('Missing chapter')
    first.title = 'Changed instance'
    expect(COURSE_PLAYER_DEFAULT_CONFIG.chapters[0]?.title).toBe('课程介绍')
  })
  test('rejects local, redirected-shape and credential-bearing endpoints', () => {
    for (const sourceURL of [
      'http://example.com/list',
      'https://localhost/list',
      'https://127.0.0.1/list',
      'https://user:secret@example.com/list',
      'https://example.com/list#secret'
    ]) {
      expect(
        parseMarketplaceCatalogConfig({
          ...MARKETPLACE_CATALOG_DEFAULT_CONFIG,
          sourceUrl: sourceURL
        }).ok
      ).toBe(false)
      expect(parseCoursePlayerConfig({ ...COURSE_PLAYER_DEFAULT_CONFIG, src: sourceURL }).ok).toBe(
        false
      )
    }
    expect(
      parseMarketplaceCatalogConfig({ ...MARKETPLACE_CATALOG_DEFAULT_CONFIG, pageSize: 2 }).ok
    ).toBe(false)
    expect(
      parseMarketplaceCatalogConfig({ ...MARKETPLACE_CATALOG_DEFAULT_CONFIG, pageSize: 9.5 }).ok
    ).toBe(false)
    expect(
      parseMarketplaceCatalogConfig({ ...MARKETPLACE_CATALOG_DEFAULT_CONFIG, script: 'unsafe' }).ok
    ).toBe(false)
  })
  test('requires ordered bounded chapters and an explicit progress identity', () => {
    const base = { ...COURSE_PLAYER_DEFAULT_CONFIG, src: media }
    for (const chapters of [
      [],
      [{ title: 'Late start', seconds: 1 }],
      [{ title: '', seconds: 0 }],
      [
        { title: 'A', seconds: 0 },
        { title: 'B', seconds: 0 }
      ],
      [
        { title: 'A', seconds: 0 },
        { title: 'B', seconds: Number.NaN }
      ],
      Array.from({ length: COURSE_PLAYER_LIMITS.chapters + 1 }, (_, i) => ({
        title: String(i),
        seconds: i
      }))
    ]) {
      expect(parseCoursePlayerConfig({ ...base, chapters }).ok).toBe(false)
    }
    expect(parseCoursePlayerConfig({ ...base, progressKey: '../../private' }).ok).toBe(false)
    expect(
      parseCoursePlayerConfig({
        ...base,
        chapters: [
          { title: 'Intro', seconds: 0 },
          { title: 'Precise cut', seconds: 63.058 }
        ]
      }).ok
    ).toBe(true)
  })
})
