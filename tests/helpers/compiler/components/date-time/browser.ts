import type { Page } from '@playwright/test'

import { timeValidity, withTimeInputs } from '../time/browser'

export const dateTimeValidity = timeValidity

export function withDateTimeInputs(page: Page, target: 'react' | 'vue', run: () => Promise<void>) {
  return withTimeInputs(page, target, run, 'datetime-local')
}
