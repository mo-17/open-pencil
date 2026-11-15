import { scopeMicrofrontendCSS } from '#compiler/adapters/microfrontend-css'
import { buildPreviewBridge } from '#compiler/adapters/preview-bridge'
import { referencedLucideIconNames } from '#compiler/adapters/react/ir-walk'
import { CONFIRM_RUNTIME_CLASSES } from '#compiler/adapters/react/lowcode/confirm'
import { isRTLLocale, REACT_INTL_VERSION } from '#compiler/adapters/react/lowcode/i18n'
import { ZUSTAND_VERSION } from '#compiler/adapters/react/lowcode/state'
import { SUPABASE_JS_VERSION } from '#compiler/adapters/react/lowcode/supabase'
import { buildLowcodeThemeRuntime } from '#compiler/adapters/react/lowcode/theme'
import { TOAST_RUNTIME_CLASSES } from '#compiler/adapters/react/lowcode/toast'
import {
  VALIDATION_ERROR_CLASSES,
  VALIDATION_INVALID_FIELD_CLASSES
} from '#compiler/adapters/react/lowcode/validation'
import type { ReactMotionPlan } from '#compiler/adapters/react/motion/types'
import type { ComponentDef, IRSupabaseConfig, IRTree } from '#compiler/ir/types'
import { buildOpenPencilMicrofrontendTypes } from '#compiler/microfrontend/runtime'
import {
  buildGitignore,
  buildIndexCSS,
  buildIndexHTML,
  buildMainTsx,
  buildTsConfig,
  buildViteConfig
} from '#compiler/project'
import type { CompilerOptions, HTMLMetadata, LowcodeThemeSwitchPosition } from '#compiler/types'
import { uniq, compact } from 'es-toolkit'

import { componentBodyNodes } from './content'
import { buildReactMicrofrontendContext, buildReactMicrofrontendEntry } from './microfrontend'
import { resolveSourceLocale, LOWCODE_THEME_FILE } from './runtime'

/**
 * Pinned alongside `react: ^19.2.0` / `react: ^18.3.1`. React Router v7 keeps
 * the v6 declarative APIs emitted by this adapter and fixes unsafe external
 * navigation handling in older releases.
 */
export const REACT_ROUTER_DOM_VERSION = '^7.18.3'

const LUCIDE_REACT_VERSION = '^1.21.0'

const MICROFRONTEND_CONTEXT_FILE = 'src/__microfrontend-context.ts'

const MICROFRONTEND_ABI_FILE = 'src/__microfrontend-abi.ts'

const MICROFRONTEND_ENTRY_FILE = 'src/microfrontend.tsx'

const LOWCODE_RUNTIME_THEME_UTILITY_RE =
  /(?:^|:)(?:accent|bg|text|border|ring)-(?:background|foreground|primary|primary-foreground|secondary|secondary-foreground|muted-foreground|destructive|destructive-foreground|border|ring)(?:\/|$)/

const LOWCODE_RUNTIME_THEME_CSS = `@layer base {
  :root {
    --background: Canvas;
    --foreground: CanvasText;
    --primary: var(--op-lowcode-theme-accent, CanvasText);
    --primary-foreground: var(--op-lowcode-theme-on-accent, Canvas);
    --secondary: color-mix(in srgb, var(--op-lowcode-theme-accent, CanvasText) 10%, Canvas);
    --secondary-foreground: CanvasText;
    --muted-foreground: color-mix(in srgb, CanvasText 68%, transparent);
    --destructive: #dc2626;
    --destructive-foreground: #ffffff;
    --border: color-mix(in srgb, CanvasText 16%, transparent);
    --ring: var(--destructive);
  }
}

@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted-foreground: var(--muted-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);
  --color-ring: var(--ring);
}
`

function resolveThemeSwitchPosition(
  options: CompilerOptions
): LowcodeThemeSwitchPosition | false | undefined {
  const config = options.themeSwitch
  if (config === false) return false
  if (config === true || config === undefined) return undefined
  if (config.enabled === false) return false
  return config.position
}

export function lowcodeStateExtraDeps(
  docStates: readonly IRTree['docStates'][number][]
): Record<string, string> {
  return docStates.length > 0 ? { zustand: ZUSTAND_VERSION } : {}
}

export function lowcodeSupabaseExtraDeps(
  config: IRSupabaseConfig | undefined
): Record<string, string> {
  return config ? { '@supabase/supabase-js': SUPABASE_JS_VERSION } : {}
}

export function i18nExtraDeps(active: boolean): Record<string, string> {
  return active ? { 'react-intl': REACT_INTL_VERSION } : {}
}

