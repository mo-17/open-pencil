import { expect } from 'bun:test'

import { effectScope, nextTick, ref, shallowRef } from 'vue'

import type {
  FlutterPreviewCommand,
  FlutterPreviewDevice,
  FlutterPreviewEvent,
  FlutterPreviewState
} from '@open-pencil/compiler/flutter-preview'
import { SceneGraph } from '@open-pencil/scene-graph'

import type { DocumentSaveStatus } from '@/app/document/io/save/actions'
import type { PreviewRefreshPolicy } from '@/app/lowcode/preview-pane/compile-scheduler'
import { createFlutterNativePreview } from '@/app/lowcode/preview-pane/flutter-native/controller'
import type {
  FlutterNativeProcess,
  startFlutterNativeProcess
} from '@/app/lowcode/preview-pane/flutter-native/process'

type Result = Extract<FlutterPreviewEvent, { type: 'result' }>
export const SESSION = '10000000-0000-4000-8000-000000000001'
export const OTHER_SESSION = '10000000-0000-4000-8000-000000000002'
export const DEVICES: FlutterPreviewDevice[] = [
  { id: 'booted-ios', name: 'Booted iOS', platform: 'ios' },
  { id: 'attached-android', name: 'Attached Android', platform: 'android' }
]
const IDLE: FlutterPreviewState = {
  sessionId: null,
  phase: 'idle',
  deviceId: null,
  revision: null,
  projectDirectory: null
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

export function saved(): DocumentSaveStatus {
  return { phase: 'saved', destination: 'file', updatedAt: '2026-10-01T12:00:00.000Z' }
}

export function scene(text = 'Initial') {
  const graph = new SceneGraph()
  const page = graph.addPage('Preview')
  graph.createNode('TEXT', page.id, { id: 'preview-text', text, width: 100, height: 30 })
  return graph
}

function transport(
  onEvent: (event: FlutterPreviewEvent) => void,
  onTerminal: (message: string) => void
) {
  const requests: Array<{
    command: FlutterPreviewCommand
    response: ReturnType<typeof deferred<Result>>
  }> = []
  const opening = deferred<FlutterNativeProcess>()
  let closing: ReturnType<typeof deferred<undefined>> | undefined
  let closes = 0
  const process: FlutterNativeProcess = {
    request(command) {
      const response = deferred<Result>()
      requests.push({ command, response })
      return response.promise
    },
    async close() {
      ++closes
      await closing?.promise
    }
  }
  return {
    process,
    requests,
    opening,
    open: () => opening.resolve(process),
    closes: () => closes,
    delayClose() {
      closing = deferred<undefined>()
      return closing
    },
    progress: (message: string) => onEvent({ version: 1, type: 'progress', id: null, message }),
    terminal: onTerminal,
    release() {
      opening.resolve(process)
      closing?.resolve(undefined)
      for (const request of requests) request.response.reject(new Error('Fixture disposed'))
    }
  }
}

const fixtures: Array<{
  scope: ReturnType<typeof effectScope>
  processes: Array<ReturnType<typeof transport>>
}> = []

export function fixture(
  policy: PreviewRefreshPolicy = 'manual',
  delayOpen = false,
  desktop = true
) {
  const scope = effectScope()
  const graph = shallowRef(scene())
  const currentPage = ref<string>()
  const version = ref(0)
  const status = shallowRef<DocumentSaveStatus>(saved())
  const mode = ref<PreviewRefreshPolicy>(policy)
  const processes: Array<ReturnType<typeof transport>> = []
  const startProcess: typeof startFlutterNativeProcess = (onEvent, onTerminal) => {
    const owned = transport(onEvent, onTerminal)
    processes.push(owned)
    if (!delayOpen) owned.open()
    return owned.opening.promise
  }
  const source = {
    get graph() {
      return graph.value
    },
    get sceneVersion() {
      return version.value
    },
    get currentPageId() {
      return currentPage.value
    },
    getSaveStatus: () => status.value
  }
  const controller = scope.run(() =>
    createFlutterNativePreview(mode, source, { desktop, startProcess })
  )
  if (!controller) throw new Error('Flutter controller scope did not initialize')
  const result = {
    scope,
    graph,
    currentPage,
    version,
    status,
    mode,
    processes,
    controller,
    async edit(text: string) {
      graph.value.updateNode('preview-text', { text })
      ++version.value
      await nextTick()
    }
  }
  fixtures.push(result)
  return result
}

export async function disposeFlutterPreviewFixtures() {
  for (const f of fixtures.splice(0)) {
    f.scope.stop()
    for (const owned of f.processes) owned.release()
  }
  await flush()
}

export async function flush() {
  await nextTick()
  for (let i = 0; i < 8; ++i) await Promise.resolve()
}

export function request(f: ReturnType<typeof fixture>, index: number, processIndex = 0) {
  const value = f.processes[processIndex]?.requests[index]
  if (!value) throw new Error(`Missing native request ${processIndex}:${index}`)
  return value
}

export function ack(
  item: ReturnType<typeof request>,
  deviceId = DEVICES[0].id,
  changes: Partial<FlutterPreviewState> = {}
) {
  const command = item.command
  const state: FlutterPreviewState =
    command.command === 'devices'
      ? IDLE
      : {
          sessionId: SESSION,
          phase: 'running',
          deviceId,
          revision: 'revision' in command ? command.revision : null,
          projectDirectory: '/owned/preview-project',
          ...changes
        }
  item.response.resolve({
    version: 1,
    type: 'result',
    id: command.id,
    state,
    ...(command.command === 'devices' ? { devices: DEVICES } : {})
  })
}

export async function discover(f: ReturnType<typeof fixture>, processIndex = 0) {
  const pending = f.controller.discover()
  await flush()
  expect(request(f, 0, processIndex).command.command).toBe('devices')
  ack(request(f, 0, processIndex))
  await pending
}

export async function start(f: ReturnType<typeof fixture>, processIndex = 0) {
  f.controller.start()
  await flush()
  const item = request(f, 1, processIndex)
  expect(item.command.command).toBe('start')
  ack(item, f.controller.deviceId.value)
  await flush()
  expect(f.controller.state.value.phase).toBe('running')
}

export function text(item: ReturnType<typeof request>) {
  if (!('snapshot' in item.command)) throw new Error('Expected snapshot command')
  return item.command.snapshot.graph.nodes.find(([id]) => id === 'preview-text')?.[1].text
}

export function activeTextPage(f: ReturnType<typeof fixture>) {
  const page = f.graph.value.getNode('preview-text')?.parentId
  if (!page) throw new Error('Expected authored text page')
  return page
}
