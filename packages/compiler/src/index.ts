import { compact } from 'es-toolkit'

import {
  auditLowcodeNavigation,
  compactLowcodeHeadMetadata,
  validateLowcodeCustomCSS,
  validateSupabaseConfig
} from '@open-pencil/lowcode'
import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import type {
  LowcodeHeadMetadata,
  SceneGraph,
  SeoMetadata,
  SupabaseConfig
} from '@open-pencil/scene-graph'
import { assertShaderFrames } from '@open-pencil/scene-graph/shaders'

import { integrateBackendClientProject } from './adapters/backend-client/project'
import { derivePagePaths } from './adapters/react/route-paths'
import { SUPABASE_ARTIFACT_PATHS } from './backend'
import {
  BackendProviderCompilationError,
  compileBackendArtifacts,
  resolveCompilerBackendApplication
} from './compile/backend'
import {
  applyCompilerFontManifest,
  applyExpoCompilerFontManifest,
  applyFlutterCompilerFontManifest,
  applyMiniProgramCompilerFontManifest
} from './font-manifest'
import {
  applicationGuardTargetWarnings,
  projectCompilerApplicationGuards
} from './ir/application/guards'
import { resolveCompilerApplicationScope } from './ir/application/projection'
import { applicationReferenceWarnings } from './ir/application/references'
import { resolveServerWorkflowAuthority } from './ir/collect/backend-server-workflows'
import { buildComponentRegistry } from './ir/collect/components'
import type { MotionLoweringCache } from './ir/collect/motion'
import { collectServerWorkflows } from './ir/collect/server-workflows'
import { collectComponents, collectTree } from './ir/collect/tree'
import { emitVRTourSampleSources } from './ir/collect/vr-tour-assets'
import type { IRMotion } from './ir/motion'
import type { IRServerWorkflow, IRTree } from './ir/types'
import {
  parseOpenPencilMicrofrontendRuntimeApp,
  parseOpenPencilMicrofrontendRuntimeRoutes
} from './microfrontend/manifest'
import {
  assertMicrofrontendFeaturePolicy,
  parseCompilerMicrofrontendPackaging
} from './microfrontend/policy'
import { pageViewportTargetWarnings } from './page-viewport-policy'
import { selectAdapter } from './select-adapter'
import { buildDesignTokenThemeCSS } from './theme-css'
import type {
  CompilerInput,
  CompilerArtifactOwnership,
  CompilerMicrofrontendBuildDescriptor,
  CompilerOptions,
  CompilerOutput,
  CompileWarning,
  HTMLMetadataOptions
} from './types'

export type {
  CompileWarning,
  CompilerArtifactOwnership,
  CompilerBackendProviderRequest,
  HTMLMetadata,
  HTMLMetadataOptions,
  CompilerInput,
  CompilerFontFaceAsset,
  CompilerFontFormat,
  CompilerFontLicenseEvidence,
  CompilerFontManifest,
  CompilerMicrofrontendBuildDescriptor,
  CompilerMicrofrontendPackaging,
  CompilerOptions,
  CompilerOutput,
  CompilerPackaging,
  CompilerRouter,
  CompilerTarget,
  MiniProgramCompilerTarget,
  UIKitName
} from './types'
export {
  resolveCompilerLocalFonts,
  resolveCompilerWebFonts,
  type ResolveCompilerLocalFontsInput,
  type ResolveCompilerWebFontsInput
} from './resolve-fonts'
export { dartPackageName as safeFlutterPackageName } from './adapters/flutter/names'
export { reviewTaroVRTourHybridArtifacts } from './adapters/vr-tour/hybrid/validate'
export {
  createPreviewFileDecodeCache,
  createPreviewFileEncodeCache,
  deserializePreviewFiles,
  resetPreviewFileEncodeCache,
  serializePreviewFiles,
  type PreviewFileDecodeCache,
  type PreviewFileEncodeCache,
  type SerializedPreviewFile
} from './preview-protocol'
// Phase 3 §3: validator + expression sublanguage live in
// `@open-pencil/lowcode` so the lowcode AI tool surface
// (which sits in core) can share one source with editor + compiler.
// Re-exported here so existing consumers (`import { validateStateName }
// from '@open-pencil/compiler'`) stay unbroken.
export {
  validateStateName,
  validateExpression,
  validateURLTemplate,
  type ValidationResult
} from '@open-pencil/lowcode'
// Phase 2 §7 — preview iframe needs pageId↔slug round-trip; the React adapter's
// route derivation is the single source of truth, so we lift it to the public
// surface (and an editor-side helper) instead of replicating the algorithm.
export {
  derivePagePaths,
  findPageInfoByPageId,
  type PagePathInfo
} from './adapters/react/route-paths'
export {
  assertMiniProgramExportProjectBudget,
  isReviewedMiniProgramRasterAsset,
  MiniProgramProjectBudgetError,
  type MiniProgramProjectBudgetDiagnostic,
  type MiniProgramProjectBudgetDiagnosticCode
} from './adapters/miniprogram-shared'
export * from './backend'
export { BackendProviderCompilationError } from './compile/backend'

