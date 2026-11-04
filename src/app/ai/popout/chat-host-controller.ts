import type { Chat } from '@ai-sdk/vue'
import { getToolName, isTextUIPart, isToolUIPart } from 'ai'
import type { UIMessage } from 'ai'
import { uniq } from 'es-toolkit/array'
/* oxlint-disable eslint/max-lines -- The singleton chat lifecycle and its popout projection must share one race-safe owner. */
import { computed, markRaw, ref, shallowRef, watch } from 'vue'

import { isSVGFile } from '@open-pencil/scene-graph/images'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'
import { randomHex } from '@open-pencil/scene-graph/random'

import { currentPermission, permissionQueue } from '@/app/ai/agents/acp/permission'
import { rasterizeSVGAttachment } from '@/app/ai/attachment/image/prepare'
import { snapshotNode } from '@/app/ai/attachment/node/snapshot'
import { setMessageAttachments } from '@/app/ai/attachment/presentation/store'
import { visualAttachmentPresentation } from '@/app/ai/attachment/presentation/visual'
import {
  finalizePendingToolApprovals,
  hasPendingToolApproval,
  isCurrentToolApprovalContext,
  type ToolApprovalContext
} from '@/app/ai/chat/approval'
import {
  createVisualChatMessageMetadata,
  MAX_VISUAL_ATTACHMENTS,
  MAX_VISUAL_ATTACHMENT_TOTAL_BYTES,
  normalizeVisualAttachment,
  SUPPORTED_VISUAL_ATTACHMENT_TYPES,
  toFileUIPart,
  type VisualChatAttachment
} from '@/app/ai/chat/attachments'
import { useChatCompaction } from '@/app/ai/chat/compaction/use'
import {
  appendSkillContext,
  appendReferencedNodeContext,
  resolveReferencedNodes,
  type ReferencedNode
} from '@/app/ai/chat/context'
import {
  useChatAttachments,
  useChatDraft,
  useChatNodeIds,
  useChatSubmissionPending
} from '@/app/ai/chat/drafts'
import { chatDocumentId } from '@/app/ai/chat/history/document'
import { finalizeInterruptedToolParts } from '@/app/ai/chat/interruption'
import { setVisibleMessageText } from '@/app/ai/chat/presentation'
import {
  clearQueuedMessages,
  enqueueMessage,
  queuedMessages,
  removeQueuedMessage,
  takeNextMessage
} from '@/app/ai/chat/queue'
import { commandsAsText, leadingCommand } from '@/app/ai/chat/references/command'
import { mentionedNodes } from '@/app/ai/chat/references/nodes'
import { captureSelectionVisualAttachment } from '@/app/ai/chat/selection-attachment'
import type { ChatSubmission } from '@/app/ai/chat/submission/types'
import { toolState, type ToolPresentationState } from '@/app/ai/chat/tool-presentation'
import { useAIChat } from '@/app/ai/chat/use'
import { resolveAIModelRole } from '@/app/ai/models'
import {
  AIPopoutHostIntentError,
  registerAIPopoutHost,
  type AIPopoutHost
} from '@/app/ai/popout/host'
import {
  AI_POPOUT_LIMITS,
  AI_POPOUT_PROTOCOL_VERSION,
  parseAIPopoutProjection,
  type AIPopoutIntent,
  type AIPopoutMessage,
  type AIPopoutMessagePart,
  type AIPopoutProjection,
  type AIPopoutToolState
} from '@/app/ai/popout/protocol'
import { didHitStepLimit } from '@/app/ai/reply/run'
import { restoreTurn, revertTurn } from '@/app/ai/reply/turns'
import { useUndoRecords } from '@/app/ai/reply/undo'
import { invokedSkill } from '@/app/ai/skills/invoke'
import { clearToolLogEntries } from '@/app/ai/tools'
import type { EditorStore } from '@/app/editor/active-store'
import { openSettingsDialog } from '@/app/settings/dialog'
import { toast } from '@/app/shell/ui'
import { activeTab } from '@/app/tabs'

const STOP_RETRY_DELAY_MS = 2_000
const CONTINUE_PROMPT = 'Continue where you left off'

const {
  isConfigured,
  chatFailure,
  clearChatFailure,
  providerID,
  providerDef,
  ensureChat,
  history,
  respondToToolApproval,
  sessionRevision,
  acpSessionStatus,
  acpSessionHistory,
  acpSessionRestoreNotice,
  refreshACPSessionHistory,
  restoreACPSession,
  resetChat,
  forceStopChat,
  compactAgent
} = useAIChat()

const chat = shallowRef<Chat<UIMessage> | null>(null)
const undoRecords = useUndoRecords({
  chat,
  flush: history.flush,
  getEditor: () => {
    const store = activeTab.value?.store
    if (!store) throw new Error('No active document')
    return store
  }
})
const compaction = useChatCompaction({
  chat,
  ensureChat: async () => {
    await refreshChat(true, false)
    return chat.value
  },
  flush: history.flush,
  compactAgent
})
let queueHeld = false
let drainingQueue = false

const submissionPending = useChatSubmissionPending(() => activeTab.value?.store)
const attachments = useChatAttachments(() => activeTab.value?.store)
const draft = useChatDraft(() => activeTab.value?.store)
const attachmentBusy = ref(false)
const stopRequested = ref(false)
const stopRetryAvailable = ref(false)
const pendingApprovalIds = ref<string[]>([])
const initializationFailed = ref(false)
const projectionListeners = new Set<() => void>()

let refreshGeneration = 0
let attachmentDraftGeneration = 0
const documentLifecycleRevision = ref(0)
interface InitializedHistoryOwner {
  tabId: string
  store: WeakRef<EditorStore>
  graph: WeakRef<EditorStore['graph']>
  documentId: string
}
let initializedHistoryOwner: InitializedHistoryOwner | null = null

// Share one serialized history detach across graph/source observers and reconnects.
// If saving the old conversation fails, no newer owner may reuse its live SDK session.
let documentSuspensionRequired = false
let documentSuspension: Promise<void> | null = null

