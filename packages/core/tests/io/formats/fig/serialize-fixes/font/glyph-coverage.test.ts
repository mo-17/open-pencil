import { beforeAll, describe, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io'
import { fontManager } from '@open-pencil/core/text'
import { SceneGraph } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import { expectDefined } from '@open-pencil/test-support/assert'
import { repoPath } from '@open-pencil/test-support/paths'

import { pageId } from '../helpers'

/**
 * Regression: text whose font lacks a glyph for some characters (e.g. CJK in a
 * Latin-only font) must NOT bake `.notdef` box outlines into derivedTextData.
 * Before the fix, the export baked one notdef box per uncovered character; on
 * reopen those baked glyphs were drawn verbatim (drawFigmaDerivedText) instead
 * of live-shaping with script-aware fallback, so Chinese rendered as tofu/乱码.
 * The fix skips the bake when the font does not cover the whole string, leaving
 * the reopened node to live-shape. Fonts the text DOES cover still bake.
 */
const CN = '你好世界'

// Arabic font stands in for any Latin-only font (Inter etc.) — it has no CJK
// glyphs, so 你好世界 maps entirely to `.notdef`.
const arabicBytes = await Bun.file(
  repoPath('tests/fixtures/fonts/NotoNaskhArabic-Regular.ttf')
).arrayBuffer()
const scBytes = await Bun.file(
  repoPath('tests/fixtures/fonts/NotoSansSC-Regular.ttf')
).arrayBuffer()

async function roundTrip(family: string) {
  const graph = new SceneGraph()
  graph.createNode('TEXT', pageId(graph), {
    name: 'CN',
    x: 0,
    y: 0,
    width: 200,
    height: 40,
    text: CN,
    fontFamily: family,
    fontWeight: 400,
    fontSize: 24
  })
  const bytes = await exportFigFile(graph)
  const reopened = await parseFigFile(bytes.buffer as ArrayBuffer)
  return expectDefined(
    [...reopened.nodes.values()].find((n) => n.type === 'TEXT'),
    'reopened text node'
  )
}

describe('derivedTextData glyph coverage', () => {
  beforeAll(async () => {
    await fontManager.markLoaded('CoverageLatin', 'Regular', arabicBytes)
    await fontManager.markLoaded('CoverageCJK', 'Regular', scBytes)
  })

  test('font lacking CJK glyphs bakes NO derived glyphs (renders via live shaping)', async () => {
    const families = fontManager.getCJKFallbackFamilies()
    const previous = families.splice(0)
    try {
      const node = await roundTrip('CoverageLatin')
      expect(node.text).toBe(CN)
      expect(node.derivedTextGlyphs ?? []).toHaveLength(0)
    } finally {
      appendAll(families, previous)
    }
  })

  test('font covering the text still bakes derived glyphs (no regression)', async () => {
    const node = await roundTrip('CoverageCJK')
    expect(node.text).toBe(CN)
    expect((node.derivedTextGlyphs ?? []).length).toBeGreaterThan(0)
  })
})
