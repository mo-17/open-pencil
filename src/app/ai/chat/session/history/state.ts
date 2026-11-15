import { type AIProviderID } from '@open-pencil/core/constants'

import { type ActiveACPSessionBinding } from '@/app/ai/chat/acp-session-persistence'
import type { AgentSessionLink } from '@/app/ai/chat/history/types'
import type {
  ACPSessionStatus,
  ACPSessionHistoryState,
  ACPSessionHistoryMatch,
  EditorStore,
  ACPSessionHistoryItem
} from '@/app/ai/chat/session/options'
import type { AISessionStore } from '@/app/ai/sessions'
import type { ACPSessionCapabilities, ACPSessionListItem } from '@/app/ai/transports/acp'

export function emptyACPSessionCapabilities(): ACPSessionCapabilities {
  return { list: false, resume: false, load: false }
}

export function idleACPSessionStatus(): ACPSessionStatus {
  return {
    state: 'idle',
    sessionId: null,
    requestedSessionId: null,
    source: 'automatic',
    error: null,
    persistenceError: null,
    capabilities: emptyACPSessionCapabilities()
  }
}

export function idleACPSessionHistory(): ACPSessionHistoryState {
  return { state: 'idle', sessions: [], error: null }
}

function acpSessionHistoryMatch(
  sessionId: string,
  exactSessionId: string | null,
  sameDocumentSessionIds: ReadonlySet<string>
): ACPSessionHistoryMatch {
  if (sessionId === exactSessionId) return 'exact'
  if (sameDocumentSessionIds.has(sessionId)) return 'same-document'
  return 'unverified'
}

export async function identifyACPSessionHistory(
  sessions: readonly ACPSessionListItem[],
  binding: ActiveACPSessionBinding | null,
  store: EditorStore,
  expectedProviderID: AIProviderID,
  sessionStore: AISessionStore | undefined
): Promise<ACPSessionHistoryItem[]> {
  const currentBinding =
    binding?.store === store && binding.scope.providerId === expectedProviderID ? binding : null
  const sameDocumentSessionIds = new Set<string>()
  if (currentBinding && sessionStore) {
    try {
      const records = await sessionStore.listACPSessionsForDocument(
        currentBinding.scope.documentScopeId
      )
      for (const record of records) {
        if (record.providerId === expectedProviderID) {
          sameDocumentSessionIds.add(record.sessionId)
        }
      }
    } catch (error) {
      console.warn('[AI sessions] Failed to identify local ACP session history:', error)
    }
  }
  // `remember()` mutates the live binding after the first successful prompt.
  // Read the ID after the async catalog lookup so a concurrent first prompt
  // cannot leave an older binding marked as the exact match.
  const exactSessionId = currentBinding?.sessionId ?? null
  return sessions.map((session) => ({
    ...session,
    match: acpSessionHistoryMatch(session.sessionId, exactSessionId, sameDocumentSessionIds)
  }))
}

export function resumeSessionId(
  agentSession: AgentSessionLink | undefined,
  storedSessionId: string | null | undefined
): string | null {
  return agentSession?.resume ?? storedSessionId ?? null
}
