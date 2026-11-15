import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { createComponentSyncScheduler } from '#core/editor/components/sync'
import {
  registerOriginalArchiveRequest,
  releaseFigPopulationWorker,
  requestOriginalArchive
} from '#core/kiwi/fig/population/client'
import { applyFigPopulationDelta } from '#core/kiwi/fig/population/delta'
import { computeAllLayouts } from '#core/layout'

import { hydrationDelta } from './fixture'

describe('FIG session ownership during hydration and derived edits', () => {
  test('keeps the original archive valid across trusted hydration create and update events', async () => {
    const graph = new SceneGraph()
    const archive = new Uint8Array([1, 2, 3])
    registerOriginalArchiveRequest(graph, async () => archive)

    applyFigPopulationDelta(graph, hydrationDelta(graph, { create: true }))

    expect(graph.getNode('hydrated-node')?.name).toBe('Hydrated node')
    await expect(requestOriginalArchive(graph)).resolves.toBe(archive)
    releaseFigPopulationWorker(graph)
  })

  test('does not let hydration provenance escape into a listener-authored update', async () => {
    const graph = new SceneGraph()
    let authored = false
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))
    const unbind = graph.onNodeEvents({
      updated: (_id, _changes, origin) => {
        if (origin !== 'source-hydration' || authored) return
        authored = true
        graph.updateNode(graph.rootId, { name: 'Authored during hydration' })
      }
    })

    applyFigPopulationDelta(graph, hydrationDelta(graph))
    unbind()

    expect(authored).toBe(true)
    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('accepts trusted hydration while an original archive request is pending', async () => {
    const graph = new SceneGraph()
    let resolveArchive: (bytes: Uint8Array) => void = () => {
      throw new Error('Archive request did not start')
    }
    registerOriginalArchiveRequest(
      graph,
      () =>
        new Promise<Uint8Array>((resolve) => {
          resolveArchive = resolve
        })
    )
    const request = requestOriginalArchive(graph)

    applyFigPopulationDelta(graph, hydrationDelta(graph, { create: true }))
    const archive = new Uint8Array([1, 2, 3])
    resolveArchive(archive)

    await expect(request).resolves.toBe(archive)
    releaseFigPopulationWorker(graph)
  })

  test('does not let later trusted hydration revive an archive invalidated by an authored edit', async () => {
    const graph = new SceneGraph()
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))

    graph.updateNode(graph.rootId, { name: 'Authored first' })
    applyFigPopulationDelta(graph, hydrationDelta(graph, { create: true }))

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('keeps the archive valid through queued structural component sync from hydration', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const component = graph.createNode('COMPONENT', page.id, {
      name: 'Button'
    })
    const instance = graph.createInstance(component.id, page.id)
    if (!instance) throw new Error('Expected instance')
    const scheduler = createComponentSyncScheduler(
      () => graph,
      () => undefined
    )
    const unbind = graph.onNodeEvents({
      created: (node) => scheduler.scheduleComponentSync(node.id),
      updated: (id) => scheduler.scheduleComponentSync(id)
    })
    const archive = new Uint8Array([1, 2, 3])
    registerOriginalArchiveRequest(graph, async () => archive)
    const child = {
      ...structuredClone(component),
      id: 'hydrated-component-child',
      type: 'RECTANGLE',
      name: 'Hydrated child',
      parentId: component.id,
      childIds: []
    } as SceneNode

    applyFigPopulationDelta(graph, {
      created: [[child.id, child]],
      updated: [],
      deleted: [],
      populatedRootIds: [page.id]
    })
    // Imported-state replay already carries its own component tree; schedule the
    // separate editor synchronization after that replay has completed.
    scheduler.scheduleComponentSync(component.id)
    await Promise.resolve()
    unbind()

    expect(graph.getChildren(instance.id).some((node) => node.componentId === child.id)).toBe(true)
    await expect(requestOriginalArchive(graph)).resolves.toBe(archive)
    releaseFigPopulationWorker(graph)
  })

  test('stays invalid when an authored component edit triggers the same queued sync', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const component = graph.createNode('COMPONENT', page.id, {
      name: 'Button'
    })
    const instance = graph.createInstance(component.id, page.id)
    if (!instance) throw new Error('Expected instance')
    const scheduler = createComponentSyncScheduler(
      () => graph,
      () => undefined
    )
    const unbind = graph.onNodeEvents({
      updated: (id) => scheduler.scheduleComponentSync(id)
    })
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))

    graph.updateNode(component.id, { width: component.width + 1 })
    await Promise.resolve()
    unbind()

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('does not let component-sync provenance escape into a listener-authored update', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const component = graph.createNode('COMPONENT', page.id, {
      name: 'Button'
    })
    const instance = graph.createInstance(component.id, page.id)
    if (!instance) throw new Error('Expected instance')
    const scheduler = createComponentSyncScheduler(
      () => graph,
      () => undefined
    )
    let authored = false
    const unbind = graph.onNodeEvents({
      created: (node, origin) => {
        scheduler.scheduleComponentSync(node.id)
        if (origin !== 'derived-component-sync' || authored) return
        authored = true
        graph.updateNode(graph.rootId, {
          name: 'Authored during component sync'
        })
      }
    })
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))
    const child = {
      ...structuredClone(component),
      id: 'hydrated-component-listener-child',
      type: 'RECTANGLE',
      name: 'Hydrated child',
      parentId: component.id,
      childIds: []
    } as SceneNode

    applyFigPopulationDelta(graph, {
      created: [[child.id, child]],
      updated: [],
      deleted: [],
      populatedRootIds: [page.id]
    })
    // Imported-state replay already carries its own component tree; schedule the
    // separate editor synchronization after that replay has completed.
    scheduler.scheduleComponentSync(component.id)
    await Promise.resolve()
    unbind()

    expect(authored).toBe(true)
    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('drops a queued component-sync batch when the editor graph identity changes', async () => {
    const graphA = new SceneGraph()
    const pageA = graphA.getPages()[0]
    if (!pageA) throw new Error('Expected first page')
    const componentA = graphA.createNodeWithId('shared-component', 'COMPONENT', pageA.id)

    const graphB = new SceneGraph()
    const pageB = graphB.getPages()[0]
    if (!pageB) throw new Error('Expected second page')
    const componentB = graphB.createNodeWithId('shared-component', 'COMPONENT', pageB.id)
    const instanceB = graphB.createInstance(componentB.id, pageB.id)
    if (!instanceB) throw new Error('Expected second instance')
    graphB.createNode('RECTANGLE', componentB.id, { name: 'Unsynced child' })

    let currentGraph = graphA
    const scheduler = createComponentSyncScheduler(
      () => currentGraph,
      () => undefined
    )
    scheduler.scheduleComponentSync(componentA.id)
    currentGraph = graphB
    const archive = new Uint8Array([1, 2, 3])
    registerOriginalArchiveRequest(graphB, async () => archive)

    await Promise.resolve()

    expect(graphB.getChildren(instanceB.id)).toHaveLength(0)
    await expect(requestOriginalArchive(graphB)).resolves.toBe(archive)
    releaseFigPopulationWorker(graphB)
  })

  test('does not expose component-sync provenance to an authored render callback', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const component = graph.createNode('COMPONENT', page.id, {
      name: 'Button'
    })
    const instance = graph.createInstance(component.id, page.id)
    if (!instance) throw new Error('Expected instance')
    let rendered = false
    const scheduler = createComponentSyncScheduler(
      () => graph,
      () => {
        rendered = true
        graph.updateNode(graph.rootId, {
          name: 'Authored from render listener'
        })
      }
    )
    const unbind = graph.onNodeEvents({
      created: (node) => scheduler.scheduleComponentSync(node.id)
    })
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))
    const child = {
      ...structuredClone(component),
      id: 'hydrated-component-render-child',
      type: 'RECTANGLE',
      name: 'Hydrated child',
      parentId: component.id,
      childIds: []
    } as SceneNode

    applyFigPopulationDelta(graph, {
      created: [[child.id, child]],
      updated: [],
      deleted: [],
      populatedRootIds: [page.id]
    })
    // Imported-state replay already carries its own component tree; schedule the
    // separate editor synchronization after that replay has completed.
    scheduler.scheduleComponentSync(component.id)
    await Promise.resolve()
    unbind()

    expect(rendered).toBe(true)
    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('keeps the original archive valid after derived auto-layout writes', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const frame = graph.createNode('FRAME', page.id, {
      width: 100,
      height: 40,
      layoutMode: 'HORIZONTAL',
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED',
      paddingLeft: 10
    })
    const child = graph.createNode('RECTANGLE', frame.id, {
      x: 99,
      width: 20,
      height: 20
    })
    const archive = new Uint8Array([1, 2, 3])
    registerOriginalArchiveRequest(graph, async () => archive)

    graph.applyDerivedLayoutDuring(() => computeAllLayouts(graph, frame.id))

    expect(child.x).toBe(10)
    await expect(requestOriginalArchive(graph)).resolves.toBe(archive)
    releaseFigPopulationWorker(graph)
  })

  test('invalidates authored node updates even when wrapped in a layout scope', async () => {
    const graph = new SceneGraph()
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))

    graph.withLayoutMutations(() => graph.updateNode(graph.rootId, { name: 'Authored edit' }))

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('invalidates a listener-authored geometry update during a derived layout event', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const frame = graph.createNode('FRAME', page.id, {
      width: 100,
      height: 40,
      layoutMode: 'HORIZONTAL',
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED'
    })
    const laidOut = graph.createNode('RECTANGLE', frame.id, {
      x: 99,
      width: 20,
      height: 20
    })
    const authored = graph.createNode('RECTANGLE', page.id, {
      x: 1,
      width: 20,
      height: 20
    })
    let edited = false
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))
    const unbind = graph.onNodeEvents({
      updated: (id, _changes, origin) => {
        if (id !== laidOut.id || origin !== 'derived-layout' || edited) return
        edited = true
        graph.updateNode(authored.id, { x: 777 })
      }
    })

    graph.applyDerivedLayoutDuring(() => computeAllLayouts(graph, frame.id))
    unbind()

    expect(authored.x).toBe(777)
    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('remains invalid after detachInstance is followed by derived layout', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const frame = graph.createNode('FRAME', page.id, {
      width: 100,
      height: 40,
      layoutMode: 'HORIZONTAL',
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED',
      paddingLeft: 10
    })
    const component = graph.createNode('COMPONENT', page.id, {
      name: 'Button',
      width: 20,
      height: 20
    })
    const instance = graph.createInstance(component.id, frame.id, { x: 99 })
    if (!instance) throw new Error('Expected instance')
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))

    graph.detachInstance(instance.id)
    computeAllLayouts(graph, frame.id)

    expect(instance.x).toBe(10)
    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })
})
