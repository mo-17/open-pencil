import type { ComponentDef, IRTree } from '#compiler/ir/types'
import { buildPackageJSON } from '#compiler/project'
import type { CompilerOptions } from '#compiler/types'

import { hasInputSuggestions } from '../autocomplete/emit'
import { autocompleteRuntimeSource } from '../autocomplete/runtime'
import {
  hasInputControls,
  hasNativeNumericInputBindings,
  hasNumericInputBindings
} from '../input-control/emit'
import { numberDraftRuntimeSource } from '../input-control/number-draft'
import { inputControlRuntimeSource } from '../input-control/runtime'
import { hasPageViewport } from '../page-viewport/project'
import { PAGE_VIEWPORT_RUNTIME_FILE, pageViewportRuntimeSource } from '../page-viewport/runtime'
import { REACT_PAGE_VIEWPORT_FILE, reactPageViewportSource } from '../page-viewport/source'
import { selectRuntimeSource } from '../select/runtime'
import type { AdapterEmission, FrameworkAdapter } from '../types'
import { projectUsesMountedValidationSummary } from '../validation-summary'
import { reactAutocompleteSource } from './autocomplete/runtime'
import { buildGeneratedEffectPlan } from './generated-effect/scan'
import { reactNumberInputSource } from './input-control/number-runtime'
import { reactInputControlSource } from './input-control/runtime'
import { pageUsesConfirm, pageUsesToast, stripNavigateForSinglePage } from './ir-walk'
import { i18nCoverageWarnings } from './lowcode/i18n'
import { collectReactModuleProject, emitReactModuleRuntimes } from './modules/registry'
import { buildMotionPlan } from './motion/scan'
import {
  componentBodyNodes,
  reachableComponents,
  stripComponentNavigateForSinglePage,
  emitAssets,
  collectAssets,
  collectClassNames,
  resolveIndexMetadata,
  collectSlugWarnings
} from './project/content'
import {
  emitApplicationRuntimeFiles,
  collectMessages,
  validationActiveIn,
  analyticsActiveIn,
  analyticsRequiresConsent,
  resolveSourceLocale,
  resolveTargetLocales,
  emitLowcodeRuntimes,
  emitServerWorkflowFiles,
  emitRuntimeAndComponentFiles,
  projectHasBack
} from './project/runtime'
import {
  lowcodeStateExtraDeps,
  lowcodeSupabaseExtraDeps,
  i18nExtraDeps,
  lucideExtraDeps,
  setSharedProjectFiles,
  REACT_ROUTER_DOM_VERSION
} from './project/shared'
import { buildPrototypePlan } from './prototype/scan'
import { derivePagePaths } from './route-paths'
import { buildAppTsx, buildPageModule, buildRouterApp } from './scaffold'
import { hasEnhancedSelect } from './select/emit'
import { reactSelectSource } from './select/runtime'
import { collectKitWarnings, collectUsedKitComponents, resolveUIKit } from './ui-kit/registry'
import type { UIKitAdapter } from './ui-kit/types'

export const reactAdapter: FrameworkAdapter = {
  emit(
    irs: readonly IRTree[],
    options: CompilerOptions,
    components: readonly ComponentDef[] = []
  ): AdapterEmission {
    const output =
      irs.length > 1 || irs[0]?.applicationStart
        ? emitMultiPage(irs, options, components)
        : emitSinglePage(irs[0], options, components)
    emitApplicationRuntimeFiles(output.files, irs, components, options)
    if (hasPageViewport(irs)) {
      output.files.set(PAGE_VIEWPORT_RUNTIME_FILE, pageViewportRuntimeSource())
      output.files.set(REACT_PAGE_VIEWPORT_FILE, reactPageViewportSource())
      if (options.devMode)
        output.files.set('src/vite-env.d.ts', '/// <reference types="vite/client" />\n')
    }
    const selectNodes = [
      ...irs.flatMap((ir) => ir.children),
      ...components
        .filter((definition) => output.files.has(`src/components/${definition.name}.tsx`))
        .flatMap(componentBodyNodes)
    ]
    if (hasEnhancedSelect(selectNodes)) {
      output.files.set('src/lib/open-pencil-select.ts', selectRuntimeSource())
      output.files.set(
        'src/components/_open-pencil-select.tsx',
        reactSelectSource(options.packaging?.kind === 'microfrontend')
      )
    }
    if (hasInputSuggestions(selectNodes)) {
      output.files.set('src/lib/open-pencil-autocomplete.ts', autocompleteRuntimeSource())
      output.files.set(
        'src/components/_open-pencil-autocomplete.tsx',
        reactAutocompleteSource(options.packaging?.kind === 'microfrontend')
      )
    }
    if (hasInputControls(selectNodes)) {
      output.files.set('src/lib/open-pencil-input-control.ts', inputControlRuntimeSource())
      output.files.set('src/components/_open-pencil-input-control.tsx', reactInputControlSource())
    }
    if (hasInputControls(selectNodes) || hasNumericInputBindings(selectNodes)) {
      output.files.set('src/lib/open-pencil-number-draft.ts', numberDraftRuntimeSource())
    }
    if (hasNativeNumericInputBindings(selectNodes)) {
      output.files.set('src/components/_open-pencil-number-input.tsx', reactNumberInputSource())
    }
    const kit = resolveUIKit(options)
    if (kit) {
      for (const warning of collectKitWarnings(
        [...irs.flatMap((ir) => ir.children), ...components.flatMap(componentBodyNodes)],
        kit
      ))
        output.warnings.push(warning)
    }
    return output
  }
}

