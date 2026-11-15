import type { Locator } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { readSelectedPositions } from '#tests/helpers/motion'
import { chooseAppSelect, propertySection } from '#tests/helpers/properties'

import { useMotionPanelSetup } from '../fixtures'

const {
  editor,
  createRectangles,
  openMotionTimeline,
  selectedMotion,
  selectedMotionSpec,
  selectedMotionTrack
} = useMotionPanelSetup()

async function dragAndDuplicateTimelineKeyframe(timeline: Locator): Promise<void> {
  await timeline.getByTestId('motion-playhead').fill('200')
  await timeline.getByTestId('motion-add-keyframe').click()
  const marker = timeline.locator(
    '[data-slot="motion-keyframe"][data-track-id="slide-up"][data-keyframe-index="1"][data-occurrence-index="0"]'
  )
  const rail = marker.locator('..')
  await marker.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'nearest' }))
  const railBox = await rail.boundingBox()
  const markerBox = await marker.boundingBox()
  if (!railBox || !markerBox) throw new Error('Expected timeline marker geometry')
  await editor.page.mouse.move(
    markerBox.x + markerBox.width / 2,
    markerBox.y + markerBox.height / 2
  )
  await editor.page.mouse.down()
  await editor.page.mouse.move(railBox.x + railBox.width * 0.55, railBox.y + railBox.height / 2, {
    steps: 4
  })
  await editor.page.mouse.up()

  expect((await selectedMotionTrack()).keyframes[1]?.offset).toBeCloseTo(0.55, 1)
  await editor.canvas.undo()
  expect((await selectedMotionTrack()).keyframes[1]?.offset).toBe(0.4)

  await timeline
    .locator(
      '[data-slot="motion-keyframe"][data-track-id="slide-up"][data-keyframe-index="1"][data-occurrence-index="0"]'
    )
    .click()
  await timeline.getByTestId('motion-duplicate-keyframe').click()
  expect((await selectedMotionTrack()).keyframes.map((keyframe) => keyframe.offset)).toEqual([
    0, 0.4, 0.7, 1
  ])
}

async function editTimelineCubicEasing(timeline: Locator): Promise<void> {
  await chooseAppSelect(editor.page, timeline.getByTestId('motion-keyframe-easing'), 'Cubic Bézier')
  await expect(
    timeline.locator('[data-slot="motion-easing-curve"][data-property="motion-keyframe-easing"]')
  ).toBeVisible()
  expect((await selectedMotionTrack()).keyframes[2]?.easing).toMatchObject({ type: 'cubicBezier' })

  const curve = timeline.locator(
    '[data-slot="motion-easing-curve"][data-property="motion-keyframe-easing"]'
  )
  const control = curve.locator('[data-slot="cubic-bezier-control"][data-control-point="1"]')
  const curveBox = await curve.boundingBox()
  const controlBox = await control.boundingBox()
  if (!curveBox || !controlBox) throw new Error('Expected cubic Bézier editor geometry')
  await editor.page.mouse.move(
    controlBox.x + controlBox.width / 2,
    controlBox.y + controlBox.height / 2
  )
  await editor.page.mouse.down()
  await editor.page.mouse.move(
    curveBox.x + curveBox.width * 0.45,
    curveBox.y + curveBox.height * 0.4,
    { steps: 3 }
  )
  await editor.page.mouse.up()
  const draggedEasing = (await selectedMotionTrack()).keyframes[2]?.easing
  const draggedX1 =
    typeof draggedEasing === 'object' && draggedEasing.type === 'cubicBezier'
      ? draggedEasing.x1
      : undefined
  expect(draggedX1).toBeGreaterThan(0.25)
  expect(draggedX1).toBeLessThanOrEqual(1)
  if (draggedX1 === undefined) throw new Error('Expected dragged cubic Bézier control')
  await expect(control).toBeFocused()
  const selectedPositions = await readSelectedPositions(editor.page)
  await control.press('ArrowRight')
  expect(await readSelectedPositions(editor.page)).toEqual(selectedPositions)
  const keyboardEasing = (await selectedMotionTrack()).keyframes[2]?.easing
  if (typeof keyboardEasing !== 'object' || keyboardEasing.type !== 'cubicBezier') {
    throw new Error('Expected keyboard-updated cubic Bézier easing')
  }
  expect(keyboardEasing.x1).toBeCloseTo(Math.min(1, draggedX1 + 0.01), 3)

  const preciseX1 = timeline.locator('[data-property="motion-keyframe-easing-x1"]')
  await preciseX1.click()
  await preciseX1.locator('input[data-slot="input"]').fill('0.42')
  await preciseX1.locator('input[data-slot="input"]').press('Enter')
  const preciseEasing = (await selectedMotionTrack()).keyframes[2]?.easing
  expect(
    typeof preciseEasing === 'object' && preciseEasing.type === 'cubicBezier'
      ? preciseEasing.x1
      : undefined
  ).toBe(0.42)
}