function beginDocumentSuspension(): Promise<void> {
  documentSuspensionRequired = false
  const pending = history.suspend().catch((error: unknown) => {
    documentSuspensionRequired = true
    throw error
  })
  documentSuspension = pending
  void pending
    .finally(() => {
      if (documentSuspension === pending) documentSuspension = null
    })
    .catch(() => undefined)
  return pending
}

async function suspendReplacedDocument(): Promise<void> {
  while (documentSuspensionRequired || documentSuspension) {
    await (documentSuspension ?? beginDocumentSuspension())
  }
}

function historyOwnerIsInitialized(): boolean {
  const tab = activeTab.value
  const owner = initializedHistoryOwner
  if (!tab || !owner) return false
  if (owner.tabId !== tab.id) return false
  if (owner.store.deref() !== tab.store) return false
  if (owner.graph.deref() !== tab.store.graph) return false
  return owner.documentId === chatDocumentId(tab.store)
}
let stopRetryTimer: ReturnType<typeof setTimeout> | undefined
let publishedChatContext: ToolApprovalContext<Chat<UIMessage>> | null = null
let contextKey = ''
let contextId = `ai-context-${randomHex(16)}`
let projectionNotificationQueued = false

function unpublishChat(): void {
  chat.value = null
  publishedChatContext = null
  pendingApprovalIds.value = []
}

function resetStopState(): void {
  clearTimeout(stopRetryTimer)
  stopRetryTimer = undefined
  stopRequested.value = false
  stopRetryAvailable.value = false
}

function currentContextId(): string {
  const nextKey = `${activeTab.value?.id ?? 'none'}\0${providerID.value}\0${sessionRevision.value}`
  if (nextKey === contextKey) return contextId
  contextKey = nextKey
  contextId = `ai-context-${randomHex(16)}`
  return contextId
}

function scheduleProjectionNotification(): void {
  if (projectionNotificationQueued) return
  projectionNotificationQueued = true
  queueMicrotask(() => {
    projectionNotificationQueued = false
    for (const listener of projectionListeners) {
      try {
        listener()
      } catch (error) {
        console.warn('[AI popout] Host projection listener failed:', error)
      }
    }
  })
}

function currentChatTabId(): string | null {
  return activeTab.value?.id ?? null
}

async function initializeChatHistoryOwner(): Promise<void> {
  const expectedTab = activeTab.value
  const expectedGraph = expectedTab?.store.graph
  const expectedProviderID = providerID.value
  await history.initialize()
  const currentTab = activeTab.value
  if (!expectedTab) return
  if (
    currentTab?.id === expectedTab.id &&
    currentTab.store === expectedTab.store &&
    currentTab.store.graph === expectedGraph &&
    providerID.value === expectedProviderID &&
    history.current.value?.documentId === chatDocumentId(currentTab.store)
  ) {
    initializedHistoryOwner = {
      tabId: currentTab.id,
      store: new WeakRef(currentTab.store),
      graph: new WeakRef(currentTab.store.graph),
      documentId: chatDocumentId(currentTab.store)
    }
  }
}

async function connectRefreshedChat(generation: number): Promise<void> {
  const expectedTabId = currentChatTabId()
  const expectedProviderID = providerID.value
  const expectedSessionRevision = sessionRevision.value
  const expectedStore = activeTab.value?.store
  const expectedGraph = expectedStore?.graph
  const expectedDocument = expectedStore ? chatDocumentId(expectedStore) : null
  const nextChat = await ensureChat()
  if (
    !nextChat ||
    generation !== refreshGeneration ||
    expectedTabId !== currentChatTabId() ||
    expectedProviderID !== providerID.value ||
    expectedSessionRevision !== sessionRevision.value ||
    activeTab.value?.store !== expectedStore ||
    expectedStore?.graph !== expectedGraph ||
    (expectedStore ? chatDocumentId(expectedStore) : null) !== expectedDocument
  )
    return
  const published = markRaw(nextChat)
  chat.value = published
  publishedChatContext = {
    chat: published,
    generation,
    sessionRevision: expectedSessionRevision,
    tabId: expectedTabId,
    providerID: expectedProviderID
  }
}

async function refreshChat(connect = false, initializeHistory = true): Promise<void> {
  const generation = ++refreshGeneration
  initializationFailed.value = false
  unpublishChat()
  try {
    await suspendReplacedDocument()
    if (generation !== refreshGeneration) return
    if (!activeTab.value?.id || activeTab.value.store.state.preparation) {
      scheduleProjectionNotification()
      return
    }
    if (initializeHistory || !historyOwnerIsInitialized()) await initializeChatHistoryOwner()
    if (!connect || generation !== refreshGeneration) return
    await connectRefreshedChat(generation)
  } catch (error) {
    if (generation !== refreshGeneration) return
    initializationFailed.value = true
    toast.error(error instanceof Error ? error.message : 'Failed to load chat history')
  } finally {
    scheduleProjectionNotification()
  }
}

