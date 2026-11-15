import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

import type { MapPDFFixtureKind } from './fixture'

export async function withMapPDFModule(
  page: Page,
  kind: MapPDFFixtureKind,
  devMode: boolean,
  run: () => Promise<void>
): Promise<void> {
  const source = `import {mapPDFFixture} from './tests/helpers/compiler/modules/map-pdf/fixture';const output=mapPDFFixture(${JSON.stringify(kind)},${devMode},true);if(output.warnings.length)throw new Error(JSON.stringify(output.warnings));process.stdout.write(JSON.stringify([...output.files]));`
  const files = new Map(readGeneratedBrowserFiles(source))
  await withComponentTemplateFiles(page, 'vue', files, run)
}
