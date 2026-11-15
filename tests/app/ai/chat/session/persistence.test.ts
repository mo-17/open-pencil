import { describe, expect, test, vi } from 'bun:test'

import type { UIMessageChunk } from 'ai'
import { computed, ref } from 'vue'

import type { AIProviderID } from '@open-pencil/core/constants'

import { createChatSessionManager } from '@/app/ai/chat/session'
import { createMemoryAISessionStore, pathDocumentAlias } from '@/app/ai/sessions'

import {
  editorStore,
  resolvedRole,
  type TransportStart,
  createPersistentManager,
  SESSION_CAPABILITIES,
  sessionScope,
  sendPrompt,
  waitForStoredSession,
  fakeACPTransportFactory
} from '#tests/helpers/ai/chat/session/persistence/fixture'

describe('ACP chat session persistence integration', () => {
  test('resumes a saved document after recreating the manager', async () => {
    const sessionStore = createMemoryAISessionStore()
    const store = editorStore('/tmp/persisted.fig')
    const role = resolvedRole()
    const starts: TransportStart[] = []
    const first = createPersistentManager({ store, role, sessionStore, starts })

    await first.ensureChat()
    expect(starts[0]).toMatchObject({ initialSessionId: null, opened: { method: 'new' } })
    expect(first.acpSessionStatus.value).toEqual({
      state: 'new',
      sessionId: starts[0].opened.sessionId,
      requestedSessionId: null,
      source: 'automatic',
      error: null,
      persistenceError: null,
      capabilities: SESSION_CAPABILITIES
    })

    const documentScopeId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/persisted.fig'),
      'ai-doc-probe'
    )
    const scope = await sessionScope(documentScopeId, role)
    expect(await sessionStore.readACPSession(scope)).toBeNull()
    await sendPrompt(first)
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scope))?.sessionId ?? null,
      starts[0].opened.sessionId
    )

    const second = createPersistentManager({ store, role, sessionStore, starts })
    await second.ensureChat()
    expect(starts[1]).toMatchObject({
      initialSessionId: starts[0].opened.sessionId,
      opened: { sessionId: starts[0].opened.sessionId, method: 'resume' }
    })
    expect(second.acpSessionStatus.value).toMatchObject({
      state: 'resumed',
      sessionId: starts[0].opened.sessionId,
      requestedSessionId: starts[0].opened.sessionId,
      source: 'automatic',
      error: null
    })
    await sendPrompt(second)

    await second.resetChat()
    await first.resetChat()
  })

  test('does not persist an unused prewarmed session', async () => {
    const sessionStore = createMemoryAISessionStore()
    const store = editorStore('/tmp/prewarmed-only.fig')
    const role = resolvedRole()
    const starts: TransportStart[] = []
    const first = createPersistentManager({ store, role, sessionStore, starts })

    await first.ensureChat()
    const second = createPersistentManager({ store, role, sessionStore, starts })
    await second.ensureChat()

    expect(starts.map((start) => start.initialSessionId)).toEqual([null, null])
    await sendPrompt(second)
    await second.resetChat()
    await first.resetChat()
  })

  test('isolates the same profile when its runtime configuration changes', async () => {
    const sessionStore = createMemoryAISessionStore()
    const store = editorStore('/tmp/configuration.fig')
    const role = resolvedRole()
    const starts: TransportStart[] = []
    const firstContext = [{ id: 'mcp-one', url: 'https://one.example/mcp' }]
    const secondContext = [{ id: 'mcp-one', url: 'https://two.example/mcp' }]
    const first = createPersistentManager({
      store,
      role,
      sessionStore,
      starts,
      configurationContext: firstContext
    })
    await sendPrompt(first)

    const second = createPersistentManager({
      store,
      role,
      sessionStore,
      starts,
      configurationContext: secondContext
    })
    await second.ensureChat()

    expect(starts[1]?.initialSessionId).toBeNull()
    await second.resetChat()
    await first.resetChat()
  })

  test('clears only the active document binding', async () => {
    const sessionStore = createMemoryAISessionStore()
    const role = resolvedRole()
    const storeA = editorStore('/tmp/document-a.fig')
    const storeB = editorStore('/tmp/document-b.fig')
    let activeStore = storeA
    const starts: TransportStart[] = []
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => true),
      providerID: ref(role.connection.providerID),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => activeStore,
      createACPTransportFactory: fakeACPTransportFactory(starts),
      acpSessionStore: sessionStore,
      resolveACPModelRole: () => role
    })

    await sendPrompt(manager, 'document A')
    activeStore = storeB
    await sendPrompt(manager, 'document B')

    const documentA = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/document-a.fig'),
      'ai-doc-probe-a'
    )
    const documentB = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/document-b.fig'),
      'ai-doc-probe-b'
    )
    const scopeA = await sessionScope(documentA, role)
    const scopeB = await sessionScope(documentB, role)
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scopeA))?.sessionId ?? null,
      starts[0].opened.sessionId
    )
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scopeB))?.sessionId ?? null,
      starts[1].opened.sessionId
    )

    await manager.resetChat()
    expect(await sessionStore.readACPSession(scopeA)).not.toBeNull()
    expect(await sessionStore.readACPSession(scopeB)).toBeNull()

    activeStore = storeA
    await manager.resetChat()
    expect(await sessionStore.readACPSession(scopeA)).toBeNull()
  })

  test('Clear during a tab switch targets the new tab and preserves the previous transcript', async () => {
    const sessionStore = createMemoryAISessionStore()
    const role = resolvedRole()
    const storeA = editorStore('/tmp/clear-switch-a.fig')
    const storeB = editorStore('/tmp/clear-switch-b.fig')
    let activeStore = storeA
    const starts: TransportStart[] = []
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => true),
      providerID: ref(role.connection.providerID),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => activeStore,
      createACPTransportFactory: fakeACPTransportFactory(starts),
      acpSessionStore: sessionStore,
      resolveACPModelRole: () => role
    })
    await sendPrompt(manager, 'tab A')
    activeStore = storeB
    await sendPrompt(manager, 'tab B')

    const documentA = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/clear-switch-a.fig'),
      'ai-doc-probe-clear-switch-a'
    )
    const documentB = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/clear-switch-b.fig'),
      'ai-doc-probe-clear-switch-b'
    )
    const scopeA = await sessionScope(documentA, role)
    const scopeB = await sessionScope(documentB, role)

    activeStore = storeA
    await manager.resetChat()
    expect(await sessionStore.readACPSession(scopeA)).toBeNull()
    expect(await sessionStore.readACPSession(scopeB)).not.toBeNull()

    activeStore = storeB
    const restoredB = await manager.ensureChat()
    if (!restoredB) throw new Error('Missing restored B chat')
    expect(restoredB.messages.some((message) => message.role === 'user')).toBeTrue()
    expect(starts.at(-1)?.initialSessionId).toBe(starts[1].opened.sessionId)
    await manager.resetChat()
  })

  test('never reads ACP persistence for a direct provider', async () => {
    const sessionStore = createMemoryAISessionStore()
    const resolveScope = vi.spyOn(sessionStore, 'resolveDocumentScopeId')
    const readSession = vi.spyOn(sessionStore, 'readACPSession')
    const writeSession = vi.spyOn(sessionStore, 'writeACPSession')
    const deleteSession = vi.spyOn(sessionStore, 'deleteACPSession')
    const store = editorStore('/tmp/direct.fig')
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => false),
      providerID: ref<AIProviderID>('openai'),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => store,
      acpSessionStore: sessionStore,
      resolveACPModelRole: () => resolvedRole('acp:codex')
    })
    manager.setOverrideTransport(() => ({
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
    }))

    await manager.ensureChat()
    expect(resolveScope).not.toHaveBeenCalled()
    expect(readSession).not.toHaveBeenCalled()
    await manager.resetChat()
    expect(writeSession).not.toHaveBeenCalled()
    expect(deleteSession).not.toHaveBeenCalled()
  })
})
