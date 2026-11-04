import { courses, type Course } from './courses'
import { readProgress, writeProgress } from './storage'

interface LessonCopy {
  label: string
  description: string
  points: string[]
  note: string
}

const copy: Record<string, LessonCopy> = {
  lowcode: {
    label: 'LESSON 01 · 设计入门',
    description:
      '以 CRM 客户管理为主线，从空白画框开始，放置表单、输入框、选择器和数据表格。逐项配置字段、绑定与提交校验，保留插件依赖，再检查保存重开和导出运行。',
    points: ['基础控件与数据表格', '字段绑定与表单校验', '检查点与依赖锁', '导出运行与行为核对'],
    note: '基础练习使用演示数据。表单校验通过后的提示，不代表数据已经写入数据库。视频如实说明内嵌编译预览超时和系统保存选择器未完成的情况；练习包提供从实际手动设计提取并验证的 React 运行源码。接入真实后端后，还需要验证登录、请求、失败重试及保存后重开。ERP、审批、订单和项目管理部分是对既有模板的迁移说明。'
  },
  publishing: {
    label: 'LESSON 02 · 插件进阶',
    description:
      '使用本地可视化发布台，核对目标市场、选择已签名插件包、填写展示信息并审阅发布计划。理解完整发布结果，以及中断后继续原操作和刷新后恢复记录的方法。',
    points: ['准备与目标核对', '包与展示信息', '发布链路与签名核验', '中断恢复与历史记录'],
    note: '发布操作在隔离测试市场中分步演示，正式市场只作只读参考。开始前需要管理员准备发布者、签名策略和受控本地连接配置。当前可视化入口用于新增稳定版插件；已有插件更新沿用原更新流程。不要把私钥或连接密钥上传到网页。只有在线目录和插件包签名核验通过，才算完成发布。'
  },
  'manual-sites': {
    label: 'LESSON 03 · 网站实战',
    description:
      '在 OpenPencil 界面从空白文档手动搭建插件平台与在线课堂，使用真实目录和课程播放器插件，配置章节、导航和响应式布局，再保存重开、构建并在线验证。',
    points: [
      '新增插件安装与启用',
      '手工布局和属性配置',
      '课程章节与进度恢复',
      '保存重开与在线验收'
    ],
    note: '本课由本次真实操作截图剪辑为分步演示，包含中文旁白和字幕。画布图层和控件通过界面手动制作；原始 FIG 保存使用本机接口，源码由官方 CLI 编译和构建。内置浏览器的直接下载未取得文件，教程如实说明。新增插件已在本地设计器安装启用，尚未发布到远程签名市场。'
  }
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error(`Missing lesson element: ${id}`)
  return found as T
}

const video = element<HTMLVideoElement>('lesson-video')
const resume = element<HTMLButtonElement>('resume-button')
const chapterList = element<HTMLOListElement>('chapters')
const cover = element('play-cover')
const live = element('live-status')
const progressBar = element('chapter-progress-bar')
let current: Course | undefined
let pendingSeek = 0
let lastSaved = -1
let activeChapter = -1

function time(seconds: number): string {
  const rounded = Math.floor(seconds)
  return `${String(Math.floor(rounded / 60)).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`
}

function saveProgress(): void {
  if (
    !current ||
    !Number.isFinite(video.currentTime) ||
    video.readyState === 0 ||
    video.currentTime <= 0
  )
    return
  const seconds = Math.floor(video.currentTime)
  if (lastSaved === seconds) return
  if (writeProgress(current.id, seconds)) {
    lastSaved = seconds
  } else {
    element('watch-status').textContent = '中文讲解 · 浏览器未保存学习进度'
  }
}

function updateChapter(): void {
  if (!current) return
  const seconds = video.currentTime
  const index = Math.max(
    0,
    current.scenes.findLastIndex((chapter) => chapter.start <= seconds + 0.1)
  )
  progressBar.style.width = `${Math.min(100, (seconds / current.duration) * 100)}%`
  if (index === activeChapter) return
  activeChapter = index
  chapterList.querySelectorAll('button').forEach((button, i) => {
    if (i === index) button.setAttribute('aria-current', 'true')
    else button.removeAttribute('aria-current')
  })
}

function playVideo(): void {
  void video.play().catch(() => {
    live.textContent = '请点击视频播放器中的播放按钮继续。'
  })
}

function jump(seconds: number): void {
  if (!current) return
  const target = Math.max(0, Math.min(seconds, current.duration))
  pendingSeek = target
  if (video.readyState > 0) video.currentTime = target
  history.replaceState(null, '', `#${current.id}?t=${Math.floor(target)}`)
  resume.hidden = true
  playVideo()
  updateChapter()
}

function resource(label: string, href: string, filename: string, size: string): HTMLAnchorElement {
  const link = document.createElement('a')
  link.href = href
  if (filename) link.download = filename
  else {
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }
  link.append(document.createTextNode(label))
  const detail = document.createElement('span')
  detail.textContent = `${size} ${filename ? '↓' : '↗'}`
  link.append(detail)
  return link
}

