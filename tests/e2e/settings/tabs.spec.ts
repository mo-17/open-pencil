import { expect, test } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'

test('settings tabs associate panels and support vertical keyboard navigation', async ({
  page
}) => {
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await page.getByTestId('app-settings-trigger').click()
  const dialog = page.getByTestId('app-settings-dialog')
  const general = dialog.getByRole('tab', { name: 'General', exact: true })
  for (const tab of await dialog.getByRole('tab').all()) {
    await expect(tab).toHaveCSS('cursor', 'pointer')
  }
  await expect(general).toHaveAttribute('aria-selected', 'true')
  await expect(dialog).toHaveScreenshot('settings-tabs-general.png')
  await general.focus()
  for (const section of ['appearance', 'performance', 'plugins', 'toolbar', 'ai']) {
    await page.keyboard.press('ArrowDown')
    const tab = page.getByTestId(`settings-section-${section}`)
    await expect(tab).toBeFocused()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
  }
  const ai = page.getByTestId('settings-section-ai')
  await expect(ai).toBeFocused()
  await expect(ai).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.getByRole('tabpanel')).toHaveCount(1)
  await expect(page.getByTestId('settings-ai-panel')).toBeVisible()
  await expect(dialog.getByRole('tabpanel')).toHaveAttribute(
    'aria-labelledby',
    (await ai.getAttribute('id')) ?? ''
  )
  await ai.press('Home')
  await expect(general).toBeFocused()
  await expect(page.getByTestId('settings-general-panel')).toBeVisible()
  await general.press('End')
  await expect(page.getByTestId('settings-section-cloud')).toBeFocused()
  await expect(dialog.getByRole('tabpanel')).toHaveAttribute(
    'aria-labelledby',
    (await page.getByTestId('settings-section-cloud').getAttribute('id')) ?? ''
  )
  await page.keyboard.press('ArrowUp')
  await expect(page.getByTestId('settings-section-storage')).toBeFocused()
  await page.getByTestId('app-settings-done').click()
  await expect(dialog).not.toBeVisible()
})
