import { afterEach, beforeEach, describe, expect, test, vi } from 'bun:test'

import type { ChatTransport, LanguageModel, UIMessage, UIMessageChunk } from 'ai'
import { computed, ref, watch } from 'vue'

import type { AIProviderID } from '@open-pencil/core/constants'

import { createChatSessionManager, trimChatHistory } from '@/app/ai/chat/session'
import { collectAssistantFiles, MAX_ASSISTANT_INLINE_DATA_URL_CHARS } from '@/app/ai/chat/sources'
import type { AIModelRuntime } from '@/app/ai/models'
import * as automationMCP from '@/app/automation/mcp/spawn'

import { clearTauriMocks } from '#tests/helpers/tauri/mocks'

import {
  type EditorStore,
  pendingApprovalMessage,
  waitFor,
  neverSettles
} from '#tests/helpers/tauri/chat-session-manager/fixture'

beforeEach(() => {
  vi.spyOn(automationMCP, 'getAutomationAuthToken').mockResolvedValue('test-automation-token')
})

afterEach(async () => {
  await clearTauriMocks()
  vi.restoreAllMocks()
  Reflect.deleteProperty(globalThis, 'window')
})

describe('chat history bounds', () => {
  test('keeps only recent complete turns and drops oversized older context', () => {
    const messages = Array.from({ length: 60 }, (_, index) => ({
      id: `message-${index}`,
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      parts: [{ type: 'text' as const, text: `message ${index}` }]
    })) satisfies UIMessage[]

    const bounded = trimChatHistory(messages)
    expect(bounded.length).toBeLessThanOrEqual(40)
    expect(bounded[0]?.role).toBe('user')
    expect(bounded.at(-1)?.id).toBe('message-59')

    const withOversizedHistory = [
      {
        id: 'large-old-user',
        role: 'user' as const,
        parts: [{ type: 'text' as const, text: 'x'.repeat(1_100_000) }]
      },
      {
        id: 'old-assistant',
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: 'old reply' }]
      },
      {
        id: 'latest-user',
        role: 'user' as const,
        parts: [{ type: 'text' as const, text: 'latest prompt' }]
      },
      {
        id: 'latest-assistant',
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: 'latest reply' }]
      }
    ] satisfies UIMessage[]
    expect(trimChatHistory(withOversizedHistory).map((message) => message.id)).toEqual([
      'latest-user',
      'latest-assistant'
    ])
  })

  test('archives thumbnail metadata once and never keeps an assistant-only visual turn', () => {
    const thumbnailURL = `data:image/png;base64,${'A'.repeat(131_072)}`
    const visualUser = {
      id: 'visual-user',
      role: 'user' as const,
      metadata: {
        visualAttachments: Array.from({ length: 4 }, (_, index) => ({
          id: `visual-${index}`,
          name: `reference-${index}.png`,
          mediaType: 'image/png',
          source: 'file',
          thumbnail: { url: thumbnailURL, sizeBytes: 96 * 1024, width: 320, height: 320 }
        }))
      },
      parts: Array.from({ length: 4 }, (_, index) => ({
        type: 'file' as const,
        mediaType: 'image/png',
        filename: `reference-${index}.png`,
        url: `data:image/png;base64,FULL-${index}`
      }))
    } satisfies UIMessage
    const assistant = {
      id: 'visual-assistant',
      role: 'assistant' as const,
      parts: [{ type: 'text' as const, text: 'Created the editable layout' }]
    } satisfies UIMessage

    const bounded = trimChatHistory([visualUser, assistant])

    expect(bounded.map((message) => message.id)).toEqual(['visual-user', 'visual-assistant'])
    expect(bounded[0]?.metadata).toEqual({
      visualReferenceSourceContext: {
        schema: 'openpencil.visual-reference-source.v1',
        references: Array.from({ length: 4 }, (_, attachmentIndex) => ({
          attachmentIndex,
          source: 'file'
        }))
      }
    })
    expect(
      bounded[0]?.parts.every((part) => part.type !== 'file' || part.url === thumbnailURL)
    ).toBe(true)
  })

  test('keeps a four-thumbnail user turn when an assistant inline file exceeds its budget', () => {
    const thumbnailURL = `data:image/png;base64,${'A'.repeat(131_072)}`
    const oversizedPayload = `data:image/png;base64,${'PAYLOAD'.repeat(
      Math.ceil(MAX_ASSISTANT_INLINE_DATA_URL_CHARS / 7)
    )}`
    const user = {
      id: 'user-with-four-thumbnails',
      role: 'user' as const,
      metadata: {
        visualAttachments: Array.from({ length: 4 }, (_, index) => ({
          id: `visual-${index}`,
          name: `reference-${index}.png`,
          mediaType: 'image/png',
          source: 'file',
          thumbnail: { url: thumbnailURL, sizeBytes: 96 * 1024, width: 320, height: 320 }
        }))
      },
      parts: Array.from({ length: 4 }, (_, index) => ({
        type: 'file' as const,
        mediaType: 'image/png',
        filename: `reference-${index}.png`,
        url: `data:image/png;base64,FULL-${index}`
      }))
    } satisfies UIMessage
    const assistant = {
      id: 'assistant-with-oversized-file',
      role: 'assistant' as const,
      parts: [
        { type: 'text' as const, text: 'Generated the file' },
        {
          type: 'file' as const,
          filename: 'large.png',
          mediaType: 'image/png',
          url: oversizedPayload
        }
      ]
    } satisfies UIMessage

    const bounded = trimChatHistory([user, assistant])
    const retainedAssistant = bounded.at(-1)

    expect(bounded.map((message) => message.id)).toEqual([user.id, assistant.id])
    expect(JSON.stringify(bounded)).not.toContain(oversizedPayload)
    expect(
      collectAssistantFiles(retainedAssistant?.parts ?? [], retainedAssistant?.metadata, {
        document: 'Document',
        generatedImage: 'Generated image',
        file: 'File'
      })
    ).toEqual([expect.objectContaining({ name: 'large.png', blocked: true })])
  })

  test('drops an individually oversized newest assistant and retains a recent user-led window', () => {
    const messages = [
      {
        id: 'older-user',
        role: 'user' as const,
        parts: [{ type: 'text' as const, text: 'older prompt' }]
      },
      {
        id: 'older-assistant',
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: 'older reply' }]
      },
      {
        id: 'recent-user',
        role: 'user' as const,
        parts: [{ type: 'text' as const, text: 'recent prompt' }]
      },
      {
        id: 'oversized-assistant',
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: 'x'.repeat(1_100_000) }]
      }
    ] satisfies UIMessage[]

    const bounded = trimChatHistory(messages)
    expect(bounded.length).toBeGreaterThan(0)
    expect(bounded[0]?.role).toBe('user')
    expect(bounded.at(-1)?.id).toBe('recent-user')
    expect(bounded.some((message) => message.id === 'oversized-assistant')).toBeFalse()
  })
})

