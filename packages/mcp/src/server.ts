import { randomBytes } from 'node:crypto'
import type { Server as HttpServer } from 'node:http'
import { resolve } from 'node:path'
import { clearInterval, setInterval } from 'node:timers'

import type { McpServer } from '@modelcontextprotocol/server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { resolveCommand } from 'package-manager-detector/commands'
import { detect, getUserAgent } from 'package-manager-detector/detect'
import { type WebSocket, WebSocketServer } from 'ws'

import { AUTOMATION_HTTP_PORT } from '@open-pencil/core/constants'
import { errorMessage } from '@open-pencil/std/errors'

import {
  bearerToken,
  createMCPAccess,
  mcpAuthorization,
  requireScope,
  type MCPAccess
} from '#mcp/auth'
import { createBrowserRPCBridge } from '#mcp/browser-rpc'
import { MCP_CORS_HEADERS, MCP_CORS_METHODS, MCP_EXPOSED_HEADERS } from '#mcp/http-options'
import type { RPCJSONObject } from '#mcp/json'
import { prepareRootScopedRPCRequest } from '#mcp/root/scoped-rpc'
import { registerFileRoutes } from '#mcp/server/files'
import type { ServerOptions } from '#mcp/server/options'
import { createMCPSessionManager, sessionOpener } from '#mcp/server/sessions'
import { unrefTimer } from '#mcp/timers'
import { mcpClientToken } from '#mcp/tool/client-token'
import { createToolDescriptors } from '#mcp/tool/manifest'
import type { ToolDescriptor, ToolPolicy } from '#mcp/tool/metadata'
import { createPluginMCPController, registerPluginMCPTools } from '#mcp/tool/plugin/catalog'
import { applyToolPolicy } from '#mcp/tool/policy'
import { registerTools, type MCPAgentSession } from '#mcp/tool/registration'

import packageJSON from '../package.json'
import {
  cleanupDiscovery,
  closeWssGracefully,
  createAppServer,
  type ListenerState,
  startSocketListener,
  teardownListeners,
  tryStartTcp,
  tryWriteDiscovery
} from './server/lifecycle'
import { armAppAttachWatchdog, validateTimeoutOption } from './server/watchdog'

export const MCP_VERSION: string = packageJSON.version

const HEARTBEAT_INTERVAL_MS = 5_000
const MCP_METHODS: readonly string[] = ['GET', 'POST', 'DELETE']

let installCommandPromise: Promise<string> | null = null

async function resolveMCPInstallCommand(): Promise<string> {
  const agent =
    getUserAgent() ??
    (
      await detect({
        strategies: ['install-metadata', 'lockfile', 'packageManager-field', 'devEngines-field']
      })
    )?.agent ??
    'npm'
  const resolved = resolveCommand(agent, 'global', [`@open-pencil/mcp@${MCP_VERSION}`])
  if (!resolved) return `npm install -g @open-pencil/mcp@${MCP_VERSION}`
  return [resolved.command, ...resolved.args].join(' ')
}

function mcpInstallCommand(): Promise<string> {
  installCommandPromise ??= resolveMCPInstallCommand()
  return installCommandPromise
}

export { fail, ok, type MCPContent, type MCPResult } from '#mcp/result'
export type { ServerOptions } from '#mcp/server/options'

export {
  MCP_AGENT_KINDS,
  registerTools,
  type MCPAgentKind,
  type MCPAgentSession,
  type RegisterToolsOptions
} from '#mcp/tool/registration'
export type { RPCSender } from '#mcp/tool/rpc'
import { MAX_TIMER_MS } from '@open-pencil/std/timing'

export interface ServerHandle {
  /** The Hono app (routes) */
  app: Hono
  /** The primary Node.js HTTP server (socket listener if present, otherwise TCP) */
  server: HttpServer
  /** Resolved socket path (null if not listening on socket) */
  socketPath: string | null
  /** TCP port the server is listening on (0 if TCP is disabled) */
  httpPort: number
  /** Shut down the server: close listeners, remove socket and discovery files */
  close: () => Promise<void>
}

