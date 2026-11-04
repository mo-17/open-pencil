import { expect, test } from '#tests/e2e/fixtures'
import {
  expansionField,
  insertExpansionModule,
  prepareExpansionModules,
  selectedExpansionConfig,
  selectedModuleClip,
  waitForExpansionPaint
} from '#tests/helpers/plugins/component-expansion'
import {
  selectedContentNodeId,
  selectContentLayer
} from '#tests/helpers/plugins/content-components'

// Keep the authored 1080px frame fully visible at 100% for glyph and canvas assertions.
test.use({ viewport: { width: 2160, height: 1200 } })
test.setTimeout(90_000)

for (const renderer of ['retained', 'tiled'] as const) {
  test(`${renderer}: business workspace design records validate, undo and paint all views`, async ({
    page
  }) => {
    const canvas = await prepareExpansionModules(page, renderer, ['business-board'])
    await insertExpansionModule(page, 'business-board')
    const nodeId = await selectedContentNodeId(page)
    const original = await selectedExpansionConfig(page)
    await page.getByRole('textbox', { name: 'Item name', exact: true }).fill('Design delivery')
    await page.getByRole('button', { name: 'Apply records', exact: true }).click()
    expect((await selectedExpansionConfig(page)).records).toEqual(
      expect.arrayContaining([expect.objectContaining({ title: 'Design delivery' })])
    )
    await page.getByRole('textbox', { name: 'Item name', exact: true }).fill('')
    await page.getByRole('button', { name: 'Apply records', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Invalid record')
    await page.getByTestId('toolbar').getByRole('button').first().focus()
    await canvas.undo()
    await selectContentLayer(page, nodeId)
    expect(await selectedExpansionConfig(page)).toEqual(original)
    for (const view of ['table', 'kanban', 'calendar', 'gantt']) {
      await page.getByTestId('toolbar').getByRole('button').first().focus()
      await expansionField(page, 'view').getByRole('combobox').focus()
      await expansionField(page, 'view').getByRole('combobox').selectOption(view)
      await expect.poll(() => selectedExpansionConfig(page)).toMatchObject({ view })
      await waitForExpansionPaint(canvas, [30, 64, 175])
      await expect(page).toHaveScreenshot(`${renderer}-business-${view}.png`, {
        clip: await selectedModuleClip(page),
        animations: 'disabled',
        maxDiffPixelRatio: 0
      })
    }
    canvas.assertNoErrors()
  })
}
