import { describe, expect, test, afterEach } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { type Server } from 'node:http'

import type { WebSocket, WebSocketServer } from 'ws'

import { createMCPAccess } from '#mcp/auth'
import { createBrowserRPCBridge } from '#mcp/browser-rpc'

import { setupWsPair, AUTH_TOKEN, registerBrowser, RPC_BODY } from './fixture'

describe('BrowserRpcBridge transport authority', () => {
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

  test('response from non-browser WebSocket is ignored (ws guard)', async () => {
    // Set up two independent WS pairs: one for the browser, one for a
    // non-browser client (e.g. a stdio bridge).
    const browserPair = await setupWsPair()
    track(browserPair)
    const clientPair = await setupWsPair()
    track(clientPair)

    const bridge = createBrowserRPCBridge({
      access: createMCPAccess(AUTH_TOKEN, null),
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
      access: createMCPAccess(AUTH_TOKEN, null),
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

  test('accepts plugin tool invalidation only from the active registered browser', async () => {
    const browserPair = await setupWsPair()
    track(browserPair)
    const otherPair = await setupWsPair()
    track(otherPair)
    const revisions: Array<string | undefined> = []
    const bridge = createBrowserRPCBridge({
      access: createMCPAccess(AUTH_TOKEN, null),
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

  test('ignores malformed JSON but closes sockets that send malformed messages', async () => {
    const bridge = createBrowserRPCBridge({
      access: createMCPAccess(AUTH_TOKEN, null),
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