/** Set up Hono routes: /health, /rpc, /files, /mcp */
function createHonoApp(options: {
  access: MCPAccess
  authRequired: boolean
  corsOrigin: string | readonly string[] | null
  /** The root `/files` reads and writes inside, or null to leave the route out. */
  fileRoot: string | null
  browserRPC: ReturnType<typeof createBrowserRPCBridge>
  mcpSessions: ReturnType<typeof createMCPSessionManager>
  sendToBrowser: (
    msg: RPCJSONObject,
    options?: {
      signal?: AbortSignal
      onProgress?: (progress: unknown) => void
    }
  ) => Promise<unknown>
  toolDescriptors: ToolDescriptor[]
}): Hono {
  const { access, authRequired, corsOrigin, fileRoot, browserRPC, mcpSessions } = options
  const { sendToBrowser, toolDescriptors } = options

  const app = new Hono()

  if (corsOrigin) {
    app.use(
      '*',
      cors({
        origin: typeof corsOrigin === 'string' ? corsOrigin : [...corsOrigin],
        allowMethods: MCP_CORS_METHODS,
        allowHeaders: MCP_CORS_HEADERS,
        exposeHeaders: MCP_EXPOSED_HEADERS
      })
    )
  }

  app.get('/health', async (c) => {
    const provided = bearerToken(c.req.header('authorization'))
    const canInspectConfiguration = access.scopes(provided).includes('mcp')
    return c.json({
      status: browserRPC.isConnected() ? 'ok' : 'no_app',
      version: MCP_VERSION,
      installCommand: await mcpInstallCommand(),
      authRequired,
      // Tells the app it reports agent_session_opened, so a chat may wait for its agent.
      agentSessionEvents: true,
      // Tells the app `/mcp` takes the client token; a server without it predates the token.
      clientTokens: true,
      ...(canInspectConfiguration ? { tools: toolDescriptors } : {})
    })
  })

  app.use('/rpc', requireScope(access, 'rpc'))

  if (fileRoot !== null) {
    app.use('/files/*', requireScope(access, 'files'))
    registerFileRoutes(app, fileRoot)
  }

  // Historical note: before the isConnected() guard was removed, a disconnected
  // app returned 503 here. Now errors from sendToBrowser surface as 502. This
  // is a semantic shift from 503 → 502; callers that distinguished 503 may
  // need to handle 502 equivalently.
  app.post('/rpc', async (c) => {
    const body = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return c.json({ error: 'Invalid request body' }, 400)
    }
    try {
      const result = await sendToBrowser(body as RPCJSONObject, {
        signal: c.req.raw.signal
      })
      return c.json(result)
    } catch (e) {
      const msg = errorMessage(e)
      return c.json({ ok: false, error: msg }, 502)
    }
  })

  app.all('/mcp', async (c) => {
    const authorization = mcpAuthorization(
      c.req.header('authorization'),
      c.req.header('x-mcp-token')
    )
    const refusal = access.refuse(authorization, 'mcp')
    if (refusal) return refusal
    if (!MCP_METHODS.includes(c.req.method)) {
      return c.json(
        { error: 'Method not allowed' },
        { status: 405, headers: { Allow: MCP_METHODS.join(', ') } }
      )
    }
    const sessionId = c.req.header('mcp-session-id') ?? undefined
    if (sessionId) {
      // Never allocate a session for an unknown ID: DELETE or a stale client
      // would burn a slot it can never use.
      const existing = mcpSessions.getExistingTransport(sessionId)
      if ('error' in existing) {
        if (existing.error === 'closed') {
          return c.json({ error: 'MCP server is shutting down' }, 503)
        }
        return c.json({ error: 'MCP session not found' }, 404)
      }
      if (c.req.method !== 'DELETE') return existing.handleRequest(c.req.raw)
      try {
        return await existing.handleRequest(c.req.raw)
      } finally {
        await mcpSessions.deleteSession(sessionId)
      }
    }
    // Only an initializing POST may start a session.
    if (c.req.method !== 'POST') {
      return c.json({ error: 'Missing MCP session id' }, 400)
    }
    const transport = await mcpSessions.resolveTransport(
      undefined,
      sessionOpener((name) => c.req.header(name))
    )
    if ('error' in transport) {
      if (transport.error === 'closed') {
        return c.json({ error: 'MCP server is shutting down' }, 503)
      }
      return c.json(
        { error: 'Too many active MCP sessions' },
        { status: 503, headers: { 'Retry-After': '5' } }
      )
    }
    return transport.handleRequest(c.req.raw)
  })

  return app
}