async function organizeTimelineTracks(timeline: Locator): Promise<void> {
  const name = timeline.getByTestId('motion-track-name')
  await name.fill('intro')
  await name.press('Enter')
  expect((await selectedMotionTrack()).id).toBe('intro')

  await timeline.getByTestId('motion-duplicate-track').click()
  expect((await selectedMotionSpec()).tracks.map((track) => track.id)).toEqual(['intro', 'track-1'])
  await timeline.getByTestId('motion-move-track-up').click()
  expect((await selectedMotionSpec()).tracks.map((track) => track.id)).toEqual(['track-1', 'intro'])
}

async function editTimelineV2Easings(timeline: Locator): Promise<void> {
  await expect(timeline.getByTestId('motion-v2-channels')).toHaveCount(0)
  await timeline.getByTestId('motion-v2-upgrade-button').click()
  expect((await selectedMotionSpec()).version).toBe(2)
  await expect(timeline.getByTestId('motion-v2-channels')).toBeVisible()

  await chooseAppSelect(editor.page, timeline.getByTestId('motion-track-easing'), 'Hold')
  expect((await selectedMotionTrack()).timing.easing).toEqual({ type: 'hold' })
  await expect(
    timeline.locator('[data-slot="motion-easing-curve"][data-property="motion-easing"]')
  ).toHaveCount(0)

  await chooseAppSelect(editor.page, timeline.getByTestId('motion-track-easing'), 'Steps')
  await expect(timeline.getByTestId('motion-easing-steps')).toBeVisible()
  const stepCount = timeline.locator('[data-property="motion-easing-steps-count"]')
  await stepCount.click()
  await stepCount.locator('input[data-slot="input"]').fill('7')
  await stepCount.locator('input[data-slot="input"]').press('Enter')
  await chooseAppSelect(editor.page, timeline.getByTestId('motion-easing-steps-position'), 'Start')
  expect((await selectedMotionTrack()).timing.easing).toEqual({
    type: 'steps',
    steps: 7,
    position: 'start'
  })

  await chooseAppSelect(editor.page, timeline.getByTestId('motion-track-easing'), 'Spring')
  await expect(timeline.getByTestId('motion-easing-spring')).toBeVisible()
  const springMass = timeline.locator('[data-property="motion-easing-spring-mass"]')
  await springMass.click()
  await springMass.locator('input[data-slot="input"]').fill('2.5')
  await springMass.locator('input[data-slot="input"]').press('Enter')
  expect((await selectedMotionTrack()).timing.easing).toMatchObject({ type: 'spring', mass: 2.5 })

  await chooseAppSelect(editor.page, timeline.getByTestId('motion-track-easing'), 'Inertia')
  await expect(timeline.getByTestId('motion-easing-inertia')).toBeVisible()
  const deceleration = timeline.locator('[data-property="motion-easing-inertia-deceleration"]')
  await deceleration.click()
  await deceleration.locator('input[data-slot="input"]').fill('0.2')
  await deceleration.locator('input[data-slot="input"]').press('Enter')
  expect((await selectedMotionTrack()).timing.easing).toEqual({
    type: 'inertia',
    velocity: 0,
    deceleration: 0.2
  })
}

