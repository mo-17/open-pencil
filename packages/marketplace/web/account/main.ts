import { accountOperation, accountSession } from './client'

type Mode = 'login' | 'register' | 'forgot' | 'resend' | 'verify' | 'reset'

function element<Type extends HTMLElement>(selector: string, type: new () => Type): Type {
  const node = document.querySelector(selector)
  if (!(node instanceof type)) throw new Error('账号页面加载不完整，请刷新。')
  return node
}
const form = element('#account-form', HTMLFormElement)
const status = element('#account-status', HTMLElement)
const submit = element('#account-submit', HTMLButtonElement)
const password = element('#account-password', HTMLInputElement)
const email = element('#account-email', HTMLInputElement)
const name = element('#account-name', HTMLInputElement)
const profile = element('#account-profile', HTMLElement)
const config: Record<Mode, { title: string; description: string; submit: string }> = {
  login: { title: '邮箱登录', description: '欢迎回来，使用邮箱和密码继续。', submit: '登录' },
  register: {
    title: '注册账号',
    description: '注册后请先验证邮箱，再登录。',
    submit: '注册并发送验证邮件'
  },
  forgot: {
    title: '找回密码',
    description: '输入注册邮箱，接收密码重设链接。',
    submit: '发送重设邮件'
  },
  resend: {
    title: '重发验证邮件',
    description: '输入注册邮箱，重新接收验证链接。',
    submit: '发送验证邮件'
  },
  verify: {
    title: '验证你的邮箱',
    description: '点击下方按钮完成验证。链接有效期为 30 分钟。',
    submit: '确认验证邮箱'
  },
  reset: {
    title: '设置新密码',
    description: '设置 12–128 位新密码，原有登录会话将退出。',
    submit: '保存新密码'
  }
}
let mode: Mode = 'login'
let token = ''
let busy = false
let viewRevision = 0
function setMode(next: Mode) {
  if (busy) return
  viewRevision++
  mode = next
  status.textContent = ''
  profile.hidden = true
  form.hidden = false
  element('.account-tabs', HTMLElement).hidden = false
  element('#account-links', HTMLElement).hidden = false
  form.reset()
  element('#account-title', HTMLElement).textContent = config[mode].title
  element('#account-description', HTMLElement).textContent = config[mode].description
  submit.textContent = config[mode].submit
  const hasPassword = ['login', 'register', 'reset'].includes(mode)
  element('#name-field', HTMLElement).hidden = mode !== 'register'
  name.required = mode === 'register'
  element('#email-field', HTMLElement).hidden = mode === 'verify' || mode === 'reset'
  email.required = mode !== 'verify' && mode !== 'reset'
  element('#password-field', HTMLElement).hidden = !hasPassword
  element('#reveal-field', HTMLElement).hidden = !hasPassword
  password.required = hasPassword
  password.type = 'password'
  password.minLength = mode === 'login' ? 1 : 12
  password.autocomplete = mode === 'login' ? 'current-password' : 'new-password'
  element('#password-help', HTMLElement).textContent =
    mode === 'login' ? '密码区分大小写。' : '请使用 12–128 位密码。'
  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-mode]')) {
    if (link.dataset.mode === mode) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
}
document.querySelectorAll<HTMLAnchorElement>('[data-mode]').forEach((link) => {
  link.addEventListener('click', (event) => {
    event.preventDefault()
    const next = link.dataset.mode
    if (next === 'login' || next === 'register' || next === 'forgot' || next === 'resend') {
      setMode(next)
      history.replaceState(null, '', `#${next}`)
    }
  })
})
const reveal = element('#show-password', HTMLInputElement)
reveal.addEventListener('change', () => {
  password.type = reveal.checked ? 'text' : 'password'
})
async function refreshSession() {
  const revision = viewRevision
  const user = await accountSession()
  if (!user || revision !== viewRevision) return
  token = ''
  form.hidden = true
  profile.hidden = false
  element('.account-tabs', HTMLElement).hidden = true
  element('#account-links', HTMLElement).hidden = true
  element('#account-title', HTMLElement).textContent = '我的账号'
  element('#account-description', HTMLElement).textContent = '你已登录 OpenPencil 插件市场。'
  element('#profile-name', HTMLElement).textContent = user.name
  element('#profile-email', HTMLElement).textContent = user.email
  element('#account-admin-link', HTMLElement).hidden = !user.administrator
}
function operationBody(current: Mode): Record<string, string> {
  switch (current) {
    case 'register':
      return { name: name.value.trim(), email: email.value.trim(), password: password.value }
    case 'login':
      return { email: email.value.trim(), password: password.value }
    case 'reset':
      return { token, newPassword: password.value }
    case 'verify':
      return { token }
    default:
      return { email: email.value.trim() }
  }
}
form.addEventListener('submit', (event) => {
  event.preventDefault()
  if (busy || !form.reportValidity()) return
  busy = true
  submit.disabled = true
  const submittedMode = mode
  const body = operationBody(mode)
  void accountOperation(mode, body)
    .then(async (message) => {
      password.value = ''
      if (submittedMode === 'login') await refreshSession()
      if (submittedMode === 'verify' || submittedMode === 'reset') {
        token = ''
        busy = false
        setMode('login')
      }
      status.textContent = message
      return undefined
    })
    .catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : '操作失败，请重试。'
    })
    .finally(() => {
      busy = false
      submit.disabled = false
    })
})
element('#account-logout', HTMLButtonElement).addEventListener('click', () => {
  if (busy) return
  busy = true
  void accountOperation('logout', {})
    .then(() => {
      busy = false
      setMode('login')
      status.textContent = '已退出登录。'
      return undefined
    })
    .catch(() => {
      status.textContent = '退出失败，请重试。'
    })
    .finally(() => {
      busy = false
    })
})
function handleAccountLocation() {
  const fragment = new URLSearchParams(location.hash.slice(1))
  const requestedMode = fragment.get('mode')
  if ((requestedMode === 'verify' || requestedMode === 'reset') && fragment.get('token')) {
    token = fragment.get('token') ?? ''
    // Remove capability links before network activity; keep the token only in memory.
    history.replaceState(null, '', location.pathname)
    setMode(requestedMode)
  } else {
    const hashMode = location.hash.slice(1)
    setMode(
      hashMode === 'register' || hashMode === 'forgot' || hashMode === 'resend' ? hashMode : 'login'
    )
    void refreshSession().catch(() => {
      status.textContent = '账号服务尚未就绪，请稍后重试。'
    })
  }
}
window.addEventListener('hashchange', handleAccountLocation)
handleAccountLocation()