/** Set up shared WebSocket connection handling and heartbeat. Call once. */
function wireConnectionHandling(
  wss: WebSocketServer,
  browserRPC: ReturnType<typeof createBrowserRPCBridge>
) {
  const alive = new WeakMap<WebSocket, boolean>()

  wss.on('connection', (ws: WebSocket) => {
    alive.set(ws, true)
    browserRPC.handleConnection(ws)

    ws.on('pong', () => alive.set(ws, true))
    ws.on('message', (raw) => {
      alive.set(ws, true)
      const data = typeof raw === 'string' ? raw : Buffer.from(raw as Buffer).toString('utf-8')
      browserRPC.handleMessage(data, ws)
    })

    ws.on('close', () => {
      browserRPC.handleClose(ws)
    })

    ws.on('error', () => {
      try {
        ws.terminate()
      } catch {
        alive.delete(ws)
      }
    })
  })

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        try {
          ws.terminate()
        } catch {
          continue
        }
        continue
      }
      alive.set(ws, false)
      try {
        ws.ping()
      } catch {
        continue
      }
    }
  }, HEARTBEAT_INTERVAL_MS)
  unrefTimer(heartbeat)
  wss.on('close', () => clearInterval(heartbeat))
}

async function buildServerContext(options: ServerOptions) {
  const httpPort = options.httpPort ?? AUTOMATION_HTTP_PORT
  const toolPolicy: ToolPolicy = {
    allowEval: options.enableEval ?? false,
    disabledTools: [...new Set(options.disabledTools)],
    scope: options.scope ?? 'document'
  }
  const mcpRoot = options.mcpRoot ?? null
  const resolvedRoot = mcpRoot ? resolve(mcpRoot) : null
  // Auto-generated so all transports require auth by default. Override via OPENPENCIL_MCP_AUTH_TOKEN or authToken option.
  // Pass authToken: null explicitly to disable auth entirely.
  const authToken =
    options.authToken === undefined ? randomBytes(16).toString('hex') : options.authToken
  const clientToken = authToken === null ? null : await mcpClientToken(authToken)
  const access = createMCPAccess(authToken, clientToken, options)
  const corsOrigin = options.corsOrigin ?? null
  const withTcp = options.withTcp ?? false

  // Warn if auth is disabled while TCP is active — any local process can
  // interact with the server without authentication. Socket-only transport
  // (PORT=0) is safer because 0o600 permissions restrict access to the
  // same OS user.
  if (authToken === null && withTcp) {
    process.stderr.write(
      `WARNING: MCP server is running without authentication on TCP port ${httpPort}. ` +
        'Any local process can interact with the server. ' +
        'Set OPENPENCIL_MCP_AUTH_TOKEN to enable auth, or use PORT=0 for socket-only transport.\n'
    )
  }

  let handleConnectionChange = (_connected: boolean) => undefined
  let handlePluginToolsChanged = (_revision?: string) => undefined
  const browserRPC = createBrowserRPCBridge({
    access,
    scope: toolPolicy.scope,
    onConnectionChange: (connected) => handleConnectionChange(connected),
    appWaitTimeoutMs: options.appWaitTimeoutMs,
    onPluginToolsChanged: (revision) => handlePluginToolsChanged(revision),
    requestPreflight: async (body, sendRPC, sendOptions) =>
      (await prepareRootScopedRPCRequest(body, resolvedRoot, sendRPC, sendOptions)).body
  })
  const sendToBrowser = browserRPC.sendRPC
  const pluginMCP = createPluginMCPController({ sendRPC: sendToBrowser })
  const mcpSessions = createMCPSessionManager({
    serverVersion: MCP_VERSION,
    sessionIdleTimeoutMs: options.sessionIdleTimeoutMs,
    registerTools: (mcpServer: McpServer, agentSession: MCPAgentSession, onToolSettled) =>
      registerTools(mcpServer, {
        policy: toolPolicy,
        mcpRoot,
        sendRPC: sendToBrowser,
        agentSession,
        onToolSettled,
        pathConsent: options.pathConsent
      }),
    onSessionOpened: ({ id, kind, chat }) => {
      sendToBrowser({ command: 'agent_session_opened', args: { session: id, kind, chat } }).catch(
        () => undefined
      )
    },
    onSessionClosed: (sessionId) => {
      sendToBrowser({
        command: 'agent_session_closed',
        args: { session: sessionId }
      }).catch(() => undefined)
    },
    registerPluginTools: (mcpServer: McpServer) =>
      registerPluginMCPTools(mcpServer, {
        catalog: pluginMCP.catalog,
        sendRPC: sendToBrowser
      })
  })
  handleConnectionChange = (connected) => {
    // A replacement browser is a different authority. Remove the previous
    // browser's catalog synchronously before fetching the new snapshot.
    pluginMCP.clear()
    if (connected) void pluginMCP.refresh()
    // Preserve the existing availability notification for static tools while
    // dynamic registrations emit their own list_changed notifications.
    mcpSessions.notifyToolsChanged()
  }
  handlePluginToolsChanged = () => {
    void pluginMCP.refresh()
  }
  const toolDescriptors = applyToolPolicy(createToolDescriptors(mcpRoot !== null), toolPolicy)

  const app = createHonoApp({
    access,
    authRequired: authToken !== null,
    corsOrigin,
    // A client limited to the selection reaches no files, as the file tools are left out then.
    fileRoot: mcpRoot !== null && toolPolicy.scope !== 'selection' ? resolve(mcpRoot) : null,
    browserRPC,
    mcpSessions,
    sendToBrowser,
    toolDescriptors
  })
  const wss = new WebSocketServer({ noServer: true })

  return {
    httpPort,
    withTcp,
    mcpSessions,
    browserRPC,
    pluginMCP,
    sendToBrowser,
    app,
    wss,
    authToken,
    disabledTools: toolPolicy.disabledTools,
    scope: toolPolicy.scope
  }
}

