/* oxlint-disable eslint/max-lines -- ACP process, session, prompt drain, and permission cancellation share one protocol lifecycle boundary. */
import {
  client,
  methods,
  ndJsonStream as ndJSONStream,
  PROTOCOL_VERSION,
  type ClientConnection,
  type ContentBlock,
  type InitializeResponse,
  type NewSessionResponse,
  type McpServer as MCPServer,
  type SessionNotification,
  type SessionUpdate,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type Usage,
  type SetSessionConfigOptionRequest
} from '@agentclientprotocol/sdk/unstable'
import {
  isFileUIPart,
  type ChatTransport,
  type FileUIPart,
  type UIMessage,
  type UIMessageChunk
} from 'ai'
import { compact } from 'es-toolkit/array'
import * as v from 'valibot'

import { decodeBase64, encodeBase64 } from '@open-pencil/core/bytes'
import type { ACPAgentDef } from '@open-pencil/core/constants'

import { AUTH_STATUS_UPDATE_METHOD, parseAuthStatusUpdate } from '@/app/ai/agents/acp/auth/status'
import { setAgentCommands } from '@/app/ai/agents/acp/commands'
import {
  beginACPDiagnostics,
  formatACPRuntimeContext,
  getACPDiagnostics,
  legacyACPModelId,
  recordACPConfigOptions,
  recordACPNewSession,
  recordACPPrompt,
  recordACPSessionUpdate,
  resetACPDiagnostics
} from '@/app/ai/agents/acp/diagnostics'
import EDITOR_CONTEXT from '@/app/ai/agents/acp/editor-context.md?raw'
import { createACPUpdateMapper } from '@/app/ai/agents/acp/map-update'
import {
  AGENT_CHOICE_CATEGORIES,
  choicesMoved,
  sessionChoice,
  sessionChoices,
  shownChoices,
  type AgentChoices,
  type AgentModelChoices
} from '@/app/ai/agents/acp/options'
import { createPendingACPUsage } from '@/app/ai/agents/acp/pending-usage'
import {
  cancelPermissionsForSession,
  permissionNotifier,
  requestPermissionFromUser
} from '@/app/ai/agents/acp/permission'
import { type ACPProcess, spawnACPProcess } from '@/app/ai/agents/acp/process'
import {
  AgentSessionResumeError,
  AgentSessionRetryError,
  isAuthRequiredError,
  isMissingSession
} from '@/app/ai/agents/acp/session'
import { noteSubagents } from '@/app/ai/agents/acp/subagents'
import {
  createOwnToolApproval,
  linkOwnTools,
  AGENT_SESSION_META,
  type OwnToolsLink
} from '@/app/ai/agents/acp/tools'
import { createSubagentTranscripts } from '@/app/ai/agents/acp/transcripts'
import { resolveSpawnTarget } from '@/app/ai/agents/setup/discovery'
import { AgentNotInstalledError } from '@/app/ai/agents/setup/readiness'
import {
  DEFAULT_VISUAL_ATTACHMENT_LIMITS,
  MAX_VISUAL_ATTACHMENTS,
  MAX_VISUAL_ATTACHMENT_TOTAL_BYTES,
  formatVisualReferenceSourceContext,
  sniffVisualAttachmentMediaType,
  SUPPORTED_VISUAL_ATTACHMENT_TYPES,
  type VisualAttachmentMediaType
} from '@/app/ai/chat/attachments'
import { INTERRUPTED_TOOL_ERROR } from '@/app/ai/chat/interruption'
import { notifyPermissionWaiting } from '@/app/ai/chat/notifications'
import { designSystemPromptFor } from '@/app/ai/chat/prompt-policy'
import { startAgentRun, endRun, forgetAgentChat } from '@/app/ai/reply/run'
import { subagentAgent } from '@/app/automation/agents'
import { getMCPClientToken } from '@/app/automation/mcp/client-token'
import { describeDiagnosticError, recordACPTransportFailure } from '@/app/diagnostics'
import type { EditorStore } from '@/app/editor/active-store'
import { buildACPMCPServers, builtInMCPServer } from '@/app/integrations/mcp'
import { BUILT_IN_EDITOR_MCP_SERVER_NAME } from '@/app/integrations/mcp/names'

function stopOwnTools(tools: OwnToolsLink | undefined) {
  tools?.stop()
  if (tools) forgetAgentChat(tools.chat)
}

type TauriChild = ACPProcess['child']

/** What starting an agent reaches outside the transport, which tests replace. */
export interface ACPStartup {
  resolveTarget: typeof resolveSpawnTarget
  spawn: typeof spawnACPProcess
  authToken: typeof getMCPClientToken
  linkTools: typeof linkOwnTools
}

const DEFAULT_STARTUP: ACPStartup = {
  resolveTarget: resolveSpawnTarget,
  spawn: spawnACPProcess,
  authToken: getMCPClientToken,
  linkTools: linkOwnTools
}

/**
 * Updates that belong to a turn the agent took, after which it can continue the session even if
 * the turn is cut off. Claude Code and Codex cannot resume a session that never took a prompt, and
 * both send command, usage, and session info updates before they take one.
 */
function acpUserPrompt(messages: readonly UIMessage[]) {
  const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')
  const fileAttachments = lastUserMessage?.parts.filter(isFileUIPart) ?? []
  const imageContent = toACPImageContents(fileAttachments)
  const text =
    lastUserMessage?.parts
      .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
      .map((p) => p.text)
      .join('\n') ?? ''
  const visualReferenceSourceContext = lastUserMessage
    ? formatVisualReferenceSourceContext(lastUserMessage)
    : null

  return { imageContent, text, visualReferenceSourceContext }
}

function capabilitiesFromInitialize(initializeResult: InitializeResponse): ACPSessionCapabilities {
  return {
    list: initializeResult.agentCapabilities?.sessionCapabilities?.list != null,
    resume: initializeResult.agentCapabilities?.sessionCapabilities?.resume != null,
    load: initializeResult.agentCapabilities?.loadSession === true
  }
}

const TURN_UPDATES: ReadonlySet<SessionUpdate['sessionUpdate']> = new Set([
  'user_message_chunk',
  'agent_message_chunk',
  'agent_thought_chunk',
  'tool_call',
  'tool_call_update',
  'plan'
])

/** How long each startup request may take; resuming starts the agent's CLI, which is slowest. */
const AGENT_START_TIMEOUT_MS = 60_000

interface ACPSession {
  tools?: OwnToolsLink
  model: string | null
  connection: ClientConnection
  sessionId: string
  openEvent: ACPSessionOpenedEvent
  capabilities: ACPSessionCapabilities
  child: TauriChild
  updates: ReturnType<typeof createSessionUpdateBuffer>
  lifecycle: ACPRequestLifecycle
  configOptions: SessionConfigOption[]
  supportsImagePrompts: boolean
  diagnosticsEnabled: boolean
  diagnosticsGeneration: number
  dead: boolean
}

interface ACPRequestLifecycle {
  timeoutMs?: number
  closedError: Error | null
  rejectors: Set<(error: Error) => void>
}

interface ACPConfigUpdateState {
  latest: { sessionId: string; configOptions: SessionConfigOption[] } | null
}

interface ACPSpawnState {
  tools?: OwnToolsLink
  ownToolApproval: ReturnType<typeof createOwnToolApproval>
  pendingUsage: ReturnType<typeof createPendingACPUsage>
  diagnosticsGeneration: number
  diagnosticsEnabled: boolean
  createdSession: ACPSession | null
  configUpdateState: ACPConfigUpdateState
}

