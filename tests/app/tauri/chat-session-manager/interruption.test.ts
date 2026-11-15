import { afterEach, beforeEach, describe, expect, test, vi } from 'bun:test'

import type { UIMessageChunk } from 'ai'
import { computed, ref } from 'vue'

import type { AIProviderID } from '@open-pencil/core/constants'

import { createChatSessionManager } from '@/app/ai/chat/session'
import * as automationMCP from '@/app/automation/mcp/spawn'

import { clearTauriMocks } from '#tests/helpers/tauri/mocks'

import { type EditorStore, waitFor } from '#tests/helpers/tauri/chat-session-manager/fixture'

beforeEach(() => {
  vi.spyOn(automationMCP, 'getAutomationAuthToken').mockResolvedValue('test-automation-token')
})

afterEach(async () => {
  await clearTauriMocks()
  vi.restoreAllMocks()
  Reflect.deleteProperty(globalThis, 'window')
})

describe('ACP chat tool interruption', () => {
  test('stores interrupted tool state before switching away and back', async () => {
    const storeA = {} as EditorStore
    const storeB = {} as EditorStore
    let activeStore = storeA
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => false),
      providerID: ref<AIProviderID>('openai'),
      credentialsReady: Promise.resolve(),
      resolveAPIKey: async () => 'test-key',
      modelID: ref('gpt-test'),
      customModelID: ref(''),
      customBaseURL: ref(''),
      customAPIType: ref<'completions' | 'responses'>('completions'),
      maxOutputTokens: ref(16_384),
      getActiveEditorStore: () => activeStore
    })
    manager.setOverrideTransport(() => ({
      async sendMessages({ abortSignal }) {
        if (!abortSignal) throw new Error('Expected Chat to provide an abort signal')
        return new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start' })
            controller.enqueue({ type: 'start-step' })
            controller.enqueue({
              type: 'tool-input-start',
              toolCallId: 'render-running',
              toolName: 'Render',
              providerExecuted: true,
              title: 'Render'
            })
            controller.enqueue({
              type: 'tool-input-available',
              toolCallId: 'render-running',
              toolName: 'Render',
              input: { jsx: '<Frame />' },
              providerExecuted: true,
              title: 'Render'
            })
            abortSignal.addEventListener(
              'abort',
              () => {
                controller.enqueue({ type: 'finish-step' })
                controller.enqueue({ type: 'finish', finishReason: 'stop' })
                controller.close()
              },
              { once: true }
            )
          }
        })
      },
      async reconnectToStream() {
        return null
      }
    }))

    const first = await manager.ensureChat()
    if (!first) throw new Error('Missing first chat')
    void first.sendMessage({ text: 'draw' }).catch(() => undefined)
    await waitFor(() =>
      first.messages.some((message) =>
        message.parts.some((part) => 'state' in part && part.state === 'input-available')
      )
    )

    activeStore = storeB
    await manager.ensureChat()
    activeStore = storeA
    const restored = await manager.ensureChat()
    if (!restored) throw new Error('Missing restored chat')

    expect(
      restored.messages.some((message) =>
        message.parts.some(
          (part) =>
            'state' in part &&
            part.state === 'output-error' &&
            'errorText' in part &&
            part.errorText === 'Conversation interrupted'
        )
      )
    ).toBeTrue()
    await manager.resetChat()
  })

  test('finalizes a pending direct-provider tool when its stream errors', async () => {
    const store = {} as EditorStore
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => false),
      providerID: ref<AIProviderID>('openai'),
      credentialsReady: Promise.resolve(),
      resolveAPIKey: async () => 'test-key',
      modelID: ref('gpt-test'),
      customModelID: ref(''),
      customBaseURL: ref(''),
      customAPIType: ref<'completions' | 'responses'>('completions'),
      maxOutputTokens: ref(16_384),
      getActiveEditorStore: () => store
    })
    manager.setOverrideTransport(() => ({
      async sendMessages() {
        return new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start' })
            controller.enqueue({ type: 'start-step' })
            controller.enqueue({
              type: 'tool-input-start',
              toolCallId: 'direct-render',
              toolName: 'Render',
              providerExecuted: true,
              title: 'Render'
            })
            controller.enqueue({
              type: 'tool-input-available',
              toolCallId: 'direct-render',
              toolName: 'Render',
              input: { jsx: '<Frame />' },
              providerExecuted: true,
              title: 'Render'
            })
            controller.enqueue({ type: 'error', errorText: 'Direct provider failed' })
            controller.close()
          }
        })
      },
      async reconnectToStream() {
        return null
      }
    }))

    const chat = await manager.ensureChat()
    if (!chat) throw new Error('Missing chat')
    await chat.sendMessage({ text: 'draw' }).catch(() => undefined)

    expect(chat.status).toBe('error')
    expect(
      chat.messages.some((message) =>
        message.parts.some(
          (part) =>
            'toolCallId' in part &&
            part.toolCallId === 'direct-render' &&
            part.state === 'output-error' &&
            part.errorText === 'Direct provider failed'
        )
      )
    ).toBeTrue()
    await manager.resetChat()
  })
})
