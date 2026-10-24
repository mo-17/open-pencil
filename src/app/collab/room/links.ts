import * as v from 'valibot'

import { parseRoomInvite } from '@/app/collab/room/id'
import { bindDesktopLinkQueue } from '@/app/tauri/link-queue'
/** Desktop events and commands for keyed room links (`desktop/src/lib.rs`). */
export const ROOM_LINKS_EVENT = 'open-room-links'
const TAKE_PENDING_ROOMS = 'take_pending_rooms'

export function roomLinkURL(roomId: string, key: string): string {
  const invite = parseRoomInvite(`${roomId}#k=${key}`)
  if (!invite || invite.roomId !== roomId || invite.key !== key)
    throw new Error('Invalid room invitation')
  return `openpencil://join?room=${encodeURIComponent(roomId)}#k=${encodeURIComponent(key)}`
}

/**
 * Drains complete `roomId#k=key` invitations from native memory at startup and while running.
 * Native code validates the ID and key; `open` validates them again before joining.
 */
export function bindDesktopRoomLinks(open: (roomId: string) => void): Promise<() => void> {
  return bindDesktopLinkQueue({
    event: ROOM_LINKS_EVENT,
    command: TAKE_PENDING_ROOMS,
    schema: v.string(),
    label: 'Room link',
    open
  })
}
