import { expect, type Page } from '@playwright/test'

export async function submitBusinessAction(page: Page, label: string): Promise<void> {
  await page.clock.fastForward(350)
  await page.getByRole('button', { name: label, exact: true }).last().click()
  await expect(page.getByText('Submit this request? ' + label, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: label, exact: true }).last().click()
}

export async function finishBusinessRequest(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Finish reviewed request', exact: true }).click()
  await page.getByRole('button', { name: /^(OK|Confirm)$/u }).click()
  await expect(
    page.getByRole('button', { name: 'Finish reviewed request', exact: true })
  ).toHaveCount(0)
}
