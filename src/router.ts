import { createRouter, createWebHistory } from 'vue-router'

import StorageView from './views/StorageView.vue'
import WorkspaceView from './views/WorkspaceView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: WorkspaceView },
    { path: '/storage', component: StorageView },
    { path: '/demo', component: WorkspaceView, meta: { demo: true } },
    { path: '/share/:roomId', component: WorkspaceView },
    // Cloud invitations and links; the app takes their secret out of the address on start.
    { path: '/cloud/invitations/:invitationId', component: WorkspaceView },
    { path: '/cloud/share/:shareId', component: WorkspaceView },
    // A Cloud document, or one of its versions, for whoever signs in with access to it.
    { path: '/cloud/documents/:documentId', component: WorkspaceView }
  ]
})

export default router