type ACPNewSessionResult = NewSessionResponse

interface ACPSessionSetup {
  result: ACPNewSessionResult
  openEvent: ACPSessionOpenedEvent
}

export interface ACPSessionOpenedEvent {
  sessionId: string
  method: 'new' | 'resume'
  restoreError?: string
}

export interface ACPSessionCapabilities {
  list: boolean
  resume: boolean
  load: boolean
}

export interface ACPSessionSetupEvent extends ACPSessionOpenedEvent {
  capabilities: ACPSessionCapabilities
}

export interface ACPSessionListItem {
  sessionId: string
  cwd: string
  title: string | null
  updatedAt: string | null
}

interface ACPUntrustedSessionListItem {
  sessionId?: unknown
  cwd?: unknown
  title?: unknown
  updatedAt?: unknown
}

export interface ACPChatTransportOptions {
  store?: EditorStore
  onUsage?: (usage: AgentTurnUsage) => void
  onAgentError?: (error: unknown) => void
  agentDef: ACPAgentDef
  cwd?: string
  mcpServers?: MCPServer[]
  startup?: Partial<ACPStartup>
  startTimeoutMs?: number
  resume?: string | null
  onSession?: (id: string | null) => void
  initialSessionId?: string
  resumeFallback?: 'new' | 'error'
  onSessionSetup?: (event: ACPSessionSetupEvent) => void
  onSessionOpened?: (event: ACPSessionOpenedEvent) => void
  onConfigOptionsChange?: (options: readonly SessionConfigOption[]) => void
  cancelDrainTimeoutMs?: number
  model?: string
  choices?: () => AgentChoices
  onChoices?: (options: AgentModelChoices | null) => void
  onAgentChoices?: (choices: AgentChoices) => void
}

interface ACPActivePrompt {
  session: ACPSession
  done: Promise<void>
  resolveDone: () => void
  cancelRequested: boolean
  cancelTimer?: ReturnType<typeof setTimeout>
}

const TRANSPORT_DESTROYED_MESSAGE = 'ACP transport was destroyed.'
const AGENT_EXITED_MESSAGE = 'Agent process exited unexpectedly.'
const ACP_CANCEL_DRAIN_TIMEOUT_MS = 3_000
const ACP_MAX_IMAGE_BYTES = DEFAULT_VISUAL_ATTACHMENT_LIMITS.maxOutputBytes
const ACP_SESSION_LIST_MAX_PAGES = 5
const ACP_SESSION_LIST_MAX_ITEMS = 100
const ACP_SESSION_ID_MAX_LENGTH = 8_192
const ACP_SESSION_CWD_MAX_LENGTH = 32_768
const ACP_SESSION_TITLE_MAX_LENGTH = 512
const ACP_SESSION_TIMESTAMP_MAX_LENGTH = 128
const ACP_SESSION_CURSOR_MAX_LENGTH = 8_192
const STRICT_BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const WINDOWS_ABSOLUTE_PATH_PATTERN = /^(?:[A-Za-z]:[\\/]|\\\\)/

function abortError(): Error {
  const error = new Error('ACP request cancelled')
  error.name = 'AbortError'
  return error
}

function attachmentLabel(part: FileUIPart, index: number): string {
  return part.filename ? ` ${JSON.stringify(part.filename.slice(0, 100))}` : ` #${index + 1}`
}

function supportedImageMediaType(mediaType: string): VisualAttachmentMediaType | undefined {
  return SUPPORTED_VISUAL_ATTACHMENT_TYPES.find((candidate) => candidate === mediaType)
}

function requireSupportedImageMediaType(
  part: FileUIPart,
  index: number
): VisualAttachmentMediaType {
  const mediaType = supportedImageMediaType(part.mediaType)
  if (mediaType) return mediaType
  throw new Error(
    `File attachment${attachmentLabel(part, index)} cannot be sent over ACP. Only PNG, JPEG, and WebP image attachments are supported. Remove it or attach a supported image.`
  )
}

function toACPImageContent(
  part: FileUIPart,
  index: number
): { content: ContentBlock; byteLength: number } {
  const label = attachmentLabel(part, index)
  const mediaType = requireSupportedImageMediaType(part, index)

  const separator = part.url.indexOf(',')
  const header = separator !== -1 ? part.url.slice(0, separator) : ''
  const match = /^data:([^;,]+);base64$/.exec(header)
  if (!match) {
    throw new Error(
      `Image attachment${label} must use an embedded base64 data URL. Reattach it from your device and try again.`
    )
  }
  if (match[1] !== mediaType) {
    throw new Error(
      `Image attachment${label} declares ${JSON.stringify(mediaType)}, but its data URL contains ${JSON.stringify(match[1])}. Reattach the image and try again.`
    )
  }

  const data = part.url.slice(separator + 1)
  if (!data) throw new Error(`Image attachment${label} is empty. Reattach it and try again.`)
  const maxEncodedLength = Math.ceil(ACP_MAX_IMAGE_BYTES / 3) * 4
  if (data.length > maxEncodedLength) {
    throw new Error(
      `Image attachment${label} exceeds the 2 MiB ACP image limit. Resize or compress it and try again.`
    )
  }
  if (!STRICT_BASE64_PATTERN.test(data)) {
    throw new Error(
      `Image attachment${label} contains invalid base64 data. Reattach it and try again.`
    )
  }

  let bytes: Uint8Array
  try {
    bytes = decodeBase64(data)
  } catch {
    throw new Error(
      `Image attachment${label} contains invalid base64 data. Reattach it and try again.`
    )
  }
  if (encodeBase64(bytes) !== data) {
    throw new Error(
      `Image attachment${label} contains non-canonical base64 data. Reattach it and try again.`
    )
  }
  if (bytes.byteLength === 0) {
    throw new Error(`Image attachment${label} is empty. Reattach it and try again.`)
  }
  if (bytes.byteLength > ACP_MAX_IMAGE_BYTES) {
    throw new Error(
      `Image attachment${label} exceeds the 2 MiB ACP image limit. Resize or compress it and try again.`
    )
  }
  if (sniffVisualAttachmentMediaType(bytes) !== mediaType) {
    throw new Error(
      `Image attachment${label} contents do not match its declared media type. Reattach it and try again.`
    )
  }

  return {
    content: {
      type: 'image',
      data,
      mimeType: mediaType
    },
    byteLength: bytes.byteLength
  }
}

function toACPImageContents(parts: FileUIPart[]): ContentBlock[] {
  parts.forEach(requireSupportedImageMediaType)
  if (parts.length > MAX_VISUAL_ATTACHMENTS) {
    throw new Error(
      `ACP prompts support up to ${MAX_VISUAL_ATTACHMENTS} image attachments. Remove some images and try again.`
    )
  }

  let totalBytes = 0
  return parts.map((part, index) => {
    const image = toACPImageContent(part, index)
    totalBytes += image.byteLength
    if (totalBytes > MAX_VISUAL_ATTACHMENT_TOTAL_BYTES) {
      throw new Error(
        'The combined ACP image attachments exceed the 6 MiB limit. Remove or compress some images and try again.'
      )
    }
    return image.content
  })
}

