import * as v from 'valibot'

import { errorMessage } from '@open-pencil/std/errors'
import { randomHex } from '@open-pencil/std/random'
/**
 * Browser-side automation handler.
 *
 * Connects to the bridge via WebSocket, receives RPC requests,
 * executes them against the live EditorStore, and sends results back.
 */
import { isRecord } from '@open-pencil/std/records'
import { SECOND_MS } from '@open-pencil/std/timing'

import { endAgentSession, readAgentSession } from '@/app/automation/agents'
import { makeFigmaFromStore } from '@/app/automation/bridge/figma-factory'
import type { AutomationFiles } from '@/app/automation/bridge/file-handlers'
import { createAutomationCommandHandlers } from '@/app/automation/bridge/handlers'
import { DEFAULT_APP_PLUGIN_MCP_OPTIONS } from '@/app/automation/bridge/plugin/mcp/handler'
import { PluginMCPRequestRevocationRegistry } from '@/app/automation/bridge/plugin/mcp/request/revocation'
import type { EditorStore } from '@/app/editor/active-store'
import { appPluginAIAuthorization, appPluginStore } from '@/app/plugins/app'
import {
  appConnectorAuthorization,
  appConnectorCredentialReadiness,
  refreshAppConnectorCredentialReadiness
} from '@/app/plugins/connectors/app'
import { listAppPluginMCPTools } from '@/app/plugins/mcp'

/**
 * Requests from the MCP bridge, and its cancellation of one it stopped waiting for; other
 * message types (such as the register prompt) are ignored.
 */
const automationMessageSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.variant('type', [
    v.object({
      type: v.literal('request'),
      id: v.pipe(v.string(), v.nonEmpty()),
      command: v.string(),
      args: v.optional(v.unknown())
    }),
    v.object({ type: v.literal('cancel'), id: v.pipe(v.string(), v.nonEmpty()) })
  ])
)

/**
 * The connections each MCP session's calls came over, across bridges: restarting MCP opens a new
 * bridge while the old socket is still closing, and that close must not end a session the new
 * connection carries, so a session ends only with its last connection.
 */
const sessionSockets = new Map<string, Set<WebSocket>>()

/**
 * The MCP server's `/files/`, beside the socket the app connects to, where a browser app reads and
 * writes the paths the file tools name. Each folder is one URL segment, so the URL ends in the
 * file's own name; a leading separator stays as an empty segment, as in a Windows share's `\\`.
 */
/** How long the bridge waits before connecting again: the app restarts in about this long. */
const RECONNECT_DELAY_MS = 2 * SECOND_MS

export function automationFiles(automationURL: string, token: string): AutomationFiles {
  const base = new URL(automationURL.replace(/^ws/, 'http'))
  return {
    url: (path) => new URL(`/files/${path.split(/[\\/]/).map(encodeURIComponent).join('/')}`, base),
    headers: { authorization: `Bearer ${token}` }
  }
}

