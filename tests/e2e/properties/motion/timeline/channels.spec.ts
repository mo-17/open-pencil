import type { Locator } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { propertySection } from '#tests/helpers/properties'

import { useMotionPanelSetup } from '../fixtures'

const { editor, openMotionTimeline, selectedMotion, selectedMotionSpec, selectedMotionTrack } =
  useMotionPanelSetup()

async function upgradeMotionTimeline(timeline: Locator): Promise<void> {
  await expect(timeline.getByTestId('motion-v2-upgrade')).toBeVisible()
  await expect(timeline.getByTestId('motion-v2-channels')).toHaveCount(0)
  await expect(timeline.getByTestId('motion-path-controls')).toHaveCount(0)
  await timeline.getByTestId('motion-v2-upgrade-button').click()
  expect((await selectedMotionSpec()).version).toBe(2)
  await editor.canvas.undo()
  expect((await selectedMotionSpec()).version).toBe(1)
  await expect(timeline.getByTestId('motion-v2-channels')).toHaveCount(0)
  await editor.canvas.redo()
  expect((await selectedMotionSpec()).version).toBe(2)
}

async function expectMotionV2ChannelControls(timeline: Locator): Promise<void> {
  const numericChannels = [
    'originX',
    'originY',
    'width',
    'height',
    'cornerRadius',
    'strokeWidth',
    'blur',
    'shadowX',
    'shadowY',
    'shadowBlur',
    'shadowSpread',
    'trimStart',
    'trimEnd',
    'trimOffset',
    'gap',
    'rowGap',
    'columnGap',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft'
  ]
  for (const channel of numericChannels) {
    await expect(
      timeline.locator(`[data-slot="motion-channel-toggle"][data-channel="${channel}"]`)
    ).toHaveCount(1)
  }
  for (const channel of ['fillColor', 'strokeColor', 'shadowColor']) {
    await expect(
      timeline.locator(`[data-slot="motion-color-channel"][data-property="motion-v2-${channel}"]`)
    ).toHaveCount(1)
  }

  await expect(
    timeline
      .locator('[data-slot="motion-color-channel"][data-property="motion-v2-fillColor"]')
      .getByRole('checkbox')
  ).toBeEnabled()
  await expect(
    timeline
      .locator('[data-slot="motion-color-channel"][data-property="motion-v2-strokeColor"]')
      .getByRole('checkbox')
  ).toBeDisabled()
  await expect(
    timeline.locator('[data-slot="motion-channel-toggle"][data-channel="strokeWidth"]')
  ).toBeDisabled()
  await expect(
    timeline.locator('[data-slot="motion-channel-toggle"][data-channel="cornerRadius"]')
  ).toBeEnabled()
  await expect(
    timeline.locator('[data-slot="motion-channel-toggle"][data-channel="trimStart"]')
  ).toBeDisabled()
  await expect(
    timeline.locator('[data-slot="motion-channel-toggle"][data-channel="gap"]')
  ).toBeDisabled()
  await expect(
    timeline.locator('[data-slot="motion-channel"][data-channel="gap"]')
  ).toHaveAttribute('data-capability-disabled', 'true')
  await expect(
    timeline.locator('[data-slot="motion-channel-toggle"][data-channel="gap"]')
  ).toHaveAttribute('aria-description', /\S+/)
  await timeline.locator('[data-slot="motion-channel"][data-channel="gap"]').hover()
  await expect(timeline.page().getByRole('tooltip')).toHaveText(/\S+/)
  await expect(
    timeline.locator('[data-slot="motion-channel-toggle"][data-channel="blur"]')
  ).toBeEnabled()
  await expect(
    timeline
      .locator('[data-slot="motion-color-channel"][data-property="motion-v2-shadowColor"]')
      .getByRole('checkbox')
  ).toBeEnabled()
}

async function editMotionV2WidthAndFill(timeline: Locator): Promise<void> {
  await timeline.locator('[data-slot="motion-channel-toggle"][data-channel="width"]').check()
  expect((await selectedMotionTrack()).keyframes.map((keyframe) => keyframe.width)).toEqual([
    100, 100
  ])
  const width = timeline.locator('[data-property="motion-v2-width"]')
  await width.click()
  await width.locator('input[data-slot="input"]').fill('160')
  await width.locator('input[data-slot="input"]').press('Enter')
  expect((await selectedMotionTrack()).keyframes.map((keyframe) => keyframe.width)).toEqual([
    160, 100
  ])

  await timeline
    .locator('[data-slot="motion-color-channel"][data-property="motion-v2-fillColor"]')
    .getByRole('checkbox')
    .check()
  const fillRed = timeline.locator('[data-property="motion-v2-fillColor-r"]')
  await fillRed.click()
  await fillRed.locator('input[data-slot="input"]').fill('0.4')
  await fillRed.locator('input[data-slot="input"]').press('Enter')
  const keyframes = (await selectedMotionTrack()).keyframes
  expect(keyframes[0]?.fillColor?.r).toBe(0.4)
  expect(keyframes.every((keyframe) => keyframe.fillColor !== undefined)).toBe(true)
}

