import { expect, test } from '#tests/e2e/fixtures'
import {
  prepareExpansionModules,
  insertExpansionModule,
  selectedExpansionConfig
} from '#tests/helpers/plugins/component-expansion'
import { selectContentLayer } from '#tests/helpers/plugins/content-components'
import { readSelectedModule } from '#tests/helpers/plugins/module'

test.use({ viewport: { width: 1600, height: 1100 } })

test('grid columns and row data apply together, validate, undo and expire on selection changes', async ({
  page
}) => {
  test.setTimeout(120_000)
  const canvas = await prepareExpansionModules(page, 'retained', ['data-grid'])
  await insertExpansionModule(page, 'data-grid')
  const original = await selectedExpansionConfig(page)
  const firstId = (await readSelectedModule(page)).nodeId
  await page.getByRole('textbox', { name: 'Column name', exact: true }).fill('Company')
  await page.getByRole('button', { name: 'Add column', exact: true }).click()
  await page.getByRole('textbox', { name: 'Field ID', exact: true }).fill('owner')
  await page.getByRole('textbox', { name: 'Column name', exact: true }).fill('Owner')
  await page.getByRole('button', { name: /^Rows ·/ }).click()
  await page.getByRole('textbox', { name: 'Company', exact: true }).fill('Acme CRM')
  await page.getByRole('textbox', { name: 'Owner', exact: true }).fill('Demo Owner')
  await page.getByRole('button', { name: 'Apply grid data', exact: true }).click()
  const updated = await selectedExpansionConfig(page)
  expect(updated).toMatchObject({
    data: {
      columns: [{ id: 'name', label: 'Company' }, {}, {}, { id: 'owner', label: 'Owner' }],
      rows: [{ cells: ['Acme CRM', 'Ready', 98, 'Demo Owner'] }, {}, {}]
    }
  })
  await page.getByTestId('toolbar').getByRole('button').first().focus()
  await canvas.undo()
  expect(await selectedExpansionConfig(page)).toEqual(original)
  await canvas.redo()
  expect(await selectedExpansionConfig(page)).toEqual(updated)
  await page.getByRole('button', { name: /^Columns ·/ }).click()
  await page.getByRole('textbox', { name: 'Field ID', exact: true }).fill('score')
  await page.getByRole('button', { name: 'Apply grid data', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(await selectedExpansionConfig(page)).toEqual(updated)
  await page.getByRole('button', { name: 'Cancel changes', exact: true }).click()
  await page.getByRole('textbox', { name: 'Column name', exact: true }).fill('Discarded draft')
  const stale = await page
    .getByRole('button', { name: 'Apply grid data', exact: true })
    .elementHandle()
  if (!stale) throw new Error('Missing grid apply action')
  await insertExpansionModule(page, 'data-grid')
  await stale.evaluate((element) =>
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  )
  expect(await selectedExpansionConfig(page)).toEqual(original)
  await selectContentLayer(page, firstId)
  expect(await selectedExpansionConfig(page)).toEqual(updated)
  await page.getByRole('checkbox', { name: 'Allow local row editing', exact: true }).check()
  expect(await selectedExpansionConfig(page)).toMatchObject({ allowRowEditing: true })
  const open = page.getByTestId('lowcode-preview-open')
  if (await open.isVisible()) await open.click()
  await expect(page.getByTestId('lowcode-preview-pane')).toHaveAttribute(
    'data-preview-status',
    'ready',
    { timeout: 60_000 }
  )
  const preview = page.frameLocator('iframe[aria-label="lowcode preview"]')
  await expect(preview.getByRole('cell', { name: /Acme CRM/ })).toBeVisible()
  await expect(preview.getByRole('button', { name: 'Edit row landing', exact: true })).toBeVisible()
  canvas.assertNoErrors()
})

test('clicking the next module property commits the previous value and preserves focus', async ({
  page
}) => {
  const canvas = await prepareExpansionModules(page, 'retained', ['modal'])
  await insertExpansionModule(page, 'modal')
  const title = page.getByRole('textbox', { name: 'Title', exact: true })
  const confirm = page.getByRole('textbox', { name: 'Confirm label', exact: true })
  await title.fill('CRM customer help')
  await confirm.click()
  await expect(confirm).toBeFocused()
  await confirm.fill('Understood')
  await title.click()
  expect(await selectedExpansionConfig(page)).toMatchObject({
    title: 'CRM customer help',
    confirmLabel: 'Understood'
  })
  await title.fill('Updated CRM help')
  await page.getByRole('checkbox', { name: 'Show cancel button', exact: true }).uncheck()
  expect(await selectedExpansionConfig(page)).toMatchObject({
    title: 'Updated CRM help',
    showCancelButton: false
  })
  canvas.assertNoErrors()
})
