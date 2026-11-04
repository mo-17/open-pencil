import { expect, test } from '@playwright/test'

import { withBusinessBoard } from '#tests/helpers/compiler/modules/business-board/browser'

test.setTimeout(90_000)

for (const marketplace of [false, true]) {
  for (const target of ['react', 'vue'] as const) {
    test(`${marketplace ? 'marketplace' : 'bundled'} ${target}: business records calculate cents, validate and stay shared across views`, async ({
      page
    }) => {
      await withBusinessBoard(
        page,
        target,
        async () => {
          const board = page.locator('[data-business-board]')
          const total = board.locator('[data-board-total]')
          await expect(board.getByRole('button', { name: 'Native entry', exact: true })).toHaveCSS(
            'border-radius',
            '24px'
          )
          await expect(board.getByRole('button', { name: 'Native entry', exact: true })).toHaveCSS(
            'font-size',
            '20px'
          )
          await board.getByRole('button', { name: 'Native entry', exact: true }).click()
          await expect(page.getByText('Native action ran', { exact: true })).toBeVisible()
          await expect(total).toContainText('7,200.00')
          await board.getByRole('spinbutton', { name: '数量 discovery', exact: true }).fill('3')
          await expect(total).toContainText('12,000.00')
          await board
            .getByRole('spinbutton', { name: '单价（分） discovery', exact: true })
            .fill('1.5')
          await expect(board.getByRole('alert')).toBeVisible()
          await expect(total).toContainText('12,000.00')
          await board
            .getByRole('spinbutton', { name: '单价（分） discovery', exact: true })
            .fill('101')
          await expect(total).toContainText('4,803.03')
          await board.getByRole('button', { name: '看板', exact: true }).click()
          await board
            .getByRole('combobox', { name: 'Interactive prototype status' })
            .selectOption('done')
          await expect(board.getByRole('region', { name: '已完成' })).toContainText(
            'Interactive prototype'
          )
          await board.getByRole('button', { name: '排期日历', exact: true }).click()
          await expect(board.locator('[data-board-day]')).toHaveCount(28)
          await expect(
            board
              .locator('[data-board-day]')
              .filter({ has: page.locator('time[datetime="2026-11-01"]') })
          ).toContainText('Interactive prototype')
          await board.getByRole('button', { name: '甘特图', exact: true }).click()
          await expect(
            board.getByRole('img', {
              name: 'Interactive prototype 2026-10-28 2026-11-03',
              exact: true
            })
          ).toBeVisible()
          await board.getByRole('button', { name: '明细表', exact: true }).click()
          await board.getByRole('button', { name: '添加记录', exact: true }).click()
          await expect(board.locator('[data-board-row]')).toHaveCount(4)
          await board.getByRole('button', { name: '还原设计数据', exact: true }).click()
          await expect(board.locator('[data-board-row]')).toHaveCount(3)
          await expect(total).toContainText('7,200.00')
          await page.setViewportSize({ width: 390, height: 844 })
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
          ).toBe(true)
        },
        marketplace
      )
    })
  }
}
