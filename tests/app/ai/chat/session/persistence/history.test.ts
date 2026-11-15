import { describe, expect, test } from 'bun:test'

import {
  createMemoryAISessionStore,
  pathDocumentAlias,
  type AIDocumentScopeId,
  type AISessionStore
} from '@/app/ai/sessions'
import type { ACPSessionListItem } from '@/app/ai/transports/acp'

import {
  resolvedRole,
  editorStore,
  type PlannedTransportRecord,
  createPlannedManager,
  sessionScope,
  deferred,
  type TransportStart,
  createPersistentManager,
  waitForCondition,
  SESSION_CAPABILITIES,
  sendPrompt,
  waitForStoredSession,
  mutableEditorStore
} from '#tests/helpers/ai/chat/session/persistence/fixture'

describe('ACP session history and manual restore', () => {
  test('loads supported ACP session history and reports inline list errors', async () => {
    const role = resolvedRole()
    const store = editorStore('/tmp/history.fig')
    const sessions: ACPSessionListItem[] = [
      {
        sessionId: 'history-one',
        cwd: '/tmp',
        title: 'First session',
        updatedAt: '2026-08-03T08:00:00.000Z'
      }
    ]
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => store,
      role,
      records,
      plans: [{ listSessions: async () => sessions }]
    })

    await manager.ensureChat()
    await manager.refreshACPSessionHistory()
    expect(manager.acpSessionHistory.value).toEqual({
      state: 'ready',
      sessions: sessions.map((session) => ({ ...session, match: 'unverified' })),
      error: null
    })

    records[0].transport.listSessions = async () => {
      throw new Error('history service unavailable')
    }
    await manager.refreshACPSessionHistory()
    expect(manager.acpSessionHistory.value).toEqual({
      state: 'error',
      sessions: [],
      error: 'history service unavailable'
    })
    await manager.resetChat()
  })

  test('identifies exact, same-document, and unverified history without trusting titles or cwd', async () => {
    const role = resolvedRole()
    const otherProfileRole = resolvedRole('acp:codex', 'model-codex-other')
    const store = editorStore('/tmp/identified-history.fig')
    const sessionStore = createMemoryAISessionStore()
    const documentScopeId = 'ai-doc-identified-history' as AIDocumentScopeId
    await sessionStore.bindDocumentAlias(
      pathDocumentAlias('/tmp/identified-history.fig'),
      documentScopeId
    )
    const exactScope = await sessionScope(documentScopeId, role)
    const sameDocumentScope = await sessionScope(documentScopeId, otherProfileRole)
    await sessionStore.writeACPSession(exactScope, 'exact-history')
    await sessionStore.writeACPSession(sameDocumentScope, 'same-document-history')

    const sharedMetadata = {
      cwd: '/Users/example',
      title: 'You are a design assistant inside a vector design editor.',
      updatedAt: '2026-08-03T08:00:00.000Z'
    }
    const sessions: ACPSessionListItem[] = [
      { sessionId: 'exact-history', ...sharedMetadata },
      { sessionId: 'same-document-history', ...sharedMetadata },
      { sessionId: 'unknown-history', ...sharedMetadata }
    ]
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => store,
      role,
      records,
      sessionStore,
      plans: [{ listSessions: async () => sessions }]
    })

    await manager.ensureChat()
    await manager.refreshACPSessionHistory()
    expect(manager.acpSessionHistory.value).toEqual({
      state: 'ready',
      sessions: [
        { ...sessions[0], match: 'exact' },
        { ...sessions[1], match: 'same-document' },
        { ...sessions[2], match: 'unverified' }
      ],
      error: null
    })
    await manager.resetChat()
  })

  test('does not mark a new session exact until its first prompt succeeds', async () => {
    const role = resolvedRole()
    const store = editorStore('/tmp/history-first-prompt.fig')
    const baseSessionStore = createMemoryAISessionStore()
    const listStarted = deferred()
    const allowList = deferred()
    let pauseList = false
    const sessionStore: AISessionStore = {
      ...baseSessionStore,
      async listACPSessionsForDocument(...args) {
        if (pauseList) {
          listStarted.resolve()
          await allowList.promise
        }
        return baseSessionStore.listACPSessionsForDocument(...args)
      }
    }
    const currentSession: ACPSessionListItem = {
      sessionId: 'planned-session-1',
      cwd: '/Users/example',
      title: 'Repeated agent title',
      updatedAt: null
    }
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => store,
      role,
      records,
      sessionStore,
      plans: [{ listSessions: async () => [currentSession] }]
    })

    const chat = await manager.ensureChat()
    if (!chat) throw new Error('Missing chat')
    await manager.refreshACPSessionHistory()
    expect(manager.acpSessionHistory.value.sessions[0]?.match).toBe('unverified')

    pauseList = true
    const refreshing = manager.refreshACPSessionHistory()
    await listStarted.promise
    await chat.sendMessage({ text: 'commit this session' })
    allowList.resolve()
    await refreshing
    expect(manager.acpSessionHistory.value.sessions[0]?.match).toBe('exact')
    await manager.resetChat()
  })

  test('reports unsupported history when a managed transport lacks listSessions', async () => {
    const role = resolvedRole()
    const store = editorStore('/tmp/history-unsupported.fig')
    const starts: TransportStart[] = []
    const manager = createPersistentManager({
      store,
      role,
      sessionStore: createMemoryAISessionStore(),
      starts
    })

    await manager.ensureChat()
    await manager.refreshACPSessionHistory()
    expect(manager.acpSessionHistory.value).toEqual({
      state: 'unsupported',
      sessions: [],
      error: null
    })
    await manager.resetChat()
  })

  test('ignores a stale history response after the active tab invalidates its transport', async () => {
    const role = resolvedRole()
    const storeA = editorStore('/tmp/history-stale-a.fig')
    const storeB = editorStore('/tmp/history-stale-b.fig')
    let activeStore = storeA
    const listGate = deferred()
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => activeStore,
      role,
      records,
      plans: [
        {
          listSessions: async () => {
            await listGate.promise
            return [
              {
                sessionId: 'stale-history',
                cwd: '/tmp',
                title: null,
                updatedAt: null
              }
            ]
          }
        }
      ]
    })

    await manager.ensureChat()
    const refreshing = manager.refreshACPSessionHistory()
    await waitForCondition(
      () => manager.acpSessionHistory.value.state === 'loading',
      'History did not enter loading state'
    )
    activeStore = storeB
    manager.markTransportDirty()
    listGate.resolve()
    await refreshing
    expect(manager.acpSessionHistory.value).toEqual({
      state: 'idle',
      sessions: [],
      error: null
    })
    await manager.resetChat()
  })

  test('ignores history identification that finishes after the active tab changes', async () => {
    const role = resolvedRole()
    const storeA = editorStore('/tmp/history-local-stale-a.fig')
    const storeB = editorStore('/tmp/history-local-stale-b.fig')
    let activeStore = storeA
    const baseSessionStore = createMemoryAISessionStore()
    const listStarted = deferred()
    const allowList = deferred()
    const sessionStore: AISessionStore = {
      ...baseSessionStore,
      async listACPSessionsForDocument(...args) {
        listStarted.resolve()
        await allowList.promise
        return baseSessionStore.listACPSessionsForDocument(...args)
      }
    }
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => activeStore,
      role,
      records,
      sessionStore,
      plans: [
        {
          listSessions: async () => [
            {
              sessionId: 'local-stale-history',
              cwd: '/tmp',
              title: null,
              updatedAt: null
            }
          ]
        }
      ]
    })

    await manager.ensureChat()
    const refreshing = manager.refreshACPSessionHistory()
    await listStarted.promise
    activeStore = storeB
    manager.markTransportDirty()
    allowList.resolve()
    await refreshing
    expect(manager.acpSessionHistory.value).toEqual({
      state: 'idle',
      sessions: [],
      error: null
    })
    await manager.resetChat()
  })

  test('rejects unknown and already-active IDs from manual session restore', async () => {
    const role = resolvedRole()
    const store = editorStore('/tmp/history-unknown.fig')
    const records: PlannedTransportRecord[] = []
    const activeSession: ACPSessionListItem = {
      sessionId: 'planned-session-1',
      cwd: '/tmp',
      title: null,
      updatedAt: null
    }
    const manager = createPlannedManager({
      getStore: () => store,
      role,
      records,
      plans: [{ listSessions: async () => [activeSession] }]
    })

    await manager.ensureChat()
    await manager.refreshACPSessionHistory()
    await expect(manager.restoreACPSession('not-listed')).rejects.toThrow(
      'latest loaded ACP session history'
    )
    await expect(manager.restoreACPSession(activeSession.sessionId)).rejects.toThrow(
      'already active'
    )
    expect(records).toHaveLength(1)
    await manager.resetChat()
  })

  test('atomically swaps a manually resumed session and persists it only after its first prompt', async () => {
    const role = resolvedRole()
    const store = editorStore('/tmp/manual-resume.fig')
    const sessionStore = createMemoryAISessionStore()
    const candidateGate = deferred()
    const selected: ACPSessionListItem = {
      sessionId: 'selected-history-session',
      cwd: '/tmp',
      title: 'Selected session',
      updatedAt: '2026-08-03T09:00:00.000Z'
    }
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => store,
      role,
      records,
      sessionStore,
      plans: [
        {
          setup: {
            sessionId: 'active-session',
            method: 'new',
            capabilities: { ...SESSION_CAPABILITIES }
          },
          listSessions: async () => [selected]
        },
        {
          setup: {
            sessionId: selected.sessionId,
            method: 'resume',
            capabilities: { ...SESSION_CAPABILITIES }
          },
          connectGate: candidateGate.promise
        }
      ]
    })

    const oldChat = await sendPrompt(manager, 'active transcript')
    const documentScopeId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/manual-resume.fig'),
      'ai-doc-manual-resume'
    )
    const scope = await sessionScope(documentScopeId, role)
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scope))?.sessionId ?? null,
      'active-session'
    )
    await manager.refreshACPSessionHistory()

    const restoring = manager.restoreACPSession(selected.sessionId)
    await waitForCondition(() => records.length === 2, 'Candidate transport was not created')
    expect(records[1].options.resumeFallback).toBe('error')
    expect(await manager.ensureChat()).toBe(oldChat)
    expect(manager.acpSessionStatus.value).toMatchObject({
      state: 'connecting',
      sessionId: 'active-session',
      requestedSessionId: selected.sessionId,
      source: 'manual'
    })
    expect((await sessionStore.readACPSession(scope))?.sessionId).toBe('active-session')

    candidateGate.resolve()
    await restoring
    const replacementChat = await manager.ensureChat()
    if (!replacementChat) throw new Error('Missing manually restored chat')
    expect(replacementChat).not.toBe(oldChat)
    expect(replacementChat.messages).toEqual([])
    expect(manager.acpSessionStatus.value).toMatchObject({
      state: 'resumed',
      sessionId: selected.sessionId,
      requestedSessionId: selected.sessionId,
      source: 'manual',
      error: null
    })
    expect((await sessionStore.readACPSession(scope))?.sessionId).toBe('active-session')

    await replacementChat.sendMessage({ text: 'continue selected session' })
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scope))?.sessionId ?? null,
      selected.sessionId
    )
    await manager.resetChat()
  })

  test('does not persist an unverified manual candidate when an unsaved document is first saved', async () => {
    const role = resolvedRole()
    const document = mutableEditorStore(null)
    const sessionStore = createMemoryAISessionStore()
    const selected: ACPSessionListItem = {
      sessionId: 'unsaved-selected-session',
      cwd: '/tmp',
      title: null,
      updatedAt: null
    }
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => document.store,
      role,
      records,
      sessionStore,
      plans: [
        { listSessions: async () => [selected] },
        {
          setup: {
            sessionId: selected.sessionId,
            method: 'resume',
            capabilities: { ...SESSION_CAPABILITIES }
          }
        }
      ]
    })

    await manager.ensureChat()
    await manager.refreshACPSessionHistory()
    await manager.restoreACPSession(selected.sessionId)
    const replacementChat = await manager.ensureChat()
    if (!replacementChat) throw new Error('Missing manually restored unsaved chat')

    document.setPath('/tmp/manual-first-save.fig')
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
    const documentScopeId = await sessionStore.resolveDocumentScopeId(
      pathDocumentAlias('/tmp/manual-first-save.fig'),
      'ai-doc-manual-first-save'
    )
    const scope = await sessionScope(documentScopeId, role)
    expect(await sessionStore.readACPSession(scope)).toBeNull()

    await replacementChat.sendMessage({ text: 'verify selected session' })
    await waitForStoredSession(
      async () => (await sessionStore.readACPSession(scope))?.sessionId ?? null,
      selected.sessionId
    )
    await manager.resetChat()
  })

  test('keeps the old Chat and binding when manual resume fails', async () => {
    const role = resolvedRole()
    const store = editorStore('/tmp/manual-resume-failure.fig')
    const selected: ACPSessionListItem = {
      sessionId: 'broken-history-session',
      cwd: '/tmp',
      title: null,
      updatedAt: null
    }
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => store,
      role,
      records,
      plans: [
        { listSessions: async () => [selected] },
        { connectError: new Error('resume rejected') }
      ]
    })
    const oldChat = await sendPrompt(manager, 'keep this transcript')
    const oldMessages = oldChat.messages
    await manager.refreshACPSessionHistory()

    await expect(manager.restoreACPSession(selected.sessionId)).rejects.toThrow('resume rejected')
    expect(await manager.ensureChat()).toBe(oldChat)
    expect(oldChat.messages).toEqual(oldMessages)
    expect(records[1].destroyed).toBeTrue()
    expect(manager.acpSessionStatus.value).toMatchObject({
      state: 'new',
      sessionId: 'planned-session-1',
      requestedSessionId: selected.sessionId,
      source: 'manual',
      error: 'resume rejected'
    })
    await oldChat.sendMessage({ text: 'continue the unchanged active session' })
    expect(oldChat.status).toBe('ready')
    await manager.resetChat()
  })

  test('never accepts a new-session fallback during manual restore', async () => {
    const role = resolvedRole()
    const store = editorStore('/tmp/manual-no-fallback.fig')
    const selected: ACPSessionListItem = {
      sessionId: 'strict-history-session',
      cwd: '/tmp',
      title: null,
      updatedAt: null
    }
    const records: PlannedTransportRecord[] = []
    const manager = createPlannedManager({
      getStore: () => store,
      role,
      records,
      plans: [
        { listSessions: async () => [selected] },
        {
          setup: {
            sessionId: 'unexpected-new-session',
            method: 'new',
            restoreError: 'resume unavailable',
            capabilities: { ...SESSION_CAPABILITIES }
          }
        }
      ]
    })
    const oldChat = await manager.ensureChat()
    if (!oldChat) throw new Error('Missing active chat')
    await manager.refreshACPSessionHistory()

    await expect(manager.restoreACPSession(selected.sessionId)).rejects.toThrow(
      'did not resume the requested session'
    )
    expect(records[1].options.resumeFallback).toBe('error')
    expect(records[1].destroyed).toBeTrue()
    expect(await manager.ensureChat()).toBe(oldChat)
    expect(manager.acpSessionStatus.value).toMatchObject({
      state: 'new',
      sessionId: 'planned-session-1',
      requestedSessionId: selected.sessionId,
      source: 'manual',
      error: 'The ACP agent did not resume the requested session.'
    })
    await manager.resetChat()
  })
})
