import {
  accountMessageSchema,
  administratorReauthenticationResultSchema,
  pluginAdminDirectorySchema,
  type pluginAdminEntrySchema
} from '#marketplace/accounts/schema'
import * as v from 'valibot'

import { ACCOUNT_API } from '../account/client'
import { createDisplayEditor } from './display'
import { adminElement as element } from './elements'

type Entry = v.InferOutput<typeof pluginAdminEntrySchema>
const labels = { listed: '已上架', suspended: '已下架', withdrawn: '已永久撤回' }
function row(body: HTMLElement, values: string[]) {
  const tr = document.createElement('tr')
  for (const value of values) {
    const td = document.createElement('td')
    td.textContent = value
    tr.append(td)
  }
  body.append(tr)
  return tr
}
async function message(response: Response): Promise<string> {
  const result = v.safeParse(
    v.pipe(v.string(), v.parseJson(), accountMessageSchema),
    await response.text()
  )
  return result.success ? result.output.message : '插件管理暂时不可用，请刷新重试。'
}
export function createPluginManagement(status: HTMLElement) {
  const form = element('#plugins-filter', HTMLFormElement)
  const dialog = element('#plugin-dialog', HTMLDialogElement)
  const actionForm = element('#plugin-action-form', HTMLFormElement)
  const password = element('#plugin-password', HTMLInputElement)
  const reason = element('#plugin-reason', HTMLTextAreaElement)
  const confirmation = element('#plugin-confirmation', HTMLInputElement)
  const confirmed = element('#plugin-confirmed', HTMLInputElement)
  const notice = element('#plugin-message', HTMLElement)
  const operation = element('#plugin-operation', HTMLSelectElement)
  const display = createDisplayEditor()
  let page = 1,
    head = '',
    expiresAt = 0,
    target: Entry | null = null,
    working = false
  let filters = new URLSearchParams(),
    request: AbortController | null = null
  function identity(entry: Entry) {
    return `${entry.pluginId}@${entry.version}#${entry.channel}`
  }
  function authentication() {
    const valid = expiresAt > Date.now()
    element('#plugin-reauthentication', HTMLElement).hidden = valid
    password.required = !valid
    password.disabled = valid || working
  }
  function updateOperation() {
    const entry = target
    if (!entry) return
    const editing = operation.value === 'display'
    display.toggle(editing)
    const availabilityImpact =
      entry.status === 'listed'
        ? '下架此版本后，实时市场列表将隐藏该版本，后续签名目录更新将不再包含它。可在后台恢复；已安装插件和历史签名包不会自动撤销。'
        : '恢复此版本的上架状态，仍需满足发布者、归属和签名密钥的有效条件。如果当前签名目录已不包含该版本，需等待目录重新签发后公开显示。'
    const availabilityAction = entry.status === 'listed' ? '确认下架' : '确认恢复上架'
    element('#plugin-impact', HTMLElement).textContent = editing
      ? '保存此插件的网站展示资料，所有版本使用相同名称、简介和分类，改动会写入管理日志。'
      : availabilityImpact
    element('#plugin-action-submit', HTMLButtonElement).textContent = editing
      ? '保存展示信息'
      : availabilityAction
    reason.value = ''
    confirmation.value = ''
    confirmed.checked = false
    notice.textContent = ''
  }
  operation.addEventListener('change', updateOperation)
  function open(entry: Entry) {
    target = entry
    element('#plugin-target', HTMLElement).textContent = `${entry.name} · ${identity(entry)}`
    element('#plugin-details', HTMLElement).textContent =
      `${entry.description}\n发布者：${entry.publisherId}\n分类：${entry.categories.join('、')}\n状态：${labels[entry.status]}\n发布时间：${new Date(entry.publishedAt).toLocaleString('zh-CN')}\n清单摘要：${entry.manifestDigest}${entry.reason ? '\n最近操作原因：' + entry.reason : ''}\n发布者原始名称：${entry.sourceName}\n发布者原始简介：${entry.sourceSummary}`
    operation.value = 'availability'
    display.open(entry)
    updateOperation()
    element('#plugin-mutation-fields', HTMLElement).hidden = entry.status === 'withdrawn'
    reason.value = ''
    confirmation.value = ''
    confirmed.checked = false
    password.value = ''
    notice.textContent = ''
    authentication()
    dialog.showModal()
  }
  async function load() {
    request?.abort()
    const own = new AbortController()
    request = own
    const summary = element('#plugins-summary', HTMLElement),
      body = element('#plugins-rows', HTMLTableSectionElement)
    summary.textContent = '正在加载…'
    body.replaceChildren()
    element('#plugins-previous', HTMLButtonElement).disabled = true
    element('#plugins-next', HTMLButtonElement).disabled = true
    const query = new URLSearchParams(filters)
    query.set('page', String(page))
    try {
      const response = await fetch(`${ACCOUNT_API}/admin/plugins?${query}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: own.signal
      })
      if (!response.ok) throw new Error(await message(response))
      const result = v.parse(
        v.pipe(v.string(), v.parseJson(), pluginAdminDirectorySchema),
        await response.text()
      )
      if (own.signal.aborted) return
      const last = Math.max(1, Math.ceil(result.total / 20))
      if (page > last) {
        page = last
        return await load()
      }
      head = result.head
      expiresAt = result.reauthenticatedUntil
      for (const entry of result.plugins) {
        const tr = row(body, [
          `${entry.name}\n${entry.pluginId}`,
          `${entry.version} · ${entry.channel}`,
          entry.publisherId,
          labels[entry.status]
        ])
        const td = document.createElement('td'),
          button = document.createElement('button')
        button.type = 'button'
        button.className = 'button button-outline'
        button.textContent = '查看与管理'
        button.addEventListener('click', () => open(entry))
        td.append(button)
        tr.append(td)
      }
      summary.textContent = result.total
        ? `共 ${result.total} 个已发布版本`
        : '没有符合条件的已发布插件。'
      element('#plugins-page', HTMLElement).textContent = `第 ${page} / ${last} 页`
      element('#plugins-previous', HTMLButtonElement).disabled = page <= 1
      element('#plugins-next', HTMLButtonElement).disabled = page >= last
      const logs = element('#plugin-logs-rows', HTMLTableSectionElement)
      logs.replaceChildren()
      for (const log of result.logs)
        row(logs, [
          log.plugin,
          {
            'release.suspended': '下架',
            'release.restored': '恢复上架',
            'display.updated': '编辑展示信息'
          }[log.action],
          log.actor,
          log.reason,
          new Date(log.time).toLocaleString('zh-CN')
        ])
      element('#plugin-logs-summary', HTMLElement).textContent = result.logs.length
        ? `最近 ${result.logs.length} 条插件管理记录`
        : '暂无插件管理记录。'
    } catch (error) {
      if (!own.signal.aborted)
        summary.textContent = error instanceof Error ? error.message : '加载失败，请重试。'
    }
  }
  function lock(value: boolean) {
    working = value
    for (const control of actionForm.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement | HTMLSelectElement
    >('input,textarea,button,select'))
      control.disabled = value
    authentication()
  }
  element('#plugin-verify', HTMLButtonElement).addEventListener('click', () => {
    if (working || !password.reportValidity()) return
    lock(true)
    notice.textContent = '正在验证管理员身份…'
    void (async () => {
      try {
        const response = await fetch(`${ACCOUNT_API}/admin/users/reauthenticate`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ currentPassword: password.value })
        })
        if (!response.ok) throw new Error(await message(response))
        const result = v.parse(
          v.pipe(v.string(), v.parseJson(), administratorReauthenticationResultSchema),
          await response.text()
        )
        expiresAt = result.expiresAt
        notice.textContent = '管理员身份已验证。'
        authentication()
      } catch (error) {
        notice.textContent = error instanceof Error ? error.message : '验证失败。'
      } finally {
        password.value = ''
        lock(false)
      }
    })()
  })
  actionForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const entry = target
    if (working || !entry || entry.status === 'withdrawn' || !actionForm.reportValidity()) return
    if (expiresAt <= Date.now()) {
      authentication()
      notice.textContent = '请先验证当前管理员身份。'
      return
    }
    if (confirmation.value.trim() !== identity(entry)) {
      notice.textContent = '确认标识与目标版本不一致。'
      return
    }
    let displayValues: ReturnType<typeof display.values> | null = null
    if (operation.value === 'display') {
      try {
        displayValues = display.values()
      } catch (error) {
        notice.textContent = error instanceof Error ? error.message : '展示资料无效。'
        return
      }
    }
    lock(true)
    notice.textContent = '正在处理…'
    void (async () => {
      try {
        const editing = displayValues !== null
        const response = await fetch(
          `${ACCOUNT_API}/admin/plugins/${editing ? 'display' : 'availability'}`,
          {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              pluginId: entry.pluginId,
              version: entry.version,
              channel: entry.channel,
              ...(displayValues
                ? { ...displayValues, expectedDisplayRevision: entry.displayRevision }
                : { action: entry.status === 'listed' ? 'suspend' : 'restore' }),
              reason: reason.value,
              confirmation: confirmation.value.trim(),
              expectedHead: head
            })
          }
        )
        const text = await message(response)
        if (!response.ok) {
          if (response.status === 403 || response.status === 401) {
            expiresAt = 0
            authentication()
          }
          if (response.status === 409) {
            dialog.close()
            await load()
            status.textContent = text
            return
          }
          throw new Error(text)
        }
        dialog.close()
        await load()
        status.textContent = text
      } catch (error) {
        notice.textContent = error instanceof Error ? error.message : '操作失败。'
      } finally {
        lock(false)
      }
    })()
  })
  element('#plugin-cancel', HTMLButtonElement).addEventListener('click', () => {
    if (!working) dialog.close()
  })
  dialog.addEventListener('cancel', (event) => {
    if (working) event.preventDefault()
  })
  dialog.addEventListener('close', () => {
    target = null
    display.clear()
    password.value = ''
    reason.value = ''
    confirmation.value = ''
    confirmed.checked = false
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!form.reportValidity()) return
    filters = new URLSearchParams()
    for (const input of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select'))
      filters.set(input.name, input.value)
    page = 1
    void load()
  })
  element('#plugins-previous', HTMLButtonElement).addEventListener('click', () => {
    page = Math.max(1, page - 1)
    void load()
  })
  element('#plugins-next', HTMLButtonElement).addEventListener('click', () => {
    page++
    void load()
  })
  element('#plugins-reset', HTMLButtonElement).addEventListener('click', () => {
    form.reset()
    filters = new URLSearchParams()
    page = 1
    void load()
  })
  return { load, busy: () => working || dialog.open, stop: () => request?.abort() }
}