function waitWithAbort(promise: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => {
      cleanup()
      reject(abortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    void promise.then(
      () => {
        cleanup()
        resolve()
        return undefined
      },
      (error: unknown) => {
        cleanup()
        reject(error instanceof Error ? error : new Error('ACP prompt failed', { cause: error }))
        return undefined
      }
    )
  })
}

function isAbsoluteACPWorkingDirectory(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= ACP_SESSION_CWD_MAX_LENGTH &&
    !value.includes('\0') &&
    (value.startsWith('/') || WINDOWS_ABSOLUTE_PATH_PATTERN.test(value))
  )
}

function normalizeSessionListTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().replace(/\s+/g, ' ')
  return normalized ? normalized.slice(0, ACP_SESSION_TITLE_MAX_LENGTH) : null
}

function normalizeSessionListTimestamp(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > ACP_SESSION_TIMESTAMP_MAX_LENGTH
  ) {
    return null
  }
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null
}

function hasASCIIControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    if (codePoint <= 0x1f || codePoint === 0x7f) return true
  }
  return false
}

function normalizeSessionListItem(value: unknown, expectedCwd: string): ACPSessionListItem | null {
  if (!isUntrustedSessionListItem(value)) return null
  const candidate = value
  if (
    typeof candidate.sessionId !== 'string' ||
    !candidate.sessionId.trim() ||
    candidate.sessionId.trim() !== candidate.sessionId ||
    hasASCIIControlCharacter(candidate.sessionId) ||
    candidate.sessionId.length > ACP_SESSION_ID_MAX_LENGTH ||
    candidate.cwd !== expectedCwd ||
    !isAbsoluteACPWorkingDirectory(expectedCwd)
  ) {
    return null
  }
  return {
    sessionId: candidate.sessionId,
    cwd: expectedCwd,
    title: normalizeSessionListTitle(candidate.title),
    updatedAt: normalizeSessionListTimestamp(candidate.updatedAt)
  }
}

function isUntrustedSessionListItem(value: unknown): value is ACPUntrustedSessionListItem {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function collectSessionListItems(
  rawSessions: unknown,
  expectedCwd: string,
  seenSessionIds: Set<string>,
  sessions: ACPSessionListItem[]
): void {
  if (!Array.isArray(rawSessions)) {
    throw new TypeError('ACP agent returned an invalid session/list response.')
  }
  for (const candidate of rawSessions) {
    if (sessions.length >= ACP_SESSION_LIST_MAX_ITEMS) break
    const normalized = normalizeSessionListItem(candidate, expectedCwd)
    if (!normalized || seenSessionIds.has(normalized.sessionId)) continue
    seenSessionIds.add(normalized.sessionId)
    sessions.push(normalized)
  }
}

function normalizeSessionListCursor(value: unknown, seenCursors: Set<string>): string | null {
  if (value == null) return null
  if (typeof value !== 'string' || !value || value.length > ACP_SESSION_CURSOR_MAX_LENGTH) {
    throw new TypeError('ACP agent returned an invalid session/list cursor.')
  }
  if (seenCursors.has(value)) {
    throw new Error('ACP agent returned a repeated session/list cursor.')
  }
  seenCursors.add(value)
  return value
}

function requestACPSessionListPage(
  connection: ClientConnection,
  lifecycle: ACPRequestLifecycle,
  cwd: string,
  cursor?: string
) {
  return requestWithLifecycle(lifecycle, () =>
    connection.agent.request(methods.agent.session.list, { cwd, ...(cursor ? { cursor } : {}) })
  )
}

function sortSessionListItems(sessions: ACPSessionListItem[]): void {
  sessions.sort((left, right) => {
    if (left.updatedAt === right.updatedAt) return 0
    if (left.updatedAt === null) return 1
    if (right.updatedAt === null) return -1
    return right.updatedAt.localeCompare(left.updatedAt)
  })
}

export function createSessionUpdateBuffer() {
  const pending: SessionNotification[] = []
  let handler: ((params: SessionNotification) => void) | null = null
  let bufferingSetupUpdates = true

  return {
    push(params: SessionNotification): void {
      if (handler) handler(params)
      else if (bufferingSetupUpdates) pending.push(params)
    },
    setHandler(next: ((params: SessionNotification) => void) | null): void {
      handler = next
      if (next) bufferingSetupUpdates = false
    },
    flush(): void {
      const currentHandler = handler
      if (!currentHandler) return
      for (const notification of pending.splice(0)) currentHandler(notification)
    },
    discardPending(): void {
      pending.length = 0
    },
    clear(): void {
      pending.length = 0
      bufferingSetupUpdates = false
    }
  }
}

export function buildOpenPencilMCPServerConfig(authToken: string | null): MCPServer {
  return builtInMCPServer({ authorizationToken: authToken })
}

export function buildACPMCPServerConfigs(
  authToken: string | null,
  remoteServers: readonly MCPServer[] = []
): MCPServer[] {
  return [buildOpenPencilMCPServerConfig(authToken), ...remoteServers]
}

function isMissingCommandError(message: string): boolean {
  const normalized = message.toLowerCase()
  return normalized.includes('enoent') || normalized.includes('program not found')
}

function missingCommandMessage(agentDef?: ACPAgentDef): string {
  if (!agentDef) return 'ACP agent CLI is not installed.'
  if (!agentDef.installCommand) {
    return `"${agentDef.command}" is not installed. Install it and restart OpenPencil.`
  }
  return `"${agentDef.command}" is not installed. Install it with: ${agentDef.installCommand}`
}

export function formatConnectionError(e: unknown, agentDef?: ACPAgentDef): string {
  let msg: string
  if (e instanceof Error) msg = e.message
  else if (e && typeof e === 'object' && 'message' in e && typeof e.message === 'string') {
    msg = e.message
  } else msg = String(e)
  if (
    msg.includes('ECONNREFUSED') ||
    msg.includes('fetch failed') ||
    msg.includes('Failed to fetch')
  ) {
    return 'MCP server is not running. Make sure the editor is open.'
  }
  if (msg.includes('timeout') || msg.includes('Timeout') || msg.includes('ETIMEDOUT')) {
    return 'MCP server did not respond in time.'
  }
  if (isMissingCommandError(msg)) {
    return missingCommandMessage(agentDef)
  }
  return msg
}

export function buildCrashChunks(
  destroying: boolean,
  textId: string,
  textStarted: boolean
): { chunks: UIMessageChunk[]; shouldNullSession: boolean } {
  if (destroying) return { chunks: [], shouldNullSession: false }
  const chunks: UIMessageChunk[] = []
  if (textStarted) chunks.push({ type: 'text-end', id: textId })
  chunks.push({ type: 'error', errorText: 'Agent process exited unexpectedly.' })
  chunks.push({ type: 'finish-step' })
  chunks.push({ type: 'finish', finishReason: 'error' })
  return { chunks, shouldNullSession: true }
}

export async function requestACPConfigOption(
  connection: Pick<ClientConnection, 'agent'>,
  params: SetSessionConfigOptionRequest
): Promise<SessionConfigOption[]> {
  const result = await connection.agent.request(methods.agent.session.setConfigOption, params)
  return result.configOptions
}
function createRequestLifecycle(): ACPRequestLifecycle {
  return { closedError: null, rejectors: new Set() }
}
function lifecycleFailure(lifecycle: ACPRequestLifecycle): Error | null {
  return lifecycle.closedError
}

function closeRequestLifecycle(lifecycle: ACPRequestLifecycle, error: Error): void {
  if (lifecycle.closedError) return
  lifecycle.closedError = error
  for (const reject of lifecycle.rejectors) reject(error)
  lifecycle.rejectors.clear()
}
function requestError(error: unknown): Error {
  return error instanceof Error ? error : new Error(formatConnectionError(error))
}
function requestWithLifecycle<T>(
  lifecycle: ACPRequestLifecycle,
  request: () => Promise<T>
): Promise<T> {
  if (lifecycle.closedError) return Promise.reject(lifecycle.closedError)
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timer =
      lifecycle.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            closeRequestLifecycle(lifecycle, new Error('The agent did not answer while starting.'))
          }, lifecycle.timeoutMs)
    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      lifecycle.rejectors.delete(rejectForLifecycle)
      action()
    }
    const rejectForLifecycle = (error: Error) => finish(() => reject(error))

    lifecycle.rejectors.add(rejectForLifecycle)
    try {
      void request().then(
        (value) => finish(() => resolve(value)),
        (error: unknown) => finish(() => reject(requestError(error)))
      )
    } catch (error) {
      finish(() => reject(requestError(error)))
    }
  })
}

