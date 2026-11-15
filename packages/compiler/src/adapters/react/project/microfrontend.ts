import type { CompilerOptions, LowcodeThemeSwitchPosition } from '#compiler/types'
import { compact } from 'es-toolkit'

export function buildReactMicrofrontendContext(): string {
  return `import { useSyncExternalStore } from 'react'
import type { OpenPencilMicrofrontendHostContextV1 } from './__microfrontend-abi'

let currentContext: OpenPencilMicrofrontendHostContextV1 | null = null
let mountTarget: HTMLElement | null = null
const listeners = new Set<() => void>()

export function setMicrofrontendContext(
  value: OpenPencilMicrofrontendHostContextV1 | null
): void {
  currentContext = value
  for (const listener of listeners) listener()
}

export function setMicrofrontendMountTarget(value: HTMLElement | null): void {
  mountTarget = value
}

export function microfrontendBasePath(): string {
  return currentContext?.basePath ?? '/'
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function contextSnapshot(): OpenPencilMicrofrontendHostContextV1 | null {
  return currentContext
}

export function useMicrofrontendRouting(): { basePath: string; location: string } {
  const context = useSyncExternalStore(subscribe, contextSnapshot, contextSnapshot)
  const basePath = context?.basePath ?? '/'
  const location = context?.location
  const base = basePath === '/' ? '' : basePath.endsWith('/') ? basePath.slice(0, -1) : basePath
  const pathname = location?.pathname ?? '/'
  const relativePathname = base && (pathname === base || pathname.startsWith(base + '/'))
    ? pathname.slice(base.length) || '/'
    : pathname
  return {
    basePath,
    location: location
      ? \`\${relativePathname}\${location.search}\${location.hash}\`
      : relativePathname
  }
}

export function microfrontendHostContext(): OpenPencilMicrofrontendHostContextV1 | null {
  return currentContext
}

export function microfrontendPortalTarget(): HTMLElement | null {
  if (currentContext?.portalTarget) return currentContext.portalTarget
  const root = mountTarget?.getRootNode()
  return root instanceof Document || root instanceof ShadowRoot
    ? root.querySelector<HTMLElement>('[data-openpencil-portal]')
    : null
}
`
}

interface ReactMicrofrontendRuntimeOptions {
  i18n: boolean
  toast: boolean
  confirm: boolean
  theme: boolean
  themeSwitchPosition?: LowcodeThemeSwitchPosition | false
  analytics: boolean
  analyticsConsentBanner: boolean
  motionCSS: boolean
  motionRuntime: boolean
  generatedEffectRuntime: boolean
}

