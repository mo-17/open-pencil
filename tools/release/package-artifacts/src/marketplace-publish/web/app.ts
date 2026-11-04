import * as v from 'valibot'

import {
  errorResponseSchema,
  jobResponseSchema,
  jobSchema,
  listingInputSchema,
  stateResponseSchema
} from '../schema'

type Job = v.InferOutput<typeof jobSchema>
type JobDetails = v.InferOutput<typeof jobResponseSchema>
const MAX_FILE_BYTES = 1024 * 1024
const POLL_INTERVAL_MS = 2000

function element<T extends HTMLElement>(id: string, constructor: new () => T): T {
  const node = document.getElementById(id)
  if (!(node instanceof constructor)) throw new Error(`Missing publishing control: ${id}`)
  return node
}

async function request<Schema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>(
  path: string,
  schema: Schema,
  body?: unknown
) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin'
  })
  const text = await response.text()
  if (!response.ok) {
    const error = v.safeParse(v.pipe(v.string(), v.parseJson(), errorResponseSchema), text)
    throw new Error(error.success ? error.output.error : '暂时无法读取发布状态，请刷新记录后继续。')
  }
  return v.parse(v.pipe(v.string(), v.parseJson(), schema), text)
}

function initialize() {
  const form = element('publish-form', HTMLFormElement)
  const fields = element('fields', HTMLFieldSetElement)
  const notice = element('notice', HTMLDivElement)
  const review = element('review', HTMLElement)
  const progress = element('progress', HTMLElement)
  const check = element('check-button', HTMLButtonElement)
  const confirm = element('confirm-publish', HTMLInputElement)
  const publish = element('publish-button', HTMLButtonElement)
  const manifestInput = element('manifest-file', HTMLInputElement)
  const listingInput = element('listing-file', HTMLInputElement)
  const name = element('display-name', HTMLInputElement)
  const summary = element('summary', HTMLInputElement)
  const description = element('description', HTMLTextAreaElement)
  const category = element('category', HTMLSelectElement)
  const homepage = element('homepage', HTMLInputElement)
  const resume = element('resume-button', HTMLButtonElement)
  const marketLink = element('market-link', HTMLAnchorElement)
  const newButton = element('new-button', HTMLButtonElement)
  let manifestText = ''
  let listing: v.InferOutput<typeof listingInputSchema> | null = null
  let current: Job | null = null
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0

  const error = (cause: unknown) => {
    notice.textContent = cause instanceof Error ? cause.message : '操作未完成，请检查输入。'
    notice.hidden = false
    notice.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
  const resetError = () => {
    notice.hidden = true
    notice.textContent = ''
  }
  const stopPolling = () => {
    clearTimeout(timer)
    generation += 1
  }
  const statusText = (job: Job) =>
    ({ ready: '待确认', running: '发布中', interrupted: '待恢复', published: '已上架' })[
      job.outcome
    ]

  async function history() {
    const state = await request('/api/state', stateResponseSchema)
    element('destination-title', HTMLElement).textContent = state.name
    element('destination-url', HTMLElement).textContent = state.destination
    element('publisher-id', HTMLElement).textContent = state.publisherId
    const container = element('history-items', HTMLDivElement)
    container.replaceChildren()
    if (!state.jobs.length) {
      const text = document.createElement('p')
      text.className = 'muted'
      text.textContent = '还没有本地发布记录。'
      container.append(text)
    }
    for (const job of state.jobs) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'history-item'
      const title = document.createElement('strong')
      title.textContent = `${job.title} · ${job.version}`
      const detail = document.createElement('span')
      detail.textContent = `${statusText(job)} · ${new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' }).format(new Date(job.createdAt))}`
      button.append(title, detail)
      button.addEventListener('click', () => void openJob(job).catch(error))
      container.append(button)
    }
  }

  async function selectManifest(file: File | undefined) {
    if (pending) return
    resetError()
    manifestText = ''
    manifestInput.setCustomValidity('')
    if (!file) return
    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      manifestInput.value = ''
      error(new Error('请选择不超过 1 MiB 的插件签名 JSON 文件。'))
      return
    }
    manifestText = await file.text()
    element('file-name', HTMLElement).textContent = file.name
  }

  function showReview(job: Job) {
    current = job
    form.hidden = true
    review.hidden = false
    progress.hidden = true
    confirm.checked = false
    publish.disabled = true
    confirm.disabled = false
    const details = element('review-details', HTMLDListElement)
    details.replaceChildren()
    for (const [label, value, mono] of [
      ['插件', job.title, false],
      ['插件 ID', job.pluginId, true],
      ['版本', `${job.version} · stable`, false],
      ['目标市场', job.destination, true],
      ['发布摘要', job.digest, true]
    ] as const) {
      const dt = document.createElement('dt')
      dt.textContent = label
      const dd = document.createElement('dd')
      dd.textContent = value
      if (mono) dd.className = 'mono'
      details.append(dt, dd)
    }
    element('review-note', HTMLElement).textContent =
      `将新增 1 个插件，保留市场原有 ${job.baselineCount} 个插件。确认后将依次登记归属、提交审核、核对变更、在本地签名并导入市场。`
    review.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  function showProgress(job: JobDetails) {
    current = job
    form.hidden = true
    review.hidden = true
    progress.hidden = false
    const failed = job.outcome === 'interrupted'
    const complete = job.phase === 'verified' && job.receipt !== null && job.outcome === 'published'
    progress.dataset.failed = String(failed)
    let title = `正在发布 ${job.title}`
    if (failed) title = '发布需要继续处理'
    if (complete) title = '插件已上架'
    element('progress-title', HTMLElement).textContent = title
    const steps = [
      '签名与市场信息检查',
      '插件提交与审核',
      '核对确切发布变更',
      '本地签名与市场导入',
      '验证线上目录与安装包'
    ]
    const active: Record<string, number> = {
      ready: 1,
      staging: 1,
      prepared: 2,
      'sign-started': 3,
      signed: 3,
      imported: 4,
      verified: 5
    }
    const index = active[job.phase] ?? 1
    const timeline = element('timeline', HTMLOListElement)
    timeline.replaceChildren()
    for (const [i, title] of steps.entries()) {
      const li = document.createElement('li')
      li.textContent = title
      li.dataset.status = 'pending'
      if (i === index) li.dataset.status = 'current'
      if (i < index) li.dataset.status = 'done'
      timeline.append(li)
    }
    let message = '正在执行已确认的发布计划。可以刷新页面，操作会保留在本地记录中。'
    if (failed)
      message =
        '操作记录已保留。检查本机连接和发布日志后，可继续同一次发布；请勿重新创建同版本发布。'
    if (complete && job.receipt)
      message = `线上目录 #${job.receipt.sequence} · ${job.receipt.packageCount} 个插件。目录签名和插件签名验证通过。`
    element('progress-message', HTMLElement).textContent = message
    resume.hidden = !failed
    resume.disabled = pending
    newButton.hidden = !complete
    marketLink.hidden = !complete
    const report = element('report-link', HTMLAnchorElement)
    report.hidden = false
    report.href = `/api/job/${job.id}/report`
    if (complete) {
      const url = new URL('marketplace/', job.destination)
      url.searchParams.set('plugin', job.pluginId)
      marketLink.href = url.href
    }
  }

  async function poll(id: string, version: number) {
    try {
      const job = await request(`/api/job/${id}`, jobResponseSchema)
      if (version !== generation) return
      showProgress(job)
      if (job.outcome === 'running')
        timer = setTimeout(() => void poll(id, version), POLL_INTERVAL_MS)
      else await history()
    } catch (cause) {
      if (version === generation) error(cause)
    }
  }

  async function openJob(job: Job) {
    if (pending) return
    stopPolling()
    resetError()
    if (job.outcome === 'ready') showReview(job)
    else await poll(job.id, generation)
  }

  async function beginPublish() {
    if (!current || pending) return
    pending = true
    publish.disabled = true
    resume.disabled = true
    resetError()
    stopPolling()
    try {
      const job = await request('/api/publish', jobResponseSchema, {
        id: current.id,
        digest: current.digest,
        confirmed: true
      })
      showProgress(job)
      await history()
      if (job.outcome === 'running')
        timer = setTimeout(() => void poll(job.id, generation), POLL_INTERVAL_MS)
    } catch (cause) {
      error(cause)
      publish.disabled = !confirm.checked
    } finally {
      pending = false
      resume.disabled = false
    }
  }

  manifestInput.addEventListener(
    'change',
    () => void selectManifest(manifestInput.files?.[0]).catch(error)
  )
  const dropZone = element('drop-zone', HTMLLabelElement)
  dropZone.addEventListener('dragover', (event) => {
    event.preventDefault()
    dropZone.dataset.drag = 'true'
  })
  dropZone.addEventListener('dragleave', () => {
    dropZone.dataset.drag = 'false'
  })
  dropZone.addEventListener('drop', (event) => {
    event.preventDefault()
    dropZone.dataset.drag = 'false'
    const file = event.dataTransfer?.files[0]
    if (file) {
      manifestInput.required = false
      void selectManifest(file).catch(error)
    }
  })
  listingInput.addEventListener('change', async () => {
    try {
      const file = listingInput.files?.[0]
      if (!file) return
      if (file.size > MAX_FILE_BYTES) throw new Error('市场信息文件过大。')
      const parsed = v.safeParse(
        v.pipe(v.string(), v.parseJson(), listingInputSchema),
        await file.text()
      )
      if (!parsed.success) throw new Error('市场信息格式不正确，请检查 listing.json。')
      listing = parsed.output
      name.value = listing.displayName
      summary.value = listing.summary
      description.value = listing.description
      const first = listing.categories[0]
      if (first && Array.from(category.options).some((option) => option.value === first))
        category.value = first
      homepage.value = listing.homepageUrl ?? ''
      resetError()
    } catch (cause) {
      error(cause)
    }
  })
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (pending) return
    if (!manifestText) {
      error(new Error('请先选择插件签名包。'))
      return
    }
    pending = true
    fields.disabled = true
    check.disabled = true
    check.textContent = '正在检查签名与目录…'
    resetError()
    try {
      const candidateListing = {
        displayName: name.value.trim(),
        summary: summary.value.trim(),
        description: description.value.trim(),
        categories:
          listing?.categories[0] === category.value ? listing.categories : [category.value],
        homepageUrl: homepage.value.trim() || null,
        iconUrl: listing?.iconUrl ?? null
      }
      const validated = v.parse(listingInputSchema, candidateListing)
      const job = await request('/api/prepare', jobSchema, { manifestText, listing: validated })
      stopPolling()
      showReview(job)
      await history()
    } catch (cause) {
      error(cause)
    } finally {
      pending = false
      fields.disabled = false
      check.disabled = false
      check.textContent = '检查并生成发布计划 →'
    }
  })
  confirm.addEventListener('change', () => {
    publish.disabled = !confirm.checked || pending
  })
  publish.addEventListener('click', () => void beginPublish())
  resume.addEventListener('click', () => void beginPublish())
  const back = () => {
    stopPolling()
    current = null
    form.hidden = false
    review.hidden = true
    progress.hidden = true
    resetError()
  }
  element('edit-button', HTMLButtonElement).addEventListener('click', back)
  newButton.addEventListener('click', () => {
    back()
    form.reset()
    manifestText = ''
    listing = null
    manifestInput.required = true
    element('file-name', HTMLElement).textContent = '选择插件签名包'
  })
  element('refresh-history', HTMLButtonElement).addEventListener(
    'click',
    () => void history().catch(error)
  )
  window.addEventListener('pagehide', stopPolling)
  void history().catch(error)
}

initialize()
