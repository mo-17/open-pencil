import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { propertySection } from '#tests/helpers/properties'

const editor = useEditorSetupWithClear('/?test&no-rulers')

/** The live island a previewing canvas runs for a top-level layer. */
function island(layerId: string) {
  return editor.page.locator(`[data-island="${layerId}"]`)
}

async function startPreview() {
  await editor.page.keyboard.press('ControlOrMeta+Alt+Enter')
  await expect(editor.page.getByRole('button', { name: /Leave preview/ })).toBeVisible()
}

test('a Text field takes typing in preview without triggering shortcuts', async () => {
  const instanceId = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const graph = store.graph
    const pageId = store.state.currentPageId
    const component = graph.createNode('COMPONENT', pageId, {
      name: 'Field',
      x: 120,
      y: 120,
      width: 200,
      height: 36,
      cornerRadius: 6,
      fills: [
        { type: 'SOLID' as const, color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true }
      ],
      componentPropertyDefinitions: [
        { id: 'value', name: 'Value', type: 'TEXT', defaultValue: 'Name' }
      ]
    })
    graph.createNode('TEXT', component.id, {
      name: 'Value',
      x: 10,
      y: 10,
      width: 180,
      height: 16,
      text: 'Name',
      componentPropertyReferences: [{ propertyId: 'value', field: 'TEXT' }]
    })
    store.setBehaviour(component.id, {
      kind: 'textField',
      booleans: {},
      texts: { value: { propertyId: 'value' } },
      numbers: {},
      parts: {}
    })
    const instance = graph.createInstance(component.id, pageId, { x: 120, y: 220 })
    if (!instance) throw new Error('Instance not created')
    return instance.id
  })
  await editor.canvas.waitForRender()

  await startPreview()
  // A real input: typing, the caret, and selection are the browser's.
  const input = island(instanceId).locator('input')
  await expect(input).toHaveValue('Name')
  await input.click()
  await editor.page.keyboard.press('End')
  // R, T, and V are tool shortcuts while editing.
  await editor.page.keyboard.type(' Vera T')
  await editor.page.keyboard.press('Home')
  await editor.page.keyboard.press('Shift+ArrowRight')
  await editor.page.keyboard.type('S')
  await expect(input).toHaveValue('Same Vera T')
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.()?.state.activeTool
    })
  ).toBe('SELECT')
  await editor.page.getByRole('button', { name: /Leave preview/ }).click()
  await expect(island(instanceId)).toHaveCount(0)
})

test('a rectangle made a Textarea gets its text layer from the panel and takes typing', async () => {
  const componentId = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const component = store.graph.createNode('COMPONENT', store.state.currentPageId, {
      name: 'Component',
      x: 120,
      y: 120,
      width: 220,
      height: 120,
      fills: [
        {
          type: 'SOLID' as const,
          color: { r: 0.85, g: 0.85, b: 0.85, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })
    store.select([component.id])
    return component.id
  })
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Behaviour')
  await section.getByRole('button', { name: 'Add behaviour' }).click()
  await editor.page.getByRole('option', { name: /Textarea/ }).click()
  await expect(section.getByRole('status')).toHaveText('Still needed: Text.')
  await section.getByRole('button', { name: 'Add text layer' }).click()
  await expect(section.getByText('Ready', { exact: true })).toBeVisible()

  const instanceId = await editor.page.evaluate((id) => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    const instance = store?.graph.createInstance(id, store.state.currentPageId, { x: 120, y: 300 })
    return instance?.id ?? ''
  }, componentId)
  await startPreview()
  const field = island(instanceId).locator('textarea')
  await field.click()
  await editor.page.keyboard.press('End')
  await editor.page.keyboard.type(' typed')
  await editor.page.keyboard.press('Enter')
  await editor.page.keyboard.type('second line')
  await expect(field).toHaveValue('Text typed\nsecond line')
})