test('single-selection timeline scrubs, authors keyframes, and manages multiple tracks', async () => {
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
  await expect(timeline.getByTestId('motion-track-list').locator('> div')).toHaveCount(1)
  await expect(timeline.getByRole('combobox', { name: 'Fill' })).toContainText('Both')

  await timeline.getByTestId('motion-preview-track').click()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const preview = window.openPencil?.getStore?.().state.motionPreview
      return {
        playing: preview?.playing,
        trackIds: preview?.targets[0]?.spec.tracks.map((track) => track.id)
      }
    })
  ).toEqual({ playing: true, trackIds: ['slide-up'] })
  await timeline.getByTestId('motion-stop-track-preview').click()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().state.motionPreview
    })
  ).toBeNull()

  const playhead = timeline.getByTestId('motion-playhead')
  await playhead.fill('200')
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const preview = window.openPencil?.getStore?.().state.motionPreview
      return preview
        ? {
            playing: preview.playing,
            elapsedMs: preview.elapsedMs,
            startedAtMs: preview.startedAtMs
          }
        : null
    })
  ).toEqual({ playing: false, elapsedMs: 200, startedAtMs: null })
  await expect(section.getByTestId('motion-stop-preview')).toBeVisible()
  await section.getByTestId('motion-stop-preview').click()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().state.motionPreview
    })
  ).toBeNull()

  await timeline.getByTestId('motion-add-keyframe').click()
  let motion = (await selectedMotion())[0]
  expect(motion?.preset).toBeUndefined()
  expect(motion?.tracks[0]?.keyframes.map((keyframe) => keyframe.offset)).toEqual([0, 0.4, 1])

  await timeline.getByTestId('motion-add-track').click()
  motion = (await selectedMotion())[0]
  expect(motion?.tracks).toHaveLength(2)
  await expect(timeline.getByTestId('motion-track-list').locator('> div')).toHaveCount(2)

  await timeline.getByRole('checkbox', { name: 'X', exact: true }).click()
  motion = (await selectedMotion())[0]
  expect(motion?.tracks[1]?.keyframes[0]?.x).toBe(0)

  await timeline.getByTestId('motion-remove-track').click()
  expect((await selectedMotion())[0]?.tracks).toHaveLength(1)
  await editor.canvas.undo()
  expect((await selectedMotion())[0]?.tracks).toHaveLength(2)
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().state.motionPreview
    })
  ).toBeNull()
  await editor.canvas.redo()
  expect((await selectedMotion())[0]?.tracks).toHaveLength(1)
})

test('timeline drags and duplicates keyframes, edits easing curves, and organizes tracks', async () => {
  const timeline = await openMotionTimeline()
  await dragAndDuplicateTimelineKeyframe(timeline)
  await editTimelineCubicEasing(timeline)
  await organizeTimelineTracks(timeline)
  await editTimelineV2Easings(timeline)
})

test('timeline explicitly upgrades and edits MotionSpec v3 track composition', async () => {
  const timeline = await openMotionTimeline()
  await expect(timeline.getByTestId('motion-composition-upgrade')).toBeVisible()
  expect((await selectedMotionSpec()).version).toBe(1)

  await timeline.getByTestId('motion-composition-upgrade').getByRole('button').click()
  expect((await selectedMotionSpec()).version).toBe(3)
  await expect(timeline.getByTestId('motion-composition')).toBeVisible()

  await chooseAppSelect(editor.page, timeline.getByTestId('motion-composition-mode'), 'Add')
  const weight = timeline.locator('[data-property="motion-composition-weight"]')
  await weight.click()
  await weight.locator('input[data-slot="input"]').fill('0.4')
  await weight.locator('input[data-slot="input"]').press('Enter')
  const priority = timeline.locator('[data-property="motion-composition-priority"]')
  await priority.click()
  await priority.locator('input[data-slot="input"]').fill('12')
  await priority.locator('input[data-slot="input"]').press('Enter')

  expect((await selectedMotionTrack()).composition).toEqual({
    mode: 'add',
    weight: 0.4,
    priority: 12
  })
  await editor.canvas.undo()
  expect((await selectedMotionTrack()).composition?.priority).toBeUndefined()
  await editor.canvas.redo()
  expect((await selectedMotionTrack()).composition?.priority).toBe(12)
})

