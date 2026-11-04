import { expect, test } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'
import {
  selectedExpansionConfig,
  selectedModuleClip,
  waitForExpansionPaint
} from '#tests/helpers/plugins/component-expansion'
import { readSelectedModule } from '#tests/helpers/plugins/module'
import {
  configureMarketplaceExportSource,
  routeSignedMarketplaceExportFixture
} from '#tests/helpers/settings/plugins/marketplace-export-fixture'

const PLUGIN_ID = 'marketplace.business-board'
test.use({ viewport: { width: 2160, height: 1200 } })
test.setTimeout(90_000)

test('signed marketplace workspace installs, survives reload, edits and paints through the module UI', async ({
  page
}) => {
  const publish = await routeSignedMarketplaceExportFixture(page, [PLUGIN_ID])
  await page.goto('/?test&no-rulers')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  await publish()
  await page.getByTestId('app-settings-trigger').click()
  await page.getByTestId('settings-section-plugins').click()
  await configureMarketplaceExportSource(page)
  await page.getByTestId('settings-plugins-view').getByText('Browse', { exact: true }).click()
  await page.getByTestId(`plugin-install-${PLUGIN_ID}`).click()
  await expect(page.getByTestId('plugin-package-review-dialog')).toBeVisible()
  await page.getByTestId('plugin-package-review-confirm').click()
  await page.getByTestId(`plugin-enabled-${PLUGIN_ID}`).click()
  await expect(page.getByTestId(`plugin-enabled-${PLUGIN_ID}`)).toBeChecked()
  await page.getByTestId('app-settings-done').click()
  await page.reload()
  await canvas.waitForInit()
  await page.getByTestId('toolbar-plugin-modules').click()
  await page.getByTestId(`toolbar-plugin-module-${PLUGIN_ID}-business-board`).click()
  await expect(page.getByTestId('module-props-panel')).toBeVisible()
  expect((await readSelectedModule(page)).module.pluginId).toBe(PLUGIN_ID)
  const original = await selectedExpansionConfig(page)
  await page
    .getByRole('textbox', { name: 'Item name', exact: true })
    .fill('Marketplace delivery plan')
  expect(await selectedExpansionConfig(page)).toEqual(original)
  await page.getByRole('button', { name: 'Apply records', exact: true }).click()
  expect((await selectedExpansionConfig(page)).records).toEqual(
    expect.arrayContaining([expect.objectContaining({ title: 'Marketplace delivery plan' })])
  )
  expect((await readSelectedModule(page)).module.pluginId).toBe(PLUGIN_ID)
  await waitForExpansionPaint(canvas, [30, 64, 175])
  await expect(page).toHaveScreenshot('marketplace-business-board.png', {
    clip: await selectedModuleClip(page),
    animations: 'disabled',
    maxDiffPixelRatio: 0
  })
  canvas.assertNoErrors()
})