export class ACPChatTransport implements ChatTransport<UIMessage> {
  private store?: EditorStore
  private onUsage?: (usage: AgentTurnUsage) => void
  private onAgentError?: (error: unknown) => void
  private session: ACPSession | null = null
  private sessionPromise: Promise<ACPSession> | null = null
  private pendingChild: TauriChild | null = null
  private agentDef: ACPAgentDef
  private cwd: string
  private mcpServers: MCPServer[]
  private resumeSessionId: string | null
  private resumeFallback: 'new' | 'error'
  private onSessionSetup: (event: ACPSessionSetupEvent) => void
  private onSessionOpened: (event: ACPSessionOpenedEvent) => void
  private onConfigOptionsChange: (options: readonly SessionConfigOption[]) => void
  private sentContext = false
  private runtimeContextDirty = true
  private destroying = false
  private requestLifecycle: ACPRequestLifecycle | null = null
  private activePrompt: ACPActivePrompt | null = null
  private cancellingSessionIds = new Set<string>()
  private cancelDrainTimeoutMs: number
  private setupSessions = new WeakSet<ACPSession>()
  private openedSessionIds = new Set<string>()

  private readonly systemPrompt: string
  private readonly model: string
  private readonly choices: () => AgentChoices
  private readonly onChoices?: (options: AgentModelChoices | null) => void
  private readonly onAgentChoices?: (choices: AgentChoices) => void
  private readonly startup: ACPStartup
  private readonly startTimeoutMs: number
  private readonly reportedSessionIds = new Set<string>()
  private readonly onSession?: (id: string | null) => void
  constructor(options: ACPChatTransportOptions) {
    this.startup = options.startup ? { ...DEFAULT_STARTUP, ...options.startup } : DEFAULT_STARTUP
    this.startTimeoutMs = options.startTimeoutMs ?? AGENT_START_TIMEOUT_MS
    this.onSession = options.onSession
    this.systemPrompt = designSystemPromptFor('delegated')
    this.model = options.model ?? ''
    this.choices = options.choices ?? (() => ({}))
    this.onChoices = options.onChoices
    this.onAgentChoices = options.onAgentChoices
    const existingSession = options.resume ?? options.initialSessionId
    if (existingSession) this.reportedSessionIds.add(existingSession)
    this.store = options.store
    this.onUsage = options.onUsage
    this.onAgentError = options.onAgentError
    this.agentDef = options.agentDef
    this.cwd = options.cwd ?? '.'
    this.mcpServers = [...(options.mcpServers ?? [])]
    this.resumeSessionId = options.resume ?? options.initialSessionId ?? null
    this.resumeFallback = options.resumeFallback ?? (options.resume ? 'error' : 'new')
    this.onSessionSetup = options.onSessionSetup ?? (() => undefined)
    this.onSessionOpened = options.onSessionOpened ?? (() => undefined)
    this.onConfigOptionsChange = options.onConfigOptionsChange ?? (() => undefined)
    this.cancelDrainTimeoutMs = options.cancelDrainTimeoutMs ?? ACP_CANCEL_DRAIN_TIMEOUT_MS
  }

