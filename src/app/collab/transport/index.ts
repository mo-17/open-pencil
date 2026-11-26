import type { JoinCollabRoom } from '@open-pencil/collab'

import { usesTestCollabTransport } from './policy'
import { joinTestCollabRoom } from './test'
import { joinTrysteroCollabRoom } from './trystero'

export const joinCollabRoom: JoinCollabRoom = (roomId, options) =>
  usesTestCollabTransport() ? joinTestCollabRoom(roomId) : joinTrysteroCollabRoom(roomId, options)

export type { CollabActionReceiver, CollabRoomTransport, JoinCollabRoom } from '@open-pencil/collab'
