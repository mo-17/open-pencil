import {
  accountMessageSchema,
  userDirectorySchema,
  userAuditDirectorySchema,
  verificationDirectorySchema
} from '#marketplace/accounts/schema'
import * as v from 'valibot'

import { ACCOUNT_API } from '../account/client'
import { auditFilterParameters, auditIdentity } from './audit'
import { adminElement as element } from './elements'
import { createPluginManagement } from './plugins'
import { userActionLabels } from './user/actions'
import { createUserManagement } from './user/index'

const directoryViews = ['users', 'verifications', 'user-logs'] as const
type Directory = (typeof directoryViews)[number]
type View = 'smtp' | 'plugins' | Directory
function isDirectory(value: string): value is Directory {
  return directoryViews.some((view) => view === value)
}
const deliveryLabels = {
  queued: '等待发送 / 重试',
  accepted: '已交给邮件服务器',
  failed: '重试耗尽',
  expired: '发送前已过期',
  cancelled: '已取消'
}
const usageLabels = { active: '待使用', used: '使用成功', invalidated: '已失效', expired: '已过期' }

function date(value: number | null): string {
  return value === null ? '—' : new Date(value).toLocaleString('zh-CN', { hour12: false })
}
function addRow(body: HTMLTableSectionElement, values: string[]): HTMLTableRowElement {
  const row = document.createElement('tr')
  for (const value of values) {
    const cell = document.createElement('td')
    cell.textContent = value
    cell.title = value
    row.append(cell)
  }
  body.append(row)
  return row
}
async function responseText(
  path: string,
  parameters: URLSearchParams,
  signal: AbortSignal
): Promise<string> {
  const response = await fetch(`${ACCOUNT_API}/admin/${path}?${parameters}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal
  })
  const text = await response.text()
  if (!response.ok) {
    const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), accountMessageSchema), text)
    throw new Error(parsed.success ? parsed.output.message : '后台暂时不可用，请稍后重试。')
  }
  return text
}

export function initializeAdminDirectory(options: { smtpBusy: () => boolean }) {
  let current: View = 'smtp'
  const pages: Record<Directory, number> = { users: 1, verifications: 1, 'user-logs': 1 }
  let request: AbortController | null = null
  let sequence = 0
  const navigation = element('#admin-navigation', HTMLElement)
  navigation.hidden = false
  const status = element('#admin-status', HTMLElement)
  const management = createUserManagement({ refresh: () => load('users'), status })
  const plugins = createPluginManagement(status)
  function draftFilters(view: Directory): URLSearchParams {
    const form = element(`#${view}-filter`, HTMLFormElement)
    if (view === 'user-logs') return auditFilterParameters(form)
    const values = new URLSearchParams()
    for (const control of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      'input, select'
    )) {
      if (control.name) values.set(control.name, control.value)
    }
    return values
  }
  const appliedFilters: Record<Directory, URLSearchParams> = {
    users: draftFilters('users'),
    verifications: draftFilters('verifications'),
    'user-logs': draftFilters('user-logs')
  }
  function parameters(view: Directory): URLSearchParams {
    const values = new URLSearchParams(appliedFilters[view])
    values.set('page', String(pages[view]))
    values.set('pageSize', '20')
    return values
  }
  function restorePage(view: Directory, total: number, pageSize: number): boolean {
    const last = Math.max(1, Math.ceil(total / pageSize))
    if (pages[view] <= last) return false
    pages[view] = last
    void load(view)
    return true
  }
  function pager(view: Directory, total: number, pageSize: number) {
    const count = Math.max(1, Math.ceil(total / pageSize))
    element(`#${view}-page`, HTMLElement).textContent = `第 ${pages[view]} / ${count} 页`
    element(`#${view}-previous`, HTMLButtonElement).disabled = pages[view] <= 1
    element(`#${view}-next`, HTMLButtonElement).disabled = pages[view] * pageSize >= total
  }
  function renderDirectory(
    view: Directory,
    text: string,
    rows: HTMLTableSectionElement,
    summary: HTMLElement
  ): void {
    if (view === 'users') {
      const result = v.parse(v.pipe(v.string(), v.parseJson(), userDirectorySchema), text)
      management.updateAuthentication(result.reauthenticatedUntil)
      if (restorePage(view, result.total, result.pageSize)) return
      for (const user of result.users) {
        const row = addRow(rows, [
          user.name,
          user.email,
          user.emailVerified ? '已验证' : '待验证',
          user.role === 'administrator' ? '管理员' : '普通用户',
          { active: '已启用', disabled: '已禁用', deleted: '已删除' }[user.status],
          date(user.createdAt),
          String(user.activeSessions)
        ])
        management.appendActions(row, user)
      }
      summary.textContent = result.total ? `共 ${result.total} 位用户` : '没有符合条件的用户。'
      pager(view, result.total, result.pageSize)
    } else if (view === 'verifications') {
      const result = v.parse(v.pipe(v.string(), v.parseJson(), verificationDirectorySchema), text)
      if (restorePage(view, result.total, result.pageSize)) return
      for (const record of result.records)
        addRow(rows, [
          record.email,
          record.purpose === 'verify' ? '邮箱验证' : '密码找回',
          deliveryLabels[record.deliveryState],
          usageLabels[record.usageState],
          String(record.attempts),
          date(record.queuedAt ?? record.createdAt),
          date(record.expiresAt),
          date(record.acceptedAt),
          date(record.usedAt)
        ])
      summary.textContent = result.total
        ? `共 ${result.total} 条验证记录 · 保留 ${result.retentionDays} 天`
        : '没有符合条件的验证记录。'
      pager(view, result.total, result.pageSize)
    } else {
      const result = v.parse(v.pipe(v.string(), v.parseJson(), userAuditDirectorySchema), text)
      if (restorePage(view, result.total, result.pageSize)) return
      for (const log of result.logs)
        addRow(rows, [
          auditIdentity(log.userName, log.userEmail, log.userId),
          userActionLabels[log.action],
          date(log.at),
          auditIdentity(log.actorName, log.actorEmail, log.actorId)
        ])
      summary.textContent = result.total
        ? `共 ${result.total} 条用户操作日志`
        : '没有符合条件的用户操作日志。'
      pager(view, result.total, result.pageSize)
    }
  }
  async function load(view: Directory) {
    request?.abort()
    const controller = new AbortController()
    request = controller
    const ownSequence = ++sequence
    const rows = element(`#${view}-rows`, HTMLTableSectionElement)
    const summary = element(`#${view}-summary`, HTMLElement)
    rows.replaceChildren()
    summary.textContent = '正在加载…'
    element(`#${view}-previous`, HTMLButtonElement).disabled = true
    element(`#${view}-next`, HTMLButtonElement).disabled = true
    try {
      const text = await responseText(view, parameters(view), controller.signal)
      if (ownSequence !== sequence || current !== view) return
      renderDirectory(view, text, rows, summary)
    } catch (error) {
      if (controller.signal.aborted || ownSequence !== sequence) return
      summary.textContent = error instanceof Error ? error.message : '加载失败，请重试。'
    }
  }
  function select(view: View) {
    if (options.smtpBusy() || management.busy() || plugins.busy()) {
      status.textContent = '后台操作正在处理，请等待操作完成。'
      return
    }
    plugins.stop()
    current = view
    request?.abort()
    sequence++
    status.textContent = ''
    for (const section of document.querySelectorAll<HTMLElement>('[data-admin-section]'))
      section.hidden = section.id !== `${view}-section`
    for (const link of navigation.querySelectorAll<HTMLAnchorElement>('[data-admin-view]')) {
      if (link.dataset.adminView === view) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    }
    element('#settings-title', HTMLElement).textContent = {
      smtp: 'SMTP 设置',
      plugins: '已发布插件',
      users: '用户列表',
      verifications: '验证码记录',
      'user-logs': '用户操作日志'
    }[view]
    element('#admin-eyebrow', HTMLElement).textContent = {
      smtp: 'EMAIL DELIVERY',
      plugins: 'PUBLISHED PLUGINS',
      users: 'ACCOUNT DIRECTORY',
      verifications: 'VERIFICATION HISTORY',
      'user-logs': 'USER ACTIVITY'
    }[view]
    history.replaceState(null, '', `#${view}`)
    if (view === 'plugins') void plugins.load()
    else if (view !== 'smtp') void load(view)
  }
  for (const link of navigation.querySelectorAll<HTMLAnchorElement>('[data-admin-view]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault()
      const view = link.dataset.adminView
      if (view === 'smtp' || view === 'plugins' || (view && isDirectory(view))) select(view)
    })
  }
  for (const view of directoryViews) {
    element(`#${view}-filter`, HTMLFormElement).addEventListener('submit', (event) => {
      event.preventDefault()
      const form = element(`#${view}-filter`, HTMLFormElement)
      if (!form.reportValidity()) return
      try {
        appliedFilters[view] = draftFilters(view)
      } catch (error) {
        const errorTarget = view === 'user-logs' ? '#user-logs-error' : `#${view}-summary`
        element(errorTarget, HTMLElement).textContent =
          error instanceof Error ? error.message : '筛选条件无效。'
        return
      }
      if (view === 'user-logs') element('#user-logs-error', HTMLElement).textContent = ''
      pages[view] = 1
      void load(view)
    })
    element(`#${view}-previous`, HTMLButtonElement).addEventListener('click', () => {
      pages[view] = Math.max(1, pages[view] - 1)
      void load(view)
    })
    element(`#${view}-next`, HTMLButtonElement).addEventListener('click', () => {
      pages[view]++
      void load(view)
    })
  }
  element('#user-logs-reset', HTMLButtonElement).addEventListener('click', () => {
    element('#user-logs-filter', HTMLFormElement).reset()
    element('#user-logs-error', HTMLElement).textContent = ''
    appliedFilters['user-logs'] = draftFilters('user-logs')
    pages['user-logs'] = 1
    void load('user-logs')
  })
  element('#user-logs-filter', HTMLFormElement).addEventListener('input', () => {
    element('#user-logs-error', HTMLElement).textContent = ''
  })
  const hash = location.hash.slice(1)
  select(hash === 'plugins' || isDirectory(hash) ? hash : 'smtp')
}
