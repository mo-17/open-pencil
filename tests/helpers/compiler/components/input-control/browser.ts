import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withInputControl(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>
) {
  const script = `import {inputControlRuntimeFixture} from './tests/helpers/compiler/components/input-control/runtime';const result=inputControlRuntimeFixture(${JSON.stringify(target)});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify(result.files));`
  const files = readGeneratedBrowserFiles(script)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
