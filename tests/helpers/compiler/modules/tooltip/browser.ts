import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withTooltip(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  dynamic = false
): Promise<void> {
  const source = `import {tooltipFixture} from './tests/helpers/compiler/modules/tooltip/fixture';const result=tooltipFixture(${JSON.stringify(target)},${dynamic});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify([...result.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