/**
 * Unified runtime shutdown: closes browserRPC, clears MCP sessions,
 * terminates WebSocket clients, closes the WSS, and tears down HTTP
 * listeners. Used by both the startup catch block and ServerHandle.close()
 * to ensure no runtime resources (WebSocket, browserRPC, mcpSessions) are
 * left alive.
 */
async function shutdownRuntime(
  browserRPC: ReturnType<typeof createBrowserRPCBridge>,
  pluginMCP: ReturnType<typeof createPluginMCPController>,
  mcpSessions: ReturnType<typeof createMCPSessionManager>,
  wss: WebSocketServer,
  state: ListenerState
): Promise<void> {
  const errors: unknown[] = []
  try {
    pluginMCP.close()
  } catch (e) {
    errors.push(e)
  }
  try {
    browserRPC.close()
  } catch (e) {
    errors.push(e)
  }
  try {
    await mcpSessions.clear()
  } catch (e) {
    errors.push(e)
  }
  try {
    await closeWssGracefully(wss)
  } catch (e) {
    errors.push(e)
  }
  try {
    await teardownListeners(state)
  } catch (e) {
    errors.push(e)
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'Multiple shutdown errors')
}

function buildHandle(
  app: Hono,
  wss: WebSocketServer,
  browserRPC: ReturnType<typeof createBrowserRPCBridge>,
  pluginMCP: ReturnType<typeof createPluginMCPController>,
  mcpSessions: ReturnType<typeof createMCPSessionManager>,
  state: ListenerState,
  resolvedSocketPath: string | null,
  actualHttpPort: number,
  authToken: string | null,
  startedAt: string,
  filesPort: number
): ServerHandle {
  // Promise-based lock ensures idempotency even under concurrent calls:
  // the first call creates the teardown promise; subsequent calls return
  // the same promise. JavaScript's event loop guarantees no preemption
  // between the guard check and the assignment.
  let closePromise: Promise<void> | null = null

  async function close() {
    if (closePromise) return closePromise
    closePromise = (async () => {
      const errors: unknown[] = []
      try {
        // Stop advertising this process before the slower WebSocket grace
        // period. This also makes signal-driven shutdown resilient when a
        // parent process exits before all clients finish closing.
        await cleanupDiscovery(authToken, resolvedSocketPath, actualHttpPort, startedAt, filesPort)
      } catch (error) {
        errors.push(error)
      }
      try {
        await shutdownRuntime(browserRPC, pluginMCP, mcpSessions, wss, state)
      } catch (error) {
        errors.push(error)
      }
      if (errors.length === 1) throw errors[0]
      if (errors.length > 1) throw new AggregateError(errors, 'Multiple shutdown errors')
    })()
    return closePromise
  }

  const primary = state.socketResult?.server ?? state.tcpResult?.server ?? createAppServer(app)
  return {
    app,
    server: primary,
    socketPath: resolvedSocketPath,
    httpPort: actualHttpPort,
    close
  }
}

