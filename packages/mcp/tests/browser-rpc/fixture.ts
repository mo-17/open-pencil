import { expect } from 'bun:test'
import { createServer, type Server } from 'node:http'

import * as v from 'valibot'
import { WebSocket, WebSocketServer } from 'ws'

import type { createBrowserRPCBridge } from '#mcp/browser-rpc'

export const BridgeMessage = v.pipe(
  v.string(),
  v.parseJson(),
  v.looseObject({
    type: v.optional(v.string()),
    id: v.optional(v.string()),
    command: v.optional(v.string())
  })
)

export const AUTH_TOKEN = 'test-bridge-token'

export const RPC_BODY = { command: 'get_current_page' }

/**
 * Create a temporary WebSocket server.
 */
function createWsServer(): Promise<{
  httpServer: Server
  wss: WebSocketServer
  url: string
}> {
  return new Promise((resolve, reject) => {
    const httpServer = createServer()
    const wss = new WebSocketServer({ noServer: true })

    httpServer.on('upgrade', (request, socket, head) => {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request)
      })
    })

    httpServer.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      resolve({ httpServer, wss, url: `ws://127.0.0.1:${port}` })
    })
    httpServer.on('error', reject)
  })
}

/**
 * Connect a WebSocket client.
 */
function connectClient(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    ws.on('open', () => resolve(ws))
    ws.on('error', reject)
  })
}

export function within<T>(promise: Promise<T>, label: string, timeoutMs = 2_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer)
    }),
    new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), timeoutMs)
    })
  ])
}

/**
 * Set up a connected pair: one client-side WS and one server-side WS.
 *
 * IMPORTANT: The 'connection' handler is registered BEFORE the client
 * connects, because wss emits 'connection' during the upgrade handshake
 * (before the client receives its 'open' event). Any code that awaits
 * connectClient() first and then registers the connection handler will
 * miss the event.
 */
export async function setupWsPair(): Promise<{
  serverWs: WebSocket
  clientWs: WebSocket
  wss: WebSocketServer
  httpServer: Server
}> {
  const srv = await createWsServer()

  const serverWsPromise = new Promise<WebSocket>((resolve) => {
    srv.wss.on('connection', resolve)
  })

  const clientWs = await connectClient(srv.url)
  const serverWs = await serverWsPromise

  return { serverWs, clientWs, wss: srv.wss, httpServer: srv.httpServer }
}

/**
 * Register a server-side WebSocket as the browser on the bridge.
 * Mirrors the wiring in server.ts -> wireConnectionHandling.
 *
 * Bridge handleConnection sends { type: 'register', token } through the
 * server-side WS to the browser. We receive it on the client side and
 * echo it back through the same WS pair.
 */
export async function registerBrowser(
  serverWs: WebSocket,
  clientWs: WebSocket,
  bridge: ReturnType<typeof createBrowserRPCBridge>
): Promise<void> {
  // Wire message + close handlers the same way server.ts does
  serverWs.on('message', (raw: Buffer) => {
    const data = Buffer.from(raw as Buffer).toString('utf-8')
    bridge.handleMessage(data, serverWs)
  })
  serverWs.on('close', () => bridge.handleClose(serverWs))

  // Arm the listener before handleConnection sends the prompt; loopback
  // delivery can otherwise beat a listener registered after the send.
  const registerPrompt = new Promise<Buffer>((resolve) => {
    clientWs.once('message', resolve)
  })
  bridge.handleConnection(serverWs)

  // Client receives the register prompt
  const raw = await registerPrompt
  const msg = JSON.parse(raw.toString())
  expect(msg.type).toBe('register')

  // The browser app sends the register message with the known token.
  // It gets the token from the discovery file or Vite env, not from the prompt.
  clientWs.send(JSON.stringify({ type: 'register', token: AUTH_TOKEN }))

  // Wait for the bridge to process the register message by observing
  // the onConnectionChange callback (isConnected becomes true).
  // Use a one-shot polling approach to avoid the no-multiple-resolved
  // lint rule that flags setInterval-based resolve patterns.
  for (let i = 0; i < 200; i++) {
    if (bridge.isConnected()) break
    await new Promise<void>((r) => {
      setTimeout(r, 5)
    })
  }
  expect(bridge.isConnected()).toBe(true)
}