const messages = computed(
  () => chat.value?.messages ?? (isACPProvider.value ? [] : history.messages.value)
)
const actionableApprovalMessageId = computed(() => {
  const last = messages.value.at(-1)
  return last?.role === 'assistant' ? last.id : null
})
const status = computed(() => chat.value?.status ?? 'ready')
const historyReadOnly = computed(
  () =>
    !isACPProvider.value &&
    (history.readOnly.value ||
      (!chat.value &&
        history.messages.value.length > 0 &&
        (history.current.value?.backend !== 'direct' || providerID.value === 'harness:pi')))
)
const isACPProvider = computed(() => providerID.value.startsWith('acp:'))
const activeDocumentName = computed(
  () => activeTab.value?.store.state.documentName?.trim() || undefined
)
const acpSessionInteractionBusy = computed(
  () =>
    submissionPending.value ||
    status.value === 'streaming' ||
    status.value === 'submitted' ||
    acpSessionStatus.value.state === 'connecting'
)
const canAttachSelection = computed(() =>
  Boolean(activeTab.value?.store.renderer && activeTab.value.store.state.selectedIds.size > 0)
)
const acceptedImageTypes = [...SUPPORTED_VISUAL_ATTACHMENT_TYPES, 'image/svg+xml'].join(',')
const attachmentTargetLabel = computed(() => {
  const design = resolveAIModelRole('design')
  if (!design) return 'AI model setup required'
  const designLabel = `${design.connection.providerID} · ${design.profile.name}`
  if (design.connection.providerID.startsWith('acp:')) return designLabel
  if (design.profile.capabilities.includes('vision')) return designLabel
  const vision = resolveAIModelRole('vision')
  return vision
    ? `${vision.connection.providerID} · ${vision.profile.name} (pixels) → ${designLabel} (brief)`
    : `${designLabel} · Vision setup required`
})
const isThinking = computed(() => {
  const currentStatus = status.value
  if (currentStatus !== 'submitted' && currentStatus !== 'streaming') return false
  if (messages.value.length === 0) return true
  const last = messages.value[messages.value.length - 1]
  if (last.role !== 'assistant') return true
  const parts = last.parts
  if (parts.length === 0) return true
  const lastPart = parts[parts.length - 1] as JSONObject
  if (lastPart.type === 'step-start') return true
  if ('toolCallId' in lastPart && lastPart.state === 'output-available') return true
  if ('toolCallId' in lastPart && lastPart.state === 'output-error') return true
  return currentStatus === 'submitted'
})
const showContinue = computed(() => {
  if (status.value !== 'ready' || messages.value.length === 0) return false
  const last = messages.value[messages.value.length - 1]
  return (
    last.role === 'assistant' &&
    Boolean(activeTab.value?.store && didHitStepLimit(activeTab.value.store))
  )
})

watch(status, (nextStatus) => {
  if (nextStatus !== 'streaming' && nextStatus !== 'submitted') resetStopState()
})
watch(
  () => chat.value?.error,
  (error) => {
    if (error && !chatFailure.value) toast.error(error.message)
  }
)
// Source identity and the graph getter are not reactive; subscribe to their public events.
watch(
  () => activeTab.value?.store,
  (store, _previous, onCleanup) => {
    if (!store) return
    const changed = () => documentLifecycleRevision.value++
    const stopSource = store.onSourceChanged(changed)
    const stopGraph = store.onEditorEvent('graph:replaced', changed)
    onCleanup(() => {
      stopSource()
      stopGraph()
    })
  },
  { immediate: true, flush: 'sync' }
)
function readChatLifecycleOwner() {
  const tab = activeTab.value
  return [
    tab?.id,
    tab?.store,
    tab?.store.graph,
    tab ? chatDocumentId(tab.store) : null,
    tab?.store.state.preparation,
    providerID.value,
    documentLifecycleRevision.value
  ] as const
}

type ChatLifecycleOwner = ReturnType<typeof readChatLifecycleOwner>

function classifyChatOwnerChange(next: ChatLifecycleOwner, previous?: ChatLifecycleOwner) {
  if (!previous) {
    return { sameDocumentOwner: false, sameOwner: false, replacesDocument: false }
  }
  const sameDocumentOwner =
    next[0] === previous[0] &&
    next[1] === previous[1] &&
    next[2] === previous[2] &&
    next[3] === previous[3]
  const sameOwner = sameDocumentOwner && next[5] === previous[5]
  const sameStore = next[0] === previous[0] && next[1] === previous[1]
  // Saving an untitled document promotes its recovery identity without replacing its graph.
  const recoveryPromotion = Boolean(
    sameStore && next[2] === previous[2] && previous[3] === `recovery:${next[1]?.getRecoveryId()}`
  )
  const replacedGraph = sameStore && next[2] !== previous[2]
  const replacedSource = sameStore && next[3] !== previous[3] && !recoveryPromotion
  const sameIdentityNewEditor =
    !sameStore && next[1] && history.current.value?.documentId === next[3]
  return {
    sameDocumentOwner,
    sameOwner,
    replacesDocument: Boolean(replacedGraph || replacedSource || sameIdentityNewEditor)
  }
}

function presentationOnly(preparation: ChatLifecycleOwner[4]): boolean {
  return (
    preparation == null || preparation.kind === 'page-switch' || preparation.kind === 'font-retry'
  )
}

function handleChatOwnerChanged(next: ChatLifecycleOwner, previous?: ChatLifecycleOwner): void {
  const change = classifyChatOwnerChange(next, previous)
  if (change.replacesDocument) documentSuspensionRequired = true
  if (!change.sameOwner) {
    contextKey = ''
    clearQueuedMessages()
    compaction.cancel()
    clearChatFailure()
  }
  // A page or font preparation keeps the document and live run; replacements invalidate it.
  if (
    change.sameDocumentOwner &&
    historyOwnerIsInitialized() &&
    presentationOnly(next[4]) &&
    presentationOnly(previous?.[4])
  ) {
    if (change.sameOwner) scheduleProjectionNotification()
    else void refreshChat(false, false)
    return
  }
  void refreshChat()
}

watch(readChatLifecycleOwner, handleChatOwnerChanged, { immediate: true, flush: 'sync' })
// A reset or changed key invalidates transport, never the user's selected transcript.
watch(sessionRevision, () => void refreshChat(false, false), { flush: 'sync' })
// Page preparation and transcript metadata refresh keep an in-flight attachment draft valid.
watch(
  () => {
    const tab = activeTab.value
    return [
      tab?.id,
      tab?.store,
      tab?.store.graph,
      tab ? chatDocumentId(tab.store) : null,
      history.current.value?.id,
      providerID.value,
      sessionRevision.value,
      documentLifecycleRevision.value
    ] as const
  },
  (next, previous) => {
    if (next.slice(0, 7).some((value, index) => value !== previous[index])) {
      attachmentDraftGeneration++
      clearQueuedMessages()
      compaction.cancel()
    }
  },
  { flush: 'sync' }
)
watch(
  [
    messages,
    status,
    draft,
    submissionPending,
    attachmentBusy,
    history.busy,
    currentPermission,
    isConfigured,
    () => activeTab.value?.store.state.documentName,
    () => chat.value?.error,
    () => providerDef.value.name
  ],
  scheduleProjectionNotification,
  { deep: true }
)

