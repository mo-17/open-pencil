import { expect, test } from '#tests/e2e/fixtures'
import { chooseAppSelect, propertySection } from '#tests/helpers/properties'

import { useMotionPanelSetup } from './fixtures'

const { editor } = useMotionPanelSetup()

test('authors, previews, and atomically undoes a page Motion scene from the panel', async () => {
  const fixture = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const node = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      name: 'Scene card',
      x: 120,
      y: 120,
      width: 100,
      height: 80,
      motion: {
        version: 3,
        tracks: [
          {
            id: 'scene-rise',
            name: 'Scene rise',
            trigger: 'pageEnter',
            keyframes: [
              { offset: 0, y: 24, opacity: 0 },
              { offset: 1, y: 0, opacity: 1 }
            ],
            timing: { durationMs: 600, easing: 'ease-out' },
            composition: { mode: 'replace' }
          }
        ]
      }
    })
    store.select([node.id])
    store.requestRender()
    return { nodeId: node.id, pageId: store.state.currentPageId }
  })
  await editor.canvas.waitForRender()

  const timeline = propertySection(editor.page, 'Motion').getByTestId('motion-scene-timeline')
  await timeline.scrollIntoViewIfNeeded()
  await expect(timeline.getByTestId('motion-scene-available-track')).toBeVisible()
  await timeline.getByTestId('motion-scene-add-cue').click()

  const authored = await editor.page.evaluate(({ pageId }) => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    return store?.graph.getNode(pageId)?.motionScene
  }, fixture)
  expect(authored?.sequences[0]?.cues[0]).toMatchObject({
    targetNodeId: fixture.nodeId,
    trackId: 'scene-rise',
    startMs: 0
  })

  await timeline.getByTestId('motion-scene-playhead').fill('300')
  expect(
    await editor.page.evaluate(({ pageId }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      return {
        cueCount: store?.graph.getNode(pageId)?.motionScene?.sequences[0]?.cues.length ?? -1,
        undoLabel: store?.undo.undoLabel ?? null,
        preview: store?.state.motionPreview
          ? {
              id: store.state.motionPreview.id,
              elapsedMs: store.state.motionPreview.elapsedMs,
              targetCount: store.state.motionPreview.targets.length
            }
          : null
      }
    }, fixture)
  ).toMatchObject({ cueCount: 1, undoLabel: 'Update scene timeline' })
  await timeline.getByTestId('motion-scene-auto-keyframe').check()
  await chooseAppSelect(
    editor.page,
    timeline.getByTestId('motion-scene-auto-keyframe-channel'),
    'Y'
  )
  const autoKeyframeValue = timeline.getByTestId('motion-scene-auto-keyframe-value')
  await autoKeyframeValue.click()
  await autoKeyframeValue.getByRole('spinbutton').fill('42')
  await autoKeyframeValue.getByRole('spinbutton').press('Enter')
  await timeline.getByTestId('motion-scene-stop').click()
  expect(
    await editor.page.evaluate(({ nodeId }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(nodeId)?.motion?.tracks[0]?.keyframes
    }, fixture)
  ).toContainEqual(expect.objectContaining({ offset: 0.5, y: 42 }))
  await editor.canvas.undo()
  expect(
    await editor.page.evaluate(({ nodeId }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(nodeId)?.motion?.tracks[0]?.keyframes
    }, fixture)
  ).toHaveLength(2)

  await timeline.getByTestId('motion-scene-play').click()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().hasMotionPreview()
    })
  ).toBe(true)
  await timeline.getByTestId('motion-scene-stop').click()
  await editor.canvas.undo()
  expect(
    await editor.page.evaluate(({ pageId }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(pageId)?.motionScene
    }, fixture)
  ).toBeUndefined()

  await editor.canvas.redo()
  await timeline.getByTestId('motion-scene-playhead').fill('300')
  await timeline.getByTestId('motion-scene-add-marker').click()
  expect(
    await editor.page.evaluate(({ pageId }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(pageId)?.motionScene?.sequences[0]
        ?.markers
    }, fixture)
  ).toEqual([expect.objectContaining({ timeMs: 300 })])
})