async function editMotionPathAndInsertKeyframe(timeline: Locator): Promise<void> {
  await timeline.getByTestId('motion-path-enabled').check()
  await timeline.getByTestId('motion-path-auto-rotate').check()
  await timeline.getByTestId('motion-path-add-point').click()
  const pathX = timeline.locator('[data-property="motion-path-point-2-x"]')
  await pathX.click()
  await pathX.locator('input[data-slot="input"]').fill('180')
  await pathX.locator('input[data-slot="input"]').press('Enter')
  const progress = timeline.locator('[data-property="motion-v2-pathProgress"]')
  await progress.click()
  await progress.locator('input[data-slot="input"]').fill('0.25')
  await progress.locator('input[data-slot="input"]').press('Enter')
  let track = await selectedMotionTrack()
  expect(track.path).toMatchObject({
    autoRotate: true,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 180, y: 0 }
    ]
  })
  expect(track.keyframes.map((keyframe) => keyframe.pathProgress)).toEqual([0.25, 1])

  await timeline.getByTestId('motion-playhead').fill('250')
  await timeline.getByTestId('motion-add-keyframe').click()
  track = await selectedMotionTrack()
  expect(track.keyframes.map((keyframe) => keyframe.offset)).toEqual([0, 0.5, 1])
  expect(track.keyframes.every((keyframe) => keyframe.width !== undefined)).toBe(true)
  expect(track.keyframes.every((keyframe) => keyframe.fillColor !== undefined)).toBe(true)
  expect(track.keyframes.every((keyframe) => keyframe.pathProgress !== undefined)).toBe(true)
  const middle = track.keyframes.at(1)
  if (!middle) throw new Error('Expected interpolated advanced keyframe')
  expect(middle.width).toBeGreaterThan(100)
  expect(middle.width).toBeLessThan(160)
  expect(middle.pathProgress).toBeGreaterThan(0.25)
  expect(middle.pathProgress).toBeLessThan(1)

  await timeline.getByTestId('motion-path-enabled').uncheck()
  track = await selectedMotionTrack()
  expect(track.path).toBeUndefined()
  expect(track.keyframes.every((keyframe) => keyframe.pathProgress === undefined)).toBe(true)
}

test('timeline explicitly upgrades and authors every MotionSpec v2 channel family', async () => {
  const timeline = await openMotionTimeline()
  await upgradeMotionTimeline(timeline)
  await expectMotionV2ChannelControls(timeline)
  await editMotionV2WidthAndFill(timeline)
  await editMotionPathAndInsertKeyframe(timeline)
})