export async function startServer(options: ServerOptions = {}): Promise<ServerHandle> {
  validateTimeoutOption('appAttachTimeoutMs', options.appAttachTimeoutMs)
  validateTimeoutOption('appWaitTimeoutMs', options.appWaitTimeoutMs)
  validateTimeoutOption('sessionIdleTimeoutMs', options.sessionIdleTimeoutMs)
  const ctx = await buildServerContext(options)

  // Wire shared connection handling BEFORE starting listeners so that
  // any client connecting during startup is handled immediately.
  wireConnectionHandling(ctx.wss, ctx.browserRPC)

  const state: ListenerState = { socketResult: null, tcpResult: null }
  // A server off the default port keeps its own socket and discovery file, so it runs beside one
  // on the default port (`getSocketPath`).
  const filesPort = ctx.withTcp ? ctx.httpPort : 0
  let startedAt: string
  try {
    state.socketResult = await startSocketListener(
      ctx.app,
      ctx.wss,
      options.socketPath ?? null,
      filesPort
    )
    state.tcpResult = ctx.withTcp ? await tryStartTcp(ctx.app, ctx.wss, ctx.httpPort, state) : null
    const resolvedSocketPath = state.socketResult?.resolvedPath ?? null
    const actualHttpPort = state.tcpResult?.port ?? 0

    if (!resolvedSocketPath && !actualHttpPort) {
      throw new Error(
        'MCP server has no active listeners (both socket and TCP are unavailable). ' +
          'Ensure Unix domain sockets are supported on this platform or enable TCP with withTcp: true.'
      )
    }

    startedAt = await tryWriteDiscovery(
      resolvedSocketPath,
      actualHttpPort,
      ctx.authToken,
      MCP_VERSION,
      ctx.disabledTools,
      ctx.scope,
      filesPort,
      state
    )
  } catch (err) {
    // Tear down any listeners that started before the failure, then close
    // all resources so nothing leaks when startServer rejects.
    await shutdownRuntime(ctx.browserRPC, ctx.pluginMCP, ctx.mcpSessions, ctx.wss, state).catch(
      () => undefined
    )
    throw err
  }

  const resolvedSocketPath = state.socketResult?.resolvedPath ?? null
  const actualHttpPort = state.tcpResult?.port ?? 0

  const handle = buildHandle(
    ctx.app,
    ctx.wss,
    ctx.browserRPC,
    ctx.pluginMCP,
    ctx.mcpSessions,
    state,
    resolvedSocketPath,
    actualHttpPort,
    ctx.authToken,
    startedAt,
    filesPort
  )

  armAppAttachWatchdog(options.appAttachTimeoutMs, ctx.browserRPC, handle.close)

  return handle
}
