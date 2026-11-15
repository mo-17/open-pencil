import type { Page } from '@playwright/test'

/** Reuse the canonical compiler fixture/preview helper; Bun handles existing compiler JSON imports. */
import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withEffectPickExport(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>
): Promise<void> {
  const source = `import { effectPickExportFixture } from './tests/helpers/compiler/modules/effect-pick/fixture'; const result = effectPickExportFixture(${JSON.stringify(target)}); if (result.warnings.length) throw new Error(JSON.stringify(result.warnings)); process.stdout.write(JSON.stringify([...result.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
