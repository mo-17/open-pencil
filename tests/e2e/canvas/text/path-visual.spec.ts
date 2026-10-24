import type { FontManager } from '@open-pencil/core/text'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup('/?test&no-chrome&no-rulers')

test.beforeAll(async () => {
  await editor.page.evaluate(async () => {
    const modulePath = '/src/app/editor/fonts/index.ts'
    const { onlineFontsEnabled } = (await import(modulePath)) as {
      onlineFontsEnabled: { value: boolean }
    }
    onlineFontsEnabled.value = false
    await Promise.resolve()
  })
})

test('renders imported text on a path with its selection overlay', async () => {
  test.setTimeout(90_000)
  await editor.page.evaluate(() => {
    if (!window.openPencil) throw new Error('Editor test API is unavailable')
    return window.openPencil?.openFile?.('/tests/fixtures/circle-text.fig')
  })
  await editor.canvas.waitForRender()

  const selected = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const node = [...store.graph.getAllNodes()].find(
      (candidate) => candidate.name === 'ArnoCoenen.art'
    )
    if (!node) return false
    store.select([node.id])
    store.zoomToSelection()
    store.requestRender()
    return true
  })
  expect(selected).toBe(true)
  await editor.page.waitForFunction(
    () => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) return false
      return store.canvasRenderers.some((renderer) => {
        const backing = renderer.sceneBacking
        return (
          backing !== null &&
          renderer.sceneBackingBuild === null &&
          !renderer.sceneBackingNeedsCrispRender &&
          backing.pageId === store.state.currentPageId &&
          backing.sceneVersion === store.state.sceneVersion &&
          backing.fontGeneration === renderer.fontGeneration &&
          Math.abs(backing.zoom - store.state.zoom) < 0.0001
        )
      })
    },
    undefined,
    { timeout: 30_000 }
  )
  editor.canvas.assertNoErrors()

  const buffer = await editor.canvas.screenshotCanvasRegion()
  expect(buffer).toMatchSnapshot('text-path-rendering-and-selection.png')
})

test('selects characters along text on a path while editing it', async () => {
  test.setTimeout(90_000)
  await editor.page.evaluate(() => window.openPencil?.openFile?.('/tests/fixtures/circle-text.fig'))
  await editor.canvas.waitForRender()
  await editor.page.evaluate(async () => {
    const moduleURL = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((url) => url.includes('/packages/core/src/text/fonts.ts'))
    if (!moduleURL) throw new Error('Font manager module unavailable in development fixture')
    const { fontManager } = (await import(/* @vite-ignore */ moduleURL)) as {
      fontManager: FontManager
    }
    const response = await fetch('/tests/fixtures/fonts/galada/Galada-Regular.ttf')
    if (!response.ok) throw new Error('Licensed Galada font fixture unavailable')
    fontManager.markLoaded('Galada', 'Regular', await response.arrayBuffer())
  })
  await editor.page.getByTestId('font-status-retry').click()
  await expect(editor.page.getByTestId('font-status-banner')).toBeHidden()
  await editor.canvas.waitForRender()

  const selection = await editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const node = [...store.graph.getAllNodes()].find(
      (candidate) => candidate.name === 'ArnoCoenen.art'
    )
    if (!node) return null
    store.select([node.id])
    store.zoomToSelection()
    store.startTextEditing(node.id)
    const text = store.textEditor
    if (!text) return null
    text.selectWord(0)
    store.textSelectionChanged()
    store.requestRender()
    return text.getSelectionRange()
  })
  expect(selection).toEqual([0, 10])
  await editor.canvas.waitForRender()
  editor.canvas.assertNoErrors()

  const buffer = await editor.canvas.screenshotCanvasRegion()
  expect(buffer).toMatchSnapshot('text-path-editing-selection.png')
})
