import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

import { test, expect, type Page } from '@playwright/test'
import * as v from 'valibot'

import type { ExportSetting } from '@open-pencil/scene-graph'

import { expectInViewport } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { propertyItems, propertySection } from '#tests/helpers/properties'

let page: Page
let canvas: CanvasHelper
const execFileAsync = promisify(execFile)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.goto('/?test')
  canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  await canvas.clearCanvas()
  await canvas.drawRect(200, 200, 100, 100)
})

test.afterAll(async () => {
  await page.close()
})

function exportItems() {
  return propertyItems(page, 'exportSettings')
}

function exportButton() {
  return page.getByTestId('export-button')
}

async function createRectangles(count: number, settings: ExportSetting[][] = []) {
  const ids = await page.evaluate(
    ({ count: nodeCount, settingsByNode }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      for (const node of store.graph.getChildren(store.state.currentPageId)) {
        store.graph.deleteNode(node.id)
      }
      const ids: string[] = []
      for (let i = 0; i < nodeCount; i++) {
        const node = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
          name: `Export rect ${i + 1}`,
          x: 100 + i * 140,
          y: 100,
          width: 100,
          height: 100,
          exportSettings: settingsByNode[i] ?? []
        })
        ids.push(node.id)
      }
      store.select(ids)
      store.requestRender()
      return ids
    },
    { count, settingsByNode: settings }
  )
  await canvas.waitForRender()
  return ids
}

async function selectedExportSettings() {
  return page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    return [...store.state.selectedIds].map((id) => store.graph.getNode(id)?.exportSettings ?? [])
  })
}

test('new selection starts with empty export settings', async () => {
  await createRectangles(1)

  await expect(exportItems()).toHaveCount(0)
  await expect(exportButton()).toHaveCount(0)
  await expect(page.getByTestId('export-preview-toggle')).toHaveCount(0)
  canvas.assertNoErrors()
})

test('add export row increases row count', async () => {
  const before = await exportItems().count()

  await propertySection(page, 'Export').getByRole('button', { name: 'Add export' }).click()
  await canvas.waitForRender()

  const after = await exportItems().count()
  expect(after).toBe(before + 1)
  await expect(exportButton()).toContainText('Export rect 1')
  canvas.assertNoErrors()
})

test('remove export row decreases row count', async () => {
  await propertySection(page, 'Export').getByRole('button', { name: 'Add export' }).click()
  await canvas.waitForRender()

  const before = await exportItems().count()
  await exportItems().first().hover()
  await exportItems().first().getByRole('button', { name: 'Remove export' }).click()
  await canvas.waitForRender()

  const after = await exportItems().count()
  expect(after).toBe(before - 1)
  canvas.assertNoErrors()
})

test('format selector changes to JPG', async () => {
  const formatTrigger = exportItems().first().getByRole('combobox', { name: 'Export format' })
  await expect(formatTrigger).toHaveAttribute('aria-label', 'Export format')
  await formatTrigger.click()

  for (const label of ['PNG', 'JPG', 'WEBP', 'SVG', 'PDF', 'PPTX', 'draw.io']) {
    await expect(page.locator('[role="option"]').filter({ hasText: label })).toBeVisible()
  }

  const jpgOption = page.locator('[role="option"]').filter({ hasText: 'JPG' })
  await expectInViewport(page, jpgOption)
  await jpgOption.click()
  await canvas.waitForRender()

  await expect(formatTrigger).toHaveText('JPG')
  canvas.assertNoErrors()
})

test('format selector does not offer FIG as an export format', async () => {
  const formatTrigger = exportItems().first().getByRole('combobox', { name: 'Export format' })
  await formatTrigger.click()

  await expect(page.locator('[role="option"]').filter({ hasText: '.fig' })).toHaveCount(0)
  await page.locator('[role="option"]').filter({ hasText: 'JPG' }).click()
  canvas.assertNoErrors()
})

test('SVG format hides scale selector', async () => {
  const formatTrigger = exportItems().first().getByRole('combobox', { name: 'Export format' })
  await formatTrigger.click()

  await page.locator('[role="option"]').filter({ hasText: 'SVG' }).click()
  await canvas.waitForRender()

  const selects = exportItems().first().getByRole('combobox', { name: 'Export format' })
  await expect(selects).toHaveCount(1)
  canvas.assertNoErrors()
})

