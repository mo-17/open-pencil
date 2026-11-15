import { type UIMessage } from 'ai'

import { archiveVisualChatMessages } from '@/app/ai/chat/attachments'
import { archiveAssistantFileMessages } from '@/app/ai/chat/sources'

const MAX_CHAT_HISTORY_MESSAGES = 40

const MAX_CHAT_HISTORY_BYTES = 2 * 1024 * 1024

function estimateValueBytes(value: unknown, limit: number, seen = new WeakSet<object>()): number {
  if (limit < 0) return limit + 1
  if (typeof value === 'string') return Math.min(limit + 1, value.length * 2)
  if (value === null || value === undefined) return 4
  if (typeof value !== 'object') return 8
  if (seen.has(value)) return 0
  seen.add(value)

  let bytes = 0
  const entries: Array<[string, unknown]> = Array.isArray(value)
    ? value.map((item, index) => [String(index), item])
    : Object.entries(value)
  for (const [key, item] of entries) {
    bytes += key.length * 2
    if (bytes > limit) return limit + 1
    bytes += estimateValueBytes(item, limit - bytes, seen)
    if (bytes > limit) return limit + 1
  }
  return bytes
}

export function trimChatHistory(messages: UIMessage[]): UIMessage[] {
  messages = archiveAssistantFileMessages(archiveVisualChatMessages(messages))
  if (messages.length === 0) return messages

  // Prefer the newest complete suffix, but never force an oversized newest
  // assistant into the window and then erase the conversation for lacking a
  // user start. If necessary, drop that suffix and find the newest user-led
  // window that actually fits.
  for (let end = messages.length; end > 0; end--) {
    let start = end
    let bytes = 0
    for (let index = end - 1; index >= 0; index--) {
      if (end - index > MAX_CHAT_HISTORY_MESSAGES) break
      const remaining = MAX_CHAT_HISTORY_BYTES - bytes
      const messageBytes = estimateValueBytes(messages[index], remaining)
      if (messageBytes > remaining) break
      start = index
      bytes += messageBytes
    }

    const bounded = messages.slice(start, end)
    const firstUser = bounded.findIndex((message) => message.role === 'user')
    if (firstUser !== -1) return firstUser > 0 ? bounded.slice(firstUser) : bounded
  }
  return []
}
