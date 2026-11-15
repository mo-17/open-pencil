import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createAITools, resetRunSteps } from '@/app/ai/tools'
import { createCodePenStaticEvidence, getCodePenAIManager } from '@/app/codepen'
import { createEditorStore } from '@/app/editor/session'

type ExecutableTool = {
  execute(
    args: Record<string, unknown>,
    execution?: { abortSignal?: AbortSignal; toolCallId?: string }
  ): Promise<unknown>
}

let previousWindow: typeof globalThis.window | undefined

beforeEach(() => {
  previousWindow = globalThis.window
  Object.assign(globalThis, { window: { innerWidth: 1200, innerHeight: 800 } })
})

afterEach(() => {
  if (previousWindow) Object.assign(globalThis, { window: previousWindow })
  else Reflect.deleteProperty(globalThis, 'window')
})

function executable(tools: ReturnType<typeof createAITools>, name: string): ExecutableTool {
  return tools[name] as ExecutableTool
}

async function switchPageWithPresentation(
  store: ReturnType<typeof createEditorStore>,
  pageId: string
): Promise<void> {
  const stop = store.onPreparationEvent('preparation:updated', (preparation) => {
    if (preparation.phase === 'preparing-render') {
      store.preparationController.acknowledgePresentation(store.state)
    }
  })
  try {
    await store.switchPage(pageId)
  } finally {
    stop()
  }
}

