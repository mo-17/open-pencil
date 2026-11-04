import { accountSession } from './client'

export function initializeAccountNavigation() {
  const link = document.querySelector<HTMLAnchorElement>('[data-account-link]')
  if (!link) return
  void accountSession()
    .then((user) => {
      if (user) {
        link.textContent = '我的账号'
        link.href = '/marketplace/account/'
      }
      return undefined
    })
    .catch(() => {
      /* Public catalog browsing stays available when accounts are offline. */
    })
}