/**
 * Phase 3 §15 — when a UI kit is active, emit its inlined component sources +
 * shared files for the components the pages/components actually render, and
 * return the deps + theme CSS to fold into package.json / index.css. Emits
 * nothing (and reports inactive) when no interactive node maps, so `--ui-kit`
 * on a kit-free doc stays byte-identical.
 */
function applyUIKit(
  files: Map<string, string | Uint8Array>,
  irs: readonly IRTree[],
  components: readonly ComponentDef[],
  uiKit: UIKitAdapter | null,
  microfrontend = false
): {
  deps: Record<string, string>
  themeCss: string
  active: boolean
  classNames: readonly string[]
} {
  if (!uiKit) return { deps: {}, themeCss: '', active: false, classNames: [] }
  const used = new Set<string>()
  for (const ir of irs) collectUsedKitComponents(ir.children, uiKit, used)
  for (const def of components) collectUsedKitComponents(componentBodyNodes(def), uiKit, used)
  if (used.size === 0) return { deps: {}, themeCss: '', active: false, classNames: [] }
  for (const [path, content] of uiKit.sharedFiles()) files.set(path, content)
  for (const [path, content] of uiKit.componentFiles(used, { microfrontend })) {
    files.set(path, content)
  }
  return {
    deps: uiKit.deps(used),
    themeCss: uiKit.themeCSS(),
    active: true,
    classNames: uiKit.classNames?.(used) ?? []
  }
}

