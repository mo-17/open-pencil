import { execFileSync } from 'node:child_process'

import type { Page } from '@playwright/test'
import * as v from 'valibot'

import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withDataGridBackend(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  selectionMode: 'single' | 'multiple' = 'single'
) {
  const source = `import {dataGridBackendFixture,dataGridTestSession} from './tests/helpers/compiler/modules/data-grid/backend/fixture';const output=dataGridBackendFixture(${JSON.stringify(target)},dataGridTestSession(),${JSON.stringify(selectionMode)});if(output.warnings.length)throw new Error(JSON.stringify(output.warnings));process.stdout.write(JSON.stringify([...output.files].filter(([key,value])=>key.startsWith('src/')||!key.startsWith('backend/'))));`
  const files = new Map(
    v.parse(
      v.pipe(v.string(), v.parseJson(), v.array(v.tuple([v.string(), v.string()]))),
      execFileSync('bun', ['-e', source], {
        cwd: process.cwd(),
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024
      })
    )
  )
  await withComponentTemplateFiles(page, target, files, run)
}