  async sendMessages({
    messages,
    abortSignal
  }: Parameters<ChatTransport<UIMessage>['sendMessages']>[0]): Promise<
    ReadableStream<UIMessageChunk>
  > {
    if (abortSignal?.aborted) throw abortError()
    const { imageContent, text, visualReferenceSourceContext } = acpUserPrompt(messages)

    let activeSession: ACPSession
    let activePrompt: ACPActivePrompt
    for (;;) {
      if (this.activePrompt) await waitWithAbort(this.activePrompt.done, abortSignal)
      if (abortSignal?.aborted) throw abortError()
      const cancelStartup = () => {
        if (!this.session && this.requestLifecycle)
          closeRequestLifecycle(this.requestLifecycle, abortError())
      }
      abortSignal?.addEventListener('abort', cancelStartup, { once: true })
      try {
        activeSession = await this.ensureSession()
      } finally {
        abortSignal?.removeEventListener('abort', cancelStartup)
      }
      if (abortSignal?.aborted) throw abortError()
      if (this.activePrompt) continue
      if (imageContent.length > 0 && !activeSession.supportsImagePrompts) {
        throw new Error(
          `The ACP agent "${this.agentDef.name}" does not support image prompts. Remove the image attachment or choose an ACP agent that advertises image support.`
        )
      }
      activePrompt = this.reservePrompt(activeSession)
      break
    }
    try {
      await this.configurePrompt(activeSession, abortSignal)
    } catch (error) {
      this.releasePrompt(activePrompt)
      throw error
    }

    const consumedSystemContext = !this.sentContext
    const consumedRuntimeContext = this.runtimeContextDirty
    const runtimeContext = formatACPRuntimeContext(getACPDiagnostics())
    const promptText = compact([
      ...(consumedSystemContext ? [this.systemPrompt] : []),
      ...(consumedRuntimeContext
        ? [
            EDITOR_CONTEXT.replace('{{EDITOR_MCP_SERVER}}', BUILT_IN_EDITOR_MCP_SERVER_NAME),
            runtimeContext
          ]
        : []),
      text,
      visualReferenceSourceContext
    ]).join('\n\n')
    this.sentContext = true
    this.runtimeContextDirty = false

    const { connection, sessionId } = activeSession
    const session = activeSession
    this.cancellingSessionIds.delete(sessionId)
    const run = this.startOwnToolRun(session)

    return new ReadableStream<UIMessageChunk>({
      start: (controller) => {
        const updateMapper = createACPUpdateMapper(`acp-${Date.now()}`)
        const subagents = createSubagentTranscripts(
          (chunk) => controller.enqueue(chunk),
          (id) => (this.store ? subagentAgent(this.store, id) : null)
        )
        let closed = false
        let promptStarted = false
        let contextRestored = false
        let cleanupAbort: () => void = () => undefined

        const restoreContext = () => {
          if (contextRestored) return
          contextRestored = true
          if (consumedSystemContext) this.sentContext = false
          if (consumedRuntimeContext) this.runtimeContextDirty = true
        }

        const finish = (
          reason: 'stop' | 'other' | 'error',
          errorText?: string,
          pendingToolError?: string
        ) => {
          if (closed) return
          closed = true
          cleanupAbort()
          clearTimeout(activePrompt.cancelTimer)
          session.updates.setHandler(null)
          const complete = () => {
            try {
              const toolError = pendingToolError ?? (reason === 'error' ? errorText : undefined)
              if (toolError) {
                for (const chunk of updateMapper.interrupt(toolError)) controller.enqueue(chunk)
              }
              for (const chunk of updateMapper.finish()) controller.enqueue(chunk)
              if (errorText) controller.enqueue({ type: 'error', errorText })
              controller.enqueue({ type: 'finish-step' })
              controller.enqueue({ type: 'finish', finishReason: reason })
              controller.close()
            } finally {
              if (this.store && run) endRun(this.store, run)
              this.releasePrompt(activePrompt)
            }
          }
          void subagents.end().then(complete, complete)
        }

        const onAbort = () => {
          if (closed || activePrompt.cancelRequested) return
          if (!promptStarted) {
            restoreContext()
            finish('stop', undefined, INTERRUPTED_TOOL_ERROR)
            return
          }
          activePrompt.cancelRequested = true
          this.cancellingSessionIds.add(sessionId)
          cancelPermissionsForSession(sessionId)
          void connection.agent.notify(methods.agent.session.cancel, { sessionId })
          activePrompt.cancelTimer = setTimeout(() => {
            if (closed || this.activePrompt !== activePrompt) return
            restoreContext()
            this.invalidateSession(
              session,
              new Error(`ACP cancellation did not settle within ${this.cancelDrainTimeoutMs}ms.`)
            )
            finish('stop', undefined, INTERRUPTED_TOOL_ERROR)
          }, this.cancelDrainTimeoutMs)
        }
        if (abortSignal) {
          abortSignal.addEventListener('abort', onAbort, { once: true })
          cleanupAbort = () => abortSignal.removeEventListener('abort', onAbort)
        }

        session.updates.setHandler((params) => {
          if (closed) return
          const { update } = params
          if (update.sessionUpdate === 'subagent_update') subagents.describe(update)
          if (params.sessionId !== sessionId) {
            subagents.update(params.sessionId, update)
            return
          }
          for (const chunk of updateMapper.map(update)) controller.enqueue(chunk)
        })

        controller.enqueue({ type: 'start' })
        controller.enqueue({ type: 'start-step' })
        if (abortSignal?.aborted) {
          onAbort()
          return
        }
        session.updates.flush()

        promptStarted = true
        requestWithLifecycle(session.lifecycle, () =>
          connection.agent.request(methods.agent.session.prompt, {
            sessionId,
            prompt: [{ type: 'text', text: promptText }, ...imageContent]
          })
        )
          .then((result) => {
            if (closed) return undefined
            if (result.usage) this.onUsage?.(agentTurnUsage(result.usage, session.model))
            if (session.diagnosticsEnabled) {
              recordACPPrompt(result, session.diagnosticsGeneration)
            }
            if (activePrompt.cancelRequested) {
              restoreContext()
              if (result.stopReason !== 'cancelled') {
                this.invalidateSession(
                  session,
                  new Error(
                    `ACP agent returned "${result.stopReason}" after cancellation instead of "cancelled".`
                  )
                )
              }
              finish('stop', undefined, INTERRUPTED_TOOL_ERROR)
            } else {
              this.publishSessionOpened(session)
              finish(result.stopReason === 'end_turn' ? 'stop' : 'other')
            }
            return undefined
          })
          .catch((e) => {
            if (closed) return
            restoreContext()
            if (activePrompt.cancelRequested) {
              this.invalidateSession(session, requestError(e))
              finish('stop', undefined, INTERRUPTED_TOOL_ERROR)
            } else {
              this.onAgentError?.(e)
              recordACPTransportFailure({
                operation: 'message',
                ...describeDiagnosticError(e)
              })
              finish('error', formatConnectionError(e, this.agentDef))
            }
          })
      }
    })
  }

  get agentChat(): string | undefined {
    return this.session?.tools?.chat
  }

  async connect(): Promise<void> {
    const session = await this.ensureSession()
    this.publishSessionSetup(session)
  }

  async listSessions(): Promise<ACPSessionListItem[]> {
    const session = await this.ensureSession()
    if (!session.capabilities.list) {
      throw new Error(`The ACP agent "${this.agentDef.name}" does not support session/list.`)
    }
    if (!isAbsoluteACPWorkingDirectory(this.cwd)) {
      throw new Error('ACP session/list requires an absolute working directory.')
    }

    const sessions: ACPSessionListItem[] = []
    const seenSessionIds = new Set<string>()
    const seenCursors = new Set<string>()
    let cursor: string | undefined
    let pageCount = 0

    while (pageCount < ACP_SESSION_LIST_MAX_PAGES && sessions.length < ACP_SESSION_LIST_MAX_ITEMS) {
      const response = await requestACPSessionListPage(
        session.connection,
        session.lifecycle,
        this.cwd,
        cursor
      )
      this.assertSessionActive(session)
      pageCount += 1

      collectSessionListItems(response.sessions, this.cwd, seenSessionIds, sessions)

      if (sessions.length >= ACP_SESSION_LIST_MAX_ITEMS) break
      cursor = normalizeSessionListCursor(response.nextCursor, seenCursors) ?? undefined
      if (!cursor) break
    }

    this.assertSessionActive(session)
    sortSessionListItems(sessions)
    return sessions
  }

  async setSessionConfigOption(configId: string, value: string): Promise<void> {
    const session = await this.ensureSession()
    try {
      const configOptions = await requestWithLifecycle(session.lifecycle, () =>
        requestACPConfigOption(session.connection, {
          sessionId: session.sessionId,
          configId,
          value
        })
      )
      if (this.isDestroying() || this.session !== session || session.dead) {
        throw new Error(TRANSPORT_DESTROYED_MESSAGE)
      }

      session.configOptions = [...configOptions]
      recordACPConfigOptions(configOptions, session.diagnosticsGeneration)
      this.runtimeContextDirty = true
      this.publishConfigOptions(configOptions)
    } catch (error) {
      throw new Error(formatConnectionError(error, this.agentDef))
    }
  }

  async reconnectToStream(): Promise<ReadableStream<UIMessageChunk> | null> {
    return null
  }

  async destroy(): Promise<void> {
    this.destroying = true
    this.mcpServers = []
    this.publishConfigOptions([], true)
    if (this.requestLifecycle) {
      closeRequestLifecycle(this.requestLifecycle, new Error(TRANSPORT_DESTROYED_MESSAGE))
      this.requestLifecycle = null
    }
    const kills: Array<Promise<void>> = []
    if (this.pendingChild) {
      const child = this.pendingChild
      this.pendingChild = null
      kills.push(child.kill())
    }
    if (this.session) {
      const session = this.session
      cancelPermissionsForSession(session.sessionId)
      this.releaseOwnTools(session)
      session.dead = true
      session.diagnosticsEnabled = false
      resetACPDiagnostics(session.diagnosticsGeneration)
      session.updates.setHandler(null)
      session.updates.clear()
      this.session = null
      kills.push(session.child.kill())
    }
    this.cancellingSessionIds.clear()
    this.publishConfigOptions([], true)
    await Promise.all(kills)
  }

  private releaseOwnTools(session: ACPSession): void {
    session.tools?.stop()
    if (session.tools) forgetAgentChat(session.tools.chat)
  }

  private isDestroying(): boolean {
    return this.destroying
  }

