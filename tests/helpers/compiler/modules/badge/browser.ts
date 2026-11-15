import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withBadge(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  dynamic = false
): Promise<void> {
  const source = `import {badgeFixture} from './tests/helpers/compiler/modules/badge/fixture';const result=badgeFixture(${JSON.stringify(target)},${dynamic});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify([...result.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
