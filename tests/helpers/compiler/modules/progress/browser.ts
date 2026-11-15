import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withProgress(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  updates = false
): Promise<void> {
  const source = `import {progressFixture} from './tests/helpers/compiler/modules/progress/fixture';const result=progressFixture(${JSON.stringify(target)},${updates});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify([...result.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
