import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'

import { withComponentTemplateFiles } from '../templates/browser'

export async function withSlideMenuForm(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>
) {
  const source = `import {slideMenuFormFixture} from './tests/helpers/compiler/components/slide-menu/form-fixture';const output=slideMenuFormFixture(${JSON.stringify(target)});if(output.warnings.length)throw new Error(JSON.stringify(output.warnings));process.stdout.write(JSON.stringify([...output.files]));`
  const files = new Map(readGeneratedBrowserFiles(source))
  await withComponentTemplateFiles(page, target, files, run)
}
