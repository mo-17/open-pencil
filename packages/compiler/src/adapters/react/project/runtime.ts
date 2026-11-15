import {
  hasApplicationGuards,
  APPLICATION_GUARDS_FILE,
  REACT_APPLICATION_GUARDS_FILE
} from '#compiler/adapters/application-guards/emit'
import { reactApplicationGuardsSource } from '#compiler/adapters/application-guards/react'
import { applicationGuardsRuntimeSource } from '#compiler/adapters/application-guards/runtime'
import {
  applicationNavigationFile,
  buildReactApplicationNavigation
} from '#compiler/adapters/application-navigation/source'
import { hasApplicationPageSessions } from '#compiler/adapters/application-session/emit'
import {
  REACT_APPLICATION_SESSION_FILE,
  reactApplicationSessionSource
} from '#compiler/adapters/application-session/react'
import {
  APPLICATION_SESSION_FILE,
  applicationSessionRuntimeSource
} from '#compiler/adapters/application-session/runtime'
import { buildPreviewBridge } from '#compiler/adapters/preview-bridge'
import { buildComponentModule } from '#compiler/adapters/react/emit/component'
import { nodesHaveBackHandler, pageUsesAnalytics } from '#compiler/adapters/react/ir-walk'
import { buildLowcodeAnalyticsRuntime } from '#compiler/adapters/react/lowcode/analytics'
import { buildLowcodeConfirmRuntime } from '#compiler/adapters/react/lowcode/confirm'
import {
  buildI18nCoverageReport,
  buildLocaleCatalog,
  buildLocaleSwitcher,
  buildLowcodeI18nRuntime,
  buildTranslatedCatalog,
  sourceCatalogPath,
  SOURCE_LOCALE
} from '#compiler/adapters/react/lowcode/i18n'
import { buildLowcodeServerClientRuntime } from '#compiler/adapters/react/lowcode/server-client'
import { emitServerArtifacts } from '#compiler/adapters/react/lowcode/server-edge'
import { buildLowcodeStateRuntime } from '#compiler/adapters/react/lowcode/state'
import {
  buildLowcodeSupabaseRuntime,
  buildSupabaseEnvExample,
  buildViteEnvDts
} from '#compiler/adapters/react/lowcode/supabase'
import { buildLowcodeToastRuntime } from '#compiler/adapters/react/lowcode/toast'
import { buildLowcodeValidationRuntime } from '#compiler/adapters/react/lowcode/validation'
import { emitReactModuleRuntimes } from '#compiler/adapters/react/modules/registry'
import type { ReactModuleProjectContribution } from '#compiler/adapters/react/modules/types'
import type { ReactMotionPlan } from '#compiler/adapters/react/motion/types'
import type { UIKitAdapter } from '#compiler/adapters/react/ui-kit/types'
import type {
  ComponentDef,
  IRNode,
  IRServerWorkflow,
  IRSupabaseConfig,
  IRTranslations,
  IRTree
} from '#compiler/ir/types'
import type { CompilerOptions } from '#compiler/types'

import { componentBodyNodes } from './content'

const LOWCODE_STATE_FILE = 'src/_lowcode_state.ts'

const LOWCODE_SUPABASE_FILE = 'src/_lowcode_supabase.ts'

const LOWCODE_SERVER_FILE = 'src/_lowcode_server.ts'

const LOWCODE_I18N_FILE = 'src/_lowcode_i18n.tsx'

const LOWCODE_TOAST_FILE = 'src/_lowcode_toast.tsx'

const LOWCODE_CONFIRM_FILE = 'src/_lowcode_confirm.tsx'

const LOWCODE_VALIDATION_FILE = 'src/_lowcode_validation.tsx'

export const LOWCODE_THEME_FILE = 'src/_lowcode_theme.tsx'

const LOWCODE_ANALYTICS_FILE = 'src/_lowcode_analytics.ts'

const PROTOTYPE_RUNTIME_FILE = 'src/__prototype-runtime.ts'