test('format selector works with multiple export rows', async () => {
  await createRectangles(1, [
    [
      { scale: 1, format: 'png' },
      { scale: 1, format: 'svg' }
    ]
  ])

  const firstRowFormat = exportItems().nth(0).getByRole('combobox', { name: 'Export format' })
  await firstRowFormat.click()
  await page.locator('[role="option"]').filter({ hasText: 'JPG' }).click()
  await canvas.waitForRender()

  const secondRowFormat = exportItems().nth(1).getByRole('combobox', { name: 'Export format' })
  await secondRowFormat.click()
  await page.locator('[role="option"]').filter({ hasText: 'PDF' }).click()
  await canvas.waitForRender()

  expect(await selectedExportSettings()).toEqual([
    [
      { scale: 1, format: 'jpg' },
      { scale: 1, format: 'pdf' }
    ]
  ])
  canvas.assertNoErrors()
})

// The app prefers the File System Access save dialog when available, which never
// resolves in a headless browser. Unset it so the export falls back to the
// anchor-download path, which Playwright can capture as a `download` event.
async function forceBlobDownload() {
  await page.evaluate(() => {
    window.showSaveFilePicker = undefined
  })
}

// `createRectangles` makes fill-less rectangles, which have no visual bounds and
// export to nothing. Use createShape so the rectangle has a real fill and is
// actually exportable, then attach the export settings under test.
async function createExportableRect(settings: ExportSetting[]) {
  await page.evaluate((nodeSettings) => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    for (const node of store.graph.getChildren(store.state.currentPageId)) {
      store.graph.deleteNode(node.id)
    }
    const id = store.createShape('RECTANGLE', 100, 100, 100, 100)
    store.graph.updateNode(id, { name: 'Export rect 1', exportSettings: nodeSettings })
    store.select([id])
    store.requestRender()
  }, settings)
  await canvas.waitForRender()
}

async function createAnimatedExportableRect() {
  await page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    for (const node of store.graph.getChildren(store.state.currentPageId)) {
      store.graph.deleteNode(node.id)
    }
    const id = store.createShape('RECTANGLE', 100, 100, 80, 60)
    store.graph.updateNode(id, {
      name: 'Animated export',
      motion: {
        version: 1,
        tracks: [
          {
            id: 'move',
            trigger: 'mount',
            keyframes: [
              { offset: 0, x: 0 },
              { offset: 1, x: 20 }
            ],
            timing: { durationMs: 100, easing: 'linear' }
          }
        ]
      }
    })
    store.select([id])
    store.requestRender()
  })
  await canvas.waitForRender()
  await page.getByTestId('motion-export').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('motion-export-capability')).not.toContainText('Detecting')
}

async function createAnimatedSceneExport() {
  await page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const pageId = store.state.currentPageId
    for (const node of store.graph.getChildren(pageId)) store.graph.deleteNode(node.id)
    const owner = store.graph.createNode('FRAME', pageId, {
      name: 'Scene export',
      x: 100,
      y: 100,
      width: 120,
      height: 80,
      fills: [
        {
          type: 'SOLID',
          color: { r: 0.95, g: 0.95, b: 0.95, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })
    const target = store.graph.createNode('RECTANGLE', owner.id, {
      name: 'Scene target',
      x: 10,
      y: 10,
      width: 40,
      height: 40,
      fills: [
        {
          type: 'SOLID',
          color: { r: 0.2, g: 0.5, b: 0.9, a: 1 },
          opacity: 1,
          visible: true
        }
      ],
      motion: {
        version: 1,
        tracks: [
          {
            id: 'move',
            trigger: 'mount',
            keyframes: [
              { offset: 0, x: 0 },
              { offset: 1, x: 30 }
            ],
            timing: { durationMs: 100, easing: 'linear' }
          }
        ]
      }
    })
    store.graph.updateNode(owner.id, {
      motionScene: {
        version: 1,
        id: 'scene',
        sequences: [
          {
            id: 'manual-sequence',
            trigger: 'manual',
            cues: [
              {
                id: 'move-cue',
                targetNodeId: target.id,
                trackId: 'move',
                startMs: 0
              }
            ]
          }
        ]
      }
    })
    store.select([owner.id])
    store.requestRender()
  })
  await canvas.waitForRender()
  await page.getByTestId('motion-export').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('motion-export-capability')).not.toContainText('Detecting')
}

