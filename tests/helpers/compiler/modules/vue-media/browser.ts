import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

export async function withVueMedia(page: Page, run: () => Promise<void>, devMode = true) {
  const source = `import {vueMediaBrowserFixture} from './tests/helpers/compiler/modules/vue-media/fixture';const output=vueMediaBrowserFixture(${devMode});if(output.warnings.length)throw new Error(JSON.stringify(output.warnings));process.stdout.write(JSON.stringify([...output.files]));`
  const files = readGeneratedBrowserFiles(source)
  await withComponentTemplateFiles(page, 'vue', new Map(files), run)
}
