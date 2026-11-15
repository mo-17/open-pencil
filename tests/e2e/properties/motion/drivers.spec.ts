import { expect, test } from '#tests/e2e/fixtures'
import { readMotionActionSnapshot } from '#tests/helpers/motion'
import { chooseAppSelect, propertySection } from '#tests/helpers/properties'

import { useMotionPanelSetup } from './fixtures'

const { editor, createRectangles } = useMotionPanelSetup()

async function setupMotionActions() {
  return editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const page = store.graph.getNode(store.state.currentPageId)
    if (!page) throw new Error('Current page not found')

    const firstTarget = store.graph.createNode('RECTANGLE', page.id, {
      name: 'Card motion',
      x: 120,
      y: 120,
      width: 100,
      height: 80,
      motion: {
        version: 1,
        tracks: [
          {
            id: 'fade',
            trigger: 'mount',
            keyframes: [
              { offset: 0, opacity: 0 },
              { offset: 1, opacity: 1 }
            ],
            timing: { durationMs: 240 }
          }
        ]
      }
    })
    const secondTarget = store.graph.createNode('RECTANGLE', page.id, {
      name: 'Panel motion',
      x: 260,
      y: 120,
      width: 100,
      height: 80,
      motion: {
        version: 1,
        tracks: [
          {
            id: 'rise',
            trigger: 'click',
            keyframes: [
              { offset: 0, y: 0 },
              { offset: 1, y: -12 }
            ],
            timing: { durationMs: 320 }
          }
        ]
      }
    })
    store.graph.createNode('RECTANGLE', page.id, {
      name: 'No motion',
      x: 400,
      y: 120,
      width: 100,
      height: 80
    })
    const button = store.graph.createNode('BUTTON', page.id, {
      name: 'Motion controls',
      x: 120,
      y: 240,
      width: 160,
      height: 44
    })
    store.graph.updateNode(store.graph.rootId, {
      lowcodeWorkflows: [{ id: 'wf-motion', name: 'Motion workflow', actions: [] }]
    })
    store.select([button.id])
    store.requestRender()
    return {
      buttonId: button.id,
      firstTargetId: firstTarget.id,
      secondTargetId: secondTarget.id
    }
  })
}

test('authors and removes a bounded generated effect from the Motion panel', async () => {
  const [nodeId] = await createRectangles(1)
  await editor.canvas.waitForRender()

  const generated = propertySection(editor.page, 'Motion').getByTestId('motion-generated-effect')
  await generated.scrollIntoViewIfNeeded()
  await generated.getByTestId('motion-generated-effect-add').click()
  await generated.getByTestId('motion-generated-effect-preset').selectOption('particles')
  await generated.getByTestId('motion-generated-effect-seed').fill('42')
  await generated.getByTestId('motion-generated-effect-seed').blur()
  await generated.getByTestId('motion-generated-effect-reduced-motion').selectOption('disable')

  expect(
    await editor.page.evaluate((id) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(id)?.generatedEffect
    }, nodeId)
  ).toMatchObject({
    version: 1,
    params: { preset: 'particles' },
    uniforms: { seed: 42 },
    reducedMotion: { mode: 'disable' }
  })

  await generated.getByTestId('motion-generated-effect-remove').click()
  expect(
    await editor.page.evaluate((id) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(id)?.generatedEffect
    }, nodeId)
  ).toBeUndefined()
  await editor.canvas.undo()
  expect(
    await editor.page.evaluate((id) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(id)?.generatedEffect?.params.preset
    }, nodeId)
  ).toBe('particles')
})

test('authors, previews, and restores a continuous Motion driver from the panel', async () => {
  const fixture = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Driver owner',
      x: 80,
      y: 80,
      width: 360,
      height: 240
    })
    const target = store.graph.createNode('RECTANGLE', frame.id, {
      name: 'Driven card',
      x: 40,
      y: 40,
      width: 120,
      height: 80,
      motion: {
        version: 3,
        tracks: [
          {
            id: 'driver-progress',
            trigger: 'mount',
            keyframes: [
              { offset: 0, x: 0, opacity: 0.2 },
              { offset: 1, x: 120, opacity: 1 }
            ],
            timing: { durationMs: 500 },
            composition: { mode: 'replace' }
          }
        ]
      }
    })
    store.select([frame.id])
    store.requestRender()
    return { frameId: frame.id, targetId: target.id }
  })
  await editor.canvas.waitForRender()

  const drivers = editor.page.getByTestId('motion-drivers-panel')
  await drivers.scrollIntoViewIfNeeded()
  await drivers.getByTestId('motion-driver-add').click()
  await expect
    .poll(() =>
      editor.page.evaluate(({ frameId }) => {
        if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
        return window.openPencil?.getStore?.().graph.getNode(frameId)?.motionDrivers
      }, fixture)
    )
    .toMatchObject({ version: 1, drivers: [{ id: 'driver-1' }] })
  await chooseAppSelect(editor.page, drivers.getByTestId('motion-driver-source-kind'), 'Pointer')

  expect(
    await editor.page.evaluate(({ frameId }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(frameId)?.motionDrivers
    }, fixture)
  ).toMatchObject({
    version: 1,
    drivers: [
      {
        id: 'driver-1',
        source: { kind: 'pointer', axis: 'x', space: 'local' },
        target: { targetNodeId: fixture.targetId, trackId: 'driver-progress' }
      }
    ]
  })

  await drivers.getByTestId('motion-driver-preview').fill('0.65')
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().hasMotionPreview()
    })
  ).toBe(true)
  await drivers.getByTestId('motion-driver-preview-stop').click()
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().hasMotionPreview()
    })
  ).toBe(false)

  await drivers.getByTestId('motion-driver-delete').click()
  expect(
    await editor.page.evaluate(({ frameId }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(frameId)?.motionDrivers
    }, fixture)
  ).toBeUndefined()
  await editor.canvas.undo()
  expect(
    await editor.page.evaluate(({ frameId }) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().graph.getNode(frameId)?.motionDrivers
    }, fixture)
  ).toMatchObject({ drivers: [{ source: { kind: 'pointer' } }] })
})

