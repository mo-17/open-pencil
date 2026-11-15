import type { UIMessage } from 'ai'

import type { getActiveEditorStore } from '@/app/editor/active-store'

import { waitForCondition } from '#tests/helpers/wait-for-condition'

export type EditorStore = ReturnType<typeof getActiveEditorStore>

export function waitFor(check: () => boolean): Promise<void> {
  return waitForCondition(check, 'Timed out waiting for the ACP request')
}

export function neverSettles(): Promise<void> {
  return new Promise<void>(() => {
    // Simulate a provider implementation whose stop hook never returns.
  })
}

export function pendingApprovalMessage(
  messageId = 'assistant-approval',
  approvalId = 'approval-1'
): UIMessage {
  return {
    id: messageId,
    role: 'assistant',
    parts: [
      {
        type: 'dynamic-tool',
        toolName: 'mcp__mcp-0123456789abcdef__write',
        toolCallId: `call-${approvalId}`,
        state: 'approval-requested',
        input: { value: 'visible input' },
        approval: { id: approvalId }
      }
    ]
  }
}
