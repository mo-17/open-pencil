import { accountMessageSchema, smtpAdminSnapshotSchema } from '#marketplace/accounts/schema'
import * as v from 'valibot'

import { ACCOUNT_API } from '../account/client'
import { initializeAdminDirectory } from './directory'
import { adminElement as element } from './elements'
const form = element('#smtp-form', HTMLFormElement)
const status = element('#admin-status', HTMLElement)
const host = element('#smtp-host', HTMLInputElement)
const port = element('#smtp-port', HTMLSelectElement)
const user = element('#smtp-user', HTMLInputElement)
const from = element('#smtp-from', HTMLInputElement)
const password = element('#smtp-password', HTMLInputElement)
const currentPassword = element('#admin-password', HTMLInputElement)
const enabled = element('#smtp-enabled', HTMLInputElement)
let revision = 0
let busy = false

async function loadSettings(resetDraft = true) {
  const response = await fetch(`${ACCOUNT_API}/admin/smtp`, {
    credentials: 'same-origin',
    cache: 'no-store'
  })
  if (!response.ok) {
    form.hidden = true
    element('#admin-access', HTMLElement).hidden = false
    element('#admin-identity', HTMLElement).textContent = '管理员权限检查未通过。'
    throw new Error(
      response.status === 401
        ? '请先登录管理员账号。'
        : '此账号没有邮件设置管理权限，或后台服务尚未启用。'
    )
  }
  const snapshot = v.parse(
    v.pipe(v.string(), v.parseJson(), smtpAdminSnapshotSchema),
    await response.text()
  )
  element('#admin-access', HTMLElement).hidden = true
  element('#admin-identity', HTMLElement).textContent =
    `当前管理员：${snapshot.administrator.email}`
  form.hidden = false
  if (resetDraft) {
    revision = snapshot.revision
    host.value = snapshot.settings?.host ?? ''
    port.value = String(snapshot.settings?.port ?? 465)
    user.value = snapshot.settings?.user ?? ''
    from.value = snapshot.settings?.from ?? ''
    enabled.checked = snapshot.settings?.enabled ?? true
    password.value = ''
    password.required = !snapshot.settings?.passwordConfigured
  }
  element('#smtp-password-help', HTMLElement).textContent = snapshot.settings?.passwordConfigured
    ? '授权密码已保存。留空保持现有密码；修改服务器、端口或账号时需要重新填写。'
    : '首次配置需要填写邮箱服务商提供的授权密码。'
  element('#mail-state', HTMLElement).hidden = false
  const state = snapshot.settings?.enabled ? '邮件服务已启用' : '邮件服务未启用'
  element('#mail-state-text', HTMLElement).textContent =
    `${state} · 待投递 ${snapshot.queue.pending} 封 · 重试耗尽 ${snapshot.queue.failed} 封。邮件服务接收成功仍需在收件箱确认。`
}
async function execute(action: 'save' | 'check' | 'test') {
  if (busy || !form.reportValidity()) return
  busy = true
  form
    .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
      'input, select, button'
    )
    .forEach((control) => {
      control.disabled = true
    })
  status.textContent = action === 'save' ? '正在验证并保存…' : '正在连接邮件服务器…'
  try {
    const response = await fetch(`${ACCOUNT_API}/admin/smtp/${action}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        host: host.value.trim(),
        port: Number(port.value),
        user: user.value.trim(),
        from: from.value.trim(),
        enabled: enabled.checked,
        password: password.value,
        currentPassword: currentPassword.value,
        revision
      })
    })
    const result = v.parse(
      v.pipe(v.string(), v.parseJson(), accountMessageSchema),
      await response.text()
    )
    if (!response.ok) throw new Error(result.message)
    if (action === 'save') await loadSettings()
    status.textContent = result.message
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : '操作失败，请重试。'
  } finally {
    currentPassword.value = ''
    busy = false
    form
      .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
        'input, select, button'
      )
      .forEach((control) => {
        control.disabled = false
      })
  }
}
form.addEventListener('submit', (event) => {
  event.preventDefault()
  void execute('save')
})
for (const button of form.querySelectorAll<HTMLButtonElement>('[data-smtp-action]')) {
  button.addEventListener('click', () => {
    const action = button.dataset.smtpAction
    if (action === 'check' || action === 'test') void execute(action)
  })
}
element('#admin-refresh', HTMLButtonElement).addEventListener('click', () => {
  if (!busy)
    void loadSettings(false).catch(() => {
      status.textContent = '刷新失败，请重试。'
    })
})
void loadSettings()
  .then(() => {
    initializeAdminDirectory({ smtpBusy: () => busy })
    return undefined
  })
  .catch((error: unknown) => {
    status.textContent = error instanceof Error ? error.message : '后台暂时不可用。'
  })