const GENERATED_EFFECT_RUNTIME_FILE = 'src/__generated-effect-runtime.ts'

export function projectHasBack(
  irs: readonly IRTree[],
  components: readonly ComponentDef[]
): boolean {
  return (
    irs.some((ir) => nodesHaveBackHandler(ir.children)) ||
    components.some((component) => nodesHaveBackHandler(componentBodyNodes(component)))
  )
}

export function emitApplicationRuntimeFiles(
  files: Map<string, string | Uint8Array>,
  irs: readonly IRTree[],
  components: readonly ComponentDef[],
  options: CompilerOptions
): void {
  if (projectHasBack(irs, components))
    files.set(applicationNavigationFile, buildReactApplicationNavigation(hasApplicationGuards(irs)))
  if (hasApplicationGuards(irs)) {
    if (options.devMode)
      files.set(
        'src/__preview-bridge.ts',
        buildPreviewBridge({ documentState: !options.backendPreview, applicationGuards: true })
      )
    files.set(APPLICATION_GUARDS_FILE, applicationGuardsRuntimeSource(irs))
    const analytics =
      files.has('src/_lowcode_analytics.ts') &&
      String(files.get('src/_lowcode_analytics.ts')).includes(
        'export function LowcodeAnalyticsRouteTracker'
      )
    files.set(
      REACT_APPLICATION_GUARDS_FILE,
      reactApplicationGuardsSource(irs, projectHasBack(irs, components), analytics)
    )
  }
  if (hasApplicationPageSessions(irs)) {
    files.set(
      APPLICATION_SESSION_FILE,
      applicationSessionRuntimeSource(
        irs,
        options.devMode && !options.backendPreview,
        hasApplicationGuards(irs)
      )
    )
    files.set(REACT_APPLICATION_SESSION_FILE, reactApplicationSessionSource())
    if (options.devMode) files.set('src/vite-env.d.ts', '/// <reference types="vite/client" />\n')
  }
}

/** Phase 3 §8: emit one `src/components/<Name>.tsx` per reusable component.
 *  Pages reference them via the import prefix set in the scaffold options
 *  (`./components/` single-page, `../components/` multi-page). */
function emitComponentFiles(
  files: Map<string, string | Uint8Array>,
  components: readonly ComponentDef[],
  devMode: boolean,
  uiKit: UIKitAdapter | null,
  animatedComponentNames: ReadonlySet<string>,
  eventComponentNames: ReadonlySet<string>,
  motionScopeComponentNames: ReadonlySet<string>,
  prototypeComponentNames: ReadonlySet<string>,
  routerAvailable: boolean,
  applicationGuards: boolean
): void {
  for (const def of components) {
    files.set(
      `src/components/${def.name}.tsx`,
      buildComponentModule(
        def,
        devMode,
        uiKit,
        animatedComponentNames.has(def.name),
        eventComponentNames.has(def.name),
        motionScopeComponentNames.has(def.name),
        prototypeComponentNames.has(def.name),
        routerAvailable,
        applicationGuards
      )
    )
  }
}

export function validationActiveIn(
  irs: readonly IRTree[],
  components: readonly ComponentDef[]
): boolean {
  return (
    irs.some((ir) => (ir.validatedFields?.length ?? 0) > 0) ||
    components.some((def) => (def.validatedFields?.length ?? 0) > 0)
  )
}

export function analyticsActiveIn(irs: readonly IRTree[]): boolean {
  return irs.some((ir) => ir.analyticsConfig !== undefined || pageUsesAnalytics(ir))
}

export function analyticsRequiresConsent(config: IRTree['analyticsConfig']): boolean {
  if (config?.consentRequired !== undefined) return config.consentRequired
  return config?.consentRegionPreset === 'eea'
}

