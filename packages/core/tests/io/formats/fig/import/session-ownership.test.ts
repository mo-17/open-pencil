import { describe, expect, test } from 'bun:test'
import { pathToFileURL } from 'node:url'

import { compact } from 'es-toolkit'

import { SceneGraph } from '@open-pencil/scene-graph'
import { repoPath } from '@open-pencil/test-support/paths'

import { restoreDocumentFromSnapshot, snapshotDocument } from '#core/editor/history/snapshot/page'
import { createDefaultEditorState } from '#core/editor/state'
import {
  registerFigPopulationWorker,
  registerOriginalArchiveRequest,
  releaseFigPopulationWorker,
  requestOriginalArchive
} from '#core/kiwi/fig/population/client'

import { READ_MODULE_URL, ROOT } from './session-ownership/fixture'

describe('FIG session ownership', () => {
  test('returns the original archive while the complete graph state is unchanged', async () => {
    const graph = new SceneGraph()
    const archive = new Uint8Array([1, 2, 3])
    registerOriginalArchiveRequest(graph, async () => archive)

    await expect(requestOriginalArchive(graph)).resolves.toBe(archive)
    releaseFigPopulationWorker(graph)
  })

  test('invalidates the original archive after an authored page variable mode change', async () => {
    const graph = new SceneGraph()
    const archive = new Uint8Array([1, 2, 3])
    const [page] = graph.getPages()
    registerOriginalArchiveRequest(graph, async () => archive)

    graph.updateNode(page.id, { variableModes: { collection: 'dark' } })

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('discards an archive response when the graph changes while it is pending', async () => {
    const graph = new SceneGraph()
    const archive: { resolve: ((bytes: Uint8Array) => void) | null } = {
      resolve: null
    }
    registerOriginalArchiveRequest(
      graph,
      () =>
        new Promise<Uint8Array>((resolve) => {
          archive.resolve = resolve
        })
    )
    const request = requestOriginalArchive(graph)

    graph.updateNode(graph.rootId, { name: 'Edited' })
    archive.resolve?.(new Uint8Array([1, 2, 3]))

    await expect(request).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('invalidates the original archive after a variable collection change', async () => {
    const graph = new SceneGraph()
    const channel = new MessageChannel()
    let requested = false
    let archiveReleased = false
    let workerTerminated = false
    const worker = Object.assign(new EventTarget(), {
      terminate: () => {
        workerTerminated = true
      }
    }) as Worker
    registerOriginalArchiveRequest(
      graph,
      async () => {
        requested = true
        return new Uint8Array([1, 2, 3])
      },
      () => {
        archiveReleased = true
      }
    )
    registerFigPopulationWorker(graph, worker, channel.port1)

    graph.variableCollections.set('collection', {
      id: 'collection',
      name: 'Theme',
      modes: [{ modeId: 'light', name: 'Light' }],
      defaultModeId: 'light',
      variableIds: []
    })

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    expect(requested).toBe(false)
    expect(archiveReleased).toBe(true)
    expect(workerTerminated).toBe(true)
    releaseFigPopulationWorker(graph)
    channel.port2.close()
  })

  test('discards a pending archive response after a variable collection change', async () => {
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

    graph.variableCollections.set('collection', {
      id: 'collection',
      name: 'Theme',
      modes: [{ modeId: 'light', name: 'Light' }],
      defaultModeId: 'light',
      variableIds: []
    })
    resolveArchive(new Uint8Array([1, 2, 3]))

    await expect(request).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('invalidates on scalar, map, and immutable image-map state changes', async () => {
    const cases: Array<[string, (graph: SceneGraph) => void, (graph: SceneGraph) => void]> = [
      [
        'document color space',
        (graph) => {
          graph.documentColorSpace = 'display-p3'
        },
        (graph) => {
          graph.documentColorSpace = 'srgb'
        }
      ],
      [
        'enabled library map',
        () => undefined,
        (graph) => {
          graph.enabledLibraries.set('design-system', {
            libraryId: 'design-system',
            revisionId: 'revision-1',
            enabled: true
          })
        }
      ],
      [
        'FIG schema reference replacement',
        (graph) => {
          graph.figSchemaDeflated = new Uint8Array([1, 2, 3])
        },
        (graph) => {
          if (!graph.figSchemaDeflated) throw new Error('Expected FIG schema bytes')
          graph.figSchemaDeflated = new Uint8Array(graph.figSchemaDeflated)
        }
      ],
      [
        'image reference replacement',
        (graph) => graph.images.set('image', new Uint8Array([1, 2, 3])),
        (graph) => {
          graph.images.set('image', new Uint8Array([1, 2, 3]))
        }
      ],
      [
        'image addition',
        () => undefined,
        (graph) => graph.images.set('image', new Uint8Array([1, 2, 3]))
      ],
      [
        'image deletion',
        (graph) => graph.images.set('image', new Uint8Array([1, 2, 3])),
        (graph) => {
          graph.images.delete('image')
        }
      ]
    ]

    for (const [name, arrange, mutate] of cases) {
      const graph = new SceneGraph()
      arrange(graph)
      registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))
      mutate(graph)

      const result = await requestOriginalArchive(graph)
      expect(result, name).toBeNull()
      releaseFigPopulationWorker(graph)
    }
  })

  test('fails closed for unsupported document-level signature state', async () => {
    const graph = new SceneGraph()
    const animations = {}
    Object.defineProperty(animations, 'hidden', { value: true })
    graph.figMessageObjectAnimations = animations
    let requested = false
    registerOriginalArchiveRequest(graph, async () => {
      requested = true
      return new Uint8Array([1, 2, 3])
    })

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    expect(requested).toBe(false)
    releaseFigPopulationWorker(graph)
  })

  test('rejects accessor-backed persistent state without invoking it', async () => {
    const graph = new SceneGraph()
    let reads = 0
    Object.defineProperty(graph, 'figMessageObjectAnimations', {
      configurable: true,
      enumerable: true,
      get() {
        reads += 1
        return {}
      }
    })
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    expect(reads).toBe(0)
    releaseFigPopulationWorker(graph)
  })

  test('keeps immutable schema ownership through an identical document snapshot restore', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const schema = new Uint8Array([1, 2, 3])
    const archive = new Uint8Array([4, 5, 6])
    graph.figSchemaDeflated = schema
    registerOriginalArchiveRequest(graph, async () => archive)
    const snapshot = snapshotDocument(graph, page.id)
    const state = {
      ...createDefaultEditorState(page.id)
    }
    const ctx = {
      graph,
      state,
      emitEditorEvent: () => undefined,
      getRenderer: () => null,
      requestRender: () => undefined,
      setSelectedIds: (ids: Set<string>) => {
        state.selectedIds = ids
      }
    }

    restoreDocumentFromSnapshot(ctx, snapshot)

    expect(graph.figSchemaDeflated).toBe(schema)
    await expect(requestOriginalArchive(graph)).resolves.toBe(archive)
    releaseFigPopulationWorker(graph)
  })

  test('invalidates after detachInstance emits its persistent node update', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    const component = graph.createNode('COMPONENT', page.id, {
      name: 'Button'
    })
    const instance = graph.createInstance(component.id, page.id)
    if (!instance) throw new Error('Expected instance')
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([1, 2, 3]))

    graph.detachInstance(instance.id)

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('round-trips the original archive through a live first-page session worker', async () => {
    const script = `
      import { strict as assert } from 'node:assert'
      import { readFile } from 'node:fs/promises'
      globalThis.window = {}
      process.env.DEV = 'true'
      const { parseFigFile } = await import(${JSON.stringify(READ_MODULE_URL)})
      const { createFigPopulationWorker, requestOriginalArchive, releaseFigPopulationWorker } = await import(
        ${JSON.stringify(pathToFileURL(repoPath('packages/core/src/kiwi/fig/population/client.ts')).href)}
      )
      const { isReaderPagePending, hasReaderSession } = await import(
        ${JSON.stringify(pathToFileURL(repoPath('packages/core/src/kiwi/fig/session/document-state.ts')).href)}
      )
      const { deserializeSceneGraph } = await import(
        ${JSON.stringify(pathToFileURL(repoPath('packages/core/src/kiwi/fig/parse/transfer.ts')).href)}
      )
      const bytes = await readFile(${JSON.stringify(repoPath('tests/fixtures/circle-text.fig'))})
      const input = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      const graph = await parseFigFile(input, { populate: 'first-page' })
      assert.equal(input.byteLength, 0)
      assert(hasReaderSession(graph))
      const finalPage = graph.getPages(true).find((page) => isReaderPagePending(graph, page.id))
      assert(finalPage)
      const population = createFigPopulationWorker(graph)
      assert(population)
      assert.equal(await population.populate(finalPage.id), true)
      assert.equal(isReaderPagePending(graph, finalPage.id), false)
      assert(hasReaderSession(graph))
      const archive = await requestOriginalArchive(graph)
      assert(archive)
      assert.equal(Buffer.compare(Buffer.from(archive), bytes), 0)
      releaseFigPopulationWorker(graph)

      const directWorker = new Worker(
        ${JSON.stringify(pathToFileURL(repoPath('packages/core/src/kiwi/fig/session/worker.ts')).href)},
        { type: 'module' }
      )
      const directChannel = new MessageChannel()
      const nextDirectMessage = (predicate) =>
        new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('direct worker timed out')), 5_000)
          directChannel.port1.onmessage = (event) => {
            if (!predicate(event.data)) return
            clearTimeout(timeout)
            resolve(event.data)
          }
          directWorker.onerror = (event) => {
            clearTimeout(timeout)
            reject(new Error(event.message || 'direct worker failed'))
          }
        })
      const directInput = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      const directGraphPending = nextDirectMessage((message) => message.type === 'graph')
      directWorker.postMessage(
        { type: 'open', originalBuffer: directInput, options: { populate: 'first-page' }, port: directChannel.port2 },
        [directInput, directChannel.port2]
      )
      const directGraphResult = await directGraphPending
      assert(directGraphResult.graph)
      const directGraph = deserializeSceneGraph(directGraphResult.graph)
      const directCheckpoint = directGraphResult.checkpoint
      assert(directCheckpoint)
      const directFinalPage = directGraph.getPages(true).find((page) => {
        const sourceId = directCheckpoint.sources.find(([, id]) => id === page.id)?.[0]
        return sourceId && !directCheckpoint.loadedPageIds.includes(sourceId)
      })
      assert(directFinalPage)
      const directPopulationPending = nextDirectMessage(
        (message) => message.type === 'population-result' || message.type === 'population-error'
      )
      directChannel.port1.postMessage({
        type: 'populate',
        requestId: 'final-page',
        baseRevision: 0,
        pageId: directFinalPage.id
      })
      const directPopulation = await directPopulationPending
      assert.equal(directPopulation.type, 'population-result')
      assert.equal(directPopulation.populated, true)
      assert(directPopulation.delta.populatedRootIds.includes(directFinalPage.id))
      directChannel.port1.close()
      directWorker.terminate()

      const probe = new MessageChannel()
      const portPrototype = Object.getPrototypeOf(probe.port1)
      const onmessageDescriptor = Object.getOwnPropertyDescriptor(portPrototype, 'onmessage')
      assert(onmessageDescriptor)
      probe.port1.close()
      probe.port2.close()
      Object.defineProperty(portPrototype, 'onmessage', {
        ...onmessageDescriptor,
        set() {
          throw new Error('synthetic registration failure')
        }
      })
      const failingInput = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      try {
        await assert.rejects(
          parseFigFile(failingInput, {
            populate: 'first-page',
            allowMainThreadFallback: false
          }),
          /synthetic registration failure/
        )
      } finally {
        Object.defineProperty(portPrototype, 'onmessage', onmessageDescriptor)
      }
    `
    const process = Bun.spawn([globalThis.process.execPath, '-e', script], {
      cwd: ROOT,
      stdout: 'pipe',
      stderr: 'pipe'
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
      process.exited
    ])

    expect(exitCode, compact([stdout, stderr]).join('\n')).toBe(0)
  })

  test.serial('rejects session worker construction outside Worker runtimes', async () => {
    const originalWorker = globalThis.Worker
    Reflect.deleteProperty(globalThis, 'Worker')
    try {
      const { createFigSessionWorker } = await import('#core/kiwi/fig/session/client')
      expect(() => createFigSessionWorker()).toThrow('unavailable')
    } finally {
      globalThis.Worker = originalWorker
    }
  })
})