test('authors Prototype navigation and an explicit Smart Match key from the Motion panel', async () => {
  const fixture = await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const source = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      name: 'Prototype source',
      x: 120,
      y: 120,
      width: 100,
      height: 80
    })
    const target = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Prototype destination',
      x: 280,
      y: 120,
      width: 160,
      height: 120
    })
    store.select([source.id])
    store.requestRender()
    return { sourceId: source.id, targetId: target.id }
  })
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  const prototype = section.getByTestId('motion-prototype-authoring')
  await prototype.scrollIntoViewIfNeeded()
  const transitionKey = prototype.getByTestId('motion-transition-key')
  await transitionKey.fill('shared-hero')
  await transitionKey.press('Enter')
  await prototype.getByTestId('motion-prototype-add').click()

  await prototype
    .locator(
      '[data-slot="prototype-connection-field"][data-connection-id="connection-1"][data-property="action"]'
    )
    .selectOption('navigate')
  await prototype
    .locator(
      '[data-slot="prototype-connection-field"][data-connection-id="connection-1"][data-property="target"]'
    )
    .selectOption(fixture.targetId)
  await prototype
    .locator(
      '[data-slot="prototype-connection-field"][data-connection-id="connection-1"][data-property="transition"]'
    )
    .selectOption('smartMatch')

  const authored = await editor.page.evaluate((sourceId) => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    const node = store?.graph.getNode(sourceId)
    return { prototype: node?.prototype, transitionKey: node?.transitionKey }
  }, fixture.sourceId)
  expect(authored.transitionKey).toBe('shared-hero')
  expect(authored.prototype?.connections[0]).toMatchObject({
    id: 'connection-1',
    trigger: { kind: 'click' },
    action: { kind: 'navigate', targetNodeId: fixture.targetId },
    transition: { kind: 'smartMatch', fallback: 'dissolve' },
    interruption: 'replace',
    playback: 'forward'
  })
})

test('event and workflow editors persist playMotion and stopMotion targets and tracks', async () => {
  const { buttonId, firstTargetId, secondTargetId } = await setupMotionActions()
  await editor.canvas.waitForRender()

  const events = editor.page.getByTestId('lowcode-events-section')
  await events.scrollIntoViewIfNeeded()
  await events.getByRole('button', { name: '+ Add action', exact: true }).click()
  const eventAction = events.getByTestId('lowcode-action-row')
  await eventAction.getByTestId('lowcode-action-kind').selectOption('playMotion')
  await expect(eventAction.getByTestId('lowcode-action-motion-target')).toHaveValue(firstTargetId)
  await expect(
    eventAction.getByTestId('lowcode-action-motion-target').locator('option')
  ).toHaveCount(2)
  await eventAction.getByTestId('lowcode-action-motion-target').selectOption(secondTargetId)
  await eventAction.getByTestId('lowcode-action-motion-track').selectOption('rise')

  expect(await readMotionActionSnapshot(editor.page, buttonId)).toMatchObject({
    events: {
      onClick: [{ kind: 'playMotion', targetNodeId: secondTargetId, trackId: 'rise' }]
    }
  })

  await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    store.select([])
    store.requestRender()
  })
  await editor.canvas.waitForRender()

  const workflows = editor.page.getByTestId('lowcode-workflows-section')
  await workflows.scrollIntoViewIfNeeded()
  const workflow = workflows.getByTestId('lowcode-workflow-row')
  await workflow.getByRole('button', { name: '+ Add action', exact: true }).click()
  const workflowAction = workflow.getByTestId('lowcode-action-row')
  await workflowAction.getByTestId('lowcode-action-kind').selectOption('stopMotion')
  await workflowAction.getByTestId('lowcode-action-motion-target').selectOption(secondTargetId)
  await workflowAction.getByTestId('lowcode-action-motion-track').selectOption('rise')

  expect(await readMotionActionSnapshot(editor.page, buttonId)).toMatchObject({
    workflows: [
      {
        id: 'wf-motion',
        actions: [{ kind: 'stopMotion', targetNodeId: secondTargetId, trackId: 'rise' }]
      }
    ]
  })
})
