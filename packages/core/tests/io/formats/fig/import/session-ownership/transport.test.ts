import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { asDouble } from '@open-pencil/test-support/doubles'

import {
  createFigPopulationWorker,
  registerFigPopulationWorker,
  registerOriginalArchiveRequest,
  releaseFigPopulationWorker,
  requestOriginalArchive
} from '#core/kiwi/fig/population/client'
import { createFigSessionOriginalArchiveRequester } from '#core/kiwi/fig/session/client'

import { registerEmptyReader } from './fixture'

describe('FIG session ownership during worker transport and release', () => {
  test('keeps an oversized session for raw archive ownership but disables worker population', async () => {
    const previousDev = process.env.DEV
    process.env.DEV = 'true'
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    for (let index = 0; index < 200_001; index++) {
      graph.nodes.set(`oversized-${index}`, {
        ...page,
        id: `oversized-${index}`,
        childIds: []
      })
    }
    let workerTerminated = false
    let portClosed = false
    const worker = {
      terminate: () => {
        workerTerminated = true
      }
    } as Worker
    const port = {
      postMessage: (_message: unknown) => {
        // The oversized path only disposes the port; it never posts to it.
      },
      close: () => {
        portClosed = true
      }
    } as MessagePort
    const archive = new Uint8Array([4, 5, 6])
    registerEmptyReader(graph)
    registerOriginalArchiveRequest(graph, async () => archive)

    try {
      registerFigPopulationWorker(graph, worker, port)

      expect(createFigPopulationWorker(graph)).toBeNull()
      await expect(requestOriginalArchive(graph)).resolves.toBe(archive)
      expect(workerTerminated).toBe(false)
      expect(portClosed).toBe(false)
    } finally {
      releaseFigPopulationWorker(graph)
      if (previousDev === undefined) delete process.env.DEV
      else process.env.DEV = previousDev
    }

    expect(workerTerminated).toBe(true)
    expect(portClosed).toBe(true)
  })

  test('releases an oversized retained session immediately after an authored edit', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    for (let index = 0; index < 200_001; index++) {
      graph.nodes.set(`oversized-edited-${index}`, {
        ...page,
        id: `oversized-edited-${index}`,
        childIds: []
      })
    }
    let workerTerminated = false
    let portClosed = false
    const worker = asDouble<Worker>({
      terminate: () => {
        workerTerminated = true
      }
    })
    const port = asDouble<MessagePort>({
      postMessage: () => undefined,
      close: () => {
        portClosed = true
      }
    })
    registerOriginalArchiveRequest(graph, async () => new Uint8Array([4, 5, 6]))
    registerFigPopulationWorker(graph, worker, port)

    graph.updateNode(graph.rootId, { name: 'Authored edit' })

    expect(workerTerminated).toBe(true)
    expect(portClosed).toBe(true)
    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
  })

  test('routes original archive responses alongside the population port listener', async () => {
    const channel = new MessageChannel()
    const worker = new EventTarget() as Worker
    const archive = new Uint8Array([7, 8, 9])
    let populationListenerMessages = 0
    channel.port1.onmessage = () => {
      populationListenerMessages++
    }
    channel.port2.onmessage = (event: MessageEvent<{ requestId: string; type: string }>) => {
      if (event.data.type !== 'original-archive') return
      const bytes = archive.slice()
      channel.port2.postMessage(
        {
          type: 'original-archive-result',
          requestId: event.data.requestId,
          bytes
        },
        [bytes.buffer]
      )
    }
    channel.port2.start()
    const requester = createFigSessionOriginalArchiveRequester(worker, channel.port1, {
      timeoutMs: 1_000
    })

    await expect(requester.request()).resolves.toEqual(archive)
    expect(populationListenerMessages).toBe(1)

    requester.dispose()
    channel.port1.close()
    channel.port2.close()
  })

  test('falls back when the session reports an original archive request error', async () => {
    const graph = new SceneGraph()
    const channel = new MessageChannel()
    let workerTerminated = false
    const worker = Object.assign(new EventTarget(), {
      terminate: () => {
        workerTerminated = true
      }
    }) as Worker
    channel.port2.onmessage = (event: MessageEvent<{ requestId: string; type: string }>) => {
      if (event.data.type !== 'original-archive') return
      channel.port2.postMessage({
        type: 'population-error',
        requestId: event.data.requestId,
        error: 'archive unavailable'
      })
    }
    channel.port2.start()
    const requester = createFigSessionOriginalArchiveRequester(worker, channel.port1, {
      timeoutMs: 1_000
    })
    registerOriginalArchiveRequest(graph, requester.request, requester.dispose)
    registerFigPopulationWorker(graph, worker, channel.port1)

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    expect(workerTerminated).toBe(true)

    releaseFigPopulationWorker(graph)
    channel.port1.close()
    channel.port2.close()
  })

  test('falls back instead of hanging when an original archive request times out', async () => {
    const graph = new SceneGraph()
    const channel = new MessageChannel()
    let workerTerminated = false
    const worker = Object.assign(new EventTarget(), {
      terminate: () => {
        workerTerminated = true
      }
    }) as Worker
    const requester = createFigSessionOriginalArchiveRequester(worker, channel.port1, {
      timeoutMs: 10
    })
    registerOriginalArchiveRequest(graph, requester.request, requester.dispose)
    registerFigPopulationWorker(graph, worker, channel.port1)

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    expect(workerTerminated).toBe(true)

    releaseFigPopulationWorker(graph)
    channel.port1.close()
    channel.port2.close()
  })

  test('invalidates the shared archive immediately when session population is aborted', async () => {
    const previousDev = process.env.DEV
    process.env.DEV = 'true'
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Expected page')
    registerEmptyReader(graph)
    const channel = new MessageChannel()
    let released = false
    let terminated = false
    const worker = Object.assign(new EventTarget(), {
      terminate: () => {
        terminated = true
      }
    }) as Worker
    try {
      registerOriginalArchiveRequest(
        graph,
        async () => new Uint8Array([1, 2, 3]),
        () => {
          released = true
        }
      )
      registerFigPopulationWorker(graph, worker, channel.port1)
      const population = createFigPopulationWorker(graph)
      if (!population) throw new Error('Expected population worker')
      const controller = new AbortController()
      const pending = population.populate(page.id, controller.signal)

      controller.abort()

      await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      await expect(requestOriginalArchive(graph)).resolves.toBeNull()
      expect(released).toBe(true)
      expect(terminated).toBe(true)
    } finally {
      releaseFigPopulationWorker(graph)
      channel.port2.close()
      if (previousDev === undefined) delete process.env.DEV
      else process.env.DEV = previousDev
    }
  })

  test('invalidates the shared archive immediately on a population protocol error', async () => {
    const graph = new SceneGraph()
    registerEmptyReader(graph)
    const channel = new MessageChannel()
    let released = false
    let terminated = false
    const worker = Object.assign(new EventTarget(), {
      terminate: () => {
        terminated = true
      }
    }) as Worker
    registerOriginalArchiveRequest(
      graph,
      async () => new Uint8Array([1, 2, 3]),
      () => {
        released = true
      }
    )
    registerFigPopulationWorker(graph, worker, channel.port1)

    channel.port2.postMessage({
      type: 'population-error',
      error: 'synthetic failure'
    })
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })

    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    expect(released).toBe(true)
    expect(terminated).toBe(true)
    releaseFigPopulationWorker(graph)
    channel.port2.close()
  })

  test('settles population immediately on retained session transport errors', async () => {
    const previousDev = process.env.DEV
    process.env.DEV = 'true'
    try {
      for (const target of ['port', 'worker'] as const) {
        const graph = new SceneGraph()
        const page = graph.getPages()[0]
        if (!page) throw new Error('Expected page')
        registerEmptyReader(graph)
        const channel = new MessageChannel()
        let released = false
        let terminated = false
        const worker = Object.assign(new EventTarget(), {
          terminate: () => {
            terminated = true
          }
        }) as Worker
        registerOriginalArchiveRequest(
          graph,
          async () => new Uint8Array([1, 2, 3]),
          () => {
            released = true
          }
        )
        registerFigPopulationWorker(graph, worker, channel.port1)
        const population = createFigPopulationWorker(graph)
        if (!population) throw new Error('Expected population worker')
        const pending = population.populate(page.id)

        if (target === 'port') {
          channel.port1.onmessageerror?.(new MessageEvent('messageerror'))
        } else {
          worker.onmessageerror?.(new MessageEvent('messageerror'))
        }

        await expect(pending).resolves.toBeNull()
        await expect(requestOriginalArchive(graph)).resolves.toBeNull()
        expect(released).toBe(true)
        expect(terminated).toBe(true)
        releaseFigPopulationWorker(graph)
        channel.port2.close()
      }
    } finally {
      if (previousDev === undefined) delete process.env.DEV
      else process.env.DEV = previousDev
    }
  })

  test('releases a stale shared session immediately after an authored node mutation', async () => {
    const graph = new SceneGraph()
    const channel = new MessageChannel()
    let released = false
    let terminated = false
    const worker = Object.assign(new EventTarget(), {
      terminate: () => {
        terminated = true
      }
    }) as Worker
    registerOriginalArchiveRequest(
      graph,
      async () => new Uint8Array([1, 2, 3]),
      () => {
        released = true
      }
    )
    registerFigPopulationWorker(graph, worker, channel.port1)

    graph.updateNode(graph.rootId, { name: 'Authored edit' })

    expect(released).toBe(true)
    expect(terminated).toBe(true)
    await expect(requestOriginalArchive(graph)).resolves.toBeNull()
    releaseFigPopulationWorker(graph)
    channel.port2.close()
  })
})
