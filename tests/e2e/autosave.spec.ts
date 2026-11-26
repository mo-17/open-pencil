import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import {
  recordNotifications,
  setWindowFocus,
  shownNotifications
} from '#tests/helpers/notifications'

const editor = useEditorSetup()

test('autosave triggers after scene changes with a file handle', async () => {
  const writeCount = await editor.page.evaluate(() => {
    if (!window.openPencil) throw new Error('Editor test API is unavailable')

    let writes = 0
    const lastModified = Date.now()
    const mockHandle = {
      name: 'Autosave.fig',
      getFile: async () => new File([], 'Autosave.fig', { lastModified }),
      createWritable: async () =>
        new WritableStream<Uint8Array>({
          write: () => {
            writes++
          }
        })
    } as FileSystemFileHandle

    window.openPencil.test = { ...window.openPencil.test, writeCount: () => writes, mockHandle }
    window.showSaveFilePicker = async () => mockHandle

    return writes
  })

  expect(writeCount).toBe(0)

  // Trigger Save As to establish the file handle
  await editor.page.keyboard.press('Meta+Shift+s')
  await editor.page.waitForTimeout(500)

  // Now draw a shape — this should trigger autosave after 3s
  await editor.canvas.drawRect(400, 400, 60, 60)

  // Check that the scene version changed
  const versionAfterDraw = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    return store.state.sceneVersion
  })
  expect(versionAfterDraw).toBeGreaterThan(0)

  // Wait for autosave debounce (3s) + buffer
  await editor.page.waitForTimeout(4000)

  // Verify a write happened by checking the mock was called
  await expect
    .poll(() => editor.page.evaluate(() => window.openPencil?.test?.writeCount?.()))
    .toBeGreaterThan(1)
})

test('no autosave without file handle', async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2
  })
  const freshPage = await context.newPage()
  await freshPage.goto('/?test')
  const freshCanvas = new CanvasHelper(freshPage)
  await freshCanvas.waitForInit()

  await freshPage.evaluate(() => {
    Reflect.deleteProperty(window, 'showSaveFilePicker')
  })

  await freshCanvas.drawRect(100, 100, 50, 50)
  await freshPage.waitForTimeout(4000)

  freshCanvas.assertNoErrors()

  await freshPage.close()
  await context.close()
})

test('a failed autosave stays shown, notifies once while away, and saves on retry', async ({
  browser,
  baseURL
}) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  await recordNotifications(page)
  await page.goto('/?test')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()

  // A file whose writes fail while `failWrites` is set, as a full disk would; each attempt counts.
  await page.evaluate(() => {
    const root = document.documentElement
    const lastModified = Date.now()
    const handle = {
      name: 'Plan.fig',
      getFile: async () => new File([], 'Plan.fig', { lastModified }),
      createWritable: async () => {
        root.dataset.writes = String(Number(root.dataset.writes ?? 0) + 1)
        if (root.dataset.failWrites) throw new Error('disk full')
        return new WritableStream<Uint8Array>()
      }
    } as FileSystemFileHandle
    window.showSaveFilePicker = async () => handle
  })
  const writes = () => page.evaluate(() => Number(document.documentElement.dataset.writes ?? 0))
  const hasUnsavedChanges = () =>
    page.evaluate(() => window.openPencil?.getStore?.().hasUnsavedChanges())

  await page.keyboard.press('ControlOrMeta+Shift+s')
  await expect.poll(writes).toBe(1)
  await expect.poll(hasUnsavedChanges).toBe(false)

  // Files save automatically once the person turns it on in the File menu.
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (store) store.state.autosaveEnabled = true
    document.documentElement.dataset.failWrites = 'yes'
  })
  await setWindowFocus(page, false)
  await canvas.drawRect(400, 400, 60, 60)
  // The failure names the document and the write's error.
  const failure = page.locator('[data-slot="toast"][data-tone="error"]', { hasText: 'disk full' })
  await expect(failure).toBeVisible({ timeout: 10_000 })
  await expect(failure).toContainText('Plan')
  await expect
    .poll(() => shownNotifications(page))
    .toEqual([
      {
        title: expect.stringContaining('Plan'),
        body: 'disk full',
        tag: expect.stringMatching(/^save:tab-/)
      }
    ])

  // Failing again keeps one failure on screen and sends no second notification.
  await canvas.drawRect(200, 200, 40, 40)
  await expect.poll(writes, { timeout: 10_000 }).toBe(3)
  await expect(failure).toHaveCount(1)
  expect(await shownNotifications(page)).toHaveLength(1)

  await page.evaluate(() => {
    delete document.documentElement.dataset.failWrites
  })
  await failure.getByRole('button', { name: 'Retry save' }).click()
  await expect.poll(hasUnsavedChanges).toBe(false)
  await expect(failure).toHaveCount(0)
  expect(await writes()).toBe(4)

  await page.close()
  await context.close()
})
