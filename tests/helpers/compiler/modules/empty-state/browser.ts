import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withEmptyState(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  replacement = false
) {
  const source = `import {emptyStateFixture} from './tests/helpers/compiler/modules/empty-state/fixture';const result=emptyStateFixture(${JSON.stringify(target)},${replacement});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify([...result.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
