import { execFileSync } from 'node:child_process'

import type { Page } from '@playwright/test'
import * as v from 'valibot'

import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withBusinessBoard(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  marketplace = false
) {
  const source = `import {businessBoardFixture} from './tests/helpers/compiler/modules/business-board/fixture';const result=businessBoardFixture(${JSON.stringify(target)},${marketplace});if(result.warnings.length)throw new Error(JSON.stringify(result.warnings));process.stdout.write(JSON.stringify([...result.files]));`
  const files = v.parse(
    v.pipe(v.string(), v.parseJson(), v.array(v.tuple([v.string(), v.string()]))),
    execFileSync('bun', ['-e', source], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  )
  await withComponentTemplateFiles(page, target, new Map(files), run)
}
