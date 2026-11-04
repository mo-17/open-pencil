import { expect, test } from '@playwright/test'

import { successNotification } from '#tests/helpers/compiler/feedback/assertions'
import { mobileId } from '#tests/helpers/compiler/mobile/samples'
import { withMobileStarter } from '#tests/helpers/compiler/mobile/starter'

for (const target of ['react', 'vue'] as const) {
  test(`${target} notes validates integer edits and enum choices before saving`, async ({
    page
  }) => {
    await withMobileStarter(
      page,
      'notes',
      target,
      async ({ base, open }) => {
        const writes: unknown[] = []
        await page.route('**/*', async (route) => {
          if (!new URL(route.request().url()).pathname.startsWith(base + '/'))
            return route.continue()
          if (route.request().method() === 'GET')
            return route.fulfill({ json: { data: [], nextCursor: null } })
          const payload: unknown = route.request().postDataJSON()
          writes.push(payload)
          return route.fulfill({ json: { id: mobileId(20) } })
        })
        await open('main')
        const count = page.getByPlaceholder('quantity', { exact: true })
        const status = page.getByRole('combobox', { name: 'status', exact: true })
        const save = page.getByRole('button', { name: 'Save note', exact: true })
        await expect(count).toHaveValue('0')
        await expect(status).toHaveValue('')
        await status.selectOption('approved')
        await count.fill('')
        await save.click()
        await expect(count).toHaveAttribute('aria-invalid', 'true')
        expect(writes).toEqual([])
        await count.fill('2147483648')
        await save.click()
        await expect(count).toHaveAttribute('aria-invalid', 'true')
        expect(writes).toEqual([])
        await count.fill('1.5')
        await save.click()
        await expect(count).toHaveAttribute('aria-invalid', 'true')
        expect(writes).toEqual([])
        await count.fill('-2147483648')
        await status.selectOption('')
        await save.click()
        await expect(status).toHaveAttribute('aria-invalid', 'true')
        expect(writes).toEqual([])
        await status.selectOption('approved')
        await save.click()
        await expect
          .poll(() => writes)
          .toEqual([
            {
              title: '',
              content: '',
              quantity: -2147483648,
              status: 'approved',
              optional_quantity: null,
              optional_status: null
            }
          ])
        await expect(successNotification(page)).toContainText(/created/iu)
        await expect(count).toHaveValue('0')
        await expect(status).toHaveValue('')
      },
      'en',
      {
        fields: [
          {
            id: 'quantity',
            name: 'quantity',
            type: 'integer',
            nullable: false,
            default: { kind: 'literal', value: 0 }
          },
          { id: 'status', name: 'status', type: 'enum', enumId: 'status', nullable: false },
          {
            id: 'optional_quantity',
            name: 'optional_quantity',
            type: 'integer',
            nullable: true,
            default: { kind: 'literal', value: null }
          },
          {
            id: 'optional_status',
            name: 'optional_status',
            type: 'enum',
            enumId: 'status',
            nullable: true,
            default: { kind: 'literal', value: null }
          }
        ],
        enums: [{ id: 'status', name: 'status', values: ['pending', 'approved'] }]
      }
    )
  })
}
