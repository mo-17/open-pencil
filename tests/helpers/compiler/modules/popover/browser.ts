import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withPopover(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  dynamic = false
) {
  const source = `import {popoverFixture} from './tests/helpers/compiler/modules/popover/fixture';const result=popoverFixture(${JSON.stringify(target)},${dynamic});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify([...result.files]));`
  const entries = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(entries), run)
}
