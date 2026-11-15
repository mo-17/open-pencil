import { execFileSync } from 'node:child_process'

import type { Page } from '@playwright/test'
import * as v from 'valibot'

import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withCompositionPreview(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  hiddenContent = false
): Promise<void> {
  const emitted = execFileSync(
    'bun',
    [
      '-e',
      `
    import { compositionFiles } from './tests/helpers/compiler/components/composition';
    const output = compositionFiles(${JSON.stringify(target)}, ${JSON.stringify(hiddenContent)});
    if (output.warnings.length) throw new Error(JSON.stringify(output.warnings));
    process.stdout.write(JSON.stringify([...output.files].filter(([, value]) => typeof value === 'string')));
  `
    ],
    { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  )
  const files = new Map(
    v.parse(v.pipe(v.string(), v.parseJson(), v.array(v.tuple([v.string(), v.string()]))), emitted)
  )
  await withComponentTemplateFiles(page, target, files, run)
}