test('zooms, snaps, and transforms multi-selected scene cues from the mounted timeline', async () => {
  const fixture = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const pageId = store.state.currentPageId
    const first = store.graph.createNode('RECTANGLE', pageId, {
      name: 'Scene card A',
      x: 120,
      y: 120,
      width: 100,
      height: 80,
      motion: {
        version: 3,
        tracks: [
          {
            id: 'scene-motion-a',
            name: 'Scene motion A',
            trigger: 'pageEnter',
            keyframes: [
              { offset: 0, x: 0 },
              { offset: 1, x: 40 }
            ],
            timing: { durationMs: 200 },
            composition: { mode: 'replace' }
          }
        ]
      }
    })
    const second = store.graph.createNode('RECTANGLE', pageId, {
      name: 'Scene card B',
      x: 260,
      y: 120,
      width: 100,
      height: 80,
      motion: {
        version: 3,
        tracks: [
          {
            id: 'scene-motion-b',
            name: 'Scene motion B',
            trigger: 'pageEnter',
            keyframes: [
              { offset: 0, opacity: 0 },
              { offset: 1, opacity: 1 }
            ],
            timing: { durationMs: 200 },
            composition: { mode: 'replace' }
          }
        ]
      }
    })
    store.graph.updateNode(pageId, {
      motionScene: {
        version: 1,
        id: 'scene-mounted-timeline',
        sequences: [
          {
            id: 'sequence-mounted-timeline',
            trigger: 'pageEnter',
            cues: [
              {
                id: 'cue-mounted-a',
                targetNodeId: first.id,
                trackId: 'scene-motion-a',
                startMs: 0
              },
              {
                id: 'cue-mounted-b',
                targetNodeId: second.id,
                trackId: 'scene-motion-b',
                startMs: 400
              }
            ]
          }
        ]
      }
    })
    store.select([first.id])
    store.requestRender()
    return { pageId }
  })
  await editor.canvas.waitForRender()

  const readCueStarts = () =>
    editor.page.evaluate((pageId) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      return (
        store?.graph
          .getNode(pageId)
          ?.motionScene?.sequences[0]?.cues.map(({ startMs }) => startMs) ?? []
      )
    }, fixture.pageId)
  const timeline = propertySection(editor.page, 'Motion').getByTestId('motion-scene-timeline')
  await timeline.scrollIntoViewIfNeeded()

  const content = timeline.locator('[data-scene-timeline-content]')
  const zoom = timeline.getByTestId('motion-scene-zoom')
  await expect.poll(() => content.evaluate((element) => element.style.width)).toBe('100%')
  await zoom.fill('2')
  await expect(zoom).toHaveValue('2')
  await expect.poll(() => content.evaluate((element) => element.style.width)).toBe('200%')
  await expect(timeline.getByRole('checkbox', { name: 'Snap', exact: true })).toBeChecked()

  const firstCue = timeline.locator('[data-slot="motion-scene-cue"][data-cue-id="cue-mounted-a"]')
  await firstCue.scrollIntoViewIfNeeded()
  const contentBox = await content.boundingBox()
  const cueBox = await firstCue.boundingBox()
  if (!contentBox || !cueBox) throw new Error('Expected mounted scene timeline geometry')
  const cueCenterX = cueBox.x + cueBox.width / 2
  const cueCenterY = cueBox.y + cueBox.height / 2
  await editor.page.mouse.move(cueCenterX, cueCenterY)
  await editor.page.mouse.down()
  await editor.page.mouse.move(cueCenterX + contentBox.width * 0.19, cueCenterY)
  await editor.page.mouse.up()

  await expect.poll(readCueStarts).toEqual([200, 400])
  await expect(firstCue).toHaveAttribute('aria-pressed', 'true')

  await timeline.getByTestId('motion-scene-select-all').click()
  await expect(
    timeline.locator('[data-slot="motion-scene-cue"][data-cue-id="cue-mounted-a"]')
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(
    timeline.locator('[data-slot="motion-scene-cue"][data-cue-id="cue-mounted-b"]')
  ).toHaveAttribute('aria-pressed', 'true')

  await timeline.getByTestId('motion-scene-translate').click()
  await expect.poll(readCueStarts).toEqual([300, 500])
  await timeline.getByTestId('motion-scene-playhead').fill('100')
  const scale = timeline.getByRole('spinbutton', {
    name: 'Scale selected cue timing around the playhead',
    exact: true
  })
  await scale.focus()
  const scaleInput = timeline.locator('input[data-slot="input"]')
  await scaleInput.fill('2')
  await scaleInput.press('Enter')
  await timeline.getByTestId('motion-scene-scale').click()
  await expect.poll(readCueStarts).toEqual([500, 900])

  await timeline.getByTestId('motion-scene-stop').click()
})
