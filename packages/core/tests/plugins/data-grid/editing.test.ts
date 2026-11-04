import { expect, test } from 'bun:test'

import { createDataGridModuleInstance, resolveDataGridModule } from '#core/plugins/data-grid'

test('row editing is opt-in and legacy configurations remain readable', () => {
  const module = createDataGridModuleInstance()
  expect(module.config.allowRowEditing).toBe(false)
  const legacy = structuredClone(module)
  Reflect.deleteProperty(legacy.config, 'allowRowEditing')
  Reflect.deleteProperty(legacy.config, 'showCsvTools')
  const resolved = resolveDataGridModule(legacy)
  expect(resolved?.ok && resolved.config.allowRowEditing).toBe(false)
  expect(createDataGridModuleInstance({ allowRowEditing: true }).config.allowRowEditing).toBe(true)
  expect(() => createDataGridModuleInstance({ allowRowEditing: 'true' })).toThrow()
})
