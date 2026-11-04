import { expect, test } from 'bun:test'

import { inspectorSectionMatches } from '@/app/properties/inspector/search'

for (const query of ['圆角', '字号', '填充', '字距', 'font size', 'line height'])
  test(`appearance is reachable with ${query}`, () => {
    expect(inspectorSectionMatches('appearance', 'Appearance', query)).toBe(true)
    expect(inspectorSectionMatches('position', 'Position', query)).toBe(false)
  })

test('multi-word search matches all terms across section properties', () => {
  expect(inspectorSectionMatches('layout', '布局', ' padding   GAP ')).toBe(true)
  expect(inspectorSectionMatches('layout', '布局', 'padding unknown')).toBe(false)
  expect(inspectorSectionMatches('position', 'Position', 'padding gap')).toBe(false)
})

test('localized headings remain searchable and blank searches show every group', () => {
  expect(inspectorSectionMatches('appearance', 'Apparence', 'apparence')).toBe(true)
  expect(inspectorSectionMatches('custom', 'Custom', '   ')).toBe(true)
  expect(inspectorSectionMatches('custom', 'Custom', '[incomplete')).toBe(false)
})

for (const query of ['width', 'height', '宽度', '高度', '尺寸', 'dimensions'])
  test(`${query} finds the actual dimension controls in Layout`, () => {
    expect(inspectorSectionMatches('layout', 'Layout', query)).toBe(true)
    expect(inspectorSectionMatches('position', 'Position', query)).toBe(false)
  })