describe('ACP chat session manager', () => {
  test('rejects stale approval after transport invalidation without sending on the old chat', async () => {
    const store = {} as EditorStore
    let oldTransportSends = 0
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => false),
      providerID: ref<AIProviderID>('openai'),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => store
    })
    manager.setOverrideTransport(() => ({
      async sendMessages() {
        oldTransportSends += 1
        return new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.close()
          }
        })
      },
      reconnectToStream: async () => null
    }))

    const staleChat = await manager.ensureChat()
    if (!staleChat) throw new Error('Missing stale chat')
    staleChat.messages = [pendingApprovalMessage()]
    const previousRevision = manager.sessionRevision.value
    let refreshedChatPromise: ReturnType<typeof manager.ensureChat> | undefined
    const stopRevisionWatch = watch(
      manager.sessionRevision,
      () => {
        refreshedChatPromise = manager.ensureChat()
      },
      { flush: 'sync' }
    )

    manager.markTransportDirty()
    stopRevisionWatch()

    expect(manager.sessionRevision.value).toBe(previousRevision + 1)
    if (!refreshedChatPromise)
      throw new Error('Session revision did not synchronously refresh chat')
    expect(await refreshedChatPromise).not.toBe(staleChat)
    expect(
      await manager.respondToToolApproval(staleChat, 'assistant-approval', 'approval-1', true)
    ).toBeFalse()
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(oldTransportSends).toBe(0)
    expect(staleChat.messages[0]?.parts[0]).toMatchObject({ state: 'approval-requested' })
    await manager.resetChat()
  })

  test('accepts only a pending approval on the last assistant message', async () => {
    const store = {} as EditorStore
    let sends = 0
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => false),
      providerID: ref<AIProviderID>('openai'),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => store
    })
    manager.setOverrideTransport(() => ({
      async sendMessages() {
        sends += 1
        return new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.close()
          }
        })
      },
      reconnectToStream: async () => null
    }))

    const currentChat = await manager.ensureChat()
    if (!currentChat) throw new Error('Missing current chat')
    const pending = pendingApprovalMessage()
    currentChat.messages = [
      pending,
      { id: 'user-newer', role: 'user', parts: [{ type: 'text', text: 'Continue instead' }] }
    ]

    expect(
      await manager.respondToToolApproval(currentChat, 'assistant-approval', 'approval-1', true)
    ).toBeFalse()
    expect(sends).toBe(0)

    currentChat.messages = [pending]
    expect(
      await manager.respondToToolApproval(currentChat, 'assistant-approval', 'approval-1', false)
    ).toBeTrue()
    await waitFor(() => sends === 1)
    await manager.resetChat()
  })

  test('abandons a direct runtime close queued behind a hung stop before replacement', async () => {
    const store = {} as EditorStore
    let runtimeCount = 0
    let firstDisposeCount = 0
    let replacementDisposeCount = 0
    const role: Extract<AIModelRuntime, { kind: 'direct' }>['role'] = {
      requestedRole: 'design',
      profile: {
        id: 'model-test',
        name: 'Test',
        connectionId: 'connection-test',
        modelID: 'gpt-test',
        customModelID: '',
        maxOutputTokens: 16_384,
        thinkingLevel: 'default',
        capabilities: ['tools'],
        featurePolicy: {
          webSearch: { enabled: false },
          codeExecution: { enabled: false },
          mcpServerIds: []
        }
      },
      connection: {
        id: 'connection-test',
        providerID: 'openai',
        customBaseURL: '',
        customAPIType: 'responses',
        credentialProfileId: 'test'
      }
    }
    const unsupported = { state: 'unsupported' as const, reason: 'not needed by this test' }
    const createModelRuntime = async (): Promise<AIModelRuntime> => {
      runtimeCount += 1
      const first = runtimeCount === 1
      return {
        kind: 'direct',
        role,
        model: {} as LanguageModel,
        capabilities: {
          functionTools: unsupported,
          imageInput: unsupported,
          webSearch: unsupported,
          codeExecution: unsupported,
          mcpTools: unsupported
        },
        providerTools: {},
        dispose: () => {
          if (first) {
            firstDisposeCount += 1
            return neverSettles()
          }
          replacementDisposeCount += 1
          return Promise.resolve()
        }
      }
    }
    const manager = createChatSessionManager({
      isConfigured: computed(() => true),
      isACPProvider: computed(() => false),
      providerID: ref<AIProviderID>('openai'),
      credentialsReady: Promise.resolve(),
      getActiveEditorStore: () => store,
      forceCloseTimeoutMs: 5,
      createModelRuntime
    })

    const firstChat = await manager.ensureChat()
    if (!firstChat) throw new Error('Missing first chat')
    firstChat.stop = neverSettles
    manager.markTransportDirty()

    await manager.forceStopChat()
    expect(firstDisposeCount).toBe(1)

    const replacement = await manager.ensureChat()
    expect(replacement).not.toBe(firstChat)
    expect(runtimeCount).toBe(2)
    await manager.resetChat()
    expect(replacementDisposeCount).toBe(1)
  })

  test('stops the active chat before switching tabs and safely force-discards a hung chat', async () => {
    const storeA = {} as EditorStore
    const storeB = {} as EditorStore
    let activeStore = storeA
    const events: string[] = []
    let transportCount = 0
    let runCount = 0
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
    manager.setOverrideTransport(() => {
      transportCount += 1
      events.push(`transport-${transportCount}`)
      return {
        async sendMessages({ abortSignal }) {
          runCount += 1
          const run = runCount
          if (!abortSignal) throw new Error('Expected Chat to provide an abort signal')
          return new ReadableStream<UIMessageChunk>({
            start(controller) {
              controller.enqueue({ type: 'start' })
              controller.enqueue({ type: 'start-step' })
              abortSignal.addEventListener(
                'abort',
                () => {
                  events.push(`abort-${run}`)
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
      } satisfies ChatTransport<UIMessage>
    })

    const first = await manager.ensureChat()
    if (!first) throw new Error('Missing first chat')
    void first.sendMessage({ text: 'first' }).catch(() => undefined)
    await waitFor(() => runCount === 1)

    activeStore = storeB
    const second = await manager.ensureChat()
    expect(second).not.toBe(first)
    expect(events.indexOf('abort-1')).toBeLessThan(events.indexOf('transport-2'))

    if (!second) throw new Error('Missing second chat')
    void second.sendMessage({ text: 'second' }).catch(() => undefined)
    await waitFor(() => runCount === 2)
    manager.markTransportDirty()
    const third = await manager.ensureChat()
    expect(third).not.toBe(second)
    expect(events.indexOf('abort-2')).toBeLessThan(events.indexOf('transport-3'))

    if (!third) throw new Error('Missing third chat')
    void third.sendMessage({ text: 'third' }).catch(() => undefined)
    await waitFor(() => runCount === 3)
    await manager.resetChat()
    const fourth = await manager.ensureChat()
    expect(fourth).not.toBe(third)
    expect(events.indexOf('abort-3')).toBeLessThan(events.indexOf('transport-4'))

    if (!fourth) throw new Error('Missing fourth chat')
    fourth.stop = neverSettles
    let forceStopSettled = false
    void manager.forceStopChat().then(() => {
      forceStopSettled = true
      return undefined
    })
    await waitFor(() => forceStopSettled)

    const fifth = await manager.ensureChat()
    expect(fifth).not.toBe(fourth)
    expect(events).toContain('transport-5')
    await manager.resetChat()
  })
})