function restoreAttachments(
  owner: object | null | undefined,
  submitted: readonly VisualChatAttachment[]
): void {
  if (!owner || submitted.length === 0) return
  const attachmentDraft = useChatAttachments(owner)
  const existingIds = new Set(attachmentDraft.value.map((attachment) => attachment.id))
  attachmentDraft.value = [
    ...submitted.filter((attachment) => !existingIds.has(attachment.id)),
    ...attachmentDraft.value
  ]
}

function rollbackFailedSubmission(
  targetChat: Chat<UIMessage>,
  previousMessages: UIMessage[],
  restoreSubmission: () => void
): void {
  targetChat.messages = previousMessages
  targetChat.clearError()
  restoreSubmission()
}

async function sendPreparedSubmission(
  targetChat: Chat<UIMessage>,
  text: string,
  submittedAttachments: readonly VisualChatAttachment[],
  attachmentDraft: ReturnType<typeof useChatAttachments>,
  restoreSubmission: () => void,
  store: EditorStore,
  nodes: ReferencedNode[],
  skill: Awaited<ReturnType<typeof invokedSkill>>
): Promise<boolean> {
  targetChat.messages = finalizePendingToolApprovals(targetChat.messages)
  const previousMessages = [...targetChat.messages]
  attachmentDraft.value = []
  const note = undoRecords.note(
    appendReferencedNodeContext(commandsAsText(text), nodes),
    targetChat.messages
  )
  const modelText = appendSkillContext(note.text, skill)
  const messageId = crypto.randomUUID()
  const acceptance = { accepted: false }
  const stopAcceptanceWatch = watch(
    () => targetChat.status,
    (nextStatus) => {
      if (nextStatus === 'submitted' || nextStatus === 'streaming') acceptance.accepted = true
    },
    { flush: 'sync' }
  )
  const requestIsPresent = () =>
    targetChat.messages.some(
      (message) =>
        message.id === messageId &&
        message.role === 'user' &&
        message.parts.some((part) => isTextUIPart(part) && part.text === modelText)
    )
  try {
    const presentations = [
      ...nodes.map((node) => snapshotNode(store, messageId, node)).filter((node) => node !== null),
      ...submittedAttachments.map((attachment) =>
        visualAttachmentPresentation(messageId, attachment)
      )
    ]
    setVisibleMessageText(messageId, text)
    setMessageAttachments(messageId, presentations)
    targetChat.messages = [
      ...targetChat.messages,
      { id: messageId, role: 'user', parts: [{ type: 'text', text: modelText }] }
    ]
    await undoRecords.withTurn(targetChat, () => {
      return targetChat.sendMessage(
        submittedAttachments.length > 0
          ? {
              messageId,
              text: modelText,
              files: submittedAttachments.map(toFileUIPart),
              metadata: createVisualChatMessageMetadata(submittedAttachments)
            }
          : { messageId, text: modelText }
      )
    })
    if (!acceptance.accepted) {
      rollbackFailedSubmission(targetChat, previousMessages, restoreSubmission)
      return false
    }
    if (targetChat.status === 'error' && !chatFailure.value) {
      toast.error(targetChat.error?.message || 'The visual reference could not be sent.')
    }
    return true
  } catch (error) {
    if (!acceptance.accepted)
      rollbackFailedSubmission(targetChat, previousMessages, restoreSubmission)
    console.error('Chat error:', error)
    if (!chatFailure.value) toast.error(error instanceof Error ? error.message : String(error))
    return acceptance.accepted
  } finally {
    stopAcceptanceWatch()
    if (acceptance.accepted && requestIsPresent()) {
      undoRecords.reported(targetChat, note.reports, messageId)
      await history.flush().catch(() => undefined)
    }
  }
}

function captureChatRequestOwner(tab: NonNullable<typeof activeTab.value>) {
  return {
    tab,
    tabId: tab.id,
    graph: tab.store.graph,
    documentId: chatDocumentId(tab.store),
    providerID: providerID.value,
    sessionRevision: sessionRevision.value
  }
}

function chatRequestOwnerIsCurrent(owner: ReturnType<typeof captureChatRequestOwner>): boolean {
  const tab = activeTab.value
  return (
    tab?.id === owner.tabId &&
    tab.store === owner.tab.store &&
    owner.tab.store.graph === owner.graph &&
    chatDocumentId(owner.tab.store) === owner.documentId &&
    providerID.value === owner.providerID &&
    sessionRevision.value === owner.sessionRevision
  )
}

function captureSubmission(text: string, restoreInput: () => void, queued?: ChatSubmission) {
  const requestedTab = activeTab.value
  const requestedAttachmentDraft = useChatAttachments(requestedTab?.store)
  const submittedAttachments = [...(queued?.visualAttachments ?? requestedAttachmentDraft.value)]
  const requestedNodeDraft = useChatNodeIds(() => requestedTab?.store)
  const submittedNodeIds = queued
    ? queued.nodes.map((node) => node.id)
    : uniq([
        ...requestedNodeDraft.value,
        ...(requestedTab
          ? mentionedNodes(requestedTab.store.graph, text).map((node) => node.id)
          : [])
      ])
  const restoreSubmission = () => {
    restoreInput()
    restoreAttachments(requestedTab?.store, submittedAttachments)
    requestedNodeDraft.value = uniq([...submittedNodeIds, ...requestedNodeDraft.value])
  }
  return {
    requestedTab,
    requestedAttachmentDraft,
    submittedAttachments,
    requestedNodeDraft,
    submittedNodeIds,
    restoreSubmission
  }
}

