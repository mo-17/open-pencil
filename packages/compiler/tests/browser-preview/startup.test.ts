import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { buildBrowserPreviewHTML } from '#compiler/browser-preview/html'
import { chromium, expect as browserExpect, type Browser } from '@playwright/test'

const CHANNEL = 'browser_preview_startup_channel_0001'

describe('browser preview startup failures', () => {
  let browser: Browser

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true })
  })

  afterAll(async () => {
    await browser.close()
  })

  test.each([
    ['unavailable module', "import 'https://esm.sh/unavailable-preview-dependency'"],
    ['invalid module syntax', 'const invalid = ;'],
    ['runtime exception', "throw new Error('startup exception')"]
  ])(
    'reports %s before readiness without waiting for the host timeout',
    async (_label, javascript) => {
      const page = await browser.newPage()
      await page.route('https://preview.test/', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' })
      )
      await page.route('https://esm.sh/**', (route) => route.abort())
      await page.goto('https://preview.test/')
      const messages = await page.evaluateHandle(() => {
        const received: Array<{ type: string; message?: string; channel: string }> = []
        const listener = (event: MessageEvent) => {
          if (event.data?.source === 'op-lowcode-preview') received.push(event.data)
        }
        window.addEventListener('message', listener)
        return { received, dispose: () => window.removeEventListener('message', listener) }
      })
      try {
        await page.evaluate(
          ({ channel, html }) => {
            const iframe = document.createElement('iframe')
            iframe.sandbox.add('allow-scripts')
            iframe.name = JSON.stringify({
              protocol: 'open-pencil-preview-v2',
              channel,
              parentOrigin: location.origin,
              transport: 'message-port'
            })
            iframe.src = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
            document.body.appendChild(iframe)
          },
          {
            channel: CHANNEL,
            html: buildBrowserPreviewHTML({
              channel: CHANNEL,
              javascript,
              css: '',
              imports: {},
              reviewedDataURLBytes: 0
            })
          }
        )
        await browserExpect
          .poll(() => messages.evaluate((state) => state.received.length), { timeout: 5_000 })
          .toBeGreaterThan(0)
        const received = await messages.evaluate((state) => state.received)
        expect(received).toHaveLength(1)
        expect(received[0]).toMatchObject({ type: 'runtimeError', channel: CHANNEL })
        expect(received[0].message?.length).toBeGreaterThan(0)
        expect(received[0].message?.length).toBeLessThanOrEqual(500)
        const frame = page.frames().find((candidate) => candidate !== page.mainFrame())
        expect(await frame?.evaluate(() => window.name)).toBe('')
      } finally {
        await messages.evaluate((state) => state.dispose())
        await messages.dispose()
        await page.evaluate(() => {
          for (const iframe of document.querySelectorAll('iframe')) URL.revokeObjectURL(iframe.src)
        })
        await page.close()
      }
    }
  )
})