const DEFAULT_OPTIONS: CompilerOptions = {
  packageName: 'openpencil-output',
  target: 'react',
  reactVersion: '19',
  router: 'none',
  typescript: true,
  devMode: true,
  i18n: false
}

/**
 * Compile SceneGraph pages into a target project. React and Vue emit Vite web
 * apps; native/mobile and mini-program targets emit source-only projects.
 */
export function compile(input: CompilerInput): CompilerOutput {
  validatePackaging(input.options)
  assertShaderFrames(input.graph, input.pageIds)
  if (input.pageIds.length === 0) {
    return {
      files: new Map(),
      warnings: [{ code: 'no-pages', message: 'CompilerInput.pageIds is empty' }]
    }
  }

  const scope = resolveCompilerApplicationScope(input.graph, input.pageIds)
  if (scope.blocked) return { files: new Map(), warnings: scope.warnings }
  const { graph, pageIds } = scope
  const options = withPersistedThemeCSS(
    input.graph,
    withPersistedMetadata(input.graph, pageIds, input.options)
  )
  const { adapter, warnings: selectionWarnings } = selectAdapter(options)
  if (!adapter) {
    return { files: new Map(), warnings: selectionWarnings }
  }

  // Phase 3 §8: extract reusable components (COMPONENT masters with ≥1
  // instance) once, then walk each page with the registry so masters + clean
  // instances emit `<Name />` refs instead of inlining the subtree.
  const styleOptions = { rtlLogicalProperties: options.rtlLogicalProperties === true }
  const registry = buildComponentRegistry(input.graph, styleOptions)
  // Phase 3 §9: i18n externalizes display strings at collect time, so the flag
  // threads into both page walks and component-body walks.
  const i18n = options.i18n === true
  const motionCache: MotionLoweringCache = new Map<string, IRMotion>()
  const backendApplication = resolveCompilerBackendApplication(options)
  const root = input.graph.getNode(input.graph.rootId)
  const serverWorkflowWarnings: CompileWarning[] = []
  const serverWorkflows = resolveCompileServerWorkflows(
    root?.lowcodeServerWorkflows,
    root?.lowcodeSupabaseConfig,
    backendApplication,
    serverWorkflowWarnings
  )
  const { defs: components, warnings: componentWarnings } = collectComponents(
    input.graph,
    registry,
    i18n,
    styleOptions,
    motionCache,
    serverWorkflows ?? null,
    backendApplication
  )
  const collectedPages = pageIds.map((id, index) => {
    const collected = collectTree(
      scope.getPageGraph?.(id) ?? graph,
      id,
      registry,
      i18n,
      styleOptions,
      motionCache,
      serverWorkflows ?? null,
      backendApplication,
      scope.shellNodeIds
    )
    const ir = scope.projectTree?.(id, collected) ?? collected
    const retention = scope.application
      ? input.graph.getNode(id)?.lowcodeApplicationPage?.stateRetention
      : undefined
    const page = retention === undefined ? ir : { ...ir, applicationStateRetention: retention }
    return scope.application && index === 0 ? { ...page, applicationStart: true as const } : page
  })
  const guarded = projectCompilerApplicationGuards(
    input.graph,
    collectedPages,
    scope.application,
    options
  )
  const irs = guarded.trees
  const applicationWarnings = [
    ...guarded.warnings,
    ...(scope.application
      ? applicationReferenceWarnings(graph, irs, components, scope.shellNodeIds, componentWarnings)
      : [])
  ]
  if (applicationWarnings.length > 0) return { files: new Map(), warnings: applicationWarnings }
  assertMicrofrontendFeaturePolicy(options, irs, components)
  const {
    files,
    warnings: adapterWarnings,
    executableServerWorkflowFiles = []
  } = adapter.emit(irs, options, components)
  emitVRTourSampleSources(files)
  let fontWarnings: CompileWarning[] = []
  if (input.fontManifest) {
    const fontNodeIds = scope.application
      ? [...(scope.fontNodeIds ?? pageIds), ...components.map((component) => component.componentId)]
      : pageIds
    if (options.target === 'expo') {
      fontWarnings = applyExpoCompilerFontManifest(files, graph, fontNodeIds, input.fontManifest)
    } else if (options.target === 'flutter') {
      fontWarnings = applyFlutterCompilerFontManifest(files, graph, fontNodeIds, input.fontManifest)
    } else if (
      options.target === 'wechat-miniprogram' ||
      options.target === 'taro' ||
      options.target === 'uni-app' ||
      options.target === 'mpx'
    ) {
      fontWarnings = applyMiniProgramCompilerFontManifest(
        files,
        graph,
        fontNodeIds,
        input.fontManifest,
        options.target
      )
    } else {
      fontWarnings = applyCompilerFontManifest(files, graph, fontNodeIds, input.fontManifest)
    }
  }
  const backend = integrateBackend(
    input.graph,
    options,
    files,
    executableServerWorkflowFiles,
    backendApplication !== undefined
  )
  integrateBackendClientProject(
    files,
    backendApplication,
    options,
    input.graph.getNode(input.graph.rootId)?.lowcodeAuthRedirect,
    irs
  )
  const navigationWarnings = auditLowcodeNavigation(graph, {
    pageIds
  })
    .issues
    // collectTree already reports the route-pattern fallback with the same source node.
    .filter((issue) => issue.code !== 'route-pattern-invalid')
    .map((issue) => ({
      code: issue.code,
      message: issue.message,
      ...(issue.nodeId || issue.pageId ? { nodeId: issue.nodeId ?? issue.pageId } : {})
    }))
  const microfrontend = buildMicrofrontendDescriptor(options, irs)
  return compilerOutput(
    files,
    [
      ...selectionWarnings,
      ...serverWorkflowWarnings,
      ...componentWarnings,
      ...irs.flatMap((ir) => ir.warnings),
      ...pageViewportTargetWarnings(irs, options.target),
      ...applicationStateRetentionWarnings(irs, options.target),
      ...applicationGuardTargetWarnings(irs, options.target),
      ...adapterWarnings,
      ...backend.warnings,
      ...navigationWarnings,
      ...fontWarnings
    ],
    backend.artifactOwnership,
    microfrontend
  )
}

