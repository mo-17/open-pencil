import { describe, expect, test } from 'bun:test'

import {
  collectGraphFontKeys,
  collectGraphFontRequirements,
  fontManager,
  missingGraphFontScripts,
  textNeededFallbackScripts
} from '@open-pencil/core/text'
import { SceneGraph } from '@open-pencil/scene-graph'
import { repoPath } from '@open-pencil/test-support/paths'

function pageId(graph: SceneGraph): string {
  return graph.getPages()[0].id
}

describe('font fallback coverage indexing', () => {
  test('collects glyphs after applying visual text case', () => {
    const graph = new SceneGraph()
    const node = graph.createNode('TEXT', pageId(graph), { text: 'abc', textCase: 'UPPER' })
    expect(collectGraphFontRequirements(graph, [node.id]).characters).toBe('ABC')
  })

  test('includes a lowcode BUTTON label in font and fallback preflight', async () => {
    const family = `ButtonLatin_${Date.now()}`
    const data = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    await fontManager.markLoaded(family, 'Regular', data)
    const graph = new SceneGraph()
    const node = graph.createNode('BUTTON', pageId(graph), {
      fontFamily: family,
      fontWeight: 400,
      interactiveProps: { text: '整理行囊' }
    })

    const requirements = collectGraphFontRequirements(graph, [node.id])

    expect(requirements.characters).toBe('整理行囊')
    expect(requirements.nodes).toHaveLength(1)
    expect(requirements.nodes[0]).toMatchObject({ id: node.id, type: 'TEXT', text: '整理行囊' })
    expect(missingGraphFontScripts(requirements)).toContain('cjk-sc')
  })

  test('includes INPUT placeholders and TEXTAREA values in font and fallback preflight', async () => {
    const data = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    const inputFamily = `InputPlaceholderLatin_${Date.now()}`
    const textareaFamily = `TextareaValueLatin_${Date.now()}`
    await fontManager.markLoaded(inputFamily, 'Regular', data)
    await fontManager.markLoaded(textareaFamily, 'Bold', data)
    const graph = new SceneGraph()
    const input = graph.createNode('INPUT', pageId(graph), {
      fontFamily: inputFamily,
      fontWeight: 400,
      textLanguage: 'zh-CN',
      interactiveProps: { placeholder: '请输入姓名', value: '' }
    })
    const textarea = graph.createNode('TEXTAREA', pageId(graph), {
      fontFamily: textareaFamily,
      fontWeight: 700,
      textLanguage: 'zh-Hant-TW',
      interactiveProps: { placeholder: 'Ignored', value: '備註' }
    })

    const requirements = collectGraphFontRequirements(graph, [input.id, textarea.id])

    expect(requirements.characters).toBe('请输入姓名…備註')
    expect(requirements.nodes.map((node) => [node.id, node.type, node.text])).toEqual([
      [input.id, 'TEXT', '请输入姓名'],
      [textarea.id, 'TEXT', '備註']
    ])
    expect(requirements.scripts).toEqual(['cjk-sc', 'cjk-tc'])
    expect(missingGraphFontScripts(requirements)).toEqual(['cjk-sc', 'cjk-tc'])
    expect(collectGraphFontKeys(graph, [input.id, textarea.id])).toEqual([
      [inputFamily, 'Regular'],
      [textareaFamily, 'Bold']
    ])
  })

  test('preflights every RADIO option including CJK without adding graph children', async () => {
    const family = `RadioLatin_${Date.now()}`
    await fontManager.markLoaded(
      family,
      'Regular',
      await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    )
    const graph = new SceneGraph()
    const radio = graph.createNode('RADIO', pageId(graph), {
      fontFamily: family,
      textLanguage: 'zh-CN',
      interactiveProps: { options: ['Personal', '团队', 12, null] }
    })
    const requirements = collectGraphFontRequirements(graph, [radio.id])
    expect(requirements.nodes[0]).toMatchObject({
      id: radio.id,
      type: 'TEXT',
      text: 'Personal\n团队'
    })
    expect(missingGraphFontScripts(requirements)).toContain('cjk-sc')
    expect(collectGraphFontKeys(graph, [radio.id])).toEqual([[family, 'Regular']])
    expect(radio.type).toBe('RADIO')
    expect(radio.childIds).toEqual([])
  })

  test('preflights a valid date or neutral format placeholder without inventing a selected day', () => {
    const graph = new SceneGraph()
    const valid = graph.createNode('DATEPICKER', pageId(graph), {
      interactiveProps: { value: '2024-02-29' }
    })
    const invalid = graph.createNode('DATEPICKER', pageId(graph), {
      interactiveProps: { value: '2026-02-30' }
    })
    const empty = graph.createNode('DATEPICKER', pageId(graph))
    expect(
      collectGraphFontRequirements(graph, [valid.id, invalid.id, empty.id]).nodes.map(
        (node) => node.text
      )
    ).toEqual(['2024-02-29', 'YYYY-MM-DD', 'YYYY-MM-DD'])
    expect(invalid.interactiveProps?.value).toBe('2026-02-30')
    expect(empty.interactiveProps?.value).toBe('')
  })

  test('collects the list markers and the ellipsis a layout adds to the text', () => {
    const graph = new SceneGraph()
    const item = (listType: 'ORDERED' | 'UNORDERED') => ({ listType, indentation: 1 })
    const list = graph.createNode('TEXT', pageId(graph), {
      text: 'a\nb',
      textParagraphs: [item('UNORDERED'), item('ORDERED')]
    })
    const truncated = graph.createNode('TEXT', pageId(graph), {
      text: 'c',
      textTruncation: 'ENDING'
    })

    expect(new Set(collectGraphFontRequirements(graph, [list.id]).characters)).toEqual(
      new Set('a\nb•1.')
    )
    expect(collectGraphFontRequirements(graph, [truncated.id]).characters).toBe('c…')
  })

  test('detects supplementary-plane Han code points', async () => {
    const family = `SupplementaryHan_${Date.now()}`
    const data = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    await fontManager.markLoaded(family, 'Regular', data)
    const graph = new SceneGraph()
    const node = graph.createNode('TEXT', pageId(graph), {
      text: 'A𠀀B',
      fontFamily: family,
      fontWeight: 400
    })

    expect(textNeededFallbackScripts(node)).toContain('cjk-sc')
  })

  test('uses BCP-47 language hints for Han fallback selection', async () => {
    const family = `LanguageHint_${Date.now()}`
    const data = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    await fontManager.markLoaded(family, 'Regular', data)
    const graph = new SceneGraph()
    const node = graph.createNode('TEXT', pageId(graph), {
      text: '骨骨',
      textLanguage: 'ja-JP',
      fontFamily: family,
      fontWeight: 400,
      styleRuns: [
        {
          start: 1,
          length: 1,
          style: { textLanguage: 'zh-Hant-TW' }
        }
      ]
    })

    expect(textNeededFallbackScripts(node)).toEqual(['cjk-jp', 'cjk-tc'])
  })

  test('uses UTF-16 style-run indices after a surrogate pair', async () => {
    const cjkData = await Bun.file(
      repoPath('tests/fixtures/fonts/NotoSansSC-Regular.ttf')
    ).arrayBuffer()
    const latinData = await Bun.file(
      repoPath('packages/core/assets/InterVariable.ttf')
    ).arrayBuffer()
    const cjkFamily = `CJKRunBase_${Date.now()}`
    const latinFamily = `CJKRunOverride_${Date.now()}`
    await fontManager.markLoaded(cjkFamily, 'Regular', cjkData)
    await fontManager.markLoaded(latinFamily, 'Regular', latinData)
    const graph = new SceneGraph()
    const node = graph.createNode('TEXT', pageId(graph), {
      text: '😀你',
      fontFamily: cjkFamily,
      fontWeight: 400,
      styleRuns: [
        {
          start: 2,
          length: 1,
          style: { fontFamily: latinFamily }
        }
      ]
    })

    expect(textNeededFallbackScripts(node)).toContain('cjk-sc')
  })
})
