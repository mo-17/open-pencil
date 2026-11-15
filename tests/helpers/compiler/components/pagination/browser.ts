import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'

import { withComponentTemplateFiles } from '../templates/browser'

export async function withPagination(
  page: Page,
  target: 'react' | 'vue',
  runtime: boolean,
  run: () => Promise<void>
) {
  const file = runtime ? 'runtime' : 'fixture',
    method = runtime ? 'paginationRuntimeFixture' : 'paginationFixture'
  const source = `import {${method}} from './tests/helpers/compiler/components/pagination/${file}'; const result=${method}(${JSON.stringify(target)}); if(result.warnings?.length)throw new Error(JSON.stringify(result.warnings)); process.stdout.write(JSON.stringify([...result.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
