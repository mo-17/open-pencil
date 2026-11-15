import type { Page } from '@playwright/test'

import { readGeneratedBrowserFiles } from '#tests/helpers/compiler/browser-files'
import { withComponentTemplateFiles } from '#tests/helpers/compiler/components/templates/browser'

import type { UploadScenario } from './fixtures'

export async function withLocalUpload(
  page: Page,
  target: 'react' | 'vue',
  scenario: UploadScenario,
  run: () => Promise<void>
): Promise<void> {
  const source = `import {localUploadFixture} from './tests/helpers/compiler/components/upload/fixtures'; const output = localUploadFixture(${JSON.stringify(target)}, ${JSON.stringify(scenario)}); if(output.warnings.length) throw new Error(JSON.stringify(output.warnings)); process.stdout.write(JSON.stringify([...output.files]));`
  const files = readGeneratedBrowserFiles(source, 1 * 1024 * 1024)
  await withComponentTemplateFiles(page, target, new Map(files), run)
}

export async function chooseLocalFiles(page: Page, names: string[]): Promise<void> {
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose local files', exact: true }).click()
  const chooser = await chooserPromise
  await chooser.setFiles(
    names.map((name) => ({
      name,
      mimeType: name.endsWith('.txt') ? 'text/plain' : 'image/png',
      buffer: Buffer.from(name.startsWith('large') ? '123456789' : '123')
    }))
  )
}

/** Stable metadata mirrors reselecting the same on-disk file without reading it. */
export async function changeLocalFiles(page: Page, names: string[]): Promise<void> {
  await page.locator('input[type="file"]').evaluate((element, values) => {
    const transfer = new DataTransfer()
    for (const name of values) {
      transfer.items.add(new File(['123'], name, { type: 'text/plain', lastModified: 1000 }))
    }
    const input = element as HTMLInputElement
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, names)
}

export async function dragLocalFile(page: Page, kind: 'dragenter' | 'dragover' | 'drop') {
  return page.locator('[data-openpencil-upload-root]').evaluate((element, eventName) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['123'], 'dropped.txt', { type: 'text/plain', lastModified: 1000 }))
    const event = new DragEvent(eventName, {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer
    })
    element.dispatchEvent(event)
    return { prevented: event.defaultPrevented, dropEffect: transfer.dropEffect }
  }, kind)
}
