import type { Locator, Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withDateRangeModules(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  lifecycle = false
) {
  const source = `import {dateRangeFixture} from './tests/helpers/compiler/modules/date-range/fixture';const result=dateRangeFixture(${JSON.stringify(target)},${lifecycle});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify([...result.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
export async function dateRangeLocalInputOwnership(group: Locator): Promise<boolean> {
  return group
    .locator('input')
    .evaluateAll((inputs) =>
      inputs.every(
        (input) => input instanceof HTMLInputElement && input.form === null && !input.name
      )
    )
}
export async function dateRangeFitsWidth(group: Locator): Promise<boolean> {
  return group.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
}
