import type { Page } from '@playwright/test'

import type { CompileWarning } from '@open-pencil/compiler'

import { withCompiledBrowserFixture } from '../components/templates/browser'

export interface ApplicationBrowserOutput {
  files: [string, string][]
  warnings: CompileWarning[]
}

export async function withApplicationMode(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>
): Promise<void> {
  await withCompiledBrowserFixture(
    page,
    target,
    `import {compileApplicationModeFixture} from './tests/helpers/compiler/application-mode/fixture'; const result=compileApplicationModeFixture(${JSON.stringify(target)}); process.stdout.write(JSON.stringify({files:[...result.files],warnings:result.warnings}));`,
    run
  )
}
