import { expect, test } from '#tests/e2e/fixtures'
import {
  insertExpansionModule,
  prepareExpansionModules,
  waitForExpansionPaint
} from '#tests/helpers/plugins/component-expansion'

test.use({ viewport: { width: 2400, height: 1200 } })

for (const renderer of ['retained', 'tiled'] as const) {
  for (const module of ['marketplace-catalog', 'course-player'] as const) {
    test(`${renderer}: ${module} exposes its authored canvas preview`, async ({ page }) => {
      test.setTimeout(60_000)
      const canvas = await prepareExpansionModules(page, renderer, [module])
      await insertExpansionModule(page, module)
      await waitForExpansionPaint(canvas, [25, 45, 42])
      await expect(canvas.canvas).toHaveScreenshot(`${renderer}-${module}-authored.png`)
    })
  }
}
