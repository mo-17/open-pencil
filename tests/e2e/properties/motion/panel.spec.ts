import { MOTION_PRESET_IDS } from '@open-pencil/scene-graph/motion'

import { expect, test } from '#tests/e2e/fixtures'
import { propertySection } from '#tests/helpers/properties'

import { useMotionPanelSetup } from './fixtures'

const { editor, createRectangles, selectedMotion } = useMotionPanelSetup()

test('single-selection presets are keyboard accessible and expose motion controls', async () => {
  await createRectangles(1)
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  await expect(section).toBeVisible()
  await expect(section.getByRole('group', { name: 'Presets' })).toBeVisible()
  await expect
    .poll(() =>
      section
        .locator(
          '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key^="builtin:"]'
        )
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute('data-preset-key')).sort()
        )
    )
    .toEqual(MOTION_PRESET_IDS.map((id) => `builtin:${id}`).sort())

  const fadeIn = section.locator(
    '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:fade-in"]'
  )
  await fadeIn.focus()
  await expect(fadeIn).toBeFocused()
  await fadeIn.press('Space')
  await editor.canvas.waitForRender()

  await expect(fadeIn).toHaveAttribute('aria-pressed', 'true')
  await expect(section.getByTestId('motion-timeline')).toBeVisible()
  expect((await selectedMotion())[0]?.preset?.id).toBe('fade-in')
  await expect(section.getByTestId('motion-trigger')).toBeEnabled()
  await expect(section.getByRole('spinbutton', { name: 'Duration', exact: true })).toBeEnabled()
  await expect(section.getByRole('spinbutton', { name: 'Delay', exact: true })).toBeEnabled()
  await expect(section.getByRole('combobox', { name: 'Reduced motion' })).toBeEnabled()
  const preview = section.getByTestId('motion-preview')
  await expect(preview).toBeEnabled()
  await preview.click()
  const stopPreview = section.getByRole('button', { name: 'Stop preview', exact: true })
  await expect(stopPreview).toBeVisible()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().isMotionPreviewActive()
    })
  ).toBe(true)
  await expect(preview).toBeVisible({ timeout: 2_000 })
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().isMotionPreviewActive()
    })
  ).toBe(false)

  await preview.click()
  await expect(stopPreview).toBeVisible()
  await stopPreview.click()
  await expect(preview).toBeVisible()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().isMotionPreviewActive()
    })
  ).toBe(false)
  await expect(section.getByRole('button', { name: 'Clear motion' })).toBeEnabled()
})

test('Figma native adapter exposes only compatible Motion as a safe selection script', async () => {
  await createRectangles(1)
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:fade-in"]'
    )
    .click()

  const adapter = section.getByTestId('figma-motion-adapter')
  await expect(adapter).toBeVisible()
  await expect(adapter.getByTestId('figma-motion-status')).toContainText('Compatible')
  const copy = adapter.getByTestId('figma-motion-copy-script')
  await expect(copy).toBeEnabled()

  await editor.page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText(value: string) {
          Object.assign(window, { __figmaMotionScript: value })
          return Promise.resolve()
        }
      }
    })
  })
  await copy.click()
  await expect(copy).toHaveText('Copied')
  expect(
    await editor.page.evaluate(
      () => (window as typeof window & { __figmaMotionScript?: string }).__figmaMotionScript
    )
  ).toContain('"conflictPolicy": "replace-owned"')

  await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    const id = store ? [...store.state.selectedIds][0] : undefined
    const node = id ? store?.graph.getNode(id) : undefined
    const motion = node?.motion
    const track = motion?.tracks[0]
    if (!store || !node || !motion || !track) throw new Error('Expected selected Motion node')
    store.graph.updateNode(node.id, {
      motion: { ...motion, tracks: [{ ...track, trigger: 'hover' }] }
    })
    store.requestRender()
  })

  await expect(adapter.getByTestId('figma-motion-status')).toContainText('cannot be converted')
  await expect(copy).toBeDisabled()
})

test('preset cards preview without authoring and stop on pointer leave or Escape', async () => {
  await createRectangles(1)
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  const slideUp = section.locator(
    '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:slide-up"]'
  )
  const undoLabelBeforePreview = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
    return window.openPencil?.getStore?.().undo.undoLabel
  })

  await slideUp.hover()
  expect((await selectedMotion())[0]).toBeUndefined()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      return {
        active: store?.hasMotionPreview(),
        targetSpec: store?.state.motionPreview?.targets[0]?.spec,
        undoLabel: store?.undo.undoLabel
      }
    })
  ).toMatchObject({
    active: true,
    targetSpec: { preset: { id: 'slide-up' } },
    undoLabel: undoLabelBeforePreview
  })

  await slideUp.dispatchEvent('pointerleave')
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().hasMotionPreview()
    })
  ).toBe(false)
  expect((await selectedMotion())[0]).toBeUndefined()

  await slideUp.focus()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().hasMotionPreview()
    })
  ).toBe(true)
  await editor.page.keyboard.press('Escape')
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().hasMotionPreview()
    })
  ).toBe(false)
  expect((await selectedMotion())[0]).toBeUndefined()
})
