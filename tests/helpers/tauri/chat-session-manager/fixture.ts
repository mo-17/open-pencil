import type { UIMessage } from 'ai'

import type { getActiveEditorStore } from '@/app/editor/active-store'

export type EditorStore = ReturnType<typeof getActiveEditorStore>

export async function waitFor(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (check()) return
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
  }
  throw new Error('Timed out waiting for the ACP request')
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