test('multiple export formats download as a single zip', async () => {
  await createExportableRect([
    { scale: 1, format: 'png' },
    { scale: 1, format: 'svg' }
  ])
  await forceBlobDownload()

  const [download] = await Promise.all([page.waitForEvent('download'), exportButton().click()])
  expect(download.suggestedFilename()).toBe('Export rect 1.zip')
  canvas.assertNoErrors()
})

test('a single export format downloads the file directly', async () => {
  await createExportableRect([{ scale: 1, format: 'png' }])
  await forceBlobDownload()

  const [download] = await Promise.all([page.waitForEvent('download'), exportButton().click()])
  expect(download.suggestedFilename()).toBe('Export rect 1@1x.png')
  canvas.assertNoErrors()
})

test('Motion export panel downloads a real built-in GIF', async () => {
  await createAnimatedExportableRect()
  await forceBlobDownload()

  await expect(page.getByTestId('motion-export-start')).toBeEnabled()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('motion-export-start').click()
  ])
  expect(download.suggestedFilename()).toBe('Animated export-motion.gif')
  const path = await download.path()
  expect(path).not.toBeNull()
  expect((await readFile(path as string)).subarray(0, 6).toString('ascii')).toBe('GIF89a')
})

test('Motion export panel exports a selected scene sequence', async () => {
  await createAnimatedSceneExport()
  await forceBlobDownload()

  await expect(page.getByTestId('motion-export-scene-sequence')).toContainText('manual-sequence')
  await expect(page.getByTestId('motion-export-start')).toBeEnabled()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('motion-export-start').click()
  ])
  expect(download.suggestedFilename()).toBe('Scene export-manual-sequence-motion.gif')
  const path = await download.path()
  expect(path).not.toBeNull()
  expect((await readFile(path as string)).subarray(0, 6).toString('ascii')).toBe('GIF89a')
})

test('Motion export panel exposes only a real WebM capability and declares opaque alpha', async () => {
  await createAnimatedExportableRect()
  await forceBlobDownload()

  const format = page.getByTestId('motion-export-format')
  await format.click()
  await page.locator('[role="option"]').filter({ hasText: 'WebM' }).click()
  const capability = page.getByTestId('motion-export-capability')
  const button = page.getByTestId('motion-export-start')
  if (/unavailable|no WebM encoder/i.test((await capability.textContent()) ?? '')) {
    await expect(button).toBeDisabled()
    return
  }
  await expect(capability).toContainText('opaque')
  await page.getByTestId('motion-export-fps').fill('20')

  const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
  expect(download.suggestedFilename()).toBe('Animated export-motion.webm')
  const path = await download.path()
  expect(path).not.toBeNull()
  expect([...new Uint8Array(await readFile(path as string)).subarray(0, 4)]).toEqual([
    0x1a, 0x45, 0xdf, 0xa3
  ])
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-count_frames',
    '-show_entries',
    'stream=codec_name,width,height,nb_read_frames:format=duration',
    '-of',
    'json',
    path as string
  ])
  const inspected = v.parse(
    v.pipe(
      v.string(),
      v.parseJson(),
      v.object({
        streams: v.array(
          v.object({
            codec_name: v.optional(v.string()),
            width: v.optional(v.number()),
            height: v.optional(v.number()),
            nb_read_frames: v.optional(v.string())
          })
        ),
        format: v.object({ duration: v.optional(v.string()) })
      })
    ),
    stdout
  )

  expect(inspected.streams[0]).toMatchObject({
    codec_name: 'vp8',
    width: 90,
    height: 60,
    nb_read_frames: '2'
  })
  expect(Number(inspected.format.duration)).toBeCloseTo(0.1, 3)
})

