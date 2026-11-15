import type { Editor, EditorEvents } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'

type EditorEventName = keyof EditorEvents

type TestEditor = Pick<
  Editor,
  | 'state'
  | 'graph'
  | 'onEditorEvent'
  | 'isMotionPreviewActive'
  | 'updateMotionPreviewFrame'
  | 'stopMotionPreview'
>

export function createFrameScheduler() {
  let nextId = 1
  const callbacks = new Map<number, FrameRequestCallback>()
  const timers = new Map<number, { callback: () => void; delay: number }>()
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout

  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    const id = nextId++
    callbacks.set(id, callback)
    return id
  }) as typeof requestAnimationFrame
  globalThis.cancelAnimationFrame = ((id: number) => {
    callbacks.delete(id)
  }) as typeof cancelAnimationFrame
  globalThis.setTimeout = ((callback: () => void, delay = 0) => {
    const id = nextId++
    timers.set(id, { callback, delay: Number(delay) })
    return id
  }) as typeof setTimeout
  globalThis.clearTimeout = ((id: number) => {
    timers.delete(id)
  }) as typeof clearTimeout

  return {
    get pendingCount() {
      return callbacks.size
    },
    get timerCount() {
      return timers.size
    },
    get nextTimerDelay() {
      return timers.values().next().value?.delay as number | undefined
    },
    flush(timestampMs = 0) {
      const pending = [...callbacks]
      callbacks.clear()
      for (const [, callback] of pending) callback(timestampMs)
    },
    flushTimers() {
      const pending = [...timers.values()]
      timers.clear()
      for (const { callback } of pending) callback()
    },
    restore() {
      globalThis.requestAnimationFrame = originalRequestAnimationFrame
      globalThis.cancelAnimationFrame = originalCancelAnimationFrame
      globalThis.setTimeout = originalSetTimeout
      globalThis.clearTimeout = originalClearTimeout
    }
  }
}

export function createReducedMotionQuery(initial = false) {
  let matches = initial
  type ChangeListener = (this: MediaQueryList, event: MediaQueryListEvent) => unknown
  const listeners = new Set<ChangeListener>()
  const listenerObjects = new Set<EventListenerObject>()
  const originalMatchMedia = globalThis.matchMedia
  const query: MediaQueryList = {
    get matches() {
      return matches
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener(listener) {
      if (listener) listeners.add(listener)
    },
    removeListener(listener) {
      if (listener) listeners.delete(listener)
    },
    addEventListener(type: string, listener: ChangeListener | EventListenerObject) {
      if (type !== 'change') return
      if (typeof listener === 'function') listeners.add(listener)
      else listenerObjects.add(listener)
    },
    removeEventListener(type: string, listener: ChangeListener | EventListenerObject) {
      if (type !== 'change') return
      if (typeof listener === 'function') listeners.delete(listener)
      else listenerObjects.delete(listener)
    },
    dispatchEvent(event) {
      const change = event as MediaQueryListEvent
      for (const listener of listeners) listener.call(query, change)
      for (const listener of listenerObjects) listener.handleEvent(change)
      query.onchange?.(change)
      return true
    }
  }
  globalThis.matchMedia = () => query
  return {
    get listenerCount() {
      return listeners.size + listenerObjects.size
    },
    set(next: boolean) {
      matches = next
      const event = Object.assign(new Event('change'), {
        matches,
        media: query.media
      }) as MediaQueryListEvent
      query.dispatchEvent(event)
    },
    restore() {
      globalThis.matchMedia = originalMatchMedia
    }
  }
}

export function createEditor() {
  const handlers = new Map<EditorEventName, Set<(...args: never[]) => void>>()
  let motionActive = false
  let motionResults: boolean[] = []
  const motionTimestamps: number[] = []
  let motionStops = 0
  const graph = new SceneGraph()
  const currentPageId = graph.getPages()[0].id
  const editor: TestEditor = {
    graph,
    state: {
      renderVersion: 0,
      sceneVersion: 0,
      selectedIds: new Set<string>(),
      currentPageId
    } as Editor['state'],
    onEditorEvent(event, handler) {
      const listeners = handlers.get(event) ?? new Set()
      listeners.add(handler as (...args: never[]) => void)
      handlers.set(event, listeners)
      return () => listeners.delete(handler as (...args: never[]) => void)
    },
    isMotionPreviewActive() {
      return motionActive
    },
    updateMotionPreviewFrame(timestampMs) {
      motionTimestamps.push(timestampMs)
      return motionResults.shift() ?? true
    },
    stopMotionPreview() {
      motionActive = false
      motionStops++
      for (const handler of handlers.get('repaint:requested') ?? []) handler()
      return true
    }
  }

  return {
    editor: editor as Editor,
    graph,
    emit(event: EditorEventName) {
      if (event === 'render:requested') {
        editor.state.renderVersion++
        editor.state.sceneVersion++
      } else if (event === 'repaint:requested') {
        editor.state.renderVersion++
      }
      for (const handler of handlers.get(event) ?? []) handler()
    },
    startMotion(results: boolean[]) {
      motionActive = true
      motionResults = [...results]
    },
    motionTimestamps,
    get motionStops() {
      return motionStops
    }
  }
}
