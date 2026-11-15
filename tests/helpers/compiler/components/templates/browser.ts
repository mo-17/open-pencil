import { expect, type Page } from '@playwright/test'

import {
  readGeneratedBrowserFiles,
  runGeneratedBrowserFixture
} from '#tests/helpers/compiler/browser-files'
import { withCompilerPreviewServer } from '#tests/helpers/compiler/browser-preview'
import { parseCompilerBrowserOutput } from '#tests/helpers/compiler/output'

import type { TemplateId, TemplateTarget } from './fixture'

export async function withComponentTemplate(
  page: Page,
  target: TemplateTarget,
  id: TemplateId | readonly TemplateId[],
  run: () => Promise<void>,
  locale = 'en'
): Promise<void> {
  const ids = typeof id === 'string' ? [id] : id
  const source = `import { compileComponentTemplates } from './tests/helpers/compiler/components/templates/fixture'; const output = compileComponentTemplates(${JSON.stringify(target)}, ${JSON.stringify(ids)}, ${JSON.stringify(locale)}); if (output.warnings.length) throw new Error(JSON.stringify(output.warnings)); process.stdout.write(JSON.stringify([...output.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}

export async function withComponentTemplateFiles(
  page: Page,
  target: TemplateTarget,
  files: Map<string, string>,
  run: () => Promise<void>,
  fsRoot?: string
): Promise<void> {
  await withCompilerPreviewServer(
    page,
    target,
    files,
    async (server) => {
      await page.goto(server.url, { waitUntil: 'networkidle' })
      await run()
    },
    { fsRoot }
  )
}

export async function withCompiledBrowserFixture(
  page: Page,
  target: TemplateTarget,
  source: string,
  run: () => Promise<void>
) {
  const result = parseCompilerBrowserOutput(runGeneratedBrowserFixture(source))
  expect(result.warnings).toEqual([])
  await withComponentTemplateFiles(page, target, new Map(result.files), run)
}
