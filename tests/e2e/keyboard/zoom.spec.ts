import * as v from 'valibot'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

const observedShortcutSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({ defaultPrevented: v.boolean(), shiftKey: v.boolean() })
)

function getZoom() {
  return editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    return store.state.zoom
  })
}

test.describe('zoom shortcuts', () => {
  test('⌘=, ⌘+ and ⌘- zoom the canvas and prevent browser defaults', async () => {
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      store.zoomTo100()
    })

    const pressShortcut = async (shortcut: string, code: 'Equal' | 'Minus') => {
      await editor.page.evaluate((expectedCode) => {
        delete document.documentElement.dataset.observedShortcut
        const handleKeydown = (event: KeyboardEvent) => {
          if (event.code !== expectedCode) return
          window.removeEventListener('keydown', handleKeydown)
          document.documentElement.dataset.observedShortcut = JSON.stringify({
            defaultPrevented: event.defaultPrevented,
            shiftKey: event.shiftKey
          })
        }
        window.addEventListener('keydown', handleKeydown)
      }, code)

      await editor.page.keyboard.press(shortcut)
      await editor.canvas.waitForRender()
      const observed = await editor.page.evaluate(() => {
        const observed = document.documentElement.dataset.observedShortcut
        if (!observed) throw new Error('Expected shortcut keydown event')
        return observed
      })
      const event = v.parse(observedShortcutSchema, observed)
      return { event, zoom: await getZoom() }
    }

    const zoomedIn = await pressShortcut('ControlOrMeta+Equal', 'Equal')
    const zoomedInWithShift = await pressShortcut('ControlOrMeta+Shift+Equal', 'Equal')
    const zoomedOut = await pressShortcut('ControlOrMeta+Minus', 'Minus')

    expect(zoomedIn.event).toEqual({ defaultPrevented: true, shiftKey: false })
    expect(zoomedInWithShift.event).toEqual({ defaultPrevented: true, shiftKey: true })
    expect(zoomedOut.event).toEqual({ defaultPrevented: true, shiftKey: false })
    expect(zoomedIn.zoom).toBeGreaterThan(1)
    expect(zoomedInWithShift.zoom).toBeGreaterThan(zoomedIn.zoom)
    expect(zoomedOut.zoom).toBeLessThan(zoomedInWithShift.zoom)
  })

  test('Figma plus and minus shortcuts zoom around the active canvas center', async () => {
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      store.zoomTo100()
      store.splitPane(store.activePaneId.value, 'horizontal')
    })
    await expect(editor.page.locator('[data-active-pane]')).toHaveCount(2)
    const splitHandle = editor.page.locator('[data-split-id]').first()
    const splitHandleBounds = await splitHandle.boundingBox()
    if (!splitHandleBounds) throw new Error('Expected canvas split handle')
    await editor.page.mouse.move(
      splitHandleBounds.x,
      splitHandleBounds.y + splitHandleBounds.height / 2
    )
    await editor.page.mouse.down()
    await editor.page.mouse.move(
      splitHandleBounds.x + 100,
      splitHandleBounds.y + splitHandleBounds.height / 2
    )
    await editor.page.mouse.up()
    const activeCanvas = editor.page.locator('[data-active-pane="true"]')
    const inactiveCanvas = editor.page.locator('[data-active-pane="false"]')
    const activeBounds = await activeCanvas.boundingBox()
    const inactiveBounds = await inactiveCanvas.boundingBox()
    if (!activeBounds || !inactiveBounds) throw new Error('Expected canvas pane bounds')
    expect(activeBounds.width).toBeLessThan(inactiveBounds.width)

    const readCenter = () =>
      editor.page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        if (!store) throw new Error('OpenPencil store not initialized')
        const center = store.viewportCanvasCenter()
        return { center, canvasPoint: store.screenToCanvas(center.x, center.y) }
      })
    // The pane reports its new size to the store once its resize observer runs, in whole CSS
    // pixels, as the canvas is sized.
    await expect
      .poll(async () => {
        const { center } = await readCenter()
        return Math.max(
          Math.abs(center.x - activeBounds.width / 2),
          Math.abs(center.y - activeBounds.height / 2)
        )
      })
      .toBeLessThan(1)
    const centerBefore = await readCenter()

    await editor.page.keyboard.press('Shift+Equal')
    await editor.canvas.waitForRender()
    const zoomedIn = await getZoom()
    const centerAfter = await readCenter()

    await editor.page.keyboard.press('Minus')
    await editor.canvas.waitForRender()

    const inactivePaneId = await inactiveCanvas.getAttribute('data-pane-id')
    if (!inactivePaneId) throw new Error('Expected inactive canvas pane')
    await editor.page.evaluate((paneId) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      store.closePane(paneId)
    }, inactivePaneId)
    await expect(editor.page.locator('[data-active-pane]')).toHaveCount(1)

    expect(centerAfter.center).toEqual(centerBefore.center)
    expect(centerAfter.canvasPoint.x).toBeCloseTo(centerBefore.canvasPoint.x)
    expect(centerAfter.canvasPoint.y).toBeCloseTo(centerBefore.canvasPoint.y)
    expect(zoomedIn).toBeGreaterThan(1)
    expect(await getZoom()).toBeLessThan(zoomedIn)
  })

  test('⌘0 zooms to 100%', async () => {
    await editor.canvas.clearCanvas()
    await editor.canvas.drawRect(100, 100, 60, 60)

    // Set zoom to something other than 100%
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      store.state.zoom = 2
    })
    await editor.canvas.waitForRender()

    await editor.page.keyboard.press('Meta+0')
    await editor.canvas.waitForRender()

    const zoomAfter = await getZoom()
    expect(zoomAfter).toBe(1)
  })

  /** Each page layer's box on screen, and whether it lies wholly inside the canvas. */
  async function screenBoxes() {
    return editor.page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      const { x: halfWidth, y: halfHeight } = store.viewportCanvasCenter()
      const { zoom, panX, panY } = store.state
      return store.graph.getChildren(store.state.currentPageId).map((node) => {
        const box = store.graph.getAbsoluteBounds(node.id)
        const [left, top] = [box.x * zoom + panX, box.y * zoom + panY]
        const [right, bottom] = [left + box.width * zoom, top + box.height * zoom]
        const shown = left >= 0 && top >= 0 && right <= halfWidth * 2 && bottom <= halfHeight * 2
        return { left, top, right, bottom, shown, side: Math.min(halfWidth, halfHeight) * 2 }
      })
    })
  }

  for (const [label, keys, selection] of [
    ['⌘1 zooms to fit', 'Meta+1', false],
    ['⌘2 zooms to selection', 'Meta+2', true],
    ['⇧1 zooms to fit (same as ⌘1)', 'Shift+1', false],
    ['⇧2 zooms to selection (same as ⌘2)', 'Shift+2', true]
  ] as const) {
    test(label, async () => {
      await editor.canvas.clearCanvas()
      // Two 60 × 60 rectangles 200 px apart, drawn in screen pixels at 100%.
      await editor.page.evaluate(() => window.openPencil?.getStore?.()?.zoomTo100())
      await editor.canvas.drawRect(100, 100, 60, 60)
      await editor.canvas.drawRect(300, 250, 60, 60)
      await editor.page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        if (!store) throw new Error('OpenPencil store not initialized')
        const [first] = store.graph.getChildren(store.state.currentPageId)
        if (!first) throw new Error('Expected a layer on the page')
        store.select([first.id])
        store.state.zoom = 0.25
      })

      await editor.page.keyboard.press(keys)
      await editor.canvas.waitForRender()

      const [first, second] = await screenBoxes()
      if (!first || !second) throw new Error('Expected two layers on the page')
      expect(first.shown).toBe(true)
      // Zoom to selection fills the canvas with the selected one alone; fit spreads both across it.
      expect(second.shown).toBe(!selection)
      const span = selection
        ? first.bottom - first.top
        : Math.max(second.right - first.left, second.bottom - first.top)
      expect(span).toBeGreaterThan(first.side * (selection ? 0.5 : 0.75))
      expect(await getZoom()).toBeGreaterThan(1) // Both span 260 px at 100%, as Figma zooms past it.
    })
  }
})
