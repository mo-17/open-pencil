import { expectDefined } from '@open-pencil/test-support/assert'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'
import { propertyField, propertyItems } from '#tests/helpers/properties'

const editor = useEditorSetup()

test.beforeEach(async () => {
  const picker = editor.page.locator('[data-picker-content]')
  if (await picker.isVisible().catch(() => false)) {
    await editor.page.keyboard.press('Escape')
    await expect(picker).toBeHidden()
  }
})

test('variable bind badge appears on fill', async () => {
  await editor.canvas.clearCanvas()
  await editor.canvas.drawRect(200, 200, 80, 80)

  await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const col = store.graph.createCollection('Colors')
    const v = store.graph.createVariable('brand-red', 'COLOR', col.id, { r: 1, g: 0, b: 0, a: 1 })
    const id = [...store.state.selectedIds][0]
    if (!id) return
    store.graph.bindVariable(id, 'fills/0/color', v.id)
    store.state.sceneVersion++
    store.requestRender()
  })
  await editor.canvas.waitForRender()

  await expect(propertyItems(editor.page, 'fills').first().getByText('brand-red')).toBeVisible()
  editor.canvas.assertNoErrors()
})

test('fill color can bind an existing variable', async () => {
  await editor.canvas.clearCanvas()
  await editor.canvas.drawRect(200, 200, 80, 80)

  const variableId = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const col = store.graph.createCollection('Colors')
    const variable = store.graph.createVariable('test-brand-red', 'COLOR', col.id, {
      r: 1,
      g: 0,
      b: 0,
      a: 1
    })
    store.state.sceneVersion++
    store.requestRender()
    return variable.id
  })
  await editor.canvas.waitForRender()

  const fillItem = propertyItems(editor.page, 'fills').first()
  await fillItem.getByLabel('Apply variable').click()
  await editor.page.getByText('test-brand-red', { exact: true }).click()
  await editor.canvas.waitForRender()

  await expect(fillItem.getByText('test-brand-red')).toBeVisible()
  const fillSwatch = fillItem.getByTestId('fill-picker-swatch')
  await expect(fillSwatch.locator('[data-slot="swatch"] > span')).toHaveCSS(
    'background-color',
    'rgb(255, 0, 0)'
  )
  await fillSwatch.click()
  const redInput = editor.page.getByRole('spinbutton', { name: 'Red' })
  await expect(redInput).toHaveValue('255')
  await redInput.fill('0')
  await redInput.press('Enter')
  await fillSwatch.click()
  await expect(editor.page.locator('[data-picker-content]')).toHaveCount(0)
  await editor.canvas.waitForRender()
  await expect(fillItem.getByText('test-brand-red')).toHaveCount(0)
  const undoLabel = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    return store.undo.undoLabel
  })
  expect(undoLabel).toBe('Change fill color')
  const boundVariableId = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    return id ? (store.getNode(id)?.boundVariables['fills/0/color'] ?? null) : null
  })
  expect(boundVariableId).toBeNull()

  await editor.canvas.undo()
  await editor.canvas.waitForRender()
  const undoLabelAfter = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    return store.undo.undoLabel
  })
  expect(undoLabelAfter).toBe('Bind variable')
  const restoredBinding = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    return id ? store.getNode(id)?.boundVariables['fills/0/color'] : undefined
  })
  expect(restoredBinding).toBe(variableId)
  await expect(fillItem.getByText('test-brand-red')).toBeVisible()
  editor.canvas.assertNoErrors()
})

test('bound fill picker opens non-destructively and Escape rolls back color edits', async () => {
  await editor.canvas.clearCanvas()
  await editor.canvas.drawRect(200, 200, 80, 80)

  const before = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const collection = store.graph.createCollection('Colors')
    const variable = store.graph.createVariable('rollback-brand', 'COLOR', collection.id, {
      r: 1,
      g: 0,
      b: 0,
      a: 1
    })
    const id = [...store.state.selectedIds][0]
    if (!id) throw new Error('Expected selected node')
    store.graph.bindVariable(id, 'fills/0/color', variable.id)
    store.state.sceneVersion++
    store.requestRender()
    const node = store.getNode(id)
    return { color: node?.fills[0]?.color, binding: node?.boundVariables['fills/0/color'] }
  })
  await editor.canvas.waitForRender()

  const fillItem = propertyItems(editor.page, 'fills').first()
  await fillItem.getByTestId('fill-picker-swatch').click()
  await expect(fillItem.getByText('rollback-brand')).toBeVisible()

  const opened = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    const node = id ? store.getNode(id) : null
    return { color: node?.fills[0]?.color, binding: node?.boundVariables['fills/0/color'] }
  })
  expect(opened).toEqual(before)

  const area = editor.page.locator('.cursor-crosshair').first()
  const box = expectDefined(await area.boundingBox(), 'color area bounds')
  await editor.page.mouse.click(box.x + box.width - 8, box.y + 8)
  await editor.page.keyboard.press('Escape')
  await editor.canvas.waitForRender()

  const after = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    const node = id ? store.getNode(id) : null
    return { color: node?.fills[0]?.color, binding: node?.boundVariables['fills/0/color'] }
  })
  expect(after).toEqual(before)
  await expect(fillItem.getByText('rollback-brand')).toBeVisible()
  editor.canvas.assertNoErrors()
})