test('timeline keeps an imported unsupported corner-radius channel removable', async () => {
  const outlineVectorId = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const outlineBlob = new Uint8Array(1 + 4 * 9 + 1)
    const outlineView = new DataView(outlineBlob.buffer)
    const outlinePoints = [
      { command: 1, x: 4, y: 4 },
      { command: 2, x: 96, y: 4 },
      { command: 2, x: 96, y: 76 },
      { command: 2, x: 4, y: 76 }
    ]
    let outlineOffset = 0
    for (const point of outlinePoints) {
      outlineBlob[outlineOffset] = point.command
      outlineView.setFloat32(outlineOffset + 1, point.x, true)
      outlineView.setFloat32(outlineOffset + 5, point.y, true)
      outlineOffset += 9
    }
    outlineBlob[outlineOffset] = 0
    const vector = store.graph.createNode('VECTOR', store.state.currentPageId, {
      name: 'Imported vector corner radius',
      x: 120,
      y: 120,
      width: 100,
      height: 80,
      strokeGeometry: [{ windingRule: 'NONZERO', commandsBlob: outlineBlob }],
      strokes: [
        {
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 2,
          align: 'CENTER'
        }
      ],
      motion: {
        version: 2,
        tracks: [
          {
            id: 'imported-vector',
            trigger: 'mount',
            keyframes: [
              {
                offset: 0,
                cornerRadius: 4,
                strokeWidth: 2,
                trimStart: 0,
                trimEnd: 0.5,
                trimOffset: 0
              },
              {
                offset: 1,
                cornerRadius: 12,
                strokeWidth: 8,
                trimStart: 0.5,
                trimEnd: 1,
                trimOffset: 0.5
              }
            ],
            timing: { durationMs: 300 }
          }
        ]
      }
    })
    store.select([vector.id])
    store.requestRender()
    return vector.id
  })
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  const timeline = section.getByTestId('motion-timeline')
  const channel = timeline.locator('[data-slot="motion-channel"][data-channel="cornerRadius"]')
  const toggle = timeline.locator(
    '[data-slot="motion-channel-toggle"][data-channel="cornerRadius"]'
  )
  await expect(channel).toHaveAttribute('data-capability-disabled', 'true')
  await expect(toggle).toHaveAttribute('aria-description', /box-shaped/i)
  await expect(toggle).toBeEnabled()
  await expect(toggle).toBeChecked()

  const fillColor = timeline.locator(
    '[data-slot="motion-color-channel"][data-property="motion-v2-fillColor"]'
  )
  await expect(fillColor).toHaveAttribute('data-capability-disabled', 'true')
  const fillColorToggle = timeline.getByRole('checkbox', { name: 'Fill color' })
  await expect(fillColorToggle).toHaveAttribute('aria-description', /visible solid fill/i)
  await expect(fillColorToggle).toBeDisabled()
  await expect(
    timeline.locator('[data-slot="motion-color-channel"][data-property="motion-v2-strokeColor"]')
  ).not.toHaveAttribute('data-capability-disabled')
  await expect(timeline.getByRole('checkbox', { name: 'Stroke color' })).toBeEnabled()
  for (const unsupportedChannel of ['strokeWidth', 'trimStart', 'trimEnd', 'trimOffset'] as const) {
    const unsupported = timeline.locator(
      `[data-slot="motion-channel"][data-channel="${unsupportedChannel}"]`
    )
    const unsupportedToggle = timeline.locator(
      `[data-slot="motion-channel-toggle"][data-channel="${unsupportedChannel}"]`
    )
    await expect(unsupported).toHaveAttribute('data-capability-disabled', 'true')
    await expect(unsupportedToggle).toHaveAttribute(
      'aria-description',
      /editable centerline stroke/i
    )
    await expect(unsupportedToggle).toBeEnabled()
    await expect(unsupportedToggle).toBeChecked()
    await unsupportedToggle.uncheck()
    expect(
      (await selectedMotionTrack()).keyframes.every(
        (frame) => frame[unsupportedChannel] === undefined
      )
    ).toBe(true)
    await expect(unsupportedToggle).toBeDisabled()
  }

  await toggle.uncheck()
  expect(
    (await selectedMotionTrack()).keyframes.every((frame) => frame.cornerRadius === undefined)
  ).toBe(true)
  await expect(toggle).toBeDisabled()

  await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const emptyVector = store.graph.createNode('VECTOR', store.state.currentPageId, {
      name: 'Imported empty vector paint',
      x: 260,
      y: 120,
      width: 100,
      height: 80,
      fills: [
        {
          type: 'SOLID',
          color: { r: 0.2, g: 0.4, b: 0.6, a: 1 },
          opacity: 1,
          visible: true
        }
      ],
      strokes: [
        {
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 2,
          align: 'CENTER'
        }
      ],
      motion: {
        version: 2,
        tracks: [
          {
            id: 'imported-empty-vector',
            trigger: 'mount',
            keyframes: [
              {
                offset: 0,
                fillColor: { r: 0.2, g: 0.4, b: 0.6, a: 1 },
                strokeColor: { r: 0, g: 0, b: 0, a: 1 }
              },
              {
                offset: 1,
                fillColor: { r: 0.8, g: 0.6, b: 0.4, a: 1 },
                strokeColor: { r: 1, g: 0, b: 0, a: 1 }
              }
            ],
            timing: { durationMs: 300 }
          }
        ]
      }
    })
    store.select([emptyVector.id])
    store.requestRender()
  })
  await editor.canvas.waitForRender()

  for (const [colorChannel, label] of [
    ['fillColor', 'Fill color'],
    ['strokeColor', 'Stroke color']
  ] as const) {
    const colorControl = timeline.locator(
      `[data-slot="motion-color-channel"][data-property="motion-v2-${colorChannel}"]`
    )
    const colorToggle = colorControl.getByRole('checkbox', { name: label })
    await expect(colorControl).toHaveAttribute('data-capability-disabled', 'true')
    await expect(colorToggle).toHaveAttribute('aria-description', /drawable vector geometry/i)
    await expect(colorToggle).toBeEnabled()
    await expect(colorToggle).toBeChecked()
    await colorToggle.uncheck()
    expect(
      (await selectedMotionTrack()).keyframes.every((frame) => frame[colorChannel] === undefined)
    ).toBe(true)
    await expect(colorToggle).toBeDisabled()
  }

  await editor.page.evaluate((sourceId) => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    const source = store?.graph.getNode(sourceId)
    const geometry = source?.strokeGeometry[0]
    if (!store || !geometry) throw new Error('Expected imported outline geometry')
    const fillOutline = store.graph.createNode('VECTOR', store.state.currentPageId, {
      name: 'Imported fill outline with static stroke',
      x: 380,
      y: 120,
      width: 100,
      height: 80,
      fillGeometry: [{ ...geometry, commandsBlob: new Uint8Array(geometry.commandsBlob) }],
      strokes: [
        {
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 2,
          align: 'CENTER'
        }
      ],
      motion: {
        version: 2,
        tracks: [
          {
            id: 'imported-fill-outline',
            trigger: 'mount',
            keyframes: [
              { offset: 0, strokeColor: { r: 0, g: 0, b: 0, a: 1 } },
              { offset: 1, strokeColor: { r: 1, g: 0, b: 0, a: 1 } }
            ],
            timing: { durationMs: 300 }
          }
        ]
      }
    })
    store.select([fillOutline.id])
    store.requestRender()
  }, outlineVectorId)
  await editor.canvas.waitForRender()

  const fillOutlineStroke = timeline.locator(
    '[data-slot="motion-color-channel"][data-property="motion-v2-strokeColor"]'
  )
  const fillOutlineStrokeToggle = fillOutlineStroke.getByRole('checkbox', {
    name: 'Stroke color'
  })
  await expect(fillOutlineStroke).toHaveAttribute('data-capability-disabled', 'true')
  await expect(fillOutlineStrokeToggle).toHaveAttribute(
    'aria-description',
    /drawable vector geometry/i
  )
  await expect(fillOutlineStrokeToggle).toBeEnabled()
  await expect(fillOutlineStrokeToggle).toBeChecked()
  await fillOutlineStrokeToggle.uncheck()
  expect(
    (await selectedMotionTrack()).keyframes.every((frame) => frame.strokeColor === undefined)
  ).toBe(true)
  await expect(fillOutlineStrokeToggle).toBeDisabled()

  const booleanId = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const boolean = store.graph.createNode('BOOLEAN_OPERATION', store.state.currentPageId, {
      name: 'Unresolved Boolean Motion',
      x: 120,
      y: 120,
      width: 100,
      height: 80,
      motion: {
        version: 1,
        tracks: [
          {
            id: 'unresolved-boolean',
            trigger: 'mount',
            keyframes: [
              { offset: 0, opacity: 0 },
              { offset: 1, opacity: 1 }
            ],
            timing: { durationMs: 300 }
          }
        ]
      }
    })
    store.select([boolean.id])
    store.requestRender()
    return boolean.id
  })
  await editor.canvas.waitForRender()

  await section.scrollIntoViewIfNeeded()
  await expect(section.getByTestId('motion-node-capability-warning')).toContainText(
    /resolved final geometry/i
  )
  await expect(
    section.locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:fade-in"]'
    )
  ).toBeDisabled()
  await expect(section.getByTestId('motion-preset-save-current')).toBeDisabled()
  await expect(section.getByTestId('motion-trigger')).toBeDisabled()
  await expect(section.getByTestId('motion-preview')).toBeDisabled()
  await expect(section.getByTestId('motion-timeline')).toHaveCount(0)
  await expect(section.getByTestId('motion-clear')).toBeEnabled()

  await section.getByTestId('motion-clear').click()
  expect((await selectedMotion())[0]).toBeUndefined()

  await editor.page.evaluate((id) => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    store.graph.updateNode(id, {
      fillGeometry: [{ windingRule: 'NONZERO', commandsBlob: new Uint8Array([0]) }]
    })
    store.requestRender()
  }, booleanId)
  await editor.canvas.waitForRender()

  await expect(section.getByTestId('motion-node-capability-warning')).toHaveCount(0)
  await expect(
    section.locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:fade-in"]'
    )
  ).toBeEnabled()
  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:fade-in"]'
    )
    .click()
  expect((await selectedMotion())[0]?.preset?.id).toBe('fade-in')
  await expect(section.getByTestId('motion-timeline')).toBeVisible()
})