  private assertSessionActive(session: ACPSession): void {
    if (this.isDestroying() || this.session !== session || session.dead) {
      throw new Error(TRANSPORT_DESTROYED_MESSAGE)
    }
  }

  private publishConfigOptions(options: readonly SessionConfigOption[], ended = false): void {
    this.onConfigOptionsChange([...options])
    this.onChoices?.(ended ? null : shownChoices(sessionChoices({ configOptions: [...options] })))
  }

  private reportMovedChoices(before: SessionConfigOption[], after: SessionConfigOption[]): void {
    const moved = choicesMoved(
      sessionChoices({ configOptions: before }),
      sessionChoices({ configOptions: after })
    )
    if (Object.keys(moved).length > 0) this.onAgentChoices?.(moved)
  }

  private async configurePrompt(session: ACPSession, signal?: AbortSignal): Promise<void> {
    const wanted = this.choices()
    for (const category of AGENT_CHOICE_CATEGORIES) {
      const value = wanted[category]
      const choice = sessionChoice({ configOptions: session.configOptions }, category)
      if (!value || !choice || choice.current === value) continue
      // A stop can leave the agent applying this option. A subsequent prompt must send
      // its desired value again until the reply makes the current value known.
      session.configOptions = session.configOptions.map((option) =>
        option.id === choice.configId && option.type === 'select'
          ? { ...option, currentValue: '' }
          : option
      )
      const update = this.setSessionConfigOption(choice.configId, value)
      await waitWithAbort(update, signal).catch((error: unknown) => {
        if (signal?.aborted) throw new Error('The request was stopped.', { cause: error })
        throw error
      })
    }
  }

  private async configureOpenedSession(
    connection: ClientConnection,
    lifecycle: ACPRequestLifecycle,
    result: NewSessionResponse
  ): Promise<SessionConfigOption[]> {
    let configOptions = [...(result.configOptions ?? [])]
    const wanted = this.choices()
    for (const category of ['model', ...AGENT_CHOICE_CATEGORIES] as const) {
      const value = category === 'model' ? this.model : wanted[category]
      if (!value) continue
      const choice = sessionChoice({ configOptions }, category)
      if (!choice)
        throw new Error(`The ACP agent "${this.agentDef.name}" did not offer ${category}.`)
      if (choice.current === value) continue
      configOptions = await requestWithLifecycle(lifecycle, () =>
        requestACPConfigOption(connection, {
          sessionId: result.sessionId,
          configId: choice.configId,
          value
        })
      )
    }
    return configOptions
  }

  private publishSessionSetup(session: ACPSession): void {
    if (this.setupSessions.has(session)) return
    this.setupSessions.add(session)
    try {
      this.onSessionSetup({
        ...session.openEvent,
        capabilities: { ...session.capabilities }
      })
    } catch (error) {
      recordACPTransportFailure({ operation: 'start', ...describeDiagnosticError(error) })
    }
  }

  private reportAnsweredSession(id: string): void {
    if (this.reportedSessionIds.has(id)) return
    this.reportedSessionIds.add(id)
    this.onSession?.(id)
  }

  private publishSessionOpened(session: ACPSession): void {
    if (this.openedSessionIds.has(session.sessionId)) return
    this.openedSessionIds.add(session.sessionId)
    this.reportAnsweredSession(session.sessionId)
    try {
      this.onSessionOpened({ ...session.openEvent })
    } catch (error) {
      recordACPTransportFailure({ operation: 'start', ...describeDiagnosticError(error) })
    }
  }

  private handleUnexpectedClose(
    lifecycle: ACPRequestLifecycle,
    createdSession: ACPSession | null
  ): void {
    const wasCurrentLifecycle = this.requestLifecycle === lifecycle
    closeRequestLifecycle(lifecycle, new Error(AGENT_EXITED_MESSAGE))
    if (wasCurrentLifecycle) this.requestLifecycle = null

    let session: ACPSession | null = null
    if (this.session?.lifecycle === lifecycle) session = this.session
    else if (createdSession?.lifecycle === lifecycle) session = createdSession
    if (!session) {
      if (wasCurrentLifecycle) this.publishConfigOptions([], true)
      return
    }

    this.releaseOwnTools(session)
    session.dead = true
    session.diagnosticsEnabled = false
    resetACPDiagnostics(session.diagnosticsGeneration)
    cancelPermissionsForSession(session.sessionId)
    session.updates.setHandler(null)
    session.updates.clear()
    if (this.session === session) {
      this.session = null
      this.publishConfigOptions([], true)
    }
  }

  private async openAgentSession(
    connection: ClientConnection,
    lifecycle: ACPRequestLifecycle,
    mcpServers: MCPServer[],
    canResume: boolean,
    updates: ReturnType<typeof createSessionUpdateBuffer>,
    configUpdateState: ACPConfigUpdateState,
    pendingUsage: ReturnType<typeof createPendingACPUsage>
  ): Promise<ACPSessionSetup> {
    const initialSessionId = this.resumeSessionId
    if (!initialSessionId) {
      const result = await requestWithLifecycle(lifecycle, () =>
        connection.agent.request(methods.agent.session.new, {
          cwd: this.cwd,
          mcpServers,
          ...(this.store ? { _meta: AGENT_SESSION_META } : {})
        })
      )
      return { result, openEvent: { sessionId: result.sessionId, method: 'new' } }
    }
    if (!canResume) {
      const restoreError = `The ACP agent "${this.agentDef.name}" does not support session/resume.`
      if (this.resumeFallback === 'error') {
        this.onSession?.(null)
        throw new AgentSessionResumeError(this.agentDef)
      }
      const result = await requestWithLifecycle(lifecycle, () =>
        connection.agent.request(methods.agent.session.new, {
          cwd: this.cwd,
          mcpServers,
          ...(this.store ? { _meta: AGENT_SESSION_META } : {})
        })
      )
      return {
        result,
        openEvent: { sessionId: result.sessionId, method: 'new', restoreError }
      }
    }

    try {
      const resumeResult = await requestWithLifecycle(lifecycle, () =>
        connection.agent.request(methods.agent.session.resume, {
          cwd: this.cwd,
          mcpServers,
          sessionId: initialSessionId
        })
      )
      if (this.isDestroying()) throw new Error(TRANSPORT_DESTROYED_MESSAGE)
      return {
        result: { ...resumeResult, sessionId: initialSessionId },
        openEvent: { sessionId: initialSessionId, method: 'resume' }
      }
    } catch (error) {
      if (this.isDestroying() || lifecycle.closedError) throw error
      const restoreError = formatConnectionError(error, this.agentDef)
      if (this.resumeFallback === 'error') {
        if (isMissingSession(error, this.agentDef.id)) {
          this.onSession?.(null)
          throw new AgentSessionResumeError(this.agentDef, error)
        }
        if (isAuthRequiredError(error)) throw error
        throw new AgentSessionRetryError(this.agentDef, error)
      }
      updates.discardPending()
      configUpdateState.latest = null
      pendingUsage.clear()
      const result = await requestWithLifecycle(lifecycle, () =>
        connection.agent.request(methods.agent.session.new, {
          cwd: this.cwd,
          mcpServers,
          ...(this.store ? { _meta: AGENT_SESSION_META } : {})
        })
      )
      return {
        result,
        openEvent: { sessionId: result.sessionId, method: 'new', restoreError }
      }
    }
  }