function applicationStateRetentionWarnings(
  pages: readonly IRTree[],
  target: CompilerOptions['target']
): CompileWarning[] {
  if (target === 'react' || target === 'vue') return []
  return pages
    .filter((page) => page.applicationStateRetention === 'preserve')
    .map((page) => ({
      code: 'application-page-state-retention-unsupported',
      nodeId: page.pageId,
      message: 'Page session recovery is supported by React and Vue exports only.'
    }))
}

function resolveCompileServerWorkflows(
  legacyRaw: unknown,
  supabaseConfig: SupabaseConfig | undefined,
  backendApplication: BackendApplicationSpecV1 | undefined,
  warnings: CompileWarning[]
): readonly IRServerWorkflow[] | undefined {
  let workflows: readonly IRServerWorkflow[] | undefined
  if (backendApplication) {
    const authority = resolveServerWorkflowAuthority(backendApplication, legacyRaw)
    if (!authority.ok) {
      throw new BackendProviderCompilationError([
        {
          code: 'backend-server-workflow-authority-conflict',
          severity: 'error',
          path: '$.workflows',
          message:
            'Legacy server workflows do not match the authoritative Backend application workflows.'
        }
      ])
    }
    workflows = authority.workflows
  } else {
    workflows = collectServerWorkflows(legacyRaw, warnings)
  }
  if (!workflows || (supabaseConfig && validateSupabaseConfig(supabaseConfig).ok)) return workflows
  warnings.push({
    code: 'server-workflows-supabase-config-required',
    message: 'Server workflows require a valid Supabase configuration and were omitted.'
  })
  return undefined
}