function submissionIsBlocked(pending: boolean): boolean {
  return (
    historyReadOnly.value ||
    attachmentBusy.value ||
    pending ||
    history.busy.value ||
    compaction.compacting.value
  )
}

async function ensureSubmissionChat(
  requestedOwner: ReturnType<typeof captureChatRequestOwner>,
  restoreSubmission: () => void
): Promise<Chat<UIMessage> | null> {
  let currentChat: Chat<UIMessage> | null
  try {
    await suspendReplacedDocument()
    currentChat = await ensureChat()
  } catch (error) {
    restoreSubmission()
    console.error('Failed to initialize chat:', error)
    toast.error(error instanceof Error ? error.message : String(error))
    return null
  }
  if (!chatRequestOwnerIsCurrent(requestedOwner)) {
    restoreSubmission()
    toast.error('The chat context changed before the message was sent. Please try again.')
    return null
  }
  if (!currentChat) {
    chat.value = null
    restoreSubmission()
    return null
  }
  if (currentChat.status === 'submitted' || currentChat.status === 'streaming') {
    restoreSubmission()
    return null
  }
  const published = markRaw(currentChat)
  chat.value = published
  publishedChatContext = {
    chat: published,
    generation: refreshGeneration,
    sessionRevision: requestedOwner.sessionRevision,
    tabId: requestedOwner.tabId,
    providerID: requestedOwner.providerID
  }
  return currentChat
}

async function compactSubmission(
  instructions: string,
  requestedOwner: ReturnType<typeof captureChatRequestOwner>,
  conversationId: string | undefined,
  restoreSubmission: () => void
): Promise<boolean> {
  const compacted = await compaction.compact({
    trigger: 'manual',
    instructions: instructions || undefined
  })
  if (
    !compacted &&
    chatRequestOwnerIsCurrent(requestedOwner) &&
    history.current.value?.id === conversationId
  )
    restoreSubmission()
  return compacted
}

async function handleSubmit(
  text: string,
  restoreInput: () => void = () => undefined,
  afterWork = false,
  queued?: ChatSubmission
): Promise<boolean> {
  if (!queued) queueHeld = false
  resetStopState()
  clearChatFailure()
  const {
    requestedTab,
    requestedAttachmentDraft,
    submittedAttachments,
    requestedNodeDraft,
    submittedNodeIds,
    restoreSubmission
  } = captureSubmission(text, restoreInput, queued)
  const requestedSubmissionPending = useChatSubmissionPending(requestedTab?.store)
  if (!requestedTab || submissionIsBlocked(requestedSubmissionPending.value)) {
    restoreSubmission()
    return false
  }
  if (status.value === 'streaming' || status.value === 'submitted') {
    enqueueMessage(
      {
        modelText: commandsAsText(text),
        displayText: text,
        images: [],
        nodes: resolveReferencedNodes(requestedTab.store.graph, submittedNodeIds),
        visualAttachments: submittedAttachments
      },
      afterWork ? 'follow-up' : 'steer'
    )
    requestedAttachmentDraft.value = []
    requestedNodeDraft.value = []
    scheduleProjectionNotification()
    return true
  }
  requestedSubmissionPending.value = true
  const requestedOwner = captureChatRequestOwner(requestedTab)
  try {
    const currentChat = await ensureSubmissionChat(requestedOwner, restoreSubmission)
    if (!currentChat) return false
    const conversationId = history.current.value?.id
    const command =
      submittedAttachments.length === 0 && !isACPProvider.value ? leadingCommand(text) : null
    if (command?.name === 'compact') {
      return await compactSubmission(
        command.rest,
        requestedOwner,
        conversationId,
        restoreSubmission
      )
    }
    await compaction.compactIfFull(currentChat, commandsAsText(text))
    const skill = await invokedSkill(text)
    if (
      !chatRequestOwnerIsCurrent(requestedOwner) ||
      history.current.value?.id !== conversationId
    ) {
      restoreSubmission()
      return false
    }
    requestedNodeDraft.value = []
    return await sendPreparedSubmission(
      currentChat,
      text,
      submittedAttachments,
      requestedAttachmentDraft,
      restoreSubmission,
      requestedTab.store,
      resolveReferencedNodes(requestedTab.store.graph, submittedNodeIds),
      skill
    )
  } finally {
    requestedSubmissionPending.value = false
    scheduleProjectionNotification()
    queueMicrotask(() => void sendNextQueued())
  }
}

async function sendNextQueued(): Promise<void> {
  if (
    queueHeld ||
    drainingQueue ||
    submissionPending.value ||
    history.busy.value ||
    status.value !== 'ready' ||
    compaction.compacting.value
  )
    return
  const next = takeNextMessage()
  if (!next) return
  drainingQueue = true
  try {
    if (
      !(await handleSubmit(
        next.displayText,
        () => {
          if (!draft.value.trim()) draft.value = next.displayText
        },
        false,
        next
      ))
    )
      queueHeld = true
  } finally {
    drainingQueue = false
    if (!queueHeld) queueMicrotask(() => void sendNextQueued())
  }
}
watch(status, (now, before) => {
  if (now === 'ready' && before !== 'ready') queueMicrotask(() => void sendNextQueued())
})

async function prepareOwnedVisualAttachment(
  file: File,
  source: VisualChatAttachment['source'],
  isCurrentDraft: () => boolean
): Promise<VisualChatAttachment | null> {
  const image = isSVGFile(file) ? await rasterizeSVGAttachment(file) : file
  if (!isCurrentDraft()) return null
  const attachment = await normalizeVisualAttachment(image, { source })
  return isCurrentDraft() ? attachment : null
}

