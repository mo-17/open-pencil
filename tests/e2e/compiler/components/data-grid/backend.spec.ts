import { expect, test, type Route } from '@playwright/test'
import * as v from 'valibot'

import { withDataGridBackend } from '#tests/helpers/compiler/modules/data-grid/backend/browser'
import { GRID_CUSTOMER_IDS } from '#tests/helpers/compiler/modules/data-grid/backend/data'

for (const target of ['react', 'vue'] as const) {
  test(`${target}: selected backend record populates a form, validates and persists after reload`, async ({
    page
  }) => {
    test.setTimeout(90_000)
    await page.clock.install()
    let records = GRID_CUSTOMER_IDS.map((id, index) => ({
      id,
      title: index ? 'Boreal' : 'Acme',
      note: index ? 'Second customer' : 'Initial note'
    }))
    const held: { read?: Route } = {}
    let holdFirstRead = false
    let writes = 0
    let fail = false
    await page.route('**/api/notes**', async (route) => {
      const request = route.request()
      if (request.method() === 'GET') {
        const id = new URL(request.url()).pathname.split('/').at(-1)
        if (holdFirstRead && id === GRID_CUSTOMER_IDS[0]) {
          held.read = route
          holdFirstRead = false
          return
        }
        return route.fulfill({
          json:
            id === 'notes'
              ? { data: records, nextCursor: null }
              : records.find((row) => row.id === id)
        })
      }
      writes++
      if (fail) return route.fulfill({ status: 503, json: { message: 'Unavailable' } })
      const payload = v.parse(
        v.pipe(v.string(), v.parseJson(), v.object({ title: v.string(), note: v.string() })),
        request.postData() ?? ''
      )
      const id = new URL(request.url()).pathname.split('/').at(-1)
      records = records.map((row) => (row.id === id ? { ...row, ...payload } : row))
      return route.fulfill({ json: records.find((row) => row.id === id) })
    })
    await withDataGridBackend(page, target, async () => {
      await page.getByRole('button', { name: 'Load customers', exact: true }).click()
      const grid = page.locator('[data-openpencil-data-grid]')
      await expect(grid.getByRole('cell', { name: 'Acme', exact: true })).toBeVisible()
      await grid
        .getByRole('radio', { name: 'Select row ' + GRID_CUSTOMER_IDS[0], exact: true })
        .check()
      const name = page.getByRole('textbox', { name: 'Customer name', exact: true })
      const note = page.getByRole('textbox', { name: 'Follow-up note', exact: true })
      await expect(name).toHaveValue('Acme')
      await expect(note).toHaveValue('Initial note')
      await name.fill('')
      await page.getByRole('button', { name: 'Save customer', exact: true }).click()
      expect(writes).toBe(0)
      await name.fill('Acme renewed')
      await note.fill('Confirmed the revised proposal')
      fail = true
      await page.getByRole('button', { name: 'Save customer', exact: true }).click()
      await expect(page.getByText('Save failed; draft retained', { exact: true })).toBeVisible()
      await expect(note).toHaveValue('Confirmed the revised proposal')
      fail = false
      await page.clock.fastForward(350)
      await expect(page.locator('form')).toHaveAttribute('aria-busy', 'false')
      await page.getByRole('button', { name: 'Save customer', exact: true }).click()
      await expect(page.getByText('Saved to backend', { exact: true })).toBeVisible()
      await expect(page.getByText('Backend request failed.', { exact: true })).toHaveCount(0)
      await expect(grid.getByRole('cell', { name: 'Acme renewed', exact: true })).toBeVisible()
      expect(writes).toBe(2)
      await grid
        .getByRole('radio', { name: 'Select row ' + GRID_CUSTOMER_IDS[1], exact: true })
        .check()
      await expect(name).toHaveValue('Boreal')
      await expect(note).toHaveValue('Second customer')
      holdFirstRead = true
      await grid
        .getByRole('radio', { name: 'Select row ' + GRID_CUSTOMER_IDS[0], exact: true })
        .check()
      await expect.poll(() => held.read !== undefined).toBe(true)
      await grid
        .getByRole('radio', { name: 'Select row ' + GRID_CUSTOMER_IDS[1], exact: true })
        .check()
      await expect(name).toHaveValue('Boreal')
      if (!held.read) throw new Error('Expected a held customer detail read')
      await held.read.fulfill({
        json: { id: GRID_CUSTOMER_IDS[0], title: 'Late Acme', note: 'Stale read' }
      })
      await expect(name).toHaveValue('Boreal')
      await grid.getByRole('button', { name: 'Clear selection', exact: true }).click()
      await expect(name).toHaveValue('')
      await expect(note).toHaveValue('')
      await page.reload()
      await page.getByRole('button', { name: 'Load customers', exact: true }).click()
      await grid
        .getByRole('radio', { name: 'Select row ' + GRID_CUSTOMER_IDS[0], exact: true })
        .check()
      await expect(name).toHaveValue('Acme renewed')
      await expect(note).toHaveValue('Confirmed the revised proposal')
    })
  })
}

for (const target of ['react', 'vue'] as const) {
  test(`${target}: removing a different selected row preserves the active external form`, async ({
    page
  }) => {
    const rows = [...GRID_CUSTOMER_IDS, '10000000-0000-4000-8000-000000000003'].map(
      (id, index) => ({ id, title: 'Customer ' + index, note: 'Note ' + index })
    )
    await page.route('**/api/notes**', async (route) => {
      const id = new URL(route.request().url()).pathname.split('/').at(-1)
      await route.fulfill({
        json: id === 'notes' ? { data: rows, nextCursor: null } : rows.find((row) => row.id === id)
      })
    })
    await withDataGridBackend(
      page,
      target,
      async () => {
        await page.getByRole('button', { name: 'Load customers', exact: true }).click()
        const grid = page.locator('[data-openpencil-data-grid]')
        for (const row of rows)
          await grid.getByRole('checkbox', { name: 'Select row ' + row.id, exact: true }).check()
        const name = page.getByRole('textbox', { name: 'Customer name', exact: true })
        await expect(name).toHaveValue('Customer 2')
        await grid
          .getByRole('checkbox', { name: 'Select row ' + rows[1].id, exact: true })
          .uncheck()
        await expect(name).toHaveValue('Customer 2')
        await grid
          .getByRole('checkbox', { name: 'Select row ' + rows[2].id, exact: true })
          .uncheck()
        await expect(name).toHaveValue('Customer 0')
      },
      'multiple'
    )
  })
}