function emitSinglePage(
  ir: IRTree,
  options: CompilerOptions,
  allComponents: readonly ComponentDef[]
): AdapterEmission {
  // Phase 1 §7.4: navigate handlers require react-router-dom's `useNavigate`,
  // which only exists in the multi-page router shell. Strip them up front and
  // warn — the page body emit then proceeds as if they were never collected.
  const { ir: cleaned, warnings } = stripNavigateForSinglePage(ir)
  // Phase 4 §16.3: an auth guard needs the router's <Navigate> to redirect, which
  // only exists in the multi-page shell. Warn + drop for a single-page compile
  // (the scaffold's `routerAvailable` gate already skips the guard emit).
  if (cleaned.requiresAuth && !cleaned.backendClient) {
    warnings.push({
      code: 'auth-guard-no-router',
      message: `page ${cleaned.pageName} requiresAuth dropped — a single-page compile has no router to redirect unauthenticated users`
    })
  }
  const files = new Map<string, string | Uint8Array>()
  // Phase 3 §8 v10: drop components no page (transitively) references, so an
  // all-inlined master (e.g. §8 v9 deep-override) leaves no orphan module/class.
  const reachable = reachableComponents([cleaned], allComponents)
  const componentStrip = stripComponentNavigateForSinglePage(reachable)
  const components = componentStrip.components
  for (const warning of componentStrip.warnings) warnings.push(warning)
  const moduleProject = collectReactModuleProject([cleaned.children], components)
  const motion = buildMotionPlan([cleaned], components, options.devMode)
  const generatedEffect = buildGeneratedEffectPlan([cleaned], components)
  const prototype = buildPrototypePlan(derivePagePaths([cleaned]), components)
  // Phase 3 §15: emit the UI kit's inlined sources for the components rendered
  // here (sets files; returns deps + theme to fold in below).
  const uiKit = resolveUIKit(options)
  const kit = applyUIKit(
    files,
    [cleaned],
    components,
    uiKit,
    options.packaging?.kind === 'microfrontend'
  )
  emitAssets(files, collectAssets([cleaned], components))
  // Phase 3 §9: i18n is active only when the flag is on AND there is text to
  // translate (an empty doc gets no runtime/dep/provider).
  const messages = collectMessages([cleaned], components)
  const i18nActive = options.i18n === true && messages.size > 0
  const toastActive = pageUsesToast(cleaned)
  const confirmActive = pageUsesConfirm(cleaned)
  const validationActive = validationActiveIn([cleaned], components)
  const analyticsActive = analyticsActiveIn([cleaned])
  const serverWorkflows = cleaned.serverWorkflows ?? []
  const analyticsConsentBanner =
    analyticsActive && analyticsRequiresConsent(cleaned.analyticsConfig)
  const translations = cleaned.translations
  const sourceLocale = resolveSourceLocale(options)
  const targetLocales = resolveTargetLocales(options.locales, translations, sourceLocale)
  const extraDeps: Record<string, string> = {
    ...lowcodeStateExtraDeps(cleaned.docStates),
    ...lowcodeSupabaseExtraDeps(cleaned.supabaseConfig),
    ...i18nExtraDeps(i18nActive),
    ...lucideExtraDeps([cleaned], components),
    ...moduleProject.dependencies,
    ...kit.deps
  }
  files.set('package.json', buildPackageJSON(options, extraDeps))
  // Phase 2 §2: emit the lowcode runtime alongside App.tsx when any
  // DocumentStateDef exists; the page module imports `useDocState` /
  // `setDocState` from `./` (single-page) or `../` (multi-page).
  emitLowcodeRuntimes(files, {
    packageName: options.packageName,
    docStates: cleaned.docStates,
    supabaseConfig: cleaned.supabaseConfig,
    i18nActive,
    messages,
    sourceLocale,
    targetLocales,
    translations,
    toastActive,
    confirmActive,
    validationActive,
    mountedValidationSummary: projectUsesMountedValidationSummary([cleaned], components),
    analyticsActive,
    analyticsConfig: cleaned.analyticsConfig,
    analyticsConsentBanner,
    microfrontend: options.packaging?.kind === 'microfrontend'
  })
  const executableServerWorkflowFiles = emitServerWorkflowFiles(files, serverWorkflows)
  emitReactModuleRuntimes(files, moduleProject, {
    devMode: options.devMode,
    microfrontend: options.packaging?.kind === 'microfrontend'
  })
  emitRuntimeAndComponentFiles(files, components, options.devMode, uiKit, {
    motion,
    generatedEffect,
    prototype,
    routerAvailable: false
  })
  files.set(
    'src/App.tsx',
    buildAppTsx(cleaned, {
      devMode: options.devMode,
      lowcodeStateImportPath: './_lowcode_state',
      lowcodeSupabaseImportPath: './_lowcode_supabase',
      lowcodeServerImportPath: './_lowcode_server',
      lowcodeToastImportPath: './_lowcode_toast',
      lowcodeConfirmImportPath: './_lowcode_confirm',
      lowcodeValidationImportPath: './_lowcode_validation',
      lowcodeAnalyticsImportPath: './_lowcode_analytics',
      componentImportPrefix: './components/',
      uiKit,
      prototypeRuntime: prototype.runtime !== undefined
    })
  )
  setSharedProjectFiles(
    files,
    options,
    collectClassNames([cleaned], components),
    i18nActive,
    toastActive,
    confirmActive,
    validationActive,
    analyticsActive,
    analyticsConsentBanner,
    motion,
    generatedEffect.runtime !== undefined,
    kit,
    resolveIndexMetadata([cleaned], options)
  )
  // Phase 3 §9 v14: surface untranslated strings per target locale in the build flow.
  const coverage = i18nActive
    ? i18nCoverageWarnings(messages, sourceLocale, targetLocales, translations)
    : []
  return {
    files,
    warnings: [...warnings, ...prototype.warnings, ...coverage],
    ...(executableServerWorkflowFiles.length > 0 ? { executableServerWorkflowFiles } : {})
  }
}