/** Phase 3 §9: emit the i18n runtime + source-locale catalog when i18n is
 *  active. The app body's `<FormattedMessage>` calls come from the IR
 *  (`IRText.messageId`); main.tsx wraps `<App/>` in `<I18nProvider>`.
 *
 *  Phase 3 §9 v2: each declared target locale gets a `src/locales/<loc>.json`
 *  stub (pre-filled with the source strings to translate in place) registered
 *  in the runtime, plus a `LocaleSwitcher` component (emitted only when ≥1
 *  target exists — a switcher with just the source locale is pointless). */
/** The resolved per-emission inputs the on-demand lowcode runtime files need. */
interface LowcodeRuntimeEmit {
  packageName: string
  docStates: readonly IRTree['docStates'][number][]
  supabaseConfig: IRSupabaseConfig | undefined
  i18nActive: boolean
  messages: ReadonlyMap<string, string>
  sourceLocale: string
  targetLocales: readonly string[]
  translations: IRTranslations | undefined
  toastActive: boolean
  confirmActive: boolean
  validationActive: boolean
  mountedValidationSummary: boolean
  analyticsActive: boolean
  analyticsConfig: IRTree['analyticsConfig']
  analyticsRouteTracking?: boolean
  analyticsConsentBanner?: boolean
  microfrontend: boolean
}

interface RuntimeAndComponentEmit {
  motion: ReactMotionPlan
  generatedEffect: { runtime?: string }
  prototype: {
    runtime?: string
    prototypeComponentNames: ReadonlySet<string>
  }
  routerAvailable: boolean
}

/** Emit every on-demand lowcode runtime file (doc-state store, Supabase client,
 *  i18n, toast, confirm, validation). Shared by the single-page and multi-page
 *  emitters so the identical call sequence stays in one place (and clone-free). */
export function emitLowcodeRuntimes(
  files: Map<string, string | Uint8Array>,
  e: LowcodeRuntimeEmit
): void {
  maybeEmitLowcodeRuntime(files, e.docStates, e.packageName, e.microfrontend)
  maybeEmitLowcodeSupabaseRuntime(files, e.supabaseConfig)
  maybeEmitI18n(files, e.i18nActive, e.messages, e.sourceLocale, e.targetLocales, e.translations)
  maybeEmitLowcodeToastRuntime(files, e.toastActive)
  maybeEmitLowcodeConfirmRuntime(files, e.confirmActive)
  maybeEmitLowcodeValidationRuntime(files, e.validationActive, e.mountedValidationSummary)
  maybeEmitLowcodeAnalyticsRuntime(
    files,
    e.analyticsActive,
    e.analyticsConfig,
    e.analyticsRouteTracking,
    e.analyticsConsentBanner
  )
}

function emitServerWorkflowFiles(
  files: Map<string, string | Uint8Array>,
  workflows: readonly IRServerWorkflow[]
): readonly string[] {
  return emitServerArtifacts(files, workflows, LOWCODE_SERVER_FILE, buildLowcodeServerClientRuntime)
}

export function emitReactProjectRuntime(
  files: Map<string, string | Uint8Array>,
  components: readonly ComponentDef[],
  options: CompilerOptions,
  uiKit: UIKitAdapter | null,
  modules: ReactModuleProjectContribution,
  workflows: readonly IRServerWorkflow[],
  runtime: RuntimeAndComponentEmit
): readonly string[] {
  const workflowFiles = emitServerWorkflowFiles(files, workflows)
  emitReactModuleRuntimes(files, modules, {
    devMode: options.devMode,
    microfrontend: options.packaging?.kind === 'microfrontend'
  })
  emitRuntimeAndComponentFiles(files, components, options.devMode, uiKit, runtime)
  return workflowFiles
}

/** Emit runtime artifacts and reusable component modules in their stable order. */
function emitRuntimeAndComponentFiles(
  files: Map<string, string | Uint8Array>,
  components: readonly ComponentDef[],
  devMode: boolean,
  uiKit: UIKitAdapter | null,
  e: RuntimeAndComponentEmit
): void {
  emitMotionFiles(files, e.motion)
  emitGeneratedEffectRuntime(files, e.generatedEffect.runtime)
  emitPrototypeRuntime(files, e.prototype.runtime)
  emitComponentFiles(
    files,
    components,
    devMode,
    uiKit,
    e.motion.animatedComponentNames,
    e.motion.eventComponentNames,
    e.motion.motionScopeComponentNames,
    e.prototype.prototypeComponentNames,
    e.routerAvailable,
    files.has(APPLICATION_GUARDS_FILE)
  )
}

