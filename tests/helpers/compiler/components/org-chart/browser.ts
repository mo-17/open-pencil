import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'

import { withComponentTemplateFiles } from '../templates/browser'

export async function withOrgChart(page: Page, target: 'react' | 'vue', run: () => Promise<void>) {
  const source = `import {orgChartRuntimeFixture} from './tests/helpers/compiler/components/org-chart/runtime';const result=orgChartRuntimeFixture(${JSON.stringify(target)});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify([...result.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
