import { expect, test } from 'bun:test'

import { repoPath } from '@open-pencil/test-support/paths'

import { inspectImportedFontBytes } from '#core/text/font/imported'
import { localizedFontName } from '#core/text/font/localized-name'

test('reads the next populated platform when a font has an incomplete Unicode name table', () => {
  expect(
    localizedFontName({ unicode: {}, windows: { fontFamily: { en: 'Inter' } } }, 'fontFamily')
  ).toBe('Inter')
})

test('inspects the bundled variable font through its platform-specific name tables', async () => {
  const bytes = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
  const result = await inspectImportedFontBytes(bytes)
  expect(result.family).toContain('Inter')
  expect(result.style).toBe('Regular')
  expect(result.licenseDisplay.status).toBe('free')
  expect(result.licenseDisplay.evidence).toBe('reviewed_bundled_manifest')
})
