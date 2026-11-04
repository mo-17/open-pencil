import { expect, test } from '@playwright/test'

import { withDataModules } from '#tests/helpers/compiler/modules/data-grid/browser'

for (const target of ['react', 'vue'] as const) {
  test(`${target}: local row forms validate, save and cancel without changing other customers`, async ({
    page
  }) => {
    test.setTimeout(90_000)
    await withDataModules(
      page,
      target,
      async () => {
        const grid = page.locator('[data-openpencil-data-grid]').first()
        await grid.getByRole('button', { name: 'Edit row row-0', exact: true }).click()
        const editor = grid.getByRole('region', { name: 'Edit row row-0', exact: true })
        await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Acme CRM')
        await editor.getByRole('textbox', { name: 'Score', exact: true }).fill('invalid')
        await editor.getByRole('button', { name: 'Save row', exact: true }).click()
        await expect(editor.getByRole('alert')).toBeVisible()
        await expect(grid.getByRole('cell', { name: 'Item 0', exact: false }).first()).toBeVisible()
        await editor.getByRole('textbox', { name: 'Score', exact: true }).fill('27')
        await editor.getByRole('button', { name: 'Save row', exact: true }).click()
        await expect(editor).toHaveCount(0)
        await expect(grid.getByRole('cell', { name: 'Acme CRM', exact: false })).toBeVisible()
        await expect(grid.getByRole('cell', { name: '27', exact: true })).toBeVisible()
        await expect(grid.getByRole('cell', { name: 'Item 1', exact: false }).first()).toBeVisible()
        await grid.getByRole('button', { name: 'Edit row row-0', exact: true }).click()
        await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Discard this draft')
        await editor.getByRole('button', { name: 'Cancel edit', exact: true }).click()
        await expect(grid.getByRole('cell', { name: 'Acme CRM', exact: false })).toBeVisible()
        await expect(grid.getByText('Discard this draft', { exact: true })).toHaveCount(0)
        await grid.getByRole('searchbox', { name: 'Filter Name', exact: true }).fill('Acme')
        await expect(grid.getByRole('navigation')).toContainText('1 rows')
      },
      'en',
      false,
      false,
      { allowRowEditing: true }
    )
  })
}
