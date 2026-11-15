import { execFileSync } from 'node:child_process'

import type { Page } from '@playwright/test'
import * as v from 'valibot'

import { browserFileEntriesSchema } from '#tests/helpers/compiler/browser-files'
import {
  openGeneratedRoute,
  withCompilerPreviewServer
} from '#tests/helpers/compiler/browser-preview'
import type {
  NotesFixtureFields,
  StarterPresentationKind
} from '#tests/helpers/compiler/starter/fixtures'

export const mobileStarterKinds = [
  'notes',
  'shop',
  'single-merchant-shop',
  'multi-merchant-marketplace',
  'single-merchant-commerce',
  'multi-merchant-commerce'
] as const satisfies readonly StarterPresentationKind[]

export function mobileStarterId(kind: StarterPresentationKind): string {
  if (kind === 'notes') return 'personal-notes'
  return kind === 'shop' ? 'single-sku-shop' : kind
}

/** Reuse the actual generated starter; this session never changes the caller's viewport. */
export async function withMobileStarter(
  page: Page,
  kind: StarterPresentationKind,
  target: 'react' | 'vue',
  run: (session: {
    base: string
    paths: Record<string, string>
    open: (key: string) => Promise<void>
  }) => Promise<void>,
  locale = 'en',
  notesFields?: NotesFixtureFields
): Promise<void> {
  const fixture = v.parse(
    v.pipe(
      v.string(),
      v.parseJson(),
      v.looseObject({
        files: browserFileEntriesSchema,
        paths: v.record(v.string(), v.string()),
        apiBasePath: v.string()
      })
    ),
    execFileSync(
      'bun',
      [
        '-e',
        `import {starterPresentationFixture} from './tests/helpers/compiler/starter/fixtures'; process.stdout.write(JSON.stringify(await starterPresentationFixture(${JSON.stringify(kind)},${JSON.stringify(target)},${JSON.stringify(locale)},${JSON.stringify(notesFields)})))`
      ],
      { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
    )
  )
  await withCompilerPreviewServer(
    page,
    target,
    new Map(fixture.files),
    async (server) => {
      await page.clock.install()
      await run({
        base: fixture.apiBasePath,
        paths: fixture.paths,
        open: async (key) => {
          if (!fixture.paths[key]) throw new Error('Missing generated starter route')
          await openGeneratedRoute(page, server.url, fixture.paths[key])
        }
      })
    },
    { closePage: true }
  )
}
