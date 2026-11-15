import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'

/** Two-browser collaboration: a local WebSocket relay and peers connected through it. */
export const ROOM_ID = 'e2ecollaborationroom000000000000'
/** A second room, for a peer in two rooms at once. */
export const SECOND_ROOM_ID = 'e2ecollaborationroom111111111111'

export { startRelay, type TestRelay } from './test-relay'

export type Peer = {
  context: BrowserContext
  page: Page
  canvas: CanvasHelper
}

/** The app URL for a path, on the test transport through the given relay. */
export function relayURLFor(path: string, relayURL: string): string {
  const url = new URL(path, 'http://fixture.invalid')
  url.searchParams.set('test', '')
  url.searchParams.set('collabTransport', 'test')
  url.searchParams.set('collabRelay', relayURL)
  return `${url.pathname}${url.search}${url.hash}`
}

export function roomLinkPath(roomId = ROOM_ID): string {
  return `/rooms/${roomId}`
}

/**
 * A browser with the app open at `path`: `/` by default, or a share link. A share link shows the
 * room's screen instead of a canvas until the room's document arrives, so only `/` waits for the
 * canvas.
 */
export async function createPeer(
  browser: Browser,
  name: string,
  relayURL: string,
  { path = '/' }: { path?: string } = {}
): Promise<Peer> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  try {
    const page = await context.newPage()
    await page.goto(relayURLFor(path, relayURL))
    await page.waitForFunction(() => window.openPencil?.test?.collab !== undefined)
    await page.evaluate(
      (localName) => window.openPencil?.test?.collab?.setLocalName(localName),
      name
    )
    const canvas = new CanvasHelper(page)
    if (path === '/') await canvas.waitForInit()
    canvas.errors.length = 0
    return { context, page, canvas }
  } catch (error) {
    await context.close()
    throw error
  }
}

export function collaborationErrors(peer: Peer): string[] {
  return peer.canvas.errors.filter((error) => !error.includes('127.0.0.1:7600'))
}

/** Joins the room in a tab of its own, as pasting its link does. */
export async function connect(peer: Peer, invite: string) {
  await peer.page.evaluate((input) => {
    const collab = window.openPencil?.test?.collab
    if (!collab) throw new Error('Collaboration bridge unavailable')
    if (!collab.connect(input)) throw new Error('Room invitation rejected')
  }, invite)
}

/** Shares through the app, then reads its actual random-key invitation from the address bar. */
export async function share(peer: Peer, roomId = ROOM_ID) {
  await peer.page.evaluate((id) => {
    const collab = window.openPencil?.test?.collab
    if (!collab) throw new Error('Collaboration bridge unavailable')
    collab.share(id)
  }, roomId)
  await expect
    .poll(() =>
      peer.page.evaluate((path) => {
        const key = new URLSearchParams(location.hash.slice(1)).get('k')
        return location.pathname === path && key !== null && /^[a-z0-9]{48}$/.test(key)
      }, roomLinkPath(roomId))
    )
    .toBe(true)
  const url = new URL(peer.page.url())
  return `${url.pathname}${url.hash}`
}

/** The active tab's room status, from the test bridge. */
export function roomStatus(peer: Peer) {
  return peer.page.evaluate(() => window.openPencil?.test?.collab?.status() ?? null)
}