async function addVisualAttachments(
  files: readonly File[],
  source: 'file' | 'selection' = 'file'
): Promise<void> {
  const ownerTab = activeTab.value
  const owner = ownerTab?.store
  if (!ownerTab || !owner || files.length === 0 || attachmentBusy.value) return
  const attachmentDraft = useChatAttachments(owner)
  const originalDraft = attachmentDraft.value
  const conversationId = history.current.value?.id
  const generation = attachmentDraftGeneration
  const isCurrentDraft = () =>
    attachmentDraftGeneration === generation &&
    activeTab.value?.id === ownerTab.id &&
    activeTab.value.store === owner &&
    history.current.value?.id === conversationId &&
    attachmentDraft.value === originalDraft
  const remainingSlots = MAX_VISUAL_ATTACHMENTS - originalDraft.length
  if (remainingSlots <= 0) {
    toast.error(`You can attach up to ${MAX_VISUAL_ATTACHMENTS} images.`)
    return
  }

  attachmentBusy.value = true
  try {
    const next = [...originalDraft]
    let totalBytes = next.reduce((sum, attachment) => sum + attachment.sizeBytes, 0)
    for (const file of files.slice(0, remainingSlots)) {
      if (!isCurrentDraft()) return
      try {
        const attachment = await prepareOwnedVisualAttachment(file, source, isCurrentDraft)
        if (!attachment) return
        if (next.length >= MAX_VISUAL_ATTACHMENTS) break
        if (totalBytes + attachment.sizeBytes > MAX_VISUAL_ATTACHMENT_TOTAL_BYTES) {
          throw new Error('The combined image references exceed the 6 MB limit.')
        }
        next.push(attachment)
        totalBytes += attachment.sizeBytes
      } catch (error) {
        if (!isCurrentDraft()) return
        toast.error(error instanceof Error ? error.message : String(error))
      }
    }
    if (!isCurrentDraft()) return
    attachmentDraft.value = next
    if (files.length > remainingSlots) {
      toast.error(`Only ${MAX_VISUAL_ATTACHMENTS} image references can be attached at once.`)
    }
  } finally {
    attachmentBusy.value = false
  }
}

async function handleAttachSelection(): Promise<void> {
  const tab = activeTab.value
  const store = tab?.store
  if (!tab || !store || attachmentBusy.value) return

  attachmentBusy.value = true
  try {
    const attachmentDraft = useChatAttachments(store)
    if (attachmentDraft.value.length >= MAX_VISUAL_ATTACHMENTS) {
      throw new Error(`You can attach up to ${MAX_VISUAL_ATTACHMENTS} images.`)
    }
    const attachment = await captureSelectionVisualAttachment(store)
    if (activeTab.value?.id !== tab.id) {
      throw new Error('The active document changed while capturing the selection.')
    }
    const totalBytes = attachmentDraft.value.reduce((sum, item) => sum + item.sizeBytes, 0)
    if (totalBytes + attachment.sizeBytes > MAX_VISUAL_ATTACHMENT_TOTAL_BYTES) {
      throw new Error('The combined image references exceed the 6 MB limit.')
    }
    attachmentDraft.value = [...attachmentDraft.value, attachment]
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  } finally {
    attachmentBusy.value = false
  }
}

function handleRemoveAttachment(id: string): void {
  if (attachmentBusy.value || submissionPending.value) {
    return
  }
  attachments.value = attachments.value.filter((attachment) => attachment.id !== id)
}

async function handleStop(): Promise<boolean> {
  queueHeld = true
  compaction.cancel()
  const current = chat.value
  if (!current) return false
  if (stopRetryAvailable.value) {
    stopRetryAvailable.value = false
    stopRequested.value = true
    chat.value = null
    await forceStopChat()
    resetStopState()
    await refreshChat()
    return true
  }
  if (stopRequested.value) return false
  stopRequested.value = true
  void current.stop().then(
    () => {
      current.messages = finalizeInterruptedToolParts(current.messages)
      return undefined
    },
    () => {
      current.messages = finalizeInterruptedToolParts(current.messages)
      return undefined
    }
  )
  clearTimeout(stopRetryTimer)
  stopRetryTimer = setTimeout(() => {
    stopRetryTimer = undefined
    if (
      chat.value === current &&
      (current.status === 'streaming' || current.status === 'submitted')
    ) {
      stopRequested.value = false
      stopRetryAvailable.value = true
    }
  }, STOP_RETRY_DELAY_MS)
  return true
}

async function handleClearChat(): Promise<boolean> {
  clearQueuedMessages()
  compaction.cancel()
  const targetStore = activeTab.value?.store
  unpublishChat()
  resetStopState()
  try {
    await resetChat()
    if (targetStore) clearToolLogEntries(targetStore)
    return true
  } catch {
    return false
  } finally {
    await refreshChat()
  }
}

async function handleHistoryAction(action: () => Promise<unknown>): Promise<void> {
  if (isACPProvider.value || submissionPending.value) return
  queueHeld = true
  compaction.cancel()
  const left = history.current.value?.id
  unpublishChat()
  resetStopState()
  try {
    await action()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'Failed to update conversation history')
  } finally {
    if (history.current.value?.id !== left) clearQueuedMessages()
    queueHeld = false
    await refreshChat(false, false)
  }
}

async function handleRestoreACPSession(sessionId: string): Promise<void> {
  try {
    await restoreACPSession(sessionId)
    await refreshChat(true)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    toast.error(`Failed to restore the ACP session: ${message}`)
  }
}

async function handleToolApproval(
  messageId: string,
  id: string,
  approved: boolean
): Promise<boolean> {
  const context = publishedChatContext
  const current = chat.value
  if (
    !current ||
    !isCurrentToolApprovalContext(
      context,
      current,
      refreshGeneration,
      sessionRevision.value,
      activeTab.value?.id ?? null,
      providerID.value
    ) ||
    pendingApprovalIds.value.includes(id) ||
    !hasPendingToolApproval(current.messages, messageId, id)
  ) {
    return false
  }
  pendingApprovalIds.value = [...pendingApprovalIds.value, id]
  try {
    const accepted = await respondToToolApproval(current, messageId, id, approved)
    if (!accepted) {
      unpublishChat()
      void refreshChat()
    }
    return accepted
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return false
  } finally {
    pendingApprovalIds.value = pendingApprovalIds.value.filter((candidate) => candidate !== id)
  }
}

