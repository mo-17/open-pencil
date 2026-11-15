import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withDataGridBackend(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  selectionMode: 'single' | 'multiple' = 'single'
) {
  const source = `import {dataGridBackendFixture,dataGridTestSession} from './tests/helpers/compiler/modules/data-grid/backend/fixture';const output=dataGridBackendFixture(${JSON.stringify(target)},dataGridTestSession(),${JSON.stringify(selectionMode)});if(output.warnings.length)throw new Error(JSON.stringify(output.warnings));process.stdout.write(JSON.stringify([...output.files].filter(([key,value])=>key.startsWith('src/')||!key.startsWith('backend/'))));`
  const files = new Map(readGeneratedBrowserFiles(source))
  await withComponentTemplateFiles(page, target, files, run)
}
