import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withDataGridRows(
  page: Page,
  target: 'react' | 'vue',
  document: boolean,
  run: () => Promise<void>
): Promise<void> {
  const source = `import {dataGridRowsFixture} from './tests/helpers/compiler/modules/data-grid/rows-fixture';const output=dataGridRowsFixture(${JSON.stringify(target)},${JSON.stringify(document)});if(output.warnings.length)throw new Error(JSON.stringify(output.warnings));process.stdout.write(JSON.stringify([...output.files]));`
  const files = new Map(readGeneratedBrowserFiles(source))
  await withComponentTemplateFiles(page, target, files, run)
}