async function handleRetry(): Promise<boolean> {
  const current = chat.value
  const tab = activeTab.value
  if (!current || !tab || current.status !== 'error' || submissionPending.value) return false
  const expectedContext = currentContextId()
  const requestedPending = useChatSubmissionPending(tab.store)
  if (requestedPending.value) return false
  requestedPending.value = true
  try {
    current.clearError()
    await current.regenerate()
    return expectedContext === currentContextId()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return false
  } finally {
    requestedPending.value = false
  }
}

function boundedLabel(value: string, fallback: string): string {
  const normalized = value
    .split('')
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint <= 0x1f || codePoint === 0x7f ? ' ' : character
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
  return (normalized || fallback).slice(0, AI_POPOUT_LIMITS.labelChars)
}

function projectionToolState(value: ToolPresentationState): AIPopoutToolState {
  if (value === 'pending') return 'running'
  return value
}

function toolSummary(state: AIPopoutToolState): string {
  switch (state) {
    case 'running':
      return 'Tool is running.'
    case 'approval':
      return 'Approval is required in the editor.'
    case 'done':
      return 'Tool finished.'
    case 'denied':
      return 'Tool request was denied.'
    case 'cancelled':
      return 'Tool request was cancelled.'
    case 'error':
      return 'Tool request failed.'
    default:
      return 'Tool status is unavailable.'
  }
}

function projectedPart(
  part: UIMessage['parts'][number],
  messageIndex: number,
  partIndex: number
): AIPopoutMessagePart | null {
  if (isTextUIPart(part)) {
    return { type: 'text', text: part.text.slice(0, AI_POPOUT_LIMITS.textChars) }
  }
  if (!isToolUIPart(part)) return null
  const state = projectionToolState(toolState(part))
  const rawName = getToolName(part)
    .replace(/^mcp__[^_]+__/, '')
    .replace(/^mcp\.[^.]+\./, '')
    .replace(/_/g, ' ')
  return {
    type: 'tool',
    name: boundedLabel(rawName, `Tool ${messageIndex + 1}.${partIndex + 1}`),
    state,
    summary: toolSummary(state),
    approvalToken: null
  }
}

function projectedMessages(): AIPopoutMessage[] {
  const visible = messages.value.slice(-AI_POPOUT_LIMITS.messages)
  const projected: AIPopoutMessage[] = []
  const permission = permissionQueue.value.at(0) ?? null
  let remainingParts = AI_POPOUT_LIMITS.totalParts - (permission ? 1 : 0)
  const indexed = visible.map((message, index) => ({ message, index })).reverse()
  for (const { message, index: messageIndex } of indexed) {
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const parts = message.parts
      .slice(0, AI_POPOUT_LIMITS.partsPerMessage)
      .map((part, partIndex) => projectedPart(part, messageIndex, partIndex))
      .filter((part): part is AIPopoutMessagePart => part !== null)
      .slice(0, remainingParts)
    remainingParts -= parts.length
    projected.unshift({ id: `message-${messageIndex + 1}`, role: message.role, parts })
    if (remainingParts === 0) break
  }

  if (permission) {
    projected.push({
      id: 'permission-request',
      role: 'assistant',
      parts: [
        {
          type: 'tool',
          name: 'ACP permission',
          state: 'approval',
          summary: 'Approval is required in the editor.',
          approvalToken: null
        }
      ]
    })
  }
  return projected.slice(-AI_POPOUT_LIMITS.messages)
}

function projectionBytes(value: AIPopoutProjection): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

function fitProjection(value: AIPopoutProjection): AIPopoutProjection {
  const messages = value.messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) => ({ ...part }))
  }))
  let candidate: AIPopoutProjection = { ...value, messages }
  while (projectionBytes(candidate) > AI_POPOUT_LIMITS.projectionBytes && messages.length > 0) {
    if (messages.length > 1) {
      messages.shift()
      continue
    }
    const only = messages[0]
    const longest = only.parts
      .map((part, index) => ({ index, length: part.type === 'text' ? part.text.length : 0 }))
      .sort((left, right) => right.length - left.length)
      .at(0)
    if (longest && longest.length > 128) {
      const part = only.parts[longest.index]
      if (part.type === 'text') {
        only.parts[longest.index] = {
          type: 'text',
          text: part.text.slice(0, Math.floor(part.text.length / 2))
        }
      }
      continue
    }
    if (only.parts.length > 0) {
      only.parts.shift()
      continue
    }
    messages.shift()
  }
  candidate = { ...candidate, messages }
  return parseAIPopoutProjection(candidate)
}

function projectionStatus(hasActiveTab: boolean): AIPopoutProjection['status'] {
  if (!hasActiveTab) return 'unavailable'
  if (initializationFailed.value) return 'error'
  return status.value
}

function projectionError(): string | null {
  return initializationFailed.value || chat.value?.error
    ? 'The AI request failed. Return to the editor for details.'
    : null
}

function projectionCapabilities(hasActiveTab: boolean, busy: boolean) {
  return {
    canSubmit:
      hasActiveTab &&
      isConfigured.value &&
      !historyReadOnly.value &&
      !busy &&
      !attachmentBusy.value,
    canStop: hasActiveTab && (busy || stopRetryAvailable.value),
    canContinue: hasActiveTab && showContinue.value,
    canRetry: hasActiveTab && chat.value?.status === 'error' && !submissionPending.value,
    canClear: hasActiveTab && messages.value.length > 0 && !busy
  }
}

