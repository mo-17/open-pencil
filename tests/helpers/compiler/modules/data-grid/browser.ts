import { execFileSync } from 'node:child_process'

import type { Page } from '@playwright/test'
import * as v from 'valibot'

import { withCompilerPreviewServer } from '#tests/helpers/compiler/browser-preview'

import type { DataModulesFixtureOptions } from './fixtures'

export async function withDataModules(
  page: Page,
  target: 'react' | 'vue',
  run: () => Promise<void>,
  lang = 'en',
  lifecycle = false,
  configuredFilters = false,
  options: DataModulesFixtureOptions = {}
): Promise<void> {
  const files = v.parse(
    v.pipe(v.string(), v.parseJson(), v.array(v.tuple([v.string(), v.string()]))),
    execFileSync(
      'bun',
      [
        '-e',
        `import {dataModulesFixture} from './tests/helpers/compiler/modules/data-grid/fixtures'; process.stdout.write(JSON.stringify([...dataModulesFixture(${JSON.stringify(target)},${JSON.stringify(lang)},${JSON.stringify(lifecycle)},${JSON.stringify(configuredFilters)},${JSON.stringify(options)}).files]));`
      ],
      { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
    )
  )
  await withCompilerPreviewServer(
    page,
    target,
    new Map(files),
    async (server) => {
      await page.goto(server.url)
      await run()
    },
    { closePage: true }
  )
}