test('Motion export panel cancels before publishing a partial download', async () => {
  await createAnimatedExportableRect()
  await forceBlobDownload()

  const format = page.getByTestId('motion-export-format')
  await format.click()
  await page.getByRole('option', { name: 'GIF', exact: true }).click()
  await page.getByTestId('motion-export-fps').fill('100')
  await page.getByTestId('motion-export-loops').fill('100')

  let downloaded = false
  const onDownload = () => {
    downloaded = true
  }
  page.on('download', onDownload)
  try {
    await page.getByTestId('motion-export-start').click()
    await expect(page.getByTestId('motion-export-cancel')).toBeVisible()
    await page.getByTestId('motion-export-cancel').click()
    await expect(page.getByTestId('motion-export-start')).toBeEnabled()
    await expect(page.getByTestId('motion-export-saved')).toHaveCount(0)
    await page.waitForTimeout(250)
    expect(downloaded).toBe(false)
  } finally {
    page.off('download', onDownload)
  }
})

test('a PPTX export setting downloads a PowerPoint file', async () => {
  await createExportableRect([{ scale: 1, format: 'pptx' }])
  await forceBlobDownload()

  await expect(exportItems().first().getByRole('textbox', { name: 'Export scale' })).toHaveCount(0)
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton().click()])
  expect(download.suggestedFilename()).toBe('Export rect 1.pptx')
  canvas.assertNoErrors()
})

test('a PDF export setting downloads a PDF the canvas renderer drew', async () => {
  await createExportableRect([{ scale: 1, format: 'pdf' }])
  await forceBlobDownload()

  const [download] = await Promise.all([page.waitForEvent('download'), exportButton().click()])
  expect(download.suggestedFilename()).toBe('Export rect 1.pdf')
  const pdf = new TextDecoder('latin1').decode(await readFile(await download.path()))
  expect(pdf.startsWith('%PDF-')).toBe(true)
  expect(pdf).toContain('/Creator (OpenPencil)')
  canvas.assertNoErrors()
})

test('a draw.io export setting downloads a draw.io file', async () => {
  await createExportableRect([{ scale: 1, format: 'drawio' }])
  await forceBlobDownload()

  await expect(exportItems().first().getByRole('textbox', { name: 'Export scale' })).toHaveCount(0)
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton().click()])
  expect(download.suggestedFilename()).toBe('Export rect 1.drawio')
  canvas.assertNoErrors()
})

test('preview toggle shows image with blob src', async () => {
  await createExportableRect([{ scale: 1, format: 'png' }])

  const formatTrigger = exportItems().first().getByRole('combobox', { name: 'Export format' })
  await formatTrigger.click()
  await page.locator('[role="option"]').filter({ hasText: 'PNG' }).click()
  await canvas.waitForRender()

  await page.getByTestId('export-preview-toggle').click()

  const img = propertySection(page, 'Export').locator('img')
  await expect(img).toBeVisible({ timeout: 10000 })

  const src = await img.getAttribute('src')
  expect(src).toMatch(/^blob:/)
  canvas.assertNoErrors()
})

test('multi-select add and edit applies to all selected layers', async () => {
  await createRectangles(2)

  await propertySection(page, 'Export').getByRole('button', { name: 'Add export' }).click()
  await canvas.waitForRender()

  await expect(exportButton()).toContainText('Export 2 layers')
  expect(await selectedExportSettings()).toEqual([
    [{ scale: 1, format: 'png' }],
    [{ scale: 1, format: 'png' }]
  ])

  const scaleInput = exportItems().first().getByRole('textbox', { name: 'Export scale' })
  await scaleInput.fill('2.5x')
  await scaleInput.press('Enter')
  await canvas.waitForRender()

  expect(await selectedExportSettings()).toEqual([
    [{ scale: 2.5, format: 'png' }],
    [{ scale: 2.5, format: 'png' }]
  ])
  canvas.assertNoErrors()
})

test('mixed export settings are indicated', async () => {
  await createRectangles(2, [[{ scale: 1, format: 'png' }], [{ scale: 2, format: 'jpg' }]])

  await expect(propertySection(page, 'Export')).toContainText('Mixed')
  canvas.assertNoErrors()
})

test('undo reverts export setting edits', async () => {
  await createRectangles(2)

  await propertySection(page, 'Export').getByRole('button', { name: 'Add export' }).click()
  await canvas.waitForRender()
  expect(await selectedExportSettings()).toEqual([
    [{ scale: 1, format: 'png' }],
    [{ scale: 1, format: 'png' }]
  ])

  await canvas.undo()

  expect(await selectedExportSettings()).toEqual([[], []])
  await expect(exportItems()).toHaveCount(0)
  canvas.assertNoErrors()
})