test('timeline authors structured MotionSpec v3 channels from the normal inspector', async () => {
  const timeline = await openMotionTimeline()
  await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    if (!id) throw new Error('Expected selected rectangle')
    store.graph.updateNode(id, {
      fills: [
        {
          type: 'SOLID',
          color: { r: 0.25, g: 0.5, b: 0.75, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })
    store.state.sceneVersion++
  })

  await timeline.getByTestId('motion-v2-upgrade-button').click()
  const structured = timeline.getByTestId('motion-structured-channels-root')
  await structured.scrollIntoViewIfNeeded()
  await expect(structured.getByTestId('motion-v3-upgrade')).toBeVisible()
  await structured.getByTestId('motion-v3-upgrade-button').click()
  expect((await selectedMotionSpec()).version).toBe(3)

  await editor.canvas.undo()
  expect((await selectedMotionSpec()).version).toBe(2)
  await editor.canvas.redo()
  expect((await selectedMotionSpec()).version).toBe(3)

  const paintToggle = structured.locator(
    '[data-slot="motion-channel-toggle"][data-channel="paints"]'
  )
  await paintToggle.check()
  expect(
    (await selectedMotionTrack()).keyframes.every(
      (keyframe) => keyframe.paints?.[0]?.kind === 'fill' && keyframe.paints[0].index === 0
    )
  ).toBe(true)

  const textReveal = structured.locator(
    '[data-slot="motion-structured-channel"][data-channel="textReveal"]'
  )
  await expect(textReveal).toHaveAttribute('data-capability-reason', /.+/)
  await expect(
    textReveal.locator('[data-slot="motion-channel-toggle"][data-channel="textReveal"]')
  ).toBeDisabled()

  const opacity = structured.locator('[data-property="motion-structured-paints-0-opacity"]')
  await opacity.scrollIntoViewIfNeeded()
  await opacity.click()
  await opacity.locator('input[data-slot="input"]').fill('0.35')
  await opacity.locator('input[data-slot="input"]').press('Enter')
  expect((await selectedMotionTrack()).keyframes[0].paints?.[0]?.opacity).toBe(0.35)
  expect((await selectedMotionTrack()).keyframes[1].paints?.[0]?.opacity).toBe(1)

  await editor.canvas.undo()
  expect((await selectedMotionTrack()).keyframes[0].paints?.[0]?.opacity).toBe(1)
  await editor.canvas.redo()
  expect((await selectedMotionTrack()).keyframes[0].paints?.[0]?.opacity).toBe(0.35)

  await paintToggle.uncheck()
  expect((await selectedMotionTrack()).keyframes.every((keyframe) => !keyframe.paints)).toBe(true)
})

test('switching nodes with the same track id resets timeline state and static preview', async () => {
  const ids = await createRectangles(2)
  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:slide-up"]'
    )
    .click()
  await editor.page.evaluate((id) => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
    return window.openPencil?.getStore?.().select([id])
  }, ids[0])

  const timeline = section.getByTestId('motion-timeline')
  const playhead = timeline.getByTestId('motion-playhead')
  await playhead.fill('200')
  await expect(playhead).toHaveValue('200')
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().hasMotionPreview()
    })
  ).toBe(true)

  await editor.page.evaluate((id) => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
    return window.openPencil?.getStore?.().select([id])
  }, ids[1])
  await expect(playhead).toHaveValue('0')
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().hasMotionPreview()
    })
  ).toBe(false)
})