export function lucideExtraDeps(
  irs: readonly IRTree[],
  components: readonly ComponentDef[]
): Record<string, string> {
  for (const ir of irs) {
    if (referencedLucideIconNames(ir.children).length > 0) {
      return { 'lucide-react': LUCIDE_REACT_VERSION }
    }
  }
  for (const def of components) {
    if (referencedLucideIconNames(componentBodyNodes(def)).length > 0) {
      return { 'lucide-react': LUCIDE_REACT_VERSION }
    }
  }
  return {}
}

/**
 * Project-shape files that are identical between single-page and multi-page
 * emissions. Lives next to the dispatch so it stays in sync with both
 * branches and stops jscpd flagging the otherwise-near-identical setups.
 */
export function setSharedProjectFiles(
  files: Map<string, string | Uint8Array>,
  options: CompilerOptions,
  classNames: string[],
  i18n: boolean,
  toast: boolean,
  confirm: boolean,
  validation: boolean,
  analytics: boolean,
  analyticsConsentBanner: boolean,
  motion: ReactMotionPlan,
  generatedEffectRuntime: boolean,
  kit: { themeCss: string; active: boolean; classNames: readonly string[] },
  metadata?: HTMLMetadata
): void {
  const themeActive = !!options.themeCss?.trim()
  // Phase 3 §10 v2 / v3 + §19: the toast / confirm / validation-error classes
  // never appear in the IR, so seed them into the Tailwind safelist (the VFS
  // iframe finds no classes on disk). Only seed the runtimes a page actually
  // uses so projects without them stay byte-identical.
  const runtimeClasses = [
    ...(toast ? TOAST_RUNTIME_CLASSES : []),
    ...(confirm ? CONFIRM_RUNTIME_CLASSES : []),
    ...(validation ? [...VALIDATION_ERROR_CLASSES, ...VALIDATION_INVALID_FIELD_CLASSES] : [])
  ]
  const safelist =
    runtimeClasses.length > 0 || kit.classNames.length > 0
      ? uniq([...classNames, ...runtimeClasses, ...kit.classNames]).sort()
      : classNames
  const needsRuntimeThemeCSS =
    runtimeClasses.length > 0 ||
    classNames.some((className) => LOWCODE_RUNTIME_THEME_UTILITY_RE.test(className))
  // Phase 3 §15: when a UI kit is active, the inlined `@/`-aliased imports need
  // the alias in both tsconfig (standalone tsc) and vite (build/dev resolution),
  // and the kit's theme tokens go into index.css.
  files.set('vite.config.ts', buildViteConfig(kit.active))
  files.set('tsconfig.json', buildTsConfig(kit.active))
  // Phase 3 §9 v12: <html lang>/dir from the configured source locale.
  const htmlLang = resolveSourceLocale(options)
  files.set(
    'index.html',
    buildIndexHTML(options.packageName, htmlLang, isRTLLocale(htmlLang), metadata)
  )
  if (themeActive) files.set(LOWCODE_THEME_FILE, buildLowcodeThemeRuntime())
  files.set(
    'src/main.tsx',
    buildMainTsx(
      i18n,
      toast,
      confirm,
      themeActive,
      resolveThemeSwitchPosition(options),
      analytics,
      analyticsConsentBanner,
      motion.css !== undefined,
      motion.runtime !== undefined,
      generatedEffectRuntime
    )
  )
  const themeCSS = compact([
    options.themeCss,
    needsRuntimeThemeCSS ? LOWCODE_RUNTIME_THEME_CSS : '',
    kit.themeCss
  ]).join('\n')
  const microfrontend = options.packaging?.kind === 'microfrontend'
  files.set(
    'src/index.css',
    buildIndexCSS(
      safelist,
      microfrontend ? scopeMicrofrontendCSS(themeCSS) : themeCSS,
      microfrontend ? scopeMicrofrontendCSS(metadata?.customCss ?? '') : metadata?.customCss
    )
  )
  files.set('.gitignore', buildGitignore())
  if (options.devMode) {
    files.set(
      'src/__preview-bridge.ts',
      buildPreviewBridge({ documentState: !options.backendPreview })
    )
  }
  if (options.packaging?.kind === 'microfrontend') {
    files.set(MICROFRONTEND_ABI_FILE, buildOpenPencilMicrofrontendTypes())
    files.set(MICROFRONTEND_CONTEXT_FILE, buildReactMicrofrontendContext())
    files.set(
      MICROFRONTEND_ENTRY_FILE,
      buildReactMicrofrontendEntry(options, {
        i18n,
        toast,
        confirm,
        theme: themeActive,
        themeSwitchPosition: resolveThemeSwitchPosition(options),
        analytics,
        analyticsConsentBanner,
        motionCSS: motion.css !== undefined,
        motionRuntime: motion.runtime !== undefined,
        generatedEffectRuntime
      })
    )
  }
}
