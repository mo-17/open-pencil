import { describe, expect, test, vi } from 'bun:test'

import type { UIMessageChunk } from 'ai'
import { computed, ref } from 'vue'

import {
  createChatSessionManager,
  type CreateACPTransportFactory,
  type CreateACPTransportOptions
} from '@/app/ai/chat/session'
import {
  createMemoryAISessionStore,
  pathDocumentAlias,
  type AISessionStore
} from '@/app/ai/sessions'
import type { ACPSessionOpenedEvent } from '@/app/ai/transports/acp'

import {
  editorStore,
  resolvedRole,
  type TransportStart,
  createPersistentManager,
  waitForCondition,
  deferred,
  sendPrompt,
  mutableEditorStore,
  sessionScope,
  waitForStoredSession
} from '#tests/helpers/ai/chat/session/persistence/fixture'

describe('ACP chat persistence and resume fallback', () => {
  test('surfaces a durable session write failure without disabling the active chat', async () => {
    const sessionStore = createMemoryAISessionStore()
    const failure = new Error('session storage unavailable')
    vi.spyOn(sessionStore, 'writeACPSession').mockRejectedValueOnce(failure)
    const store = editorStore('/tmp/persistence-error.fig')
    const role = resolvedRole()
    const starts: TransportStart[] = []
    const manager = createPersistentManager({ store, role, sessionStore, starts })

    const activeChat = await manager.ensureChat()
    if (!activeChat) throw new Error('Missing active chat')
    await activeChat.sendMessage({ text: 'open the session' })
    await waitForCondition(
      () => manager.acpSessionStatus.value.persistenceError === failure.message,
      'Persistence failure was not surfaced'
    )

    expect(manager.acpSessionStatus.value).toMatchObject({
      state: 'new',
      sessionId: starts[0].opened.sessionId,
      error: null,
      persistenceError: failure.message
    })
    await activeChat.sendMessage({ text: 'the live session still works' })
    expect(activeChat.status).toBe('ready')
    await manager.resetChat()
  })

  test('waits for durable Clear deletion before opening a replacement session', async () => {
    const baseStore = createMemoryAISessionStore()
    const deleteStarted = deferred()
    const allowDelete = deferred()
    const sessionStore: AISessionStore = {
      ...baseStore,
      async deleteACPSession(scope) {
        deleteStarted.resolve()
        await allowDelete.promise
        await baseStore.deleteACPSession(scope)
      }
    }
    const store = editorStore('/tmp/clear-race.fig')
    const role = resolvedRole()
    const starts: TransportStart[] = []
    const manager = createPersistentManager({ store, role, sessionStore, starts })
    await sendPrompt(manager)

    const clearing = manager.resetChat()
    await deleteStarted.promise
    const replacement = manager.ensureChat()
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(starts).toHaveLength(1)

    allowDelete.resolve()
    await clearing
    await replacement
    expect(starts[1]?.initialSessionId).toBeNull()
    await manager.resetChat()
  })

  test('persists an in-memory session when an unsaved document is first saved', async () => {
    const sessionStore = createMemoryAISessionStore()
    const document = mutableEditorStore(null)
    const role = resolvedRole()
    const starts: TransportStart[] = []
    const manager = createPersistentManager({
      store: document.store,
      role,
      sessionStore,
      starts
    })
    await sendPrompt(manager, 'before save')

    document.setPath('/tmp/first-save.fig')
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
    const documentScopeId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/first-save.fig'),
      'ai-doc-probe-first-save'
    )
    const scope = await sessionScope(documentScopeId, role)
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scope))?.sessionId ?? null,
      starts[0].opened.sessionId
    )

    const reopenedStarts: TransportStart[] = []
    const reopened = createPersistentManager({
      store: editorStore('/tmp/first-save.fig'),
      role,
      sessionStore,
      starts: reopenedStarts
    })
    await reopened.ensureChat()
    expect(reopenedStarts[0]?.initialSessionId).toBe(starts[0].opened.sessionId)
    await reopened.resetChat()
    await manager.resetChat()
  })

  test('treats Save As as a new document without stealing the source session', async () => {
    const sessionStore = createMemoryAISessionStore()
    const document = mutableEditorStore('/tmp/save-as-source.fig')
    const role = resolvedRole()
    const starts: TransportStart[] = []
    const manager = createPersistentManager({
      store: document.store,
      role,
      sessionStore,
      starts
    })
    await sendPrompt(manager, 'source document')

    document.setPath('/tmp/save-as-copy.fig')
    await sendPrompt(manager, 'copied document')
    expect(starts[1]?.initialSessionId).toBeNull()

    const sourceDocumentId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/save-as-source.fig'),
      'ai-doc-probe-save-as-source'
    )
    const copyDocumentId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/save-as-copy.fig'),
      'ai-doc-probe-save-as-copy'
    )
    expect(copyDocumentId).not.toBe(sourceDocumentId)
    const sourceScope = await sessionScope(sourceDocumentId, role)
    const copyScope = await sessionScope(copyDocumentId, role)
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(sourceScope))?.sessionId ?? null,
      starts[0].opened.sessionId
    )
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(copyScope))?.sessionId ?? null,
      starts[1].opened.sessionId
    )

    await manager.resetChat()
    expect(await sessionStore.readACPSession(copyScope)).toBeNull()
    expect(await sessionStore.readACPSession(sourceScope)).not.toBeNull()
  })

  test('signals a visible notice when a persisted session falls back to new', async () => {
    const sessionStore = createMemoryAISessionStore()
    const store = editorStore('/tmp/fallback.fig')
    const role = resolvedRole()
    const documentScopeId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/fallback.fig'),
      'ai-doc-fallback'
    )
    const scope = await sessionScope(documentScopeId, role)
    await sessionStore.writeACPSession(scope, 'stale-session')
    const starts: TransportStart[] = []
    const manager = createPersistentManager({
      store,
      role,
      sessionStore,
      starts,
      resumePersisted: false
    })

    await manager.ensureChat()
    expect(starts[0]).toMatchObject({
      initialSessionId: 'stale-session',
      opened: { method: 'new', restoreError: 'test restore failure' }
    })
    expect(manager.acpSessionStatus.value).toMatchObject({
      state: 'fallback',
      sessionId: starts[0].opened.sessionId,
      requestedSessionId: 'stale-session',
      source: 'automatic',
      error: 'test restore failure'
    })
    expect(manager.acpSessionRestoreNotice.value).toBeNull()
    await sendPrompt(manager)
    expect(manager.acpSessionRestoreNotice.value).not.toBeNull()
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scope))?.sessionId ?? null,
      starts[0].opened.sessionId
    )
    await manager.resetChat()
  })

  test('force stop preserves a resumable ACP binding and its local transcript', async () => {
    const sessionStore = createMemoryAISessionStore()
    const store = editorStore('/tmp/force-stop.fig')
    const role = resolvedRole()
    const starts: TransportStart[] = []
    const manager = createPersistentManager({ store, role, sessionStore, starts })
    const firstChat = await sendPrompt(manager, 'keep this turn')
    expect(firstChat.messages.some((message) => message.role === 'user')).toBeTrue()

    await manager.forceStopChat()
    const replacement = await manager.ensureChat()
    if (!replacement) throw new Error('Missing replacement chat')

    expect(starts[1]?.initialSessionId).toBe(starts[0].opened.sessionId)
    expect(replacement.messages.some((message) => message.role === 'user')).toBeTrue()
    await manager.resetChat()
  })

  test('clear deletes a stale binding after resume and fallback setup both fail', async () => {
    const sessionStore = createMemoryAISessionStore()
    const store = editorStore('/tmp/double-failure.fig')
    const role = resolvedRole()
    const documentScopeId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/double-failure.fig'),
      'ai-doc-double-failure'
    )
    const scope = await sessionScope(documentScopeId, role)
    await sessionStore.writeACPSession(scope, 'unrecoverable-session')
    const attemptedInitialIds: Array<string | null> = []
    const failingFactory: CreateACPTransportFactory = async (_providerId, optionsOrCallback) => {
      const transportOptions =
        typeof optionsOrCallback === 'function' ? {} : (optionsOrCallback ?? {})
      return {
        async connect() {
          attemptedInitialIds.push(transportOptions.initialSessionId ?? null)
          throw new Error('resume and fallback failed')
        },
        async destroy() {
          return undefined
        },
        async setSessionConfigOption() {
          return undefined
        },
        async sendMessages() {
          throw new Error('unreachable')
        },
        async reconnectToStream() {
          return null
        }
      }
    }
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => true),
      providerID: ref(role.connection.providerID),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => store,
      createACPTransportFactory: failingFactory,
      acpSessionStore: sessionStore,
      resolveACPModelRole: () => role
    })

    await expect(manager.ensureChat()).rejects.toThrow('resume and fallback failed')
    expect(manager.acpSessionStatus.value).toMatchObject({
      state: 'failed',
      sessionId: null,
      requestedSessionId: 'unrecoverable-session',
      source: 'automatic',
      error: 'resume and fallback failed'
    })
    await manager.resetChat()
    expect(await sessionStore.readACPSession(scope)).toBeNull()

    const replacementStarts: TransportStart[] = []
    const replacement = createPersistentManager({
      store,
      role,
      sessionStore,
      starts: replacementStarts
    })
    await replacement.ensureChat()
    expect(attemptedInitialIds).toEqual(['unrecoverable-session'])
    expect(replacementStarts[0]?.initialSessionId).toBeNull()
    await replacement.resetChat()
  })

  test('updates the active binding before reporting a later fallback', async () => {
    const sessionStore = createMemoryAISessionStore()
    const store = editorStore('/tmp/reopened-twice.fig')
    const role = resolvedRole()
    let publishOpened: ((event: ACPSessionOpenedEvent) => void) | undefined
    let publishedInitial = false
    const factory: CreateACPTransportFactory = async (_providerId, optionsOrCallback) => {
      const transportOptions: CreateACPTransportOptions =
        typeof optionsOrCallback === 'function'
          ? { onConfigOptionsChange: optionsOrCallback }
          : (optionsOrCallback ?? {})
      publishOpened = transportOptions.onSessionOpened
      return {
        async connect() {
          return undefined
        },
        async destroy() {
          return undefined
        },
        async setSessionConfigOption() {
          return undefined
        },
        async sendMessages() {
          if (!publishedInitial) {
            publishedInitial = true
            publishOpened?.({ sessionId: 'first-new-session', method: 'new' })
          }
          return new ReadableStream<UIMessageChunk>({
            start(controller) {
              controller.close()
            }
          })
        },
        async reconnectToStream() {
          return null
        }
      }
    }
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => true),
      providerID: ref(role.connection.providerID),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => store,
      createACPTransportFactory: factory,
      acpSessionStore: sessionStore,
      resolveACPModelRole: () => role
    })
    const chat = await manager.ensureChat()
    if (!chat) throw new Error('Missing chat')
    await chat.sendMessage({ text: 'first session' })
    expect(manager.acpSessionRestoreNotice.value).toBeNull()

    publishOpened?.({
      sessionId: 'second-new-session',
      method: 'new',
      restoreError: 'first session could not be restored'
    })
    expect(manager.acpSessionRestoreNotice.value).not.toBeNull()

    const documentScopeId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/reopened-twice.fig'),
      'ai-doc-reopened-twice'
    )
    const scope = await sessionScope(documentScopeId, role)
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scope))?.sessionId ?? null,
      'second-new-session'
    )
    await manager.resetChat()
  })

  test('ignores a restore callback after the user switches documents', async () => {
    const sessionStore = createMemoryAISessionStore()
    const role = resolvedRole()
    const storeA = editorStore('/tmp/deferred-a.fig')
    const storeB = editorStore('/tmp/deferred-b.fig')
    let activeStore = storeA
    const callbacks: Array<(event: ACPSessionOpenedEvent) => void> = []
    const factory: CreateACPTransportFactory = async (_providerId, optionsOrCallback) => {
      const transportOptions: CreateACPTransportOptions =
        typeof optionsOrCallback === 'function'
          ? { onConfigOptionsChange: optionsOrCallback }
          : (optionsOrCallback ?? {})
      if (transportOptions.onSessionOpened) callbacks.push(transportOptions.onSessionOpened)
      return {
        async connect() {
          return undefined
        },
        async destroy() {
          return undefined
        },
        async setSessionConfigOption() {
          return undefined
        },
        async sendMessages() {
          return new ReadableStream<UIMessageChunk>({
            start(controller) {
              controller.close()
            }
          })
        },
        async reconnectToStream() {
          return null
        }
      }
    }
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => true),
      providerID: ref(role.connection.providerID),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => activeStore,
      createACPTransportFactory: factory,
      acpSessionStore: sessionStore,
      resolveACPModelRole: () => role
    })
    await manager.ensureChat()
    activeStore = storeB
    callbacks[0]?.({
      sessionId: 'wrong-document-session',
      method: 'new',
      restoreError: 'deferred restore failure'
    })

    expect(manager.acpSessionRestoreNotice.value).toBeNull()
    await manager.resetChat()
  })
})
