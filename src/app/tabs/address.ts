import { isEqual, omit } from 'es-toolkit'
import { watch } from 'vue'
import type { LocationQuery, RouteLocationNormalizedLoaded, Router } from 'vue-router'

import { cloudDocumentAddress, openingCloudLink } from '@/app/cloud/integration'
import { isRoomId, parseRoomInput } from '@/app/collab/room/id'
import { activeRoom } from '@/app/collab/rooms'
import type { RoomSession } from '@/app/collab/session'

import { activeTab } from './index'

export const ROOM_ROUTE_PREFIX = '/rooms/'
/** Addresses of Cloud documents: a member's, and one of the community gallery. */
const CLOUD_DOCUMENT_PREFIXES = ['/documents/', '/community/']
/** The query a Cloud document's address adds, and leaving it takes away. */
const CLOUD_DOCUMENT_QUERY = ['version']

export type TabAddress = { path: string; query: LocationQuery }

export function roomRoutePath(roomId: string): string {
  return `${ROOM_ROUTE_PREFIX}${roomId}`
}

/**
 * The address for the active tab: its Cloud document's, its room's link, or `/` after
 * leaving either. A Cloud document's room is the server's relay channel, so its ID never goes in
 * the address. On `opening`, a document address stays for startup to open.
 */
export function tabAddressFor(
  roomId: string | null,
  cloud: { path: string; query: Record<string, string> } | null,
  current: TabAddress,
  opening = false
): TabAddress {
  const query = omit(current.query, CLOUD_DOCUMENT_QUERY)
  if (cloud) return { path: cloud.path, query: { ...query, ...cloud.query } }
  if (roomId && isRoomId(roomId)) return { path: roomRoutePath(roomId), query }
  if (current.path.startsWith(ROOM_ROUTE_PREFIX)) return { path: '/', query }
  const onCloudDocument = CLOUD_DOCUMENT_PREFIXES.some((prefix) => current.path.startsWith(prefix))
  if (onCloudDocument && !opening) return { path: '/', query }
  return current
}

/** Public room keys stay in fragments and leave the address when their room does. */
export function tabHashFor(
  room: Pick<RoomSession, 'roomId' | 'roomKey'> | null,
  isCloudDocument: boolean,
  current: Pick<RouteLocationNormalizedLoaded, 'path' | 'hash'>
): string {
  if (!isCloudDocument && room && isRoomId(room.roomId))
    return room.roomKey ? `#k=${room.roomKey}` : ''
  return current.path.startsWith(ROOM_ROUTE_PREFIX) || parseRoomInput(current.path) !== null
    ? ''
    : current.hash
}

/**
 * Keeps the address bar on the active tab: its Cloud document, with the version it shows, or its
 * shared room, and back to `/` for anything else, so a reload or a copied URL opens what is on
 * screen.
 */
export function syncTabAddress(router: Router, route: RouteLocationNormalizedLoaded): () => void {
  let first = true
  return watch(
    () => {
      const store = activeTab.value?.store
      return [
        activeRoom.value,
        store ? cloudDocumentAddress(store) : null,
        openingCloudLink.value
      ] as const
    },
    ([room, cloud, cloudOpening]) => {
      const current = { path: route.path, query: route.query }
      const next = tabAddressFor(room?.roomId ?? null, cloud, current, first || cloudOpening)
      const hash = tabHashFor(room ?? null, cloud !== null, route)
      first = false
      if (next.path === current.path && isEqual(next.query, current.query) && hash === route.hash)
        return
      void router.replace({ ...next, hash })
    },
    { immediate: true }
  )
}
