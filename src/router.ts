import { createRouter, createWebHistory } from 'vue-router'

import { parseRoomInvite } from './app/collab/room/id'
import StorageView from './views/StorageView.vue'
import WorkspaceView from './views/WorkspaceView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: WorkspaceView },
    { path: '/storage', component: StorageView },
    { path: '/demo', component: WorkspaceView, meta: { demo: true } },
    // A peer-to-peer room, joined by its ID.
    { path: '/rooms/:roomId', component: WorkspaceView },
    // Cloud invitations and links; the app takes their secret out of the address on start.
    { path: '/invitations/:invitationId', component: WorkspaceView },
    {
      path: '/share/:shareId',
      component: WorkspaceView,
      beforeEnter: (to) => {
        const legacyRoom = parseRoomInvite(to.fullPath)
        if (legacyRoom)
          return { path: `/rooms/${legacyRoom.roomId}`, query: to.query, hash: to.hash }
        return true
      }
    },
    // A Cloud document, or one of its versions, for whoever signs in with access to it.
    { path: '/documents/:documentId', component: WorkspaceView },
    // A document of the server's community gallery, which anyone opens read-only; its page on the
    // server, `/community/:documentId`, links here.
    { path: '/community/:documentId/open', component: WorkspaceView }
  ]
})

export default router