  private createClient(
    lifecycle: ACPRequestLifecycle,
    updates: ReturnType<typeof createSessionUpdateBuffer>,
    state: ACPSpawnState
  ) {
    const applyConfigOptions = (
      sessionId: string,
      configOptions: ACPSession['configOptions']
    ): void => {
      state.configUpdateState.latest = { sessionId: sessionId, configOptions }
      let session: ACPSession | null = null
      if (state.createdSession?.sessionId === sessionId) {
        session = state.createdSession
      } else if (this.session?.lifecycle === lifecycle && this.session.sessionId === sessionId) {
        session = this.session
      }
      if (session) {
        this.reportMovedChoices(session.configOptions, configOptions)
        session.configOptions = configOptions
        this.runtimeContextDirty = true
        if (this.session === session) this.publishConfigOptions(configOptions)
      }
    }
    return {
      requestPermission: async (
        params: RequestPermissionRequest
      ): Promise<RequestPermissionResponse> => {
        if (this.cancellingSessionIds.has(params.sessionId)) {
          return { outcome: { outcome: 'cancelled' } }
        }
        const allowed = state.ownToolApproval.answer(params)
        if (allowed) return allowed
        return requestPermissionFromUser(
          params,
          this.store
            ? () =>
                notifyPermissionWaiting(
                  this.store as EditorStore,
                  this.agentDef.name,
                  params.toolCall.title ?? ''
                )
            : undefined
        )
      },

      sessionUpdate: async (params: SessionNotification): Promise<void> => {
        if (this.isDestroying()) return
        state.tools?.noteUpdate(params.update)
        if (state.createdSession && state.tools)
          noteSubagents(state.tools.chat, state.createdSession.sessionId, params)
        state.ownToolApproval.noteUpdate(params.update)
        if (params.update.sessionUpdate === 'available_commands_update')
          setAgentCommands(this.agentDef.id, params.update.availableCommands)
        if (TURN_UPDATES.has(params.update.sessionUpdate))
          this.reportAnsweredSession(params.sessionId)
        if (params.update.sessionUpdate === 'usage_update') {
          const meta = v.safeParse(usageModelSchema, params.update._meta)
          if (meta.success && state.createdSession)
            state.createdSession.model = meta.output['_claude/model']
        }
        if (state.diagnosticsEnabled && state.createdSession?.sessionId === params.sessionId) {
          recordACPSessionUpdate(params.update, state.diagnosticsGeneration)
        } else if (
          state.diagnosticsEnabled &&
          !state.createdSession &&
          params.update.sessionUpdate === 'usage_update'
        ) {
          state.pendingUsage.record(params.sessionId, params.update)
        }
        if (params.update.sessionUpdate === 'config_option_update') {
          applyConfigOptions(params.sessionId, [...params.update.configOptions])
        }
        updates.push(params)
      },
      authStatus: async (status: ReturnType<typeof parseAuthStatusUpdate>) => {
        if (!status) return
        const { agentAccounts } = await import('@/app/ai/agents/setup/accounts')
        agentAccounts.report(this.agentDef.id, status)
      }
    }
  }

  private completeSessionSetup(
    connection: ClientConnection,
    child: TauriChild,
    updates: ReturnType<typeof createSessionUpdateBuffer>,
    lifecycle: ACPRequestLifecycle,
    state: ACPSpawnState,
    setup: ACPSessionSetup,
    capabilities: ACPSessionCapabilities,
    supportsImagePrompts: boolean
  ): ACPSession {
    const sessionResult = setup.result
    recordACPNewSession(sessionResult, state.diagnosticsGeneration)
    const latestConfigUpdate = state.configUpdateState.latest
    const configOptions =
      latestConfigUpdate?.sessionId === sessionResult.sessionId
        ? latestConfigUpdate.configOptions
        : [...(sessionResult.configOptions ?? [])]
    if (latestConfigUpdate?.sessionId === sessionResult.sessionId) {
      this.reportMovedChoices(sessionResult.configOptions ?? [], configOptions)
      recordACPConfigOptions(configOptions, state.diagnosticsGeneration)
    }

    const earlyUsage = state.pendingUsage.take(sessionResult.sessionId)
    if (earlyUsage) {
      recordACPSessionUpdate(earlyUsage.update, state.diagnosticsGeneration, earlyUsage.receivedAt)
    }

    const session: ACPSession = {
      connection,
      sessionId: sessionResult.sessionId,
      tools: state.tools,
      model:
        sessionChoice(sessionResult, 'model')?.current ?? legacyACPModelId(sessionResult) ?? null,
      openEvent: setup.openEvent,
      capabilities,
      child,
      updates,
      lifecycle,
      configOptions,
      supportsImagePrompts,
      diagnosticsGeneration: state.diagnosticsGeneration,
      dead: false,
      get diagnosticsEnabled() {
        return state.diagnosticsEnabled
      },
      set diagnosticsEnabled(value) {
        state.diagnosticsEnabled = value
      }
    }
    state.createdSession = session
    this.sentContext = setup.openEvent.method === 'resume'
    this.runtimeContextDirty = true
    if (this.pendingChild === child) this.pendingChild = null
    return session
  }

  private reservePrompt(session: ACPSession): ACPActivePrompt {
    let resolveDone: () => void = () => undefined
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    const activePrompt: ACPActivePrompt = {
      session,
      done,
      resolveDone,
      cancelRequested: false
    }
    this.activePrompt = activePrompt
    return activePrompt
  }

  private releasePrompt(activePrompt: ACPActivePrompt): void {
    clearTimeout(activePrompt.cancelTimer)
    if (this.activePrompt === activePrompt) this.activePrompt = null
    activePrompt.resolveDone()
  }

  private invalidateSession(session: ACPSession, error: Error): void {
    const shouldKill = !session.dead
    this.releaseOwnTools(session)
    session.dead = true
    session.diagnosticsEnabled = false
    resetACPDiagnostics(session.diagnosticsGeneration)
    session.updates.setHandler(null)
    session.updates.clear()
    cancelPermissionsForSession(session.sessionId)
    closeRequestLifecycle(session.lifecycle, error)
    if (this.requestLifecycle === session.lifecycle) this.requestLifecycle = null
    if (this.session === session) {
      this.session = null
      this.publishConfigOptions([], true)
    }
    if (shouldKill) void session.child.kill().catch(() => undefined)
  }

  private async ensureSession(): Promise<ACPSession> {
    if (this.isDestroying()) throw new Error(TRANSPORT_DESTROYED_MESSAGE)

    if (this.session?.dead) {
      this.session = null
      this.publishConfigOptions([], true)
    }
    if (this.session) return this.session

    const pending = this.sessionPromise ?? this.spawnAgent()
    this.sessionPromise = pending
    try {
      const session = await pending
      if (this.isDestroying() || session.dead || session.lifecycle.closedError) {
        if (!session.dead) {
          this.releaseOwnTools(session)
          session.dead = true
          session.diagnosticsEnabled = false
          resetACPDiagnostics(session.diagnosticsGeneration)
          session.updates.clear()
          await session.child.kill()
        }
        throw session.lifecycle.closedError ?? new Error(TRANSPORT_DESTROYED_MESSAGE)
      }

      this.session = session
      this.resumeSessionId = this.agentDef.resumesSessions ? session.sessionId : null
      this.publishConfigOptions(session.configOptions)
      if (this.isDestroying()) throw new Error(TRANSPORT_DESTROYED_MESSAGE)
      return session
    } finally {
      if (this.sessionPromise === pending) this.sessionPromise = null
    }
  }