function getProjection(): AIPopoutProjection {
  const activeContextId = currentContextId()
  const busy =
    submissionPending.value ||
    history.busy.value ||
    status.value === 'submitted' ||
    status.value === 'streaming'
  const hasActiveTab = Boolean(activeTab.value)
  const value: AIPopoutProjection = {
    protocolVersion: AI_POPOUT_PROTOCOL_VERSION,
    contextId: activeContextId,
    documentName: boundedLabel(activeDocumentName.value ?? 'Untitled', 'Untitled'),
    providerLabel: boundedLabel(providerDef.value.name || providerID.value, 'AI'),
    configured: isConfigured.value,
    status: projectionStatus(hasActiveTab),
    error: projectionError(),
    draft: draft.value.slice(0, AI_POPOUT_LIMITS.draftChars),
    ...projectionCapabilities(hasActiveTab, busy),
    messages: projectedMessages()
  }
  return fitProjection(value)
}

async function handleIntent(intent: AIPopoutIntent): Promise<void> {
  if (intent.contextId !== currentContextId()) {
    throw new AIPopoutHostIntentError(
      'stale-context',
      'The active document or AI configuration changed.'
    )
  }

  let accepted = false
  switch (intent.type) {
    case 'submit':
      if (!getProjection().canSubmit) break
      accepted = await handleSubmit(intent.text)
      break
    case 'stop':
      if (!getProjection().canStop) break
      accepted = await handleStop()
      break
    case 'continue':
      if (!showContinue.value) break
      accepted = await handleSubmit(CONTINUE_PROMPT)
      break
    case 'clear':
      if (!getProjection().canClear) break
      accepted = await handleClearChat()
      break
    case 'retry':
      accepted = await handleRetry()
      break
    case 'openSettings':
      openSettingsDialog('ai')
      accepted = true
      break
    case 'toolApproval':
      throw new AIPopoutHostIntentError(
        'unsupported',
        'Tool approvals must be reviewed in the editor.'
      )
  }
  if (!accepted) {
    throw new AIPopoutHostIntentError(
      'unsupported',
      'This AI action is no longer available in the active context.'
    )
  }
}

const popoutHost: AIPopoutHost = {
  getProjection,
  handleIntent,
  subscribe(listener) {
    projectionListeners.add(listener)
    return () => projectionListeners.delete(listener)
  }
}

registerAIPopoutHost(popoutHost)

function regenerationIsBlocked(): boolean {
  return (
    submissionPending.value ||
    attachmentBusy.value ||
    history.busy.value ||
    historyReadOnly.value ||
    !['ready', 'error'].includes(status.value)
  )
}

async function handleRegenerate(expectedMessageId?: string): Promise<void> {
  if (regenerationIsBlocked()) return
  const requestedTab = activeTab.value
  if (!requestedTab) return
  const requestedPending = useChatSubmissionPending(requestedTab.store)
  if (requestedPending.value) return
  const requestedOwner = captureChatRequestOwner(requestedTab)
  const requestedConversation = history.current.value?.id
  const requestedMessage = expectedMessageId ?? messages.value.at(-1)?.id
  if (!requestedMessage || messages.value.at(-1)?.id !== requestedMessage) return
  requestedPending.value = true
  try {
    // The existing owner lock covers lazy reconnection and the request, including a second click.
    await refreshChat(true, false)
    const current = chat.value
    if (
      !current ||
      !chatRequestOwnerIsCurrent(requestedOwner) ||
      history.current.value?.id !== requestedConversation ||
      !['ready', 'error'].includes(current.status)
    )
      return
    const last = current.messages.at(-1)
    if (!last || last.id !== requestedMessage) return
    clearChatFailure()
    if (last.role === 'assistant') revertTurn(last.id)
    await undoRecords.withTurn(current, () =>
      current.regenerate({ messageId: last.id }).catch(() => undefined)
    )
    await history.flush().catch(() => undefined)
  } finally {
    requestedPending.value = false
    scheduleProjectionNotification()
  }
}

async function handleRevert(messageId: string): Promise<void> {
  if (!chat.value || submissionPending.value || !['ready', 'error'].includes(chat.value.status))
    return
  if (revertTurn(messageId)) await history.flush().catch(() => undefined)
}
async function handleRestore(messageId: string): Promise<void> {
  if (!chat.value || submissionPending.value || !['ready', 'error'].includes(chat.value.status))
    return
  if (restoreTurn(messageId)) await history.flush().catch(() => undefined)
}
async function handleEdit(messageId: string, text: string): Promise<void> {
  const current = chat.value
  if (
    !current ||
    submissionPending.value ||
    !['ready', 'error'].includes(current.status) ||
    !text.trim()
  )
    return
  const index = current.messages.findIndex((message) => message.id === messageId)
  const later = current.messages.slice(index + 1)
  if (index === -1 || later.some((message) => message.role === 'user')) return
  for (const message of later) if (message.role === 'assistant') revertTurn(message.id)
  const note = undoRecords.note(commandsAsText(text.trim()), current.messages.slice(0, index))
  const skill = await invokedSkill(text.trim())
  setVisibleMessageText(messageId, text.trim())
  await undoRecords.withTurn(current, () =>
    current
      .sendMessage({ messageId, text: appendSkillContext(note.text, skill) })
      .catch(() => undefined)
  )
  undoRecords.reported(current, note.reports, messageId)
  await history.flush().catch(() => undefined)
}

export const chatPanelController = {
  compaction,
  queuedMessages,
  removeQueuedMessage,
  handleRegenerate,
  handleRevert,
  handleRestore,
  handleEdit,
  history,
  handleHistoryAction,
  historyReadOnly,
  isConfigured,
  messages,
  actionableApprovalMessageId,
  pendingApprovalIds,
  status,
  isACPProvider,
  activeDocumentName,
  acpSessionInteractionBusy,
  acpSessionStatus,
  acpSessionHistory,
  acpSessionRestoreNotice,
  refreshACPSessionHistory,
  canAttachSelection,
  acceptedImageTypes,
  attachmentTargetLabel,
  isThinking,
  showContinue,
  submissionPending,
  attachments,
  attachmentBusy,
  stopRequested,
  stopRetryAvailable,
  handleSubmit,
  addVisualAttachments,
  handleAttachSelection,
  handleRemoveAttachment,
  handleStop,
  handleClearChat,
  handleRestoreACPSession,
  handleToolApproval
}