function emitMultiPage(
  irs: readonly IRTree[],
  options: CompilerOptions,
  allComponents: readonly ComponentDef[]
): AdapterEmission {
  const infos = derivePagePaths(irs)
  const files = new Map<string, string | Uint8Array>()
  // Phase 3 §8 v10: prune components unreferenced across all pages (see emitSinglePage).
  const components = reachableComponents(irs, allComponents)
  const moduleProject = collectReactModuleProject(
    irs.map((ir) => ir.children),
    components
  )
  const motion = buildMotionPlan(irs, components, options.devMode)
  const generatedEffect = buildGeneratedEffectPlan(irs, components)
  const prototype = buildPrototypePlan(infos, components)
  // Phase 3 §15: emit the UI kit's inlined sources across all pages.
  const uiKit = resolveUIKit(options)
  const kit = applyUIKit(files, irs, components, uiKit, options.packaging?.kind === 'microfrontend')
  emitAssets(files, collectAssets(irs, components))
  const docStates = irs[0]?.docStates ?? []
  const supabaseConfig = irs[0]?.supabaseConfig
  const analyticsConfig = irs.find((ir) => ir.analyticsConfig)?.analyticsConfig
  const translations = irs.find((ir) => ir.translations)?.translations
  const messages = collectMessages(irs, components)
  const i18nActive = options.i18n === true && messages.size > 0
  const toastActive = irs.some((ir) => pageUsesToast(ir))
  const confirmActive = irs.some((ir) => pageUsesConfirm(ir))
  const validationActive = validationActiveIn(irs, components)
  const analyticsActive = analyticsActiveIn(irs)
  const serverWorkflows =
    irs.find((ir) => (ir.serverWorkflows?.length ?? 0) > 0)?.serverWorkflows ?? []
  const analyticsRouteTracking =
    analyticsConfig !== undefined && analyticsConfig.pageViews !== false && analyticsActive
  const analyticsConsentBanner = analyticsActive && analyticsRequiresConsent(analyticsConfig)
  const sourceLocale = resolveSourceLocale(options)
  const targetLocales = resolveTargetLocales(options.locales, translations, sourceLocale)
  const extraDeps: Record<string, string> = {
    'react-router-dom': REACT_ROUTER_DOM_VERSION,
    ...lowcodeStateExtraDeps(docStates),
    ...lowcodeSupabaseExtraDeps(supabaseConfig),
    ...i18nExtraDeps(i18nActive),
    ...lucideExtraDeps(irs, components),
    ...moduleProject.dependencies,
    ...kit.deps
  }
  files.set('package.json', buildPackageJSON(options, extraDeps))
  emitLowcodeRuntimes(files, {
    packageName: options.packageName,
    docStates,
    supabaseConfig,
    i18nActive,
    messages,
    sourceLocale,
    targetLocales,
    translations,
    toastActive,
    confirmActive,
    validationActive,
    mountedValidationSummary: projectUsesMountedValidationSummary(irs, components),
    analyticsActive,
    analyticsConfig,
    analyticsRouteTracking,
    analyticsConsentBanner,
    microfrontend: options.packaging?.kind === 'microfrontend'
  })
  const executableServerWorkflowFiles = emitServerWorkflowFiles(files, serverWorkflows)
  emitReactModuleRuntimes(files, moduleProject, {
    devMode: options.devMode,
    microfrontend: options.packaging?.kind === 'microfrontend'
  })
  emitRuntimeAndComponentFiles(files, components, options.devMode, uiKit, {
    motion,
    generatedEffect,
    prototype,
    routerAvailable: true
  })
  files.set(
    'src/App.tsx',
    buildRouterApp(infos, {
      devMode: options.devMode,
      analyticsRouteTracking,
      applicationNavigation: projectHasBack(irs, components),
      prototypeRuntime: prototype.runtime !== undefined,
      microfrontend: options.packaging?.kind === 'microfrontend'
    })
  )
  for (const info of infos) {
    files.set(
      `src/pages/${info.file}`,
      buildPageModule(info, {
        devMode: options.devMode,
        lowcodeStateImportPath: '../_lowcode_state',
        lowcodeSupabaseImportPath: '../_lowcode_supabase',
        lowcodeServerImportPath: '../_lowcode_server',
        lowcodeToastImportPath: '../_lowcode_toast',
        lowcodeConfirmImportPath: '../_lowcode_confirm',
        lowcodeValidationImportPath: '../_lowcode_validation',
        lowcodeAnalyticsImportPath: '../_lowcode_analytics',
        componentImportPrefix: '../components/',
        uiKit,
        prototypeRuntime: prototype.runtime !== undefined
      })
    )
  }
  setSharedProjectFiles(
    files,
    options,
    collectClassNames(irs, components),
    i18nActive,
    toastActive,
    confirmActive,
    validationActive,
    analyticsActive,
    analyticsConsentBanner,
    motion,
    generatedEffect.runtime !== undefined,
    kit,
    resolveIndexMetadata(irs, options)
  )
  // Phase 3 §9 v14: surface untranslated strings per target locale in the build flow.
  const coverage = i18nActive
    ? i18nCoverageWarnings(messages, sourceLocale, targetLocales, translations)
    : []
  return {
    files,
    warnings: [...collectSlugWarnings(infos), ...prototype.warnings, ...coverage],
    ...(executableServerWorkflowFiles.length > 0 ? { executableServerWorkflowFiles } : {})
  }
}
