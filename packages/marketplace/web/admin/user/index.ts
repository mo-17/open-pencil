import {
  accountMessageSchema,
  administratorReauthenticationResultSchema,
  type userDirectorySchema
} from '#marketplace/accounts/schema'
import * as v from 'valibot'

import { ACCOUNT_API } from '#marketplace-web/account/client'
import { adminElement as element } from '../elements'
import { userActionLabels as labels, type UserAction as Action } from './actions'

type User = v.InferOutput<typeof userDirectorySchema>['users'][number]
const impacts: Record<Action, string> = {
  disable: '该用户将立即退出登录，已有会话和待用验证链接失效；启用后需要重新登录。',
  enable: '允许该用户重新登录。此前撤销的会话和验证链接不会恢复。',
  delete: '该账号将移入回收站，立即退出登录，邮箱继续保留。可在“已删除／回收站”列表恢复。',
  restore: '账号将恢复到用户列表并保持禁用；确认后可单独启用。旧会话和验证链接不会恢复。'
}

export function createUserManagement(options: {
  refresh: () => Promise<void>
  status: HTMLElement
}) {
  const dialog = element('#user-dialog', HTMLDialogElement)
  const form = element('#user-action-form', HTMLFormElement)
  const operation = element('#user-action', HTMLSelectElement)
  const email = element('#user-confirm-email', HTMLInputElement)
  const password = element('#user-admin-password', HTMLInputElement)
  const confirm = element('#user-confirmed', HTMLInputElement)
  const submit = element('#user-action-submit', HTMLButtonElement)
  const verify = element('#user-reauthenticate', HTMLButtonElement)
  const cancel = element('#user-action-cancel', HTMLButtonElement)
  const message = element('#user-action-message', HTMLElement)
  let target: User | null = null
  let expiresAt = 0
  let busy = false
  function selected(): Action | null {
    const value = operation.value
    return value === 'disable' || value === 'enable' || value === 'delete' || value === 'restore'
      ? value
      : null
  }
  function authentication() {
    const valid = expiresAt > Date.now()
    element('#user-reauthentication', HTMLElement).hidden = valid
    element('#user-reauthenticated', HTMLElement).hidden = !valid
    password.required = !valid
    password.disabled = valid || busy
  }
  function lock(value: boolean) {
    busy = value
    operation.disabled = value
    email.disabled = value
    confirm.disabled = value
    submit.disabled = value
    verify.disabled = value
    cancel.disabled = value
    authentication()
  }
  function update() {
    const action = selected()
    if (!action) return
    element('#user-action-impact', HTMLElement).textContent = impacts[action]
    element('#user-email-confirmation', HTMLElement).hidden = action !== 'delete'
    email.required = action === 'delete'
    email.value = ''
    confirm.checked = false
    submit.textContent = labels[action]
    submit.classList.toggle('button-danger', action === 'delete' || action === 'disable')
    message.textContent = ''
    authentication()
  }
  function open(user: User) {
    if (busy || user.role === 'administrator') return
    target = user
    operation.replaceChildren()
    const actions: Record<User['status'], Action[]> = {
      deleted: ['restore'],
      disabled: ['enable', 'delete'],
      active: ['disable', 'delete']
    }
    for (const action of actions[user.status]) {
      const option = document.createElement('option')
      option.value = action
      option.textContent = labels[action]
      operation.append(option)
    }
    element('#user-action-target', HTMLElement).textContent = `${user.name} · ${user.email}`
    password.value = ''
    update()
    dialog.showModal()
  }
  verify.addEventListener('click', () => {
    if (busy || !password.reportValidity()) return
    lock(true)
    message.textContent = '正在验证管理员身份…'
    void (async () => {
      try {
        const response = await fetch(`${ACCOUNT_API}/admin/users/reauthenticate`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ currentPassword: password.value })
        })
        const text = await response.text()
        if (!response.ok) {
          const error = v.safeParse(v.pipe(v.string(), v.parseJson(), accountMessageSchema), text)
          throw new Error(error.success ? error.output.message : '身份验证失败，请重试。')
        }
        expiresAt = v.parse(
          v.pipe(v.string(), v.parseJson(), administratorReauthenticationResultSchema),
          text
        ).expiresAt
        message.textContent = '身份验证成功，请核对操作后确认。'
      } catch (error) {
        message.textContent = error instanceof Error ? error.message : '身份验证失败，请重试。'
      } finally {
        password.value = ''
        lock(false)
      }
    })()
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const user = target
    const action = selected()
    if (busy || !user || !action) return
    authentication()
    if (expiresAt <= Date.now()) {
      message.textContent = '请先验证当前管理员密码。'
      password.focus()
      return
    }
    if (!form.reportValidity()) return
    const confirmationEmail = action === 'delete' ? email.value.trim().toLowerCase() : user.email
    if (confirmationEmail !== user.email.toLowerCase()) {
      message.textContent = '确认邮箱与目标用户不一致。'
      email.focus()
      return
    }
    lock(true)
    message.textContent = '正在处理…'
    void (async () => {
      try {
        const response = await fetch(
          `${ACCOUNT_API}/admin/users/${encodeURIComponent(user.id)}/${action}`,
          {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ confirmationEmail, version: user.version })
          }
        )
        const parsed = v.parse(
          v.pipe(v.string(), v.parseJson(), accountMessageSchema),
          await response.text()
        )
        if (!response.ok) {
          if (response.status === 403 || response.status === 401) expiresAt = 0
          if (response.status === 409 || response.status === 404) {
            dialog.close()
            await options.refresh()
            options.status.textContent = parsed.message
            return
          }
          throw new Error(parsed.message)
        }
        dialog.close()
        await options.refresh()
        options.status.textContent = parsed.message
      } catch (error) {
        message.textContent = error instanceof Error ? error.message : '操作失败，请重试。'
      } finally {
        lock(false)
      }
    })()
  })
  operation.addEventListener('change', update)
  cancel.addEventListener('click', () => {
    if (!busy) dialog.close()
  })
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault()
  })
  dialog.addEventListener('close', () => {
    password.value = ''
    email.value = ''
    confirm.checked = false
    target = null
  })
  return {
    busy: () => busy,
    updateAuthentication(until: number) {
      expiresAt = until
    },
    appendActions(row: HTMLTableRowElement, user: User) {
      const cell = document.createElement('td')
      cell.className = 'user-actions'
      if (user.role === 'administrator') cell.textContent = '管理员受保护'
      else {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'button button-outline'
        button.textContent = '管理用户'
        button.setAttribute('aria-label', `管理用户 ${user.email}`)
        button.addEventListener('click', () => open(user))
        cell.append(button)
      }
      row.append(cell)
    }
  }
}
