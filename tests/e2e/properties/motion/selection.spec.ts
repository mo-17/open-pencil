import { expect, test } from '#tests/e2e/fixtures'
import { chooseAppSelect, propertySection } from '#tests/helpers/properties'

import { useMotionPanelSetup } from './fixtures'

const { editor, createRectangles, selectedMotion } = useMotionPanelSetup()

test('multi-selection preset stagger follows spatial order and remains one undo step', async () => {
  const ids = await createRectangles(3)
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  await section.getByTestId('motion-stagger-enabled').check()
  const step = section.getByTestId('motion-stagger-step')
  await step.click()
  const stepInput = step.locator('input[data-slot="input"]')
  await stepInput.fill('40')
  await stepInput.press('Enter')
  await chooseAppSelect(editor.page, section.getByTestId('motion-stagger-direction'), 'Reverse')
  await chooseAppSelect(editor.page, section.getByTestId('motion-stagger-rhythm'), 'Linear')
  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:slide-up"]'
    )
    .click()

  expect(
    await editor.page.evaluate((nodeIds) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      return nodeIds.map((id) => ({
        delay: store?.graph.getNode(id)?.motion?.tracks[0]?.timing.delayMs,
        provenanceDelay: store?.graph.getNode(id)?.motion?.preset?.parameters.delayMs
      }))
    }, ids)
  ).toEqual([
    { delay: 80, provenanceDelay: 80 },
    { delay: 40, provenanceDelay: 40 },
    { delay: 0, provenanceDelay: 0 }
  ])
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().undo.undoLabel
    })
  ).toBe('Apply motion preset')

  await editor.canvas.undo()
  expect(await selectedMotion()).toEqual(ids.map(() => undefined))
  await editor.canvas.redo()
  expect((await selectedMotion()).map((motion) => motion?.tracks[0]?.timing.delayMs)).toEqual([
    80, 40, 0
  ])
})

test('multi-selection preset apply and clear are atomic and undoable', async () => {
  const ids = await createRectangles(2)
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:slide-up"]'
    )
    .click()
  await editor.canvas.waitForRender()

  expect((await selectedMotion()).map((motion) => motion?.preset?.id)).toEqual([
    'slide-up',
    'slide-up'
  ])
  const undoLabel = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
    return window.openPencil?.getStore?.().undo.undoLabel
  })
  expect(undoLabel).toBe('Apply motion preset')

  await editor.canvas.undo()
  expect(await selectedMotion()).toEqual(ids.map(() => undefined))
  await editor.canvas.redo()
  expect((await selectedMotion()).map((motion) => motion?.preset?.id)).toEqual([
    'slide-up',
    'slide-up'
  ])

  await section.getByRole('button', { name: 'Clear motion' }).click()
  await editor.canvas.waitForRender()
  expect(await selectedMotion()).toEqual(ids.map(() => undefined))
  await editor.canvas.undo()
  expect((await selectedMotion()).map((motion) => motion?.preset?.id)).toEqual([
    'slide-up',
    'slide-up'
  ])
})

test('mixed selection is explicit and applying a preset resolves it', async () => {
  const ids = await createRectangles(2)
  await editor.page.evaluate(
    ([firstId, secondId]) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      store.graph.updateNode(firstId, {
        motion: {
          version: 1,
          tracks: [
            {
              id: 'first',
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
      store.graph.updateNode(secondId, {
        motion: {
          version: 1,
          tracks: [
            {
              id: 'second',
              trigger: 'hover',
              keyframes: [
                { offset: 0, y: 0 },
                { offset: 1, y: -8 }
              ],
              timing: { durationMs: 180 }
            }
          ]
        }
      })
      store.state.sceneVersion++
    },
    ids as [string, string]
  )
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  await expect(section.getByTestId('motion-status')).toHaveText('Mixed motion values')
  await expect(section.getByRole('combobox', { name: 'Trigger' })).toContainText('Mixed')
  await expect(section.getByRole('spinbutton', { name: 'Duration' })).toHaveAttribute(
    'data-mixed',
    ''
  )
  await expect(section.getByTestId('motion-preview')).toBeDisabled()
  await expect(section.getByTestId('motion-timeline')).toHaveCount(0)

  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:float"]'
    )
    .click()
  await editor.canvas.waitForRender()
  expect((await selectedMotion()).map((motion) => motion?.preset?.id)).toEqual(['float', 'float'])
  await expect(section.getByTestId('motion-status')).toHaveCount(0)
})

test('motion filter keywords match both single and multi selection', async () => {
  await createRectangles(1)
  await editor.canvas.waitForRender()
  const filter = editor.page.getByTestId('inspector-filter-input')

  await filter.fill('animation')
  await expect(editor.page.getByTestId('inspector-section-motion')).toBeVisible()
  await expect(editor.page.getByTestId('inspector-section-position')).not.toBeVisible()

  await editor.page.getByTestId('inspector-filter-clear').click()
  await createRectangles(2)
  await editor.canvas.waitForRender()
  await filter.fill('动画')
  await expect(editor.page.getByTestId('design-panel-multi')).toBeVisible()
  await expect(editor.page.getByTestId('inspector-section-motion')).toBeVisible()
  await expect(editor.page.getByTestId('inspector-section-appearance')).not.toBeVisible()
})

test('captures and atomically reapplies a multi-node Motion Recipe from the panel', async () => {
  const ids = await createRectangles(2)
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:slide-up"]'
    )
    .click()
  const expectedTracks = (await selectedMotion()).map((motion) => motion?.tracks)

  const recipes = section.getByTestId('motion-recipes')
  await recipes.scrollIntoViewIfNeeded()
  await recipes.getByTestId('motion-recipe-name').fill(`Panel recipe ${Date.now()}`)
  await recipes.getByTestId('motion-recipe-create').click()
  await expect(recipes.getByTestId('motion-recipe-apply')).toBeEnabled()

  await section.getByRole('button', { name: 'Clear motion' }).click()
  await editor.canvas.waitForRender()
  expect(await selectedMotion()).toEqual(ids.map(() => undefined))

  await recipes.getByTestId('motion-recipe-apply').click()
  await editor.canvas.waitForRender()
  expect((await selectedMotion()).map((motion) => motion?.tracks)).toEqual(expectedTracks)
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().undo.undoLabel
    })
  ).toBe('Apply recipe')

  await editor.canvas.undo()
  expect(await selectedMotion()).toEqual(ids.map(() => undefined))
})