function maybeEmitI18n(
  files: Map<string, string | Uint8Array>,
  active: boolean,
  messages: ReadonlyMap<string, string>,
  sourceLocale: string,
  targetLocales: readonly string[],
  translations: IRTranslations | undefined
): void {
  if (!active) return
  // Source locale catalog is always the source strings (it IS the source).
  files.set(`src/${sourceCatalogPath(sourceLocale)}`, buildLocaleCatalog(messages))
  // Phase 3 §9 v7: each target locale catalog is pre-filled from authored
  // translations (missing entries fall back to the source string).
  for (const loc of targetLocales) {
    files.set(`src/locales/${loc}.json`, buildTranslatedCatalog(messages, translations?.[loc]))
  }
  files.set(LOWCODE_I18N_FILE, buildLowcodeI18nRuntime(sourceLocale, targetLocales))
  if (targetLocales.length > 0) {
    files.set('src/components/LocaleSwitcher.tsx', buildLocaleSwitcher())
    // Phase 3 §9 v10: a build-time translation-coverage report (which source
    // strings each target locale still lacks). Not imported by the app.
    files.set(
      'src/locales/_coverage.json',
      buildI18nCoverageReport(messages, sourceLocale, targetLocales, translations)
    )
  }
}

/** Phase 3 §9 v8 — the configured source locale (the language canvas strings are
 *  authored in), defaulting to `SOURCE_LOCALE` ('en') when unset/blank. */
export function resolveSourceLocale(options: CompilerOptions): string {
  const src = options.sourceLocale?.trim()
  return src ? src : SOURCE_LOCALE
}

/** Phase 3 §9 v2/v7: normalize the target locales — the union of the declared
 *  `options.locales` and any locale that carries authored translations (so
 *  authoring a translation is sufficient to wire its catalog + switcher entry).
 *  Drops empties, the source locale, and duplicates (declared order first, then
 *  translation-only locales in catalog order). */
export function resolveTargetLocales(
  raw: readonly string[] | undefined,
  translations: IRTranslations | undefined,
  sourceLocale: string
): string[] {
  const seen = new Set<string>([sourceLocale])
  const out: string[] = []
  for (const code of [...(raw ?? []), ...Object.keys(translations ?? {})]) {
    if (typeof code !== 'string' || code === '' || seen.has(code)) continue
    seen.add(code)
    out.push(code)
  }
  return out
}

function maybeEmitLowcodeRuntime(
  files: Map<string, string | Uint8Array>,
  docStates: readonly IRTree['docStates'][number][],
  packageName: string,
  microfrontend: boolean
): void {
  if (docStates.length === 0) return
  files.set(LOWCODE_STATE_FILE, buildLowcodeStateRuntime(docStates, packageName, { microfrontend }))
}

/** Phase 3 §10 v2: emit the toast runtime (`_lowcode_toast.tsx`) when any page
 *  fires a `toast` action. main.tsx mounts `<ToastHost/>`; pages import
 *  `__opToast`. */
function maybeEmitLowcodeToastRuntime(
  files: Map<string, string | Uint8Array>,
  toastActive: boolean
): void {
  if (!toastActive) return
  files.set(LOWCODE_TOAST_FILE, buildLowcodeToastRuntime())
}

/** Phase 3 §10 v3: emit the confirm runtime (`_lowcode_confirm.tsx`) when any
 *  page fires a `confirm` action. main.tsx mounts `<ConfirmHost/>`; pages
 *  import `__opConfirm`. */
