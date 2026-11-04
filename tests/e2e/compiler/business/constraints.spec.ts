import { expect, test as base } from '@playwright/test'

import { fillExpansionAction } from '#tests/helpers/compiler/business/expansion/actions'
import { expansionActionFixture } from '#tests/helpers/compiler/business/expansion/fixtures'
import {
  finishBusinessRequest,
  withBusinessBrowser
} from '#tests/helpers/compiler/business/helpers'

type BusinessBrowserSession = Parameters<Parameters<typeof withBusinessBrowser>[3]>[0]

for (const target of ['react', 'vue'] as const) {
  const test = base.extend<{ business: BusinessBrowserSession }>({
    business: [
      async ({ page }, use) => {
        await withBusinessBrowser(page, 'enterprise-approvals', target, use)
      },
      { timeout: 90_000 }
    ]
  })
  test(`${target} approval integer amounts reject fractions before confirmation and allow immediate correction`, async ({
    page,
    business: session
  }) => {
    const screen = session.fixture.definition.pages.find(
      (entry) => entry.id === 'oa-expense-requests'
    )
    const action = screen?.actions.find((entry) => entry.commandId === 'create-oa-expense')
    if (!screen || !action) throw new Error('Missing expense action')
    const fixture = expansionActionFixture(session.fixture.application, screen, action)
    Object.assign(session.api.resources, fixture.resources)
    await session.open(screen.id)
    await page.getByRole('button', { name: action.label.en, exact: true }).click()
    await fillExpansionAction(page, action, fixture.values)
    const amount = page.getByPlaceholder('Requested amount (CNY cents)', { exact: true })
    await amount.fill('1.5')
    await page.clock.fastForward(350)
    await page.getByRole('button', { name: action.label.en, exact: true }).last().click()
    await expect(amount).toHaveAttribute('aria-invalid', 'true')
    await expect(
      page.getByText('Submit this request? ' + action.label.en, { exact: true })
    ).toHaveCount(0)
    expect(session.api.calls).toHaveLength(0)
    await amount.fill(String(fixture.values.amountCents))
    session.api.steps.push({
      commandId: action.commandId,
      payload: fixture.payload,
      result: fixture.selected
    })
    await page.getByRole('button', { name: action.label.en, exact: true }).last().click()
    await expect(
      page.getByText('Submit this request? ' + action.label.en, { exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: action.label.en, exact: true }).last().click()
    await expect.poll(() => session.api.calls.length).toBe(1)
    await finishBusinessRequest(page)
  })
}