function chapters(course: Course): void {
  chapterList.replaceChildren()
  chapterList.scrollTop = 0
  const transcript = element('transcript-content')
  transcript.replaceChildren()
  course.scenes.forEach((chapter, index) => {
    const title = chapter.title.replace(/^\d+\s+/, '')
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('aria-label', `${time(chapter.start)} ${title}`)
    for (const [className, value] of [
      ['chapter-index', String(index + 1).padStart(2, '0')],
      ['chapter-name', title],
      ['chapter-time', time(chapter.start)]
    ]) {
      const span = document.createElement('span')
      span.className = className ?? ''
      span.textContent = value ?? ''
      button.append(span)
    }
    button.addEventListener('click', () => {
      jump(chapter.start)
      live.textContent = `已跳转至 ${time(chapter.start)}，${title}`
    })
    item.append(button)
    chapterList.append(item)
    const section = document.createElement('section')
    section.className = 'transcript-section'
    const heading = document.createElement('h3')
    heading.textContent = title
    const seek = document.createElement('button')
    seek.type = 'button'
    seek.textContent = `${time(chapter.start)} · 跳转到此处`
    seek.addEventListener('click', () => {
      jump(chapter.start)
      video.scrollIntoView({ block: 'center' })
    })
    const paragraph = document.createElement('p')
    paragraph.textContent = chapter.transcript
    section.append(heading, seek, paragraph)
    transcript.append(section)
  })
}

function loadCourse(course: Course, start: number): void {
  saveProgress()
  video.pause()
  current = course
  pendingSeek = Math.max(0, Math.min(start, course.duration))
  lastSaved = -1
  activeChapter = -1
  const text = copy[course.id]
  if (!text) return
  element('lesson-title').textContent = course.scenes[0]?.title ?? '操作教学'
  element('lesson-label').textContent = text.label
  element('lesson-description').textContent = text.description
  element('lesson-note').textContent = text.note
  document.title = `${course.scenes[0]?.title ?? '操作教学'} · OpenPencil 课堂`
  element('chapter-count').textContent = String(course.scenes.length)
  element('chapter-duration').textContent = time(Math.round(course.duration))
  element('video-error').hidden = true
  cover.hidden = false
  const points = element('learning-points')
  points.replaceChildren(
    ...text.points.map((point) => {
      const span = document.createElement('span')
      span.textContent = point
      return span
    })
  )
  document.querySelectorAll<HTMLButtonElement>('[data-course]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.course === course.id))
  })
  chapters(course)
  const resources = element('resource-links')
  const links = [
    resource(
      '下载视频',
      course.video,
      `${course.scenes[0]?.title ?? course.id}.mp4`,
      `${(course.bytes / 1_000_000).toFixed(1)} MB`
    ),
    resource('中文字幕', `./media/${course.id}.srt`, `${course.id}.srt`, 'SRT'),
    resource('操作说明', `./media/${course.id}-guide.txt`, `${course.id}-guide.txt`, 'TXT')
  ]
  if (course.id === 'lowcode')
    links.unshift(
      resource('CRM 练习项目', './media/crm-practice.zip', 'CRM手动低代码练习项目.zip', 'ZIP')
    )
  if (course.id === 'manual-sites')
    links.unshift(
      resource(
        '双站设计与源码',
        './media/manual-sites-practice.zip',
        'OpenPencil双站设计与源码.zip',
        'ZIP'
      ),
      resource(
        '插件平台示例',
        'https://openpencil-plugin-platform.huangzhibin-sq.chatgpt.site',
        '',
        'Sites'
      ),
      resource(
        '在线课堂示例',
        'https://openpencil-classroom.huangzhibin-sq.chatgpt.site',
        '',
        'Sites'
      )
    )
  resources.replaceChildren(...links)
  video.replaceChildren()
  const track = document.createElement('track')
  track.kind = 'subtitles'
  track.srclang = 'zh-CN'
  track.label = '中文（视频已含画面字幕）'
  track.src = `./media/${course.id}.vtt`
  video.append(track)
  video.poster = `./media/${course.id}-poster.jpg`
  video.src = course.video
  video.load()
  const previous = readProgress(course.id, course.duration)
  resume.hidden = previous === 0 || start > 0
  resume.textContent = `继续上次学习 · ${time(previous)}`
  resume.dataset.seconds = String(previous)
  element('watch-status').textContent = '中文讲解 · 已含画面字幕'
  updateChapter()
  live.textContent = `已选择${course.scenes[0]?.title ?? '课程'}，共 ${course.scenes.length} 个章节。`
}

function openHash(): void {
  const [id, search] = location.hash.slice(1).split('?')
  const requestedCourse = courses.find((entry) => entry.id === id)
  if (!requestedCourse && current) return
  const course = requestedCourse ?? courses[0]
  if (!course) return
  const requested = Number(new URLSearchParams(search).get('t'))
  const start = Number.isFinite(requested) ? requested : 0
  loadCourse(course, start)
}

document.querySelectorAll<HTMLButtonElement>('[data-course]').forEach((button) => {
  button.addEventListener('click', () => {
    const id = button.dataset.course
    if (!id || current?.id === id) return
    location.hash = id
  })
})
element('play-button').addEventListener('click', playVideo)
element('restart-button').addEventListener('click', () => jump(0))
resume.addEventListener('click', () => jump(Number(resume.dataset.seconds) || 0))
video.addEventListener('loadedmetadata', () => {
  if (pendingSeek > 0) video.currentTime = pendingSeek
  updateChapter()
})
video.addEventListener('play', () => {
  cover.hidden = true
  resume.hidden = true
  if (element('watch-status').textContent?.startsWith('本课播放完毕')) {
    element('watch-status').textContent = '中文讲解 · 已含画面字幕'
  }
})
video.addEventListener('timeupdate', () => {
  updateChapter()
  saveProgress()
})
video.addEventListener('pause', saveProgress)
video.addEventListener('ended', () => {
  saveProgress()
  element('watch-status').textContent = '本课播放完毕 · 可以下载材料动手练习'
  live.textContent = '本课播放完毕。'
})
video.addEventListener('error', () => {
  if (video.error) element('video-error').hidden = false
})
window.addEventListener('hashchange', openHash)
window.addEventListener('pagehide', saveProgress)
openHash()
