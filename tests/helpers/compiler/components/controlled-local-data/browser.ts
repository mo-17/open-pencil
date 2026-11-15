import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'

import { withComponentTemplateFiles } from '../templates/browser'

export async function withControlledLocalData(
  page: Page,
  target: 'react' | 'vue',
  module: 'upload' | 'rich-text',
  run: () => Promise<void>
) {
  const source = `import {controlledLocalDataFixture} from './tests/helpers/compiler/components/controlled-local-data/fixture'; process.stdout.write(JSON.stringify([...controlledLocalDataFixture(${JSON.stringify(target)},${JSON.stringify(module)})]));`
  const files = new Map(readGeneratedBrowserFiles(source))
  await withComponentTemplateFiles(page, target, files, run)
}
