import { request } from 'node:http'
import type { ClientRequest, RequestOptions } from 'node:http'
import { setTimeout, clearTimeout } from 'node:timers'

import { isAbortError, toError } from '@open-pencil/std/errors'

import { resolveStdioRPCTimeoutMs, rpcTimeoutMessage } from '#mcp/rpc-timeout'
import type { RPCSendOptions } from '#mcp/rpc-types'
import { unrefTimer } from '#mcp/timers'
import { readDiscoveryFile } from '#mcp/transport/discovery'
import { getSocketPath, platformHasUnixSockets } from '#mcp/transport/paths'

type StdioRPCBridgeOptions = {
  /** Override socket path (if known). Auto-discovered if omitted. */
  socketPath?: string | null
  /** Auth token for /rpc Bearer header. */
  authToken?: string | null
  reconnectDelayMs?: number
  onReady?: () => void
  onReconnect?: () => void
}

const SOCKET_TIMEOUT_HEADROOM_MS = 5_000
const DISCONNECTED_MESSAGE =
  'OpenPencil app is not connected. ' +
  'STOP and tell the user: "The OpenPencil desktop app is not running or no document is open. ' +
  'Please start the app and open a document, then try again." ' +
  'Do NOT attempt to start the app yourself or retry automatically.'

type TransportMode = 'socket' | 'tcp'

function abortError(): Error {
  const error = new Error('RPC request cancelled')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

function waitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup()
      reject(abortError())
    }
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    signal.addEventListener('abort', onAbort, { once: true })
    void promise.then(
      (value) => {
        cleanup()
        resolve(value)
        return undefined
      },
      (error: unknown) => {
        cleanup()
        reject(error instanceof Error ? error : new Error('MCP request failed', { cause: error }))
        return undefined
      }
    )
  })
}

/**
 * Creates an RPC bridge that connects to the MCP server via HTTP
 * over a Unix domain socket.
 *
 * This replaces the previous WebSocket-based bridge with a simpler
 * HTTP approach that natively supports Unix domain sockets.
 */