export function buildReactMicrofrontendEntry(
  options: CompilerOptions,
  runtime: ReactMicrofrontendRuntimeOptions
): string {
  const packaging = options.packaging
  if (!packaging) {
    throw new TypeError('React microfrontend entry requires microfrontend packaging')
  }
  const appId = JSON.stringify(packaging.appId)
  const i18nImport = runtime.i18n ? `import { I18nProvider } from './_lowcode_i18n'\n` : ''
  const toastImport = runtime.toast ? `import { ToastHost } from './_lowcode_toast'\n` : ''
  const confirmImport = runtime.confirm ? `import { ConfirmHost } from './_lowcode_confirm'\n` : ''
  const themeSwitchEnabled = runtime.theme && runtime.themeSwitchPosition !== false
  const themeImport = buildMicrofrontendThemeImport(runtime.theme, themeSwitchEnabled)
  const analyticsImport = buildMicrofrontendAnalyticsImport(
    runtime.analytics,
    runtime.analyticsConsentBanner
  )
  const motionImports = buildMicrofrontendMotionImports(runtime.motionCSS, runtime.motionRuntime)
  const effectImport = runtime.generatedEffectRuntime
    ? `import './__generated-effect-runtime'\n`
    : ''
  const runtimeCleanup = buildMicrofrontendRuntimeCleanup(runtime)
  let app = '<App />'
  if (runtime.i18n) app = `<I18nProvider>\n      ${app}\n    </I18nProvider>`
  const themeSwitch =
    typeof runtime.themeSwitchPosition === 'string'
      ? `<LowcodeThemeSwitch position="${runtime.themeSwitchPosition}" />`
      : '<LowcodeThemeSwitch />'
  if (runtime.theme) {
    app = `<LowcodeThemeProvider>\n      ${app}${
      themeSwitchEnabled ? `\n      ${themeSwitch}` : ''
    }\n    </LowcodeThemeProvider>`
  }
  const runtimeChildren = compact([
    runtime.toast ? '<ToastHost />' : '',
    runtime.confirm ? '<ConfirmHost />' : '',
    runtime.analyticsConsentBanner ? '<LowcodeAnalyticsConsentBanner />' : ''
  ])
    .map((child) => `\n    ${child}`)
    .join('')
  return `import { StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { OpenPencilMicrofrontendHostContextV1 } from './__microfrontend-abi'
import App from './App'
import {
  setMicrofrontendContext,
  setMicrofrontendMountTarget
} from './__microfrontend-context'
${i18nImport}${toastImport}${confirmImport}${themeImport}${analyticsImport}${motionImports}${effectImport}import './index.css'

const APP_ID = ${appId}

let root: Root | null = null
let container: HTMLElement | null = null

function assertContext(context: OpenPencilMicrofrontendHostContextV1): void {
  if (context.appId !== APP_ID) {
    throw new Error(\`Microfrontend context appId must be "\${APP_ID}"\`)
  }
  if (!context.basePath.startsWith('/')) {
    throw new Error('Microfrontend basePath must start with /')
  }
}

function hostLocation(context: OpenPencilMicrofrontendHostContextV1): string {
  return \`\${context.location.pathname}\${context.location.search}\${context.location.hash}\`
}

function applyContext(context: OpenPencilMicrofrontendHostContextV1): void {
  assertContext(context)
  setMicrofrontendContext(context)
  const next = hostLocation(context)
  const current = \`\${window.location.pathname}\${window.location.search}\${window.location.hash}\`
  if (next !== current) {
    window.history.replaceState(window.history.state, '', next)
  }
}

export async function bootstrap(): Promise<void> {}

export async function mount(
  target: HTMLElement,
  context: OpenPencilMicrofrontendHostContextV1
): Promise<void> {
  if (root) throw new Error('Microfrontend is already mounted')
  applyContext(context)
  container = target
  setMicrofrontendMountTarget(target)
  root = createRoot(target)
  root.render(
    <StrictMode>
      ${app}${runtimeChildren}
    </StrictMode>
  )
}

export async function update(context: OpenPencilMicrofrontendHostContextV1): Promise<void> {
  if (!root) return
  applyContext(context)
}

export async function unmount(): Promise<void> {
  if (!root) return
  root.unmount()
${runtimeCleanup}  if (container) container.replaceChildren()
  root = null
  container = null
  setMicrofrontendMountTarget(null)
  setMicrofrontendContext(null)
}
`
}

function buildMicrofrontendRuntimeCleanup(runtime: ReactMicrofrontendRuntimeOptions): string {
  return compact([
    runtime.motionRuntime
      ? `  ;(globalThis as typeof globalThis & { __OPENPENCIL_MOTION_RUNTIME__?: { dispose(): void } })\n    .__OPENPENCIL_MOTION_RUNTIME__?.dispose()`
      : '',
    runtime.generatedEffectRuntime
      ? `  ;(window as Window & { __OPENPENCIL_GENERATED_EFFECT_RUNTIME__?: { dispose(): void } })\n    .__OPENPENCIL_GENERATED_EFFECT_RUNTIME__?.dispose()`
      : ''
  ])
    .map((line) => `${line}\n`)
    .join('')
}

function buildMicrofrontendThemeImport(theme: boolean, themeSwitchEnabled: boolean): string {
  if (!theme) return ''
  const switchImport = themeSwitchEnabled ? ', LowcodeThemeSwitch' : ''
  return `import { LowcodeThemeProvider${switchImport} } from './_lowcode_theme'\n`
}

function buildMicrofrontendMotionImports(css: boolean, runtime: boolean): string {
  return `${css ? `import './__motion.css'\n` : ''}${
    runtime ? `import './__motion-runtime'\n` : ''
  }`
}

function buildMicrofrontendAnalyticsImport(analytics: boolean, consentBanner: boolean): string {
  if (consentBanner) {
    return `import { LowcodeAnalyticsConsentBanner } from './_lowcode_analytics'\n`
  }
  return analytics ? `import './_lowcode_analytics'\n` : ''
}