export function connectAutomation(
  getStore: () => EditorStore,
  authToken: string | null = null,
  automationURL = __OPENPENCIL_LOCAL_AUTOMATION_URL__
) {
  const token = authToken ?? randomHex(32)
  let ws: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let intentionalDisconnect = false
  let lastPluginToolsRevision: string | null = null
  const activeRequests = new PluginMCPRequestRevocationRegistry()
  const socketIds = new WeakMap<WebSocket, string>()
  const socketRequests = new WeakMap<WebSocket, Set<string>>()
  function requestKey(socket: WebSocket, id: string): string {
    return `${socketIds.get(socket)}:${id}`
  }

  const { handleRequest: handleAutomationRequest } = createAutomationCommandHandlers(
    makeFigmaFromStore,
    automationFiles(automationURL, token)
  )

  function announcePluginTools(socket: WebSocket): void {
    if (socket !== ws || socket.readyState !== WebSocket.OPEN) return
    try {
      const revision = listAppPluginMCPTools(
        appPluginStore,
        DEFAULT_APP_PLUGIN_MCP_OPTIONS
      ).revision
      if (revision === lastPluginToolsRevision) return
      lastPluginToolsRevision = revision
      socket.send(JSON.stringify({ type: 'plugin_tools_changed', revision }))
    } catch (error) {
      console.warn(
        '[Automation] Failed to announce plugin MCP tools:',
        error instanceof Error ? error.message : error
      )
    }
  }

  function refreshConnectorCredentialStatuses(): void {
    void refreshAppConnectorCredentialReadiness(appPluginStore.installedConnectors()).catch(
      (error) => {
        console.warn(
          '[Automation] Failed to refresh connector credential status:',
          error instanceof Error ? error.message : error
        )
      }
    )
  }

  const unsubscribePluginTools = appPluginStore.subscribe(() => {
    refreshConnectorCredentialStatuses()
    const socket = ws
    if (socket) announcePluginTools(socket)
  })
  const unsubscribeConnectorTools = appConnectorAuthorization.subscribe(() => {
    refreshConnectorCredentialStatuses()
    const socket = ws
    if (socket) announcePluginTools(socket)
  })
  const unsubscribeConnectorCredentialReadiness = appConnectorCredentialReadiness.subscribe(() => {
    const socket = ws
    if (socket) announcePluginTools(socket)
  })
  const unsubscribePluginAIAuthorization = appPluginAIAuthorization.subscribe((grants) => {
    activeRequests.reconcilePublisherGrants(grants)
    const socket = ws
    if (socket) announcePluginTools(socket)
  })

  async function handleRequest(
    id: string,
    command: string,
    args: unknown,
    socket: WebSocket
  ): Promise<unknown> {
    const key = requestKey(socket, id)
    const controller = activeRequests.start(key)
    try {
      const result = await handleAutomationRequest(getStore(), command, args, {
        signal: controller.signal,
        onPluginMCPResolved(descriptor, publisherGrantId) {
          activeRequests.bind(key, controller, descriptor, publisherGrantId)
        },
        onProgress(progress) {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'progress', id, progress }))
          }
        }
      })
      // Plugin MCP handlers own their completion boundary. In particular, an
      // exporter checks cancellation immediately before its atomic/durable
      // commit; checking again here could report failure after the file was
      // already committed. Other automation commands keep the generic guard.
      if (command !== 'plugin_mcp_tool') controller.signal.throwIfAborted()
      return result
    } finally {
      activeRequests.finish(key, controller)
    }
  }

  function connect() {
    let socket: WebSocket
    try {
      socket = new WebSocket(automationURL)
      ws = socket
      socketIds.set(socket, randomHex())
      socketRequests.set(socket, new Set())
    } catch (e) {
      console.error(
        '[Automation] WebSocket constructor failed:',
        e instanceof Error ? e.message : e
      )
      scheduleReconnect()
      return
    }

    socket.onopen = () => {
      console.debug('[Automation] WebSocket connected to MCP server')
      socket.send(JSON.stringify({ type: 'register', token }))
      lastPluginToolsRevision = null
      announcePluginTools(socket)
      refreshConnectorCredentialStatuses()
    }

    socket.onmessage = async (event) => {
      try {
        const parsed = v.safeParse(automationMessageSchema, event.data)
        if (!parsed.success) {
          if (parsed.issues.some((issue) => issue.type === 'parse_json'))
            console.warn('Failed to parse WebSocket message:', v.summarize(parsed.issues))
          return
        }
        const msg = parsed.output
        if (msg.type === 'cancel') {
          activeRequests.cancel(requestKey(socket, msg.id))
          return
        }
        const session = isRecord(msg.args) ? readAgentSession(msg.args.agent) : null
        if (session) {
          const sockets = sessionSockets.get(session.session) ?? new Set<WebSocket>()
          sockets.add(socket)
          sessionSockets.set(session.session, sockets)
        }
        const key = requestKey(socket, msg.id)
        socketRequests.get(socket)?.add(key)
        try {
          const result = await handleRequest(msg.id, msg.command, msg.args, socket)
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'response', id: msg.id, ...(result as object) }))
          }
        } catch (e) {
          if (socket.readyState !== WebSocket.OPEN) return
          socket.send(
            JSON.stringify({
              type: 'response',
              id: msg.id,
              ok: false,
              error: errorMessage(e)
            })
          )
        } finally {
          socketRequests.get(socket)?.delete(key)
        }
      } catch (e) {
        console.warn('Failed to parse WebSocket message:', e)
      }
    }

    socket.onclose = (event) => {
      if (ws === socket) {
        ws = null
        lastPluginToolsRevision = null
      }
      for (const key of socketRequests.get(socket) ?? []) activeRequests.cancel(key)
      socketRequests.delete(socket)
      for (const [id, sockets] of sessionSockets) {
        if (!sockets.delete(socket) || sockets.size > 0) continue
        sessionSockets.delete(id)
        endAgentSession(id)
      }
      if (intentionalDisconnect || event.code === 1000) return
      console.warn('[Automation] WebSocket closed:', `code=${event.code} reason=${event.reason}`)
      scheduleReconnect()
    }

    socket.onerror = (event) => {
      console.warn('[Automation] WebSocket error:', event)
      socket.close()
    }
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS)
  }

  function disconnect() {
    intentionalDisconnect = true
    clearTimeout(reconnectTimer)
    unsubscribePluginTools()
    unsubscribeConnectorTools()
    unsubscribeConnectorCredentialReadiness()
    unsubscribePluginAIAuthorization()
    activeRequests.abortAll()
    ws?.close()
    ws = null
  }

  connect()
  return { disconnect, token }
}
