import type { pluginAdminEntrySchema } from '#marketplace/accounts/schema'
import { uniq } from 'es-toolkit'
import type * as v from 'valibot'

import { MARKETPLACE_CATEGORY_LABELS, MARKETPLACE_PRESENTATION } from '../presentation'
import { adminElement as element } from './elements'

type Entry = v.InferOutput<typeof pluginAdminEntrySchema>
export function createDisplayEditor() {
  const fields = element('#plugin-display-fields', HTMLElement)
  const name = element('#plugin-display-name', HTMLInputElement)
  const summary = element('#plugin-display-summary', HTMLTextAreaElement)
  const categories = element('#plugin-display-categories', HTMLElement)
  function checked() {
    return [...categories.querySelectorAll<HTMLInputElement>('input:checked')].map(
      (input) => input.value
    )
  }
  return {
    open(entry: Entry) {
      name.value = entry.name
      summary.value = entry.displayRevision
        ? entry.summary
        : (MARKETPLACE_PRESENTATION[entry.pluginId]?.summary ?? entry.summary)
      categories.replaceChildren()
      const values = uniq([...entry.categories, ...Object.keys(MARKETPLACE_CATEGORY_LABELS)])
      for (const value of values) {
        const label = document.createElement('label'),
          input = document.createElement('input'),
          text = document.createElement('span')
        input.type = 'checkbox'
        input.value = value
        input.checked = entry.categories.includes(value)
        text.textContent = MARKETPLACE_CATEGORY_LABELS[value]
          ? `${MARKETPLACE_CATEGORY_LABELS[value]} · ${value}`
          : value
        label.append(input, text)
        categories.append(label)
      }
    },
    toggle(editing: boolean) {
      fields.hidden = !editing
      name.required = editing
      summary.required = editing
    },
    values() {
      if (!checked().length) throw new Error('请至少选择一个分类。')
      if (checked().length > 16) throw new Error('分类最多选择 16 项。')
      return { name: name.value.trim(), summary: summary.value.trim(), categories: checked() }
    },
    clear() {
      name.value = ''
      summary.value = ''
      categories.replaceChildren()
    }
  }
}
