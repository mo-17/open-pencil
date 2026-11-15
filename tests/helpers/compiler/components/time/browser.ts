import type { Locator, Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withTimeInputs(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  kind: 'time' | 'datetime-local' = 'time'
) {
  const source = `import {timeInputFixture} from './tests/helpers/compiler/components/time/fixture'; process.stdout.write(JSON.stringify(timeInputFixture(${JSON.stringify(target)}, ${JSON.stringify(kind)}).files))`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
export function timeValidity(input: Locator) {
  return input.evaluate((element: HTMLInputElement) => ({
    valid: element.validity.valid,
    rangeUnderflow: element.validity.rangeUnderflow,
    rangeOverflow: element.validity.rangeOverflow,
    stepMismatch: element.validity.stepMismatch
  }))
}