describe('AI tool history', () => {
  test('blocks live mutation tools while a CodePen shadow reconstruction is active', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    const manager = getCodePenAIManager(store)
    const evidence = await createCodePenStaticEvidence({
      penURL: 'https://codepen.io/openpencil/pen/safeshadow',
      sources: {
        html: '<main><h1>Reference</h1></main>',
        css: 'main { display: block; }',
        js: ''
      }
    })
    const registered = await manager.registerEvidence(evidence)
    const draft = await manager.createShadowDraft(registered.evidenceDigest)
    const render = executable(createAITools(store), 'render')

    await expect(
      render.execute({ jsx: '<Rectangle name="Must stay detached" w={100} h={80} />' })
    ).resolves.toEqual({
      error:
        'Live-document mutation tools are disabled while a CodePen shadow reconstruction is active. Seal, review, or discard the shadow draft first.'
    })
    expect(store.graph.getNode(store.state.currentPageId)?.childIds).toEqual([])

    await manager.discardShadowDraft({
      draftId: draft.draftId,
      evidenceDigest: draft.evidenceDigest
    })
    await render.execute({ jsx: '<Rectangle name="Allowed after discard" w={100} h={80} />' })
    expect(store.graph.getNode(store.state.currentPageId)?.childIds).toHaveLength(1)
  })

  test('records separate reply calls as individually undoable changes', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const render = executable(createAITools(store), 'render')
    await render.execute(
      { jsx: '<Rectangle name="First AI shape" w={100} h={80} />' },
      { toolCallId: 'first' }
    )
    await render.execute(
      { jsx: '<Rectangle name="Second AI shape" x={120} w={100} h={80} />' },
      { toolCallId: 'second' }
    )
    const pageId = store.state.currentPageId
    expect(store.graph.getChildren(pageId)).toHaveLength(2)
    expect(store.undo.undoLabel).toBe('AI: render')
    store.undo.undo()
    expect(store.graph.getChildren(pageId).map((node) => node.name)).toEqual(['First AI shape'])
    store.undo.undo()
    expect(store.graph.getChildren(pageId)).toEqual([])
    store.undo.redo()
    store.undo.redo()
    expect(store.graph.getChildren(pageId)).toHaveLength(2)
  })

  test('undo restores the AI transaction page after switching pages', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const render = executable(createAITools(store), 'render')
    const firstPageId = store.state.currentPageId

    await render.execute({ jsx: '<Rectangle name="First page AI" w={100} h={80} />' })
    const secondPageId = store.addPage('Second page')
    await switchPageWithPresentation(store, secondPageId)
    store.undo.undo()

    expect(store.state.currentPageId).toBe(secondPageId)
    expect(store.graph.getNode(firstPageId)?.childIds).toEqual([])
  })

  test('does not coalesce across an intervening manual history entry', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const render = executable(createAITools(store), 'render')
    const pageId = store.state.currentPageId

    await render.execute({ jsx: '<Rectangle name="First AI" w={100} h={80} />' })
    const manual = store.graph.createNode('RECTANGLE', pageId, { name: 'Manual edit' })
    store.pushUndoEntry({
      label: 'Manual edit',
      forward: () => undefined,
      inverse: () => store.graph.deleteNode(manual.id)
    })
    await render.execute({ jsx: '<Rectangle name="Second AI" w={100} h={80} />' })

    store.undo.undo()
    const names = store.graph.getChildren(pageId).map((node) => node.name)
    expect(names).toContain('First AI')
    expect(names).toContain('Manual edit')
    expect(names).not.toContain('Second AI')
  })

  test('keeps a manual edit after a completed eval in its own undo entry', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const pageId = store.state.currentPageId
    const target = store.graph.createNode('RECTANGLE', pageId, { name: 'Before' })
    const update = executable(createAITools(store), 'eval')
    let manualNodeId = ''
    setTimeout(() => {
      const manual = store.graph.createNode('RECTANGLE', pageId, { name: 'Manual during AI' })
      manualNodeId = manual.id
      store.pushUndoEntry({
        label: 'Manual during AI',
        forward: () => undefined,
        inverse: () => store.graph.deleteNode(manual.id)
      })
    }, 0)

    await update.execute({ code: `figma.getNodeById('${target.id}').name = 'After'` })
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })

    expect(store.graph.getNode(target.id)?.name).toBe('After')
    expect(store.graph.getNode(manualNodeId)?.name).toBe('Manual during AI')
    expect(store.undo.undoLabel).toBe('Manual during AI')
    store.undo.undo()
    expect(store.graph.getNode(manualNodeId)).toBeUndefined()
    expect(store.graph.getNode(target.id)?.name).toBe('After')
  })

  test('a late cancellation preserves a completed eval and the next manual edit', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const pageId = store.state.currentPageId
    const target = store.graph.createNode('RECTANGLE', pageId, { name: 'Before' })
    const update = executable(createAITools(store), 'eval')
    const controller = new AbortController()
    let manualNodeId = ''
    setTimeout(() => {
      const manual = store.graph.createNode('RECTANGLE', pageId, { name: 'Manual during cancel' })
      manualNodeId = manual.id
      store.pushUndoEntry({
        label: 'Manual during cancel',
        forward: () => undefined,
        inverse: () => store.graph.deleteNode(manual.id)
      })
      controller.abort()
    }, 0)

    const error = await update
      .execute(
        { code: `figma.getNodeById('${target.id}').name = 'After'` },
        { abortSignal: controller.signal }
      )
      .catch((reason: Error) => reason)

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(error).toBe('After')
    expect(controller.signal.aborted).toBe(true)
    expect(store.graph.getNode(target.id)?.name).toBe('After')
    expect(store.graph.getNode(manualNodeId)?.name).toBe('Manual during cancel')
    expect(store.undo.undoLabel).toBe('Manual during cancel')
    store.undo.undo()
    expect(store.graph.getNode(manualNodeId)).toBeUndefined()
    expect(store.graph.getNode(target.id)?.name).toBe('After')
  })

  test('keeps a single-page batch update in page-scoped history', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const target = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      name: 'Before'
    })
    const originalSnapshotDocument = store.snapshotDocument
    let documentSnapshots = 0
    store.snapshotDocument = () => {
      documentSnapshots++
      return originalSnapshotDocument()
    }
    const batch = executable(createAITools(store), 'batch_update')

    await batch.execute({
      operations: JSON.stringify([{ id: target.id, props: { name: 'After' } }])
    })

    expect(store.graph.getNode(target.id)?.name).toBe('After')
    expect(documentSnapshots).toBe(0)
    store.undo.undo()
    expect(store.graph.getNode(target.id)?.name).toBe('Before')
  })

  test('cancels generated nodes and keeps a concurrent manual edit undoable', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const render = executable(createAITools(store), 'render')
    const controller = new AbortController()
    const children = Array.from(
      { length: 180 },
      (_, index) => `<Rectangle name="Item ${index}" w={20} h={20} />`
    ).join('')
    let manualNodeId = ''
    setTimeout(() => {
      manualNodeId = store.graph.runOutsideEdits(() =>
        store.createShape('RECTANGLE', 0, 0, 20, 20, store.state.currentPageId, 'Manual during AI')
      )
      controller.abort()
    }, 0)

    const error = await render
      .execute(
        { jsx: `<Frame name="Cancelled">${children}</Frame>` },
        { abortSignal: controller.signal }
      )
      .catch((reason: Error) => reason)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).name).toBe('AbortError')
    expect(store.graph.getNode(store.state.currentPageId)?.childIds).toEqual([manualNodeId])
    expect(store.graph.getNode(manualNodeId)?.name).toBe('Manual during AI')
    store.undo.undo()
    expect(store.graph.getChildren(store.state.currentPageId)).toEqual([])
    store.undo.redo()
    expect(store.graph.getChildren(store.state.currentPageId).map((node) => node.name)).toEqual([
      'Manual during AI'
    ])
  })

  test('undo and redo restore document-level lowcode metadata', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const setStates = executable(createAITools(store), 'set_doc_states')

    await setStates.execute({
      states_json: JSON.stringify([
        { id: 'doc-count', name: 'count', type: 'number', defaultValue: 0 }
      ])
    })
    expect(store.graph.getNode(store.graph.rootId)?.lowcodeDocumentState).toHaveLength(1)

    store.undo.undo()
    expect(store.graph.getNode(store.graph.rootId)?.lowcodeDocumentState).toBeUndefined()

    store.undo.redo()
    expect(store.graph.getNode(store.graph.rootId)?.lowcodeDocumentState).toHaveLength(1)
  })

  test('does not restore or create history for a rejected validation result', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    let restoreCount = 0
    const restore = store.restorePageFromSnapshot
    store.restorePageFromSnapshot = (...args) => {
      restoreCount++
      return restore(...args)
    }
    const setStates = executable(createAITools(store), 'set_doc_states')

    const result = (await setStates.execute({ states_json: '{invalid json' })) as {
      ok?: boolean
    }

    expect(result.ok).toBe(false)
    expect(restoreCount).toBe(0)
    expect(store.undo.canUndo).toBe(false)
  })

  test('eval uses a document snapshot so page creation is undoable', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const evaluate = executable(createAITools(store), 'eval')

    await evaluate.execute({ code: 'figma.createPage(); return { ok: true }' })
    expect(store.graph.getPages()).toHaveLength(2)

    store.undo.undo()
    expect(store.graph.getPages()).toHaveLength(1)

    store.undo.redo()
    expect(store.graph.getPages()).toHaveLength(2)
  })

  test('resolves a node target on another page for undo', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const firstPageId = store.state.currentPageId
    const secondPage = store.graph.addPage('Second page')
    const target = store.graph.createNode('RECTANGLE', secondPage.id, { name: 'Before' })
    const update = executable(createAITools(store), 'update_node')

    await update.execute({ id: target.id, name: 'After' })
    expect(store.graph.getNode(target.id)?.name).toBe('After')

    store.undo.undo()
    expect(store.state.currentPageId).toBe(firstPageId)
    expect(store.graph.getNode(target.id)?.name).toBe('Before')
  })

  test('document undo preserves a later valid page and selection', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const secondPage = store.graph.addPage('Second page')
    const selected = store.graph.createNode('RECTANGLE', secondPage.id, { name: 'Selected' })
    const evaluate = executable(createAITools(store), 'eval')

    await evaluate.execute({ code: 'figma.createPage(); return { ok: true }' })
    const createdPageId = store.graph.getPages().at(-1)?.id
    await switchPageWithPresentation(store, secondPage.id)
    store.select([selected.id])
    store.undo.undo()

    expect(store.state.currentPageId).toBe(secondPage.id)
    expect(store.state.selectedIds).toEqual(new Set([selected.id]))
    expect(store.graph.getNode(createdPageId ?? '')).toBeUndefined()
  })

  test('eval detects variable map changes that do not emit node events', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const evaluate = executable(createAITools(store), 'eval')

    await evaluate.execute({
      code: "figma.variables.createVariableCollection('Temporary'); return { ok: true }"
    })
    expect(store.graph.variableCollections.size).toBe(1)

    store.undo.undo()
    expect(store.graph.variableCollections.size).toBe(0)
  })

  test('uses a document snapshot when deleting a page and protects the last page', async () => {
    const store = createEditorStore()
    store.aiFlashDone = () => undefined
    resetRunSteps(store)
    const remove = executable(createAITools(store), 'delete_nodes')
    const firstPageId = store.state.currentPageId
    const secondPage = store.graph.addPage('Second page')

    await remove.execute({ ids: [secondPage.id] })
    expect(store.graph.getPages().map((page) => page.id)).toEqual([firstPageId])
    store.undo.undo()
    expect(store.graph.getPages().map((page) => page.id)).toEqual([firstPageId, secondPage.id])

    store.undo.redo()
    await expect(remove.execute({ ids: [firstPageId] })).resolves.toHaveProperty('error')
    expect(store.graph.getPages().map((page) => page.id)).toEqual([firstPageId])
  })
})
