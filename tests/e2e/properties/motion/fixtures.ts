import type { Locator } from '@playwright/test'

import type { MotionSpec, MotionTrack } from '@open-pencil/scene-graph/motion'

import { test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { readSelectedMotion } from '#tests/helpers/motion'
import { propertySection } from '#tests/helpers/properties'

export function useMotionPanelSetup() {
  const editor = useEditorSetupWithClear()

  async function createRectangles(count: number) {
    return editor.page.evaluate((total) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      const ids = Array.from({ length: total }, (_, index) =>
        store.createShape('RECTANGLE', 120 + index * 140, 120, 100, 80)
      )
      store.select(ids)
      store.state.sceneVersion++
      return ids
    }, count)
  }

  const selectedMotion = () => readSelectedMotion(editor.page)

  async function openMotionTimeline(): Promise<Locator> {
    await createRectangles(1)
    await editor.canvas.waitForRender()
    const section = propertySection(editor.page, 'Motion')
    await section.scrollIntoViewIfNeeded()
    await section
      .locator(
        '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:slide-up"]'
      )
      .click()
    const timeline = section.getByTestId('motion-timeline')
    await timeline.scrollIntoViewIfNeeded()
    return timeline
  }

  async function selectedMotionSpec(): Promise<MotionSpec> {
    const motion = (await selectedMotion())[0]
    if (!motion) throw new Error('Expected selected node motion')
    return motion
  }

  async function selectedMotionTrack(index = 0): Promise<MotionTrack> {
    const track = (await selectedMotionSpec()).tracks.at(index)
    if (!track) throw new Error(`Expected selected motion track ${index}`)
    return track
  }

  async function reloadMotionFixture() {
    await editor.page.evaluate(async () => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor test API is unavailable')
      await store.discardRecovery()
    })
    await editor.page.reload()
    await editor.canvas.waitForInit()
  }

  test.beforeEach(async () => {
    await editor.page.evaluate(() => {
      const storageName = 'localStorage'
      window[storageName].removeItem('open-pencil:inspector-section:motion')
      window[storageName].removeItem('open-pencil:motion-preset-library:v1')
    })
    await reloadMotionFixture()
  })

  return {
    editor,
    createRectangles,
    openMotionTimeline,
    selectedMotion,
    selectedMotionSpec,
    selectedMotionTrack,
    reloadMotionFixture
  }
}