function integrateBackend(
  graph: SceneGraph,
  options: CompilerOptions,
  files: Map<string, string | Uint8Array>,
  executableServerWorkflowFiles: readonly string[],
  explicitBackendAuthority: boolean
): { warnings: readonly CompileWarning[]; artifactOwnership?: CompilerArtifactOwnership } {
  const backend = compileBackendArtifacts(graph, options, [...files.keys()])
  if (
    explicitBackendAuthority &&
    executableServerWorkflowFiles.includes('supabase/functions/openpencil-runtime/index.ts')
  ) {
    const runtime = backend?.files.get(SUPABASE_ARTIFACT_PATHS.serverRuntimeSource)
    if (runtime !== undefined) {
      files.set('supabase/functions/openpencil-runtime/index.ts', runtime)
    }
  }
  mergeCompilerFiles(files, backend?.files)
  const artifactOwnership = createArtifactOwnership(
    backend?.files.keys() ?? [],
    executableServerWorkflowFiles
  )
  return {
    warnings: backend?.warnings ?? [],
    ...(artifactOwnership ? { artifactOwnership } : {})
  }
}

function compilerOutput(
  files: Map<string, string | Uint8Array>,
  warnings: CompileWarning[],
  artifactOwnership: CompilerArtifactOwnership | undefined,
  microfrontend: CompilerMicrofrontendBuildDescriptor | undefined
): CompilerOutput {
  return {
    files,
    warnings,
    ...(artifactOwnership ? { artifactOwnership } : {}),
    ...(microfrontend ? { microfrontend } : {})
  }
}

function createArtifactOwnership(
  backendReviewFiles: Iterable<string>,
  executableServerWorkflowFiles: readonly string[]
): CompilerArtifactOwnership | undefined {
  const backend = Object.freeze(
    [...backendReviewFiles].sort((left, right) => left.localeCompare(right, 'en'))
  )
  const workflows = Object.freeze(
    [...executableServerWorkflowFiles].sort((left, right) => left.localeCompare(right, 'en'))
  )
  if (backend.length === 0 && workflows.length === 0) return undefined
  return Object.freeze({
    backendReviewFiles: backend,
    executableServerWorkflowFiles: workflows
  })
}

function mergeCompilerFiles(
  files: Map<string, string | Uint8Array>,
  additions: ReadonlyMap<string, string | Uint8Array> | undefined
): void {
  if (!additions) return
  for (const [path, content] of additions) files.set(path, content)
}

function buildMicrofrontendDescriptor(
  options: CompilerOptions,
  irs: Parameters<typeof derivePagePaths>[0]
): CompilerMicrofrontendBuildDescriptor | undefined {
  const packaging = options.packaging
  if (!packaging) return undefined
  const app = parseOpenPencilMicrofrontendRuntimeApp({
    id: packaging.appId,
    name: options.productName ?? options.packageName,
    version: packaging.version ?? '0.0.0',
    framework: options.target
  })
  const routes = parseOpenPencilMicrofrontendRuntimeRoutes(
    derivePagePaths(irs).map((info) => info.route)
  )
  return Object.freeze({ app, routes })
}