function maybeEmitLowcodeConfirmRuntime(
  files: Map<string, string | Uint8Array>,
  confirmActive: boolean
): void {
  if (!confirmActive) return
  files.set(LOWCODE_CONFIRM_FILE, buildLowcodeConfirmRuntime())
}

/** Phase 4 §19: emit the validation runtime (`_lowcode_validation.tsx`) when any
 *  page has a validated field. Pages import `validateValue`; the page glue calls
 *  it from each field's validator closure. */
function maybeEmitLowcodeValidationRuntime(
  files: Map<string, string | Uint8Array>,
  validationActive: boolean,
  mountedSummary: boolean
): void {
  if (!validationActive) return
  files.set(LOWCODE_VALIDATION_FILE, buildLowcodeValidationRuntime(mountedSummary))
}

function maybeEmitLowcodeSupabaseRuntime(
  files: Map<string, string | Uint8Array>,
  config: IRSupabaseConfig | undefined
): void {
  if (!config) return
  files.set(LOWCODE_SUPABASE_FILE, buildLowcodeSupabaseRuntime(config))
  // §5: the runtime reads import.meta.env — ship the Vite client types (for the
  // standalone `tsc --noEmit`) and a copy-to-.env override template.
  files.set('src/vite-env.d.ts', buildViteEnvDts())
  files.set('.env.example', buildSupabaseEnvExample(config))
}

function maybeEmitLowcodeAnalyticsRuntime(
  files: Map<string, string | Uint8Array>,
  analyticsActive: boolean,
  config: IRTree['analyticsConfig'],
  routeTracking = false,
  consentBanner = false
): void {
  if (!analyticsActive) return
  files.set(
    LOWCODE_ANALYTICS_FILE,
    buildLowcodeAnalyticsRuntime(config, routeTracking, consentBanner)
  )
}

function emitMotionFiles(files: Map<string, string | Uint8Array>, motion: ReactMotionPlan): void {
  if (motion.css !== undefined) files.set('src/__motion.css', motion.css)
  if (motion.runtime !== undefined) files.set('src/__motion-runtime.ts', motion.runtime)
}

function emitGeneratedEffectRuntime(
  files: Map<string, string | Uint8Array>,
  runtime: string | undefined
): void {
  if (runtime !== undefined) files.set(GENERATED_EFFECT_RUNTIME_FILE, runtime)
}

function emitPrototypeRuntime(
  files: Map<string, string | Uint8Array>,
  runtime: string | undefined
): void {
  if (runtime !== undefined) files.set(PROTOTYPE_RUNTIME_FILE, runtime)
}

/**
 * Phase 3 §9 — the i18n message catalog (id → source string) across every page
 * and component body. Identical strings share one id (the collect-time
 * content-hash), so they collapse onto one entry. ComponentRefs are leaves —
 * a referenced component's text is walked via its own ComponentDef.
 */
export function collectMessages(
  irs: readonly IRTree[],
  components: readonly ComponentDef[]
): Map<string, string> {
  const acc = new Map<string, string>()
  for (const ir of irs) {
    for (const child of ir.children) collectText(child, acc)
  }
  for (const def of components) {
    for (const child of def.children) collectText(child, acc)
    for (const variant of def.variants ?? []) {
      for (const child of variant.children) collectText(child, acc)
    }
  }
  return acc
}

function collectText(node: IRNode, acc: Map<string, string>): void {
  if (node.kind === 'text') {
    if (node.messageId !== undefined) acc.set(node.messageId, node.value)
    return
  }
  if (node.kind === 'conditional') {
    collectText(node.consequent, acc)
    return
  }
  if (node.kind === 'list') {
    collectText(node.template, acc)
    return
  }
  if (node.kind !== 'element') return
  // Phase 3 §9 v3: a translated attribute (e.g. placeholder) carries an
  // `intlMessage` value that must land in the catalog like visible text.
  for (const value of Object.values(node.attrs)) {
    if (typeof value === 'object' && value.kind === 'intlMessage') {
      acc.set(value.messageId, value.defaultMessage)
    }
  }
  for (const child of node.children) collectText(child, acc)
}