test('fill color can create and bind a variable', async () => {
  await editor.canvas.clearCanvas()
  await editor.canvas.drawRect(200, 200, 80, 80)

  const fillItem = propertyItems(editor.page, 'fills').first()
  await fillItem.getByLabel('Apply variable').click()
  await expect(editor.page.getByText(/Create color variable from #?[0-9A-F]{6}/)).toBeVisible()
  await editor.page.getByText(/Create color variable from #?[0-9A-F]{6}/).click()
  await editor.page.getByPlaceholder('Variable name').fill('Surface/default')
  await editor.page.getByRole('button', { name: 'Create', exact: true }).click()
  await editor.canvas.waitForRender()

  await expect(fillItem.getByText('Surface/default')).toBeVisible()
  const boundVariable = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    if (!id) return null
    const node = store.getNode(id)
    const variableId = node?.boundVariables['fills/0/color']
    return variableId ? store.getVariable(variableId)?.name : null
  })
  expect(boundVariable).toBe('Surface/default')
  editor.canvas.assertNoErrors()
})

test('gradient stop color can bind, create, and detach variables', async () => {
  await editor.canvas.clearCanvas()
  await editor.canvas.drawRect(200, 200, 80, 80)

  await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const collection = store.graph.createCollection('Gradient Colors')
    store.graph.createVariable('Gradient/start', 'COLOR', collection.id, {
      r: 0,
      g: 0.5,
      b: 1,
      a: 1
    })
    const id = [...store.state.selectedIds][0]
    if (!id) throw new Error('No selected node')
    store.graph.updateNode(id, {
      fills: [
        {
          type: 'GRADIENT_LINEAR',
          color: { r: 1, g: 0, b: 0, a: 1 },
          visible: true,
          opacity: 1,
          gradientStops: [
            { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }
          ],
          gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 0, m12: 0.5 }
        }
      ]
    })
    store.state.sceneVersion++
    store.requestRender()
  })
  await editor.canvas.waitForRender()

  const fillSwatch = editor.page.getByTestId('fill-picker-swatch')
  async function openGradientStopEditor() {
    if (
      await editor.page
        .getByTestId('fill-picker-gradient-bar')
        .isVisible()
        .catch(() => false)
    )
      return
    await fillSwatch.click()
    await expect(editor.page.getByTestId('fill-picker-gradient-bar')).toBeVisible()
  }

  const stopRows = editor.page.locator('[data-slot="stop"]').filter({
    has: editor.page.locator('input[maxlength="6"]')
  })
  const firstStop = stopRows.nth(0)
  const applyVariable = firstStop.getByRole('button', { name: 'Apply variable', exact: true })
  const detachVariable = firstStop.getByRole('button', { name: 'Detach variable', exact: true })

  await openGradientStopEditor()
  await expect(stopRows).toHaveCount(2)
  await expect(firstStop).toHaveAttribute('data-selected', '')
  await expect(applyVariable).toBeVisible()

  await applyVariable.click()
  await editor.page.getByText('Gradient/start', { exact: true }).click()
  await editor.canvas.waitForRender()

  await openGradientStopEditor()
  await expect(detachVariable).toBeVisible()
  const boundExisting = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    return id ? (store.getNode(id)?.boundVariables['fills/0/gradientStops/0/color'] ?? null) : null
  })
  expect(boundExisting).not.toBeNull()

  await detachVariable.click()
  await editor.canvas.waitForRender()
  const detachedExisting = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    return id ? (store.getNode(id)?.boundVariables['fills/0/gradientStops/0/color'] ?? null) : null
  })
  expect(detachedExisting).toBeNull()

  await openGradientStopEditor()
  await applyVariable.click()
  await editor.page.getByText(/Create color variable from #?[0-9A-F]{6}/).click()
  await editor.page.getByPlaceholder('Variable name').fill('Gradient/created-stop')
  await editor.page.getByRole('button', { name: 'Create', exact: true }).click()
  await editor.canvas.waitForRender()

  await openGradientStopEditor()
  await expect(detachVariable).toBeVisible()
  const createdBinding = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    if (!id) return null
    const variableId = store.getNode(id)?.boundVariables['fills/0/gradientStops/0/color']
    return variableId ? store.getVariable(variableId)?.name : null
  })
  expect(createdBinding).toBe('Gradient/created-stop')

  const hexInput = firstStop.locator('input[maxlength="6"]')
  await hexInput.fill('00FF00')
  await hexInput.blur()
  await editor.canvas.waitForRender()

  await expect(detachVariable).toBeHidden()
  const directStop = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    const node = id ? store.getNode(id) : null
    return node
      ? {
          binding: node.boundVariables['fills/0/gradientStops/0/color'] ?? null,
          color: node.fills[0]?.gradientStops?.[0]?.color
        }
      : null
  })
  expect(directStop?.binding).toBeNull()
  expect(directStop?.color?.g).toBe(1)
  editor.canvas.assertNoErrors()
})

