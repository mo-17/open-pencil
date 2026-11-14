import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'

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
  await expect.poll(() => editor.page.evaluate(() => window.openPencil?.test?.writeCount?.())).toBeGreaterThan(1)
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
