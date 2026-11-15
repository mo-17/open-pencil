import { describe, afterEach, beforeEach, expect, test } from 'bun:test'

import { chromium, expect as playwrightExpect, type Browser, type Page } from '@playwright/test'

import { createPreviewServer, type PreviewServer } from '@open-pencil/compiler/dev-server'

import { loadFixture, waitForOverlayToClose, openPanel, buildSlideMenuFiles } from './fixture'

describe('preview browser — Slide Menu keyboard and reduced motion', () => {
  const timeoutMs = 30_000

  let server: PreviewServer | null = null

  let browser: Browser | null = null

  let page: Page | null = null

  beforeEach(async () => {
    server = await createPreviewServer({ initialFiles: buildSlideMenuFiles() })
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 })
  }, timeoutMs)

  afterEach(async () => {
    try {
      await page?.close()
    } finally {
      try {
        await browser?.close()
      } finally {
        await server?.close()
        page = null
        browser = null
        server = null
      }
    }
  }, timeoutMs)

  test(
    'traps focus, renders strings as text, restores focus, and honors every close control',
    async () => {
      if (!server || !page) throw new Error('Missing Slide Menu preview runtime')
      await page.addInitScript(() => {
        Reflect.set(window, '__openPencilSlideMenuExecuted', false)
      })
      await loadFixture(server, page, {
        title: '<img src=x onerror="window.__openPencilSlideMenuExecuted=true">',
        description: '<script>window.__openPencilSlideMenuExecuted=true</script>',
        items: [
          { label: '<b>First destination</b>', href: '#first' },
          { label: '<img src=x onerror=alert(1)>', href: '#last' }
        ]
      })

      const trigger = page.locator('[data-openpencil-slide-menu-trigger]')
      await trigger.focus()
      await trigger.press('Enter')
      const panel = page.locator('[data-openpencil-slide-menu-panel]')
      await panel.waitFor({ state: 'visible' })
      await playwrightExpect(panel).toHaveAttribute('data-state', 'open')
      const closeButton = page.getByRole('button', { name: 'Close' })
      await playwrightExpect(closeButton).toBeFocused()
      expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
      expect(await panel.locator('img, script, b').count()).toBe(0)
      expect(
        await page.evaluate(() => Boolean(Reflect.get(window, '__openPencilSlideMenuExecuted')))
      ).toBe(false)
      expect(await panel.getByText('<b>First destination</b>', { exact: true }).count()).toBe(1)

      const links = panel.locator('a')
      await links.last().focus()
      await links.last().press('Tab')
      expect(await closeButton.evaluate((element) => document.activeElement === element)).toBe(true)
      await closeButton.press('Shift+Tab')
      expect(await links.last().evaluate((element) => document.activeElement === element)).toBe(
        true
      )

      await closeButton.click()
      await page.keyboard.press('Tab')
      expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(true)
      await waitForOverlayToClose(page)
      expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true)
      expect(await page.evaluate(() => document.body.style.overflow)).toBe('')

      await openPanel(page)
      await page
        .locator('[data-openpencil-slide-menu-backdrop]')
        .click({ position: { x: 880, y: 12 } })
      await waitForOverlayToClose(page)
      expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true)

      await loadFixture(server, page, { closeOnBackdrop: false, showCloseButton: false })
      const nonClosingTrigger = page.locator('[data-openpencil-slide-menu-trigger]')
      await openPanel(page)
      expect(await page.getByRole('button', { name: 'Close' }).count()).toBe(0)
      await page
        .locator('[data-openpencil-slide-menu-backdrop]')
        .click({ position: { x: 880, y: 12 } })
      expect(await page.locator('[data-openpencil-slide-menu-overlay]').count()).toBe(1)
      await page.keyboard.press('Escape')
      await waitForOverlayToClose(page)
      expect(
        await nonClosingTrigger.evaluate((element) => document.activeElement === element)
      ).toBe(true)

      await openPanel(page)
      await page.getByRole('link', { name: 'Last destination' }).click()
      await waitForOverlayToClose(page)
      expect(new URL(page.url()).hash).toBe('#last')
    },
    timeoutMs
  )

  test(
    'removes motion for reduced-motion users while keeping Escape dismissal',
    async () => {
      if (!server || !page) throw new Error('Missing Slide Menu preview runtime')
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await loadFixture(server, page, { presentation: 'dialog', direction: 'bottom' })
      const { panel, trigger } = await openPanel(page)
      expect(await panel.evaluate((element) => getComputedStyle(element).transition)).toBe('none')
      await page.keyboard.press('Escape')
      await waitForOverlayToClose(page)
      expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true)
    },
    timeoutMs
  )
})
