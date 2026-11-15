import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { expect, type Page } from '@playwright/test'

import type { PreviewServer } from '@open-pencil/compiler/dev-server'

import { withModuleFormCleanup } from './components/form-module/lifecycle'

export async function withCompilerPreviewServer(
  page: Page,
  target: 'react' | 'vue',
  files: Map<string, string>,
  run: (server: PreviewServer) => Promise<void>,
  { fsRoot, closePage = false }: { fsRoot?: string; closePage?: boolean } = {}
): Promise<void> {
  const { createPreviewServer } = await import(
    pathToFileURL(join(process.cwd(), 'packages/compiler/dist/dev-server.mjs')).href
  )
  const server: PreviewServer = await createPreviewServer({ target, initialFiles: files, fsRoot })
  const errors: string[] = []
  const capture = (error: Error) => errors.push(error.message)
  page.on('pageerror', capture)
  try {
    await withModuleFormCleanup(
      async () => {
        await run(server)
        expect(errors).toEqual([])
      },
      async () => {
        if (page.isClosed()) return
        if (closePage) await page.close()
        else await page.goto('about:blank')
      },
      () => server.close()
    )
  } finally {
    page.off('pageerror', capture)
  }
}

export async function openGeneratedRoute(page: Page, serverURL: string, path: string) {
  const url = new URL(path, serverURL).href
  await page.route(url, async (route) =>
    route.fulfill({ response: await route.fetch({ url: serverURL }) })
  )
  await page.goto(url)
}