  private startOwnToolRun(session: ACPSession) {
    return this.store && session.tools ? startAgentRun(this.store, session.tools.chat) : null
  }

  private async sessionMCPServers(
    state: ACPSpawnState,
    token: string | null
  ): Promise<MCPServer[]> {
    if (this.store || this.startup !== DEFAULT_STARTUP)
      state.tools = await this.startup.linkTools(token, {
        defersTools: this.agentDef.defersMCPTools === true
      })
    if (state.tools) return [...state.tools.mcpServers, ...this.mcpServers]
    return buildACPMCPServers({ authorizationToken: token }, this.mcpServers)
  }

  private async startProcess(lifecycle: ACPRequestLifecycle, state: ACPSpawnState) {
    try {
      return await requestWithLifecycle(lifecycle, async () => {
        await this.startup.resolveTarget(this.agentDef)
        const store = this.store
        if (lifecycle.closedError || this.isDestroying())
          throw lifecycle.closedError ?? new Error(TRANSPORT_DESTROYED_MESSAGE)
        const created = await this.startup.spawn({
          agent: this.agentDef.id,
          logId: this.agentDef.id,
          onPermission: permissionNotifier(
            store ? (title) => notifyPermissionWaiting(store, this.agentDef.name, title) : null
          ),
          destroying: () => this.destroying,
          onUnexpectedClose: () => {
            state.diagnosticsEnabled = false
            resetACPDiagnostics(state.diagnosticsGeneration)
            this.handleUnexpectedClose(lifecycle, state.createdSession)
          }
        })
        const closedError = lifecycleFailure(lifecycle)
        if (closedError || this.isDestroying()) {
          await created.child.kill().catch(() => undefined)
          throw closedError ?? new Error(TRANSPORT_DESTROYED_MESSAGE)
        }
        return created
      })
    } catch (e) {
      if (this.requestLifecycle === lifecycle) this.requestLifecycle = null
      if (!this.isDestroying()) {
        this.onAgentError?.(e)
        recordACPTransportFailure({ operation: 'start', ...describeDiagnosticError(e) })
      }
      if (e instanceof AgentNotInstalledError) throw e
      throw new Error(formatConnectionError(e, this.agentDef))
    }
  }

  private async spawnAgent(): Promise<ACPSession> {
    const lifecycle = createRequestLifecycle()
    lifecycle.timeoutMs = this.startTimeoutMs
    this.requestLifecycle = lifecycle
    const state: ACPSpawnState = {
      ownToolApproval: createOwnToolApproval(),
      pendingUsage: createPendingACPUsage(),
      diagnosticsGeneration: beginACPDiagnostics(this.agentDef.name),
      diagnosticsEnabled: true,
      createdSession: null,
      configUpdateState: { latest: null }
    }
    const process = await this.startProcess(lifecycle, state)
    const { child, input, output } = process
    if (this.isDestroying()) {
      await child.kill()
      throw new Error(TRANSPORT_DESTROYED_MESSAGE)
    }
    this.pendingChild = child

    const stream = ndJSONStream(input, output)
    const updates = createSessionUpdateBuffer()
    const clientImpl = this.createClient(lifecycle, updates, state)

    const connection = client({ name: 'OpenPencil' })
      .onRequest(methods.client.session.requestPermission, ({ params }) =>
        clientImpl.requestPermission(params)
      )
      .onNotification(methods.client.session.update, ({ params }) =>
        clientImpl.sessionUpdate(params)
      )
      .onNotification(AUTH_STATUS_UPDATE_METHOD, parseAuthStatusUpdate, ({ params }) =>
        clientImpl.authStatus(params)
      )
      .connect(stream)
    void connection.closed.then(() =>
      closeRequestLifecycle(lifecycle, new Error(AGENT_EXITED_MESSAGE))
    )
    try {
      const automationAuthToken = await requestWithLifecycle(lifecycle, () =>
        this.startup.authToken()
      )
      if (this.isDestroying()) throw new Error(TRANSPORT_DESTROYED_MESSAGE)

      const initializeResult = await requestWithLifecycle(lifecycle, () =>
        connection.agent.request(methods.agent.initialize, {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: { subagents: {} }
        })
      )
      if (this.isDestroying()) throw new Error(TRANSPORT_DESTROYED_MESSAGE)

      const mcpServers = await requestWithLifecycle(lifecycle, () =>
        this.sessionMCPServers(state, automationAuthToken)
      )
      const capabilities = capabilitiesFromInitialize(initializeResult)
      const setup = await this.openAgentSession(
        connection,
        lifecycle,
        mcpServers,
        capabilities.resume,
        updates,
        state.configUpdateState,
        state.pendingUsage
      )
      if (this.isDestroying()) throw new Error(TRANSPORT_DESTROYED_MESSAGE)
      const openedOptions = await this.configureOpenedSession(connection, lifecycle, setup.result)
      setup.result.configOptions = openedOptions
      if (state.tools) {
        const outcome = await requestWithLifecycle(lifecycle, () =>
          state.tools ? state.tools.outcome() : Promise.resolve({ connected: true as const })
        )
        if (outcome.connected === false)
          throw new Error(
            `The agent could not reach OpenPencil tools: ${outcome.reason ?? 'connection unavailable'}`
          )
      }
      lifecycle.timeoutMs = undefined
      return this.completeSessionSetup(
        connection,
        child,
        updates,
        lifecycle,
        state,
        setup,
        capabilities,
        initializeResult.agentCapabilities?.promptCapabilities?.image === true
      )
    } catch (e) {
      stopOwnTools(state.tools)
      if (!this.isDestroying()) {
        const original =
          (e instanceof AgentSessionResumeError || e instanceof AgentSessionRetryError) &&
          e.cause !== undefined
            ? e.cause
            : e
        this.onAgentError?.(original)
        recordACPTransportFailure({ operation: 'start', ...describeDiagnosticError(original) })
      }
      state.diagnosticsEnabled = false
      resetACPDiagnostics(state.diagnosticsGeneration)
      updates.clear()
      const message = this.isDestroying()
        ? TRANSPORT_DESTROYED_MESSAGE
        : formatConnectionError(e, this.agentDef)
      closeRequestLifecycle(lifecycle, new Error(message))
      if (this.requestLifecycle === lifecycle) this.requestLifecycle = null
      if (this.pendingChild === child) {
        this.pendingChild = null
        await child.kill().catch(() => undefined)
      }
      throw new Error(message, { cause: e })
    }
  }
}

/** One agent turn's tokens, as an ACP agent reports them with its answer to the prompt. */
export interface AgentTurnUsage {
  model: string | null
  /** All input tokens, cached ones included, as the AI SDK counts a provider model's input. */
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
}

/**
 * The agents report fresh input apart from cache reads and writes; the chat's other models count
 * all of it as input, with the cached part broken out.
 */
export function agentTurnUsage(usage: Usage, model: string | null): AgentTurnUsage {
  const cacheReadTokens = usage.cachedReadTokens ?? null
  const cacheWriteTokens = usage.cachedWriteTokens ?? null
  return {
    model,
    inputTokens: usage.inputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0),
    outputTokens: usage.outputTokens,
    cacheReadTokens,
    cacheWriteTokens
  }
}

const usageModelSchema = v.object({ '_claude/model': v.string() })