export function createStdioRPCBridge({
  socketPath: socketPathOverride,
  authToken,
  reconnectDelayMs = 2000,
  onReady,
  onReconnect
}: StdioRPCBridgeOptions) {
  let resolvedSocketPath: string | null = socketPathOverride ?? null
  let resolvedHttpPort: number | null = null
  let transportMode: TransportMode | null = null
  let ready = false
  let wasConnected = false
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let connectPromise: Promise<void> | null = null
  let closed = false
  let authFailure = false
  let socketFailed = false

  // Socket path resolution has two tiers:
  //   Explicit: socketPathOverride parameter — authoritative pin, never
  //             overwritten by discovery during reconnect.
  //   Hint:     OPENPENCIL_MCP_SOCKET env var — resolved through
  //             getSocketPath() and readDiscoveryFile(); NOT treated as
  //             explicit, so the bridge can pick up a changed path from the
  //             discovery file after a server restart.
  const hasExplicitSocketPath = socketPathOverride !== undefined && socketPathOverride !== null
  // Track whether authToken was explicitly provided by the caller.
  // When false, the token is auto-discovered from the discovery file and
  // can be refreshed transparently on 401 without surfacing the error.
  const hasExplicitAuth = authToken !== undefined
  let resolvedAuthToken: string | null = authToken ?? null

  async function resolveAuthToken(): Promise<string | null> {
    if (hasExplicitAuth) return resolvedAuthToken
    if (resolvedAuthToken) return resolvedAuthToken
    const info = await readDiscoveryFile()
    if (info?.authToken) {
      resolvedAuthToken = info.authToken
    }
    return resolvedAuthToken
  }

  async function resolveTransport(): Promise<void> {
    // Already resolved
    if (transportMode) return

    // Try reading the discovery file
    const info = await readDiscoveryFile()

    // When the auth token was not explicitly provided, pick it up from the
    // discovery file whenever we re-read transport info. This ensures the
    // bridge picks up a new server-generated token after a restart without
    // waiting for a 401 response.
    if (!hasExplicitAuth && info?.authToken) {
      resolvedAuthToken = info.authToken
    }

    // When no Unix socket is available, prefer TCP via httpPort
    if (!platformHasUnixSockets()) {
      if (info?.httpPort) {
        resolvedHttpPort = info.httpPort
        transportMode = 'tcp'
        return
      }
      throw new Error('No MCP server discovery info found')
    }

    // Unix: prefer socket path from discovery file, fall back to default.
    // If no socket is available (TCP-only server), use TCP via httpPort.
    // The socketPath option (when provided directly by the caller) takes
    // precedence and is never overwritten by discovery.
    if (hasExplicitSocketPath && resolvedSocketPath) {
      // Caller explicitly provided a socket path — keep it, never overwrite
    } else if (info?.socketPath) {
      resolvedSocketPath = info.socketPath
    } else if (info?.httpPort) {
      // Server is TCP-only (no socket listener) — use TCP
      resolvedHttpPort = info.httpPort
      transportMode = 'tcp'
      return
    } else {
      resolvedSocketPath = await getSocketPath()
    }

    // Also capture httpPort as fallback
    if (info?.httpPort) {
      resolvedHttpPort = info.httpPort
    }

    // If the socket previously failed and TCP is available, use TCP
    // instead of retrying the same stale socket indefinitely.
    if (!hasExplicitSocketPath && socketFailed && resolvedHttpPort) {
      transportMode = 'tcp'
      return
    }

    transportMode = 'socket'
  }

  /**
   * Makes an HTTP request to the MCP server via socket or TCP.
   */
  function httpRequest(
    method: string,
    path: string,
    body?: Record<string, unknown>,
    timeoutMs = resolveStdioRPCTimeoutMs(body ?? {}),
    onRequest?: (req: ClientRequest) => void
  ): Promise<{ status: number; data: unknown; req: ClientRequest }> {
    return new Promise((resolve, reject) => {
      const bodyJSON = body ? JSON.stringify(body) : undefined
      const headers: Record<string, string> = {}
      if (bodyJSON) headers['Content-Type'] = 'application/json'
      if (resolvedAuthToken) headers.Authorization = `Bearer ${resolvedAuthToken}`

      let reqOpts: RequestOptions | null = null
      if (transportMode === 'socket' && resolvedSocketPath) {
        reqOpts = { socketPath: resolvedSocketPath, path, method, headers }
      } else if (transportMode === 'tcp' && resolvedHttpPort) {
        reqOpts = {
          hostname: '127.0.0.1',
          port: resolvedHttpPort,
          path,
          method,
          headers
        }
      }

      if (!reqOpts) {
        reject(new Error(DISCONNECTED_MESSAGE))
        return
      }

      const req = request(reqOpts, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf-8')
          let data: unknown
          try {
            data = JSON.parse(raw)
          } catch {
            data = raw
          }
          resolve({ status: res.statusCode ?? 200, data, req })
        })
        res.on('error', reject)
      })

      req.on('error', reject)
      onRequest?.(req)
      // Socket-level idle timeout to prevent indefinite hangs on
      // unresponsive connections. Set 5s shorter than the resolved outer
      // deadline so this fires deterministically first, producing a clear
      // "server unreachable" signal rather than racing with the outer timer.
      // If the outer sendRPC timer already rejected, the error handler
      // is a no-op (settled guard in attempt()).
      req.setTimeout(Math.max(1, timeoutMs - SOCKET_TIMEOUT_HEADROOM_MS), () => {
        req.destroy(new Error('Socket timeout'))
      })
      if (bodyJSON) req.write(bodyJSON)
      req.end()
    })
  }

  /**
   * Checks if the server is healthy and the browser is connected.
   */
  async function checkHealth(): Promise<{
    reachable: boolean
    appConnected: boolean
    authFailed: boolean
  }> {
    try {
      const { status, data } = await httpRequest('GET', '/health')
      if (status === 401) return { reachable: true, appConnected: false, authFailed: true }
      if (status !== 200) return { reachable: false, appConnected: false, authFailed: false }
      const health = data as { status?: string }
      return {
        reachable: health.status === 'ok' || health.status === 'no_app',
        appConnected: health.status === 'ok',
        authFailed: false
      }
    } catch {
      if (!hasExplicitSocketPath && transportMode === 'socket') socketFailed = true
      return { reachable: false, appConnected: false, authFailed: false }
    }
  }

  /**
   * Attempts to connect to the server. Retries with a fixed delay.
   */
  async function connect(): Promise<void> {
    if (closed) return
    try {
      await resolveTransport()
      if (!resolvedAuthToken) await resolveAuthToken()
    } catch {
      connectPromise = null
      scheduleReconnect()
      return
    }

    // close() may have been called while we were resolving transport.
    // oxlint-disable-next-line no-unnecessary-condition
    if (closed) return

    const { reachable, appConnected, authFailed } = await checkHealth()
    // oxlint-disable-next-line no-unnecessary-condition
    if (closed) return
    if (authFailed) {
      // Auth token is wrong — surface as an auth error rather than a generic
      // disconnect so the caller can prompt for a new token or re-read discovery.
      authFailure = true
      ready = false
      connectPromise = null
      // When using an auto-discovered token, clear it and transportMode so
      // the next reconnect re-reads the discovery file for a fresh token
      // instead of reusing the stale one (which would cause another 401 loop).
      if (!hasExplicitAuth) {
        resolvedAuthToken = null
        transportMode = null
      }
      scheduleReconnect()
      return
    }
    authFailure = false
    if (appConnected) {
      ready = true
      socketFailed = false
      connectPromise = null
      if (wasConnected) {
        onReconnect?.()
      } else {
        wasConnected = true
        onReady?.()
      }
      return
    }

    if (reachable) {
      // Server is up — we can send RPC requests and let the server
      // wait for the desktop app to connect.
      ready = true
      socketFailed = false
      connectPromise = null
      if (!wasConnected) {
        wasConnected = true
        onReady?.()
      }
      return
    }

    transportMode = null
    if (!hasExplicitSocketPath) resolvedSocketPath = null
    resolvedHttpPort = null
    connectPromise = null
    scheduleReconnect()
  }

  function scheduleReconnect() {
    if (closed) return
    clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(() => {
      connectPromise = connect()
    }, reconnectDelayMs)
    unrefTimer(reconnectTimer)
  }

  /**
   * Sends an RPC request to the MCP server.
   *
   * Routes through the /rpc HTTP endpoint, which proxies
   * the call to the connected browser.
   *
   * When using an auto-discovered auth token (hasExplicitAuth === false),
   * a 401 response triggers a transparent retry: the cached token is cleared,
   * the discovery file is re-read for a fresh token, and the request is
   * retried once. Only if the retry also fails is the error surfaced to the
   * caller. This makes server restarts with a new auto-generated token
   * seamless to the AI agent.
   */
  async function sendRPC(
    body: Record<string, unknown>,
    options: RPCSendOptions = {}
  ): Promise<unknown> {
    const signal = options.signal
    throwIfAborted(signal)
    // If not ready, await the in-flight connect() promise first — the
    // bridge may still be resolving transport. Only reject after that
    // completes and we're still not ready.
    const awaitReady = async (): Promise<void> => {
      if (!ready && connectPromise) await waitWithAbort(connectPromise, signal)
      throwIfAborted(signal)
      if (authFailure) throw new Error('Unauthorized: check OPENPENCIL_MCP_AUTH_TOKEN')
      if (!ready) throw new Error(DISCONNECTED_MESSAGE)
    }

    await awaitReady()
    throwIfAborted(signal)
    return new Promise((resolve, reject) => {
      let settled = false
      let activeRequest: ClientRequest | null = null
      const timeoutMs = resolveStdioRPCTimeoutMs(body)
      let cleanupAbort: () => void = () => undefined

      const settle = (action: () => void, destroyWith?: Error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        cleanupAbort()
        if (destroyWith && activeRequest && !activeRequest.destroyed) {
          // Close the transport as well: Bun's ClientRequest.destroy can reject the request
          // while leaving an unread response's socket alive.
          activeRequest.socket?.destroy(destroyWith)
          activeRequest.destroy(destroyWith)
        }
        activeRequest = null
        action()
      }

      const timer = setTimeout(() => {
        const error = new Error(rpcTimeoutMessage(timeoutMs))
        settle(() => reject(error), error)
      }, timeoutMs)

      const onAbort = () => {
        const error = abortError()
        settle(() => reject(error), error)
      }
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true })
        cleanupAbort = () => signal.removeEventListener('abort', onAbort)
      }

      /**
       * Performs one HTTP request attempt. `allowAuthRetry` controls whether
       * a 401 with an auto-discovered token triggers a re-read and retry.
       * It is set to `false` for the second attempt to prevent infinite loops.
       */
      function attempt(allowAuthRetry: boolean) {
        if (settled) return
        if (signal?.aborted) {
          onAbort()
          return
        }
        httpRequest('POST', '/rpc', body, timeoutMs, (req) => {
          if (settled || signal?.aborted) {
            req.destroy(abortError())
            return
          }
          activeRequest = req
        })
          .then(({ status, data, req }) => {
            if (activeRequest === req) activeRequest = null
            // If the overall RPC timeout fired while the request was in-flight,
            // the server may have already executed the tool. Destroying the
            // request only closes the TCP socket — it does not roll back any
            // server-side mutation. Callers must not assume that a timeout
            // means the operation was not executed.
            if (settled) {
              if (!req.destroyed) req.destroy()
              return undefined
            }

            if (status === 401) {
              if (allowAuthRetry && !hasExplicitAuth) {
                // Auto-discovered token may have rotated — re-read the
                // discovery file for a fresh token and retry transparently.
                // IMPORTANT: Do NOT clear the timer here — the retry must
                // still be protected by the overall RPC timeout.
                resolvedAuthToken = null
                void readDiscoveryFile()
                  .then((info) => {
                    if (settled) return undefined
                    if (signal?.aborted) {
                      onAbort()
                      return undefined
                    }
                    if (info?.authToken) {
                      resolvedAuthToken = info.authToken
                      // Keep existing transport mode (socket path / port
                      // doesn't change on server restart — only the token
                      // does). Retry exactly once with the new token.
                      attempt(false)
                      return undefined
                    }
                    authFailure = true
                    transportMode = null
                    if (!hasExplicitSocketPath) resolvedSocketPath = null
                    resolvedHttpPort = null
                    ready = false
                    scheduleReconnect()
                    settle(() => reject(new Error('Unauthorized')))
                    return undefined
                  })
                  .catch(() => {
                    if (settled) return
                    if (signal?.aborted) {
                      onAbort()
                      return
                    }
                    // Discovery read failed — stale transport state must be
                    // discarded so the bridge re-resolves on reconnect.
                    transportMode = null
                    if (!hasExplicitSocketPath) resolvedSocketPath = null
                    resolvedHttpPort = null
                    ready = false
                    scheduleReconnect()
                    settle(() => reject(new Error(DISCONNECTED_MESSAGE)))
                  })
                return undefined
              }

              // Explicit token was rejected (config error), or auto-retry
              // already failed — surface the error immediately.
              authFailure = true
              if (!hasExplicitAuth) {
                resolvedAuthToken = null
              }
              transportMode = null
              // Clear auto-discovered transport params so resolveTransport()
              // picks up fresh values from the discovery file on reconnect.
              if (!hasExplicitSocketPath) resolvedSocketPath = null
              resolvedHttpPort = null
              ready = false
              scheduleReconnect()
              settle(() => reject(new Error('Unauthorized: check OPENPENCIL_MCP_AUTH_TOKEN')))
              return undefined
            }

            if (status >= 400) {
              const errData = data as { error?: string }
              settle(() => reject(new Error(errData.error ?? `RPC failed with status ${status}`)))
              return undefined
            }
            settle(() => resolve(data))
            return undefined
          })
          .catch((error: unknown) => {
            if (settled) return
            if (signal?.aborted) {
              onAbort()
              return
            }
            if (!hasExplicitSocketPath && transportMode === 'socket') {
              socketFailed = true
            }
            transportMode = null
            // Clear auto-discovered transport params so resolveTransport()
            // picks up fresh values from the discovery file on reconnect.
            if (!hasExplicitSocketPath) resolvedSocketPath = null
            resolvedHttpPort = null
            ready = false
            scheduleReconnect()
            const requestError = isAbortError(error)
              ? toError(error)
              : new Error(DISCONNECTED_MESSAGE)
            settle(() => reject(requestError))
          })
      }

      attempt(true)
    })
  }

  /**
   * Stops the reconnect timer and marks the bridge as not ready.
   * Call this to cleanly shut down the bridge and prevent timer leaks.
   */
  function close(): void {
    closed = true
    clearTimeout(reconnectTimer)
    reconnectTimer = undefined
    ready = false
    connectPromise = null
  }

  // Start connection
  connectPromise = connect()

  return { sendRPC, close }
}
