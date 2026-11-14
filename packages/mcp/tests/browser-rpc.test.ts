import { describe, expect, test, afterEach } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'

import * as v from 'valibot'
import { WebSocket, WebSocketServer } from 'ws'

import { createBrowserRPCBridge } from '#mcp/browser-rpc'

const BridgeMessage = v.pipe(
  v.string(),
  v.parseJson(),
  v.looseObject({
    type: v.optional(v.string()),
    id: v.optional(v.string()),
    command: v.optional(v.string())
  })
)

const AUTH_TOKEN = 'test-bridge-token'
const RPC_BODY = { command: 'get_current_page' }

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

function within<T>(promise: Promise<T>, label: string, timeoutMs = 2_000): Promise<T> {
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
async function setupWsPair(): Promise<{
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
async function registerBrowser(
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

describe('BrowserRpcBridge reconnection', () => {
  const servers: { httpServer: Server; wss: WebSocketServer }[] = []

  afterEach(() => {
    for (const s of servers) {
      s.wss.close()
      s.httpServer.close()
    }
    servers.length = 0
  })

  function track(srv: { httpServer: Server; wss: WebSocketServer }) {
    servers.push(srv)
  }

  test('rejects pending requests from a disconnected browser on reconnect', async () => {
    const pairA = await setupWsPair()
    track(pairA)
    const pairB = await setupWsPair()
    track(pairB)

    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined
    })

    // Register the old browser
    await registerBrowser(pairA.serverWs, pairA.clientWs, bridge)

    // Send an RPC — goes to old browser (no response, sits in pending map).
    // Attach .catch() immediately to prevent unhandled rejection when
    // rejectAllPending fires during registerBrowser below.
    const rpcPromise = bridge.sendRPC(RPC_BODY)

    // A new browser reconnects on a different WS connection.
    // This triggers rejectAllPending() inside registerBrowser.
    const start = Date.now()
    await registerBrowser(pairB.serverWs, pairB.clientWs, bridge)

    // Assert the rejection directly instead of sleeping for handler propagation.
    await expect(rpcPromise).rejects.toThrow('Browser reconnected')
    const elapsed = Date.now() - start
    expect(elapsed).toBeLessThan(5_000)
  })

  test('does not forward a preflighted request after browser authority replacement', async () => {
    const pairA = await within(setupWsPair(), 'first WebSocket pair')
    track(pairA)
    const pairB = await within(setupWsPair(), 'replacement WebSocket pair')
    track(pairB)

    let finishPreflight: () => void = () => undefined
    const preflightGate = new Promise<void>((resolve) => {
      finishPreflight = resolve
    })
    let markLookupComplete: () => void = () => undefined
    const lookupComplete = new Promise<void>((resolve) => {
      markLookupComplete = resolve
    })
    let connectedCount = 0
    let markReplacementRegistered: () => void = () => undefined
    const replacementRegistered = new Promise<void>((resolve) => {
      markReplacementRegistered = resolve
    })
    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: (connected) => {
        if (connected && (connectedCount += 1) === 2) markReplacementRegistered()
      },
      requestPreflight: async (body, sendRPC) => {
        if (body.command !== 'save_file') return body
        const listed = (await sendRPC({
          command: 'list_documents',
          args: {}
        })) as {
          result?: { documents?: Array<{ id?: string; path?: string }> }
        }
        const selected = listed.result?.documents?.[0]
        markLookupComplete()
        await preflightGate
        return {
          ...body,
          args: { document_id: selected?.id, path: selected?.path }
        }
      }
    })

    await within(
      registerBrowser(pairA.serverWs, pairA.clientWs, bridge),
      'first browser registration'
    )
    pairA.clientWs.on('message', (raw: Buffer) => {
      const message = v.parse(BridgeMessage, raw.toString())
      if (message.type === 'request' && message.command === 'list_documents') {
        pairA.clientWs.send(
          JSON.stringify({
            type: 'response',
            id: message.id,
            ok: true,
            result: {
              documents: [{ id: 'tab-1', path: '/safe/old.fig', active: true }]
            }
          })
        )
      }
    })

    const replacementRequests: string[] = []
    pairB.clientWs.on('message', (raw: Buffer) => {
      const message = v.parse(BridgeMessage, raw.toString())
      if (message.type === 'request' && message.command) {
        replacementRequests.push(message.command)
      }
    })

    const savePromise = bridge.sendRPC({ command: 'save_file', args: {} })
    try {
      await within(lookupComplete, 'preflight lookup')
      await within(
        registerBrowser(pairB.serverWs, pairB.clientWs, bridge),
        'replacement helper registration'
      )
      await within(replacementRegistered, 'replacement registration')

      const outcome = within(
        savePromise.then(
          (value) => ({ value }),
          (error: unknown) => ({ error })
        ),
        'authority outcome'
      )
      finishPreflight()
      const result = await outcome
      expect('error' in result ? result.error : undefined).toBeInstanceOf(Error)
      expect('error' in result ? (result.error as Error).message : '').toBe(
        'OpenPencil browser authority changed during RPC preflight'
      )
    } finally {
      finishPreflight()
    }
    expect(replacementRequests).not.toContain('save_file')
  })

  test('keeps connection waiters pending across browser reconnects', async () => {
    const pair = await setupWsPair()
    track(pair)

    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined
    })

    // Register the browser
    await registerBrowser(pair.serverWs, pair.clientWs, bridge)

    // Close the client side — this should trigger serverWs 'close'
    // which calls bridge.handleClose(). Connection waiters must remain
    // pending here.
    pair.clientWs.close()
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200)
    })

    // sendRPC enters waitForConnection() because browserWs is null.
    // The waiter should survive handleClose and stay pending.
    const rpcPromise = bridge.sendRPC(RPC_BODY)
    // Consume the eventual rejection (after APP_WAIT_TIMEOUT) to prevent
    // an unhandled rejection after the test ends — handleClose intentionally
    // does NOT reject connectionWaiters, so the promise will reject on timeout.
    void rpcPromise.catch(() => undefined)

    try {
      // Race the waiter against a short timeout — if handleClose wrongly
      // rejects waiters, rpcPromise would settle quickly.
      const raceOutcome = await Promise.race([
        rpcPromise.then(
          (v) => ({ settled: true, value: v }) as const,
          (e) => ({ settled: true, error: (e as Error).message }) as const
        ),
        new Promise<{ settled: false }>((resolve) => {
          setTimeout(() => resolve({ settled: false }), 500)
        })
      ])

      expect(raceOutcome.settled).toBe(false)
    } finally {
      bridge.close()
    }
  })

  test('connection waiters resolved when browser reconnects after close', async () => {
    const pairA = await setupWsPair()
    track(pairA)

    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined
    })

    // Register initial browser
    await registerBrowser(pairA.serverWs, pairA.clientWs, bridge)

    // Close client — triggers serverWs 'close', bridge.handleClose,
    // browserWs set to null, browserRegistered = false
    pairA.clientWs.close()
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200)
    })

    // sendRPC enters waitForConnection
    const rpcPromise = bridge.sendRPC(RPC_BODY)
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50)
    })

    // A new browser connects
    const pairB = await setupWsPair()
    track(pairB)

    const serverWsB = pairB.serverWs
    const clientWsB = pairB.clientWs

    // Wire server-side message/close handlers
    serverWsB.on('message', (raw: Buffer) => {
      const data = Buffer.from(raw as Buffer).toString('utf-8')
      bridge.handleMessage(data, serverWsB)
    })
    serverWsB.on('close', () => bridge.handleClose(serverWsB))

    // Set up client-side handler to respond to incoming RPC requests.
    // Must match the protocol: handleClientRequest sends
    //   { type: 'response', id, ok: true, ...responsePayload(result) }
    // where responsePayload spreads result fields directly (not under a
    // "result" key). handleBrowserResponse then strips type/id via
    // stripEnvelope, so sendRPC resolves with { ok: true, ...result }.
    clientWsB.on('message', (raw: Buffer) => {
      const msg = JSON.parse(raw.toString())
      if (msg.type === 'request') {
        clientWsB.send(
          JSON.stringify({
            type: 'response',
            id: msg.id,
            ok: true,
            connected: true
          })
        )
      }
    })

    // Bridge sends register prompt through serverWsB to clientWsB
    bridge.handleConnection(serverWsB)

    // Client receives the register prompt and sends the known token
    const regRaw: Buffer = await new Promise<Buffer>((resolve) => {
      clientWsB.once('message', resolve)
    })
    const reg = JSON.parse(regRaw.toString())
    expect(reg.type).toBe('register')
    clientWsB.send(JSON.stringify({ type: 'register', token: AUTH_TOKEN }))

    // The echo triggers registerBrowser() which resolves the waiter,
    // re-sends the pending RPC, and resolves rpcPromise.
    const result = await rpcPromise
    expect(result).toEqual({ ok: true, connected: true })
  }, 5_000)

  test('sendRPC rejects after timeout when browser never connects', async () => {
    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined,
      appWaitTimeoutMs: 50
    })

    // No browser registered — sendRPC rejects with APP_NOT_CONNECTED.
    await expect(bridge.sendRPC(RPC_BODY)).rejects.toThrow('OpenPencil app is not connected')
  })

  test('response from non-browser WebSocket is ignored (ws guard)', async () => {
    // Set up two independent WS pairs: one for the browser, one for a
    // non-browser client (e.g. a stdio bridge).
    const browserPair = await setupWsPair()
    track(browserPair)
    const clientPair = await setupWsPair()
    track(clientPair)

    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined
    })

    // Register the browser
    await registerBrowser(browserPair.serverWs, browserPair.clientWs, bridge)

    // Also wire the non-browser client into the bridge so it can send
    // messages via handleMessage (simulating a stdio bridge WS).
    // Authenticate it first so handleMessage doesn't reject at the auth gate.
    clientPair.serverWs.on('message', (raw: Buffer) => {
      const data = Buffer.from(raw as Buffer).toString('utf-8')
      bridge.handleMessage(data, clientPair.serverWs)
    })
    bridge.handleConnection(clientPair.serverWs)
    await new Promise<void>((resolve) => {
      clientPair.clientWs.send(JSON.stringify({ type: 'auth', token: AUTH_TOKEN }))
      // Wait briefly for the auth message to be processed
      clientPair.clientWs.once('message', () => resolve())
    })

    // Capture the request ID from the browser side. Set up the listener
    // BEFORE sending the RPC to avoid a race where the request message
    // arrives before the handler is attached.
    const capturedIdPromise = new Promise<string>((resolve) => {
      browserPair.clientWs.on('message', function handler(raw: Buffer) {
        const msg = JSON.parse(raw.toString())
        if (msg.type === 'request') {
          browserPair.clientWs.off('message', handler)
          resolve(msg.id)
        }
      })
    })

    // Send an RPC — it goes to the real browser.
    const rpcPromise = bridge.sendRPC(RPC_BODY)

    const capturedId = await capturedIdPromise

    // Have the non-browser client inject a fake response with a random UUID.
    // The ws guard (browserWs !== ws) fires because the message arrives from
    // a non-browser WebSocket — it returns before pending.get(msg.id) is
    // reached. The matching-UUID case is tested in the next test.
    const fakeId = randomUUID()
    clientPair.clientWs.send(
      JSON.stringify({
        type: 'response',
        id: fakeId,
        ok: true,
        result: 'fake'
      })
    )

    // Give the fake message time to be processed
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50)
    })

    // Now send the legitimate browser response
    browserPair.clientWs.send(
      JSON.stringify({
        type: 'response',
        id: capturedId,
        ok: true,
        real: true
      })
    )

    // The RPC should resolve with the real browser's response, not the
    // fake one. The ws guard ensures responses from non-browser sockets
    // are silently dropped.
    const result = await rpcPromise
    expect(result).toEqual({ ok: true, real: true })
  })

  test('response with matching UUID from non-browser WebSocket is rejected by ws guard', async () => {
    // This test specifically exercises the browserWs !== ws guard with
    // a matching request UUID, which is the more dangerous attack vector.
    const browserPair = await setupWsPair()
    track(browserPair)
    const attackerPair = await setupWsPair()
    track(attackerPair)

    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined
    })

    // Register the browser
    await registerBrowser(browserPair.serverWs, browserPair.clientWs, bridge)

    // Wire the attacker's WS into the bridge so it can send messages.
    // Authenticate it first so handleMessage doesn't reject at the auth gate,
    // ensuring the ws-guard logic is actually tested.
    attackerPair.serverWs.on('message', (raw: Buffer) => {
      const data = Buffer.from(raw as Buffer).toString('utf-8')
      bridge.handleMessage(data, attackerPair.serverWs)
    })
    bridge.handleConnection(attackerPair.serverWs)
    await new Promise<void>((resolve) => {
      attackerPair.clientWs.send(JSON.stringify({ type: 'auth', token: AUTH_TOKEN }))
      attackerPair.clientWs.once('message', () => resolve())
    })

    // Set up the message listener BEFORE sending the RPC to avoid a race
    // where the request arrives before the handler is attached.
    const capturedIdPromise = new Promise<string>((resolve) => {
      browserPair.clientWs.on('message', function handler(raw: Buffer) {
        const msg = JSON.parse(raw.toString())
        if (msg.type === 'request') {
          browserPair.clientWs.off('message', handler)
          resolve(msg.id)
        }
      })
    })

    // Send an RPC — it goes to the real browser.
    const rpcPromise = bridge.sendRPC(RPC_BODY)

    const capturedId = await capturedIdPromise
    expect(capturedId).toBeTruthy()
    const requestId = capturedId

    // The attacker sends a fake response with the REAL request UUID
    // from a different WebSocket. The browserWs !== ws guard must
    // prevent this from resolving the pending request.
    attackerPair.clientWs.send(
      JSON.stringify({
        type: 'response',
        id: requestId,
        ok: true,
        injected: true
      })
    )

    // Give the fake message time to be processed
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50)
    })

    // Now the real browser responds
    browserPair.clientWs.send(
      JSON.stringify({
        type: 'response',
        id: requestId,
        ok: true,
        legitimate: true
      })
    )

    // The RPC must resolve with the real browser's response, proving
    // the attacker's injection was ignored by the ws guard.
    const result = (await rpcPromise) as {
      legitimate?: boolean
      injected?: boolean
    }
    expect(result.legitimate).toBe(true)
    expect(result.injected).toBeUndefined()
  })

  test('forwards authenticated progress and sends cancellation to the active browser request', async () => {
    const pair = await setupWsPair()
    track(pair)
    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined
    })
    await registerBrowser(pair.serverWs, pair.clientWs, bridge)

    const progress: unknown[] = []
    let requestId = ''
    const cancelled = new Promise<string>((resolve) => {
      pair.clientWs.on('message', (raw: Buffer) => {
        const message = v.parse(BridgeMessage, raw.toString())
        if (message.type === 'request' && message.id) {
          requestId = message.id
          pair.clientWs.send(
            JSON.stringify({
              type: 'progress',
              id: message.id,
              progress: { phase: 'render', completed: 1, total: 3 }
            })
          )
        } else if (message.type === 'cancel' && message.id) {
          resolve(message.id)
        }
      })
    })
    const controller = new AbortController()
    const outcome = bridge
      .sendRPC(RPC_BODY, {
        signal: controller.signal,
        onProgress: (value) => progress.push(value)
      })
      .catch((error: Error) => error)

    for (let index = 0; index < 100 && progress.length === 0; index++) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 5)
      })
    }
    expect(progress).toEqual([{ phase: 'render', completed: 1, total: 3 }])
    controller.abort()
    expect(await cancelled).toBe(requestId)
    const error = await outcome
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).name).toBe('AbortError')
  })

  test('sends cancellation to the browser when an RPC reaches its deadline', async () => {
    const pair = await setupWsPair()
    track(pair)
    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined,
      resolveTimeoutMs: () => 10
    })
    await registerBrowser(pair.serverWs, pair.clientWs, bridge)

    let requestId = ''
    const cancelled = new Promise<string>((resolve) => {
      pair.clientWs.on('message', (raw: Buffer) => {
        const message = v.parse(BridgeMessage, raw.toString())
        if (message.type === 'request' && message.id) requestId = message.id
        if (message.type === 'cancel' && message.id) resolve(message.id)
      })
    })

    const outcome = bridge.sendRPC(RPC_BODY).catch((error: Error) => error)
    expect(await cancelled).toBe(requestId)
    const error = await outcome
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('RPC timeout (0.01s)')
  })

  test('accepts plugin tool invalidation only from the active registered browser', async () => {
    const browserPair = await setupWsPair()
    track(browserPair)
    const otherPair = await setupWsPair()
    track(otherPair)
    const revisions: Array<string | undefined> = []
    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined,
      onPluginToolsChanged: (revision) => revisions.push(revision)
    })
    await registerBrowser(browserPair.serverWs, browserPair.clientWs, bridge)

    // Wire a second authenticated forwarding client without registering it as
    // the authoritative desktop browser.
    otherPair.serverWs.on('message', (raw: Buffer) => {
      bridge.handleMessage(Buffer.from(raw).toString('utf-8'), otherPair.serverWs)
    })
    bridge.handleConnection(otherPair.serverWs)
    await new Promise<Buffer>((resolve) => {
      otherPair.clientWs.once('message', resolve)
    })
    otherPair.clientWs.send(JSON.stringify({ type: 'auth', token: AUTH_TOKEN }))
    otherPair.clientWs.send(
      JSON.stringify({
        type: 'plugin_tools_changed',
        revision: 'untrusted-revision'
      })
    )

    browserPair.clientWs.send(
      JSON.stringify({
        type: 'plugin_tools_changed',
        revision: 'trusted-revision'
      })
    )
    for (let index = 0; index < 100 && revisions.length === 0; index++) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 5)
      })
    }
    expect(revisions).toEqual(['trusted-revision'])
  })

  test('tells the app to cancel a call it did not answer in time', async () => {
    const pair = await setupWsPair()
    track(pair)
    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined,
      rpcTimeoutMs: 50
    })
    await registerBrowser(pair.serverWs, pair.clientWs, bridge)
    const received = new Map<string, Record<string, unknown>>()
    const cancelled = new Promise<void>((resolve) => {
      pair.clientWs.on('message', (raw) => {
        const message = JSON.parse(String(raw))
        received.set(message.type, message)
        if (message.type === 'cancel') resolve()
      })
    })

    await expect(bridge.sendRPC(RPC_BODY)).rejects.toThrow('RPC timeout')
    await cancelled
    expect(received.get('cancel')).toEqual({ type: 'cancel', id: received.get('request')?.id })
  })

  test('ignores malformed JSON but closes sockets that send malformed messages', async () => {
    const bridge = createBrowserRPCBridge({
      authToken: AUTH_TOKEN,
      onConnectionChange: () => undefined
    })
    const closed = (ws: WebSocket) =>
      new Promise<void>((resolve) => {
        ws.once('close', () => resolve())
      })

    const pair = await setupWsPair()
    track(pair)
    pair.serverWs.on('message', (raw: Buffer) => {
      bridge.handleMessage(raw.toString(), pair.serverWs)
    })
    pair.clientWs.send('{not json')
    pair.clientWs.send(JSON.stringify({ type: 'register', token: AUTH_TOKEN }))
    for (let i = 0; i < 200 && !bridge.isConnected(); i++) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 5)
      })
    }
    expect(bridge.isConnected()).toBe(true)
    const arrayClosed = closed(pair.clientWs)
    pair.clientWs.send('[]')
    await arrayClosed

    const mistyped = await setupWsPair()
    track(mistyped)
    mistyped.serverWs.on('message', (raw: Buffer) => {
      bridge.handleMessage(raw.toString(), mistyped.serverWs)
    })
    const tokenClosed = closed(mistyped.clientWs)
    mistyped.clientWs.send(JSON.stringify({ type: 'auth', token: 42 }))
    await tokenClosed
  })
})