function validatePackaging(options: CompilerOptions): void {
  const packaging = parseCompilerMicrofrontendPackaging(options.packaging)
  if (!packaging) return
  if (options.target !== 'react' && options.target !== 'vue') {
    throw new TypeError('Microfrontend packaging supports only React and Vue targets')
  }
  if (options.devMode) {
    throw new TypeError(
      'Microfrontend packaging v1 does not support the development preview bridge'
    )
  }
}

export function withDefaults(overrides: Partial<CompilerOptions> = {}): CompilerOptions {
  return { ...DEFAULT_OPTIONS, ...overrides }
}

function withPersistedThemeCSS(graph: SceneGraph, options: CompilerOptions): CompilerOptions {
  const generated = buildDesignTokenThemeCSS(graph)
  const explicit = options.themeCss?.trim()
  const themeCSS = compact([generated.trim(), explicit]).join('\n\n')
  return themeCSS ? { ...options, themeCss: `${themeCSS}\n` } : options
}

function withPersistedMetadata(
  graph: SceneGraph,
  pageIds: readonly string[],
  options: CompilerOptions
): CompilerOptions {
  const metadata = mergeMetadataOptions(metadataFromGraph(graph, pageIds), options.metadata)
  return metadata ? { ...options, metadata } : options
}

function metadataFromGraph(
  graph: SceneGraph,
  pageIds: readonly string[]
): HTMLMetadataOptions | undefined {
  const root = graph.getNode(graph.rootId)
  const rootMetadata = compactRootMetadata(
    root?.lowcodeSeoMetadata,
    root?.lowcodeHeadMetadata,
    root?.lowcodeCustomCss
  )
  const pages: Record<string, SeoMetadata> = {}
  for (const pageId of pageIds) {
    const pageMetadata = compactSeoMetadata(graph.getNode(pageId)?.lowcodeSeoMetadata)
    if (pageMetadata) pages[pageId] = pageMetadata
  }
  if (!rootMetadata && Object.keys(pages).length === 0) return undefined
  return Object.keys(pages).length > 0 ? { ...rootMetadata, pages } : rootMetadata
}

function compactRootMetadata(
  seo: SeoMetadata | undefined,
  head: LowcodeHeadMetadata | undefined,
  customCSS: string | undefined
): HTMLMetadataOptions | undefined {
  const metadata: HTMLMetadataOptions = { ...compactSeoMetadata(seo) }
  const cleanHead = compactLowcodeHeadMetadata(head)
  const cleanCSS = customCSS?.trim()
  if (cleanHead) metadata.head = cleanHead
  if (cleanCSS && validateLowcodeCustomCSS(cleanCSS).ok) metadata.customCss = cleanCSS
  return Object.keys(metadata).length > 0 ? metadata : undefined
}

function mergeMetadataOptions(
  persisted: HTMLMetadataOptions | undefined,
  explicit: HTMLMetadataOptions | undefined
): HTMLMetadataOptions | undefined {
  if (!persisted) return explicit
  if (!explicit) return persisted
  const pages = mergeMetadataPages(persisted.pages, explicit.pages)
  const merged: HTMLMetadataOptions = { ...persisted, ...explicit }
  if (pages) merged.pages = pages
  else delete merged.pages
  return merged
}

function mergeMetadataPages(
  persisted: Record<string, SeoMetadata> | undefined,
  explicit: Record<string, SeoMetadata> | undefined
): Record<string, SeoMetadata> | undefined {
  if (!persisted) return explicit
  if (!explicit) return persisted
  const merged: Record<string, SeoMetadata> = { ...persisted }
  for (const [pageId, metadata] of Object.entries(explicit)) {
    merged[pageId] = { ...merged[pageId], ...metadata }
  }
  return Object.keys(merged).length > 0 ? merged : undefined
}

function compactSeoMetadata(value: SeoMetadata | undefined): SeoMetadata | undefined {
  if (!value) return undefined
  const out: SeoMetadata = {}
  for (const key of ['title', 'description', 'image', 'canonicalUrl'] as const) {
    const fieldValue = value[key]
    if (typeof fieldValue === 'string' && fieldValue.trim() !== '') {
      out[key] = fieldValue.trim()
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}