test('width can create, bind, and detach a number variable', async () => {
  await editor.canvas.clearCanvas()
  await editor.canvas.drawRect(200, 200, 80, 80)
  const widthField = propertyField(editor.page, 'width').and(
    editor.page.locator('[data-slot="root"]')
  )

  await widthField.getByLabel('Apply variable').click()
  await editor.page.getByText('Create number variable from 80').click()
  await editor.page.getByPlaceholder('Variable name').fill('Card/width')
  await editor.page.getByRole('button', { name: 'Create', exact: true }).click()
  await editor.canvas.waitForRender()

  await expect(widthField).toHaveAttribute('data-bound')
  const boundVariable = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    if (!id) return null
    const node = store.getNode(id)
    const variableId = node?.boundVariables.width
    return variableId ? store.getVariable(variableId)?.name : null
  })
  expect(boundVariable).toBe('Card/width')

  await widthField.focus()
  const widthInput = widthField.getByRole('spinbutton')
  await widthInput.fill('120')
  await widthInput.press('Enter')
  await editor.canvas.waitForRender()

  await expect(widthField).not.toHaveAttribute('data-bound')
  const directWidth = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = [...store.state.selectedIds][0]
    const node = id ? store.getNode(id) : null
    return node ? { width: node.width, binding: node.boundVariables.width ?? null } : null
  })
  expect(directWidth).toEqual({ width: 120, binding: null })
  editor.canvas.assertNoErrors()
})

test('bound NumberField detach edit is one undo step', async () => {
  await editor.canvas.clearCanvas()
  await editor.canvas.drawRect(200, 200, 80, 80)

  const field = propertyField(editor.page, 'cornerRadius')
  await field.getByLabel('Apply variable').click()
  await editor.page.getByText('Create number variable from 0').click()
  await editor.page.getByPlaceholder('Variable name').fill('Radius/default')
  await editor.page.getByRole('button', { name: 'Create', exact: true }).click()
  await editor.canvas.waitForRender()
  await expect(field).toHaveAttribute('data-bound')

  const readState = () =>
    editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('OpenPencil store not initialized')
      const id = [...store.state.selectedIds][0]
      const node = id ? store.getNode(id) : null
      const variableId = node?.boundVariables.cornerRadius
      return node
        ? {
            radius: node.cornerRadius,
            binding: variableId ? store.getVariable(variableId)?.name : null
          }
        : null
    })

  await field.click({ position: { x: 40, y: 13 } })
  const input = field.getByRole('spinbutton', { name: 'Radius' })
  await input.press('Tab')
  expect(await readState()).toEqual({ radius: 0, binding: 'Radius/default' })
  await editor.canvas.pressKey('Meta+z')
  await editor.canvas.waitForRender()
  expect(await readState()).toEqual({ radius: 0, binding: null })
  await editor.canvas.pressKey('Meta+Shift+z')
  await editor.canvas.waitForRender()
  expect(await readState()).toEqual({ radius: 0, binding: 'Radius/default' })

  await field.getByLabel('Apply variable').click()
  const variableSearch = editor.page
    .getByRole('dialog', { name: 'Apply variable' })
    .getByRole('textbox', { name: 'Search…', exact: true })
  await expect(variableSearch).toBeVisible()
  await variableSearch.press('Escape')
  expect(await readState()).toEqual({ radius: 0, binding: 'Radius/default' })

  await field.click({ position: { x: 40, y: 13 } })
  await input.fill('12')
  await input.press('Escape')
  await editor.canvas.waitForRender()
  expect(await readState()).toEqual({ radius: 0, binding: 'Radius/default' })

  await field.click({ position: { x: 40, y: 13 } })
  await input.fill('24')
  await input.press('Enter')
  await editor.canvas.waitForRender()
  expect(await readState()).toEqual({ radius: 24, binding: null })
  await editor.canvas.pressKey('Meta+z')
  await editor.canvas.waitForRender()
  expect(await readState()).toEqual({ radius: 0, binding: 'Radius/default' })
  editor.canvas.assertNoErrors()
})
