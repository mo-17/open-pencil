import {
  compile,
  type CompilerBackendProviderRequest,
  type CompilerInput,
  type CompilerOptions,
  type CompilerOutput
} from '@open-pencil/compiler'
import {
  createBackendProviderPlan,
  createBuiltinBackendProviderRegistry,
  emitBackendProviderPlan
} from '@open-pencil/compiler/backend'
import {
  normalizeBackendReleaseProviderAuthority,
  type BackendDiagnostic,
  type BackendReleaseProviderAuthorityV1
} from '@open-pencil/lowcode/backend'

import {
  type AppBackendProviderBuildErrorCode,
  AppBackendProviderBuildError,
  type AppBackendProviderHostStore,
  type AppBackendProviderBuildOptions,
  type PreparedAppBackendProviderBuild,
  type PreparedAppBackendProviderPlan,
  type AppBackendProviderDocumentGraph,
  type AppBackendProviderDescriptor
} from './contracts'
import {
  parseAppBackendProviderBuildRequest,
  readAppBackendProviderDocumentRequest
} from './request'
import { resolveAppBackendProviderDescriptor, compilerBackendProviderSelection } from './selection'
const BUILTIN_APP_BACKEND_PROVIDER_REGISTRY = createBuiltinBackendProviderRegistry()

function buildFailure(
  code: Extract<AppBackendProviderBuildErrorCode, 'provider-plan-failed' | 'provider-emit-failed'>,
  label: string,
  diagnostics: readonly BackendDiagnostic[]
): never {
  throw new AppBackendProviderBuildError(
    code,
    `${label}: ${diagnostics.map((entry) => entry.code).join(', ')}.`,
    diagnostics
  )
}

/**
 * Resolves live lifecycle/package authority, then runs only the trusted deterministic compiler
 * plan and emit stages. It has no credential, filesystem, network, migration apply, or deployment
 * handle. Callers must repeat this operation immediately before any remote frontend dispatch.
 */
export function prepareAppBackendProviderBuild(
  store: AppBackendProviderHostStore,
  value: unknown,
  options: AppBackendProviderBuildOptions
): PreparedAppBackendProviderBuild {
  const prepared = prepareAppBackendProviderPlan(store, value, options)
  const emitted = emitBackendProviderPlan(BUILTIN_APP_BACKEND_PROVIDER_REGISTRY, {
    selection: prepared.selection,
    plan: prepared.plan
  })
  if (!emitted.ok) {
    return buildFailure(
      'provider-emit-failed',
      'Trusted Backend Provider emission failed',
      emitted.diagnostics
    )
  }
  return Object.freeze({
    request: prepared.request,
    descriptor: prepared.descriptor,
    selection: prepared.selection,
    plan: prepared.plan,
    emission: emitted.emission
  })
}

/**
 * Resolves live Provider authority and produces only the deterministic plan. This boundary is used
 * by MCP/AI review commands so artifact generation can remain unreachable from that capability.
 */
export function prepareAppBackendProviderPlan(
  store: AppBackendProviderHostStore,
  value: unknown,
  options: AppBackendProviderBuildOptions
): PreparedAppBackendProviderPlan {
  const request = parseAppBackendProviderBuildRequest(value)
  const descriptor = resolveAppBackendProviderDescriptor(store, request.selection)
  if (!descriptor) {
    throw new AppBackendProviderBuildError(
      'provider-unavailable',
      'Selected Backend Provider is not installed, enabled, unblocked, digest-pinned, and host-reviewed.'
    )
  }
  const selection = compilerBackendProviderSelection(descriptor)
  const planned = createBackendProviderPlan(BUILTIN_APP_BACKEND_PROVIDER_REGISTRY, {
    selection,
    application: request.application,
    target: options.target,
    mode: options.mode
  })
  if (!planned.ok) {
    return buildFailure(
      'provider-plan-failed',
      'Trusted Backend Provider plan failed',
      planned.diagnostics
    )
  }
  return Object.freeze({
    request,
    descriptor,
    selection,
    plan: planned.plan,
    diagnostics: planned.diagnostics
  })
}

export function prepareAppBackendProviderDocumentPlan(
  store: AppBackendProviderHostStore,
  graph: AppBackendProviderDocumentGraph,
  options: AppBackendProviderBuildOptions
): PreparedAppBackendProviderPlan | null {
  const request = readAppBackendProviderDocumentRequest(graph)
  return request ? prepareAppBackendProviderPlan(store, request, options) : null
}

export function prepareAppBackendProviderDocumentBuild(
  store: AppBackendProviderHostStore,
  graph: AppBackendProviderDocumentGraph,
  options: AppBackendProviderBuildOptions
): PreparedAppBackendProviderBuild | null {
  const request = readAppBackendProviderDocumentRequest(graph)
  return request ? prepareAppBackendProviderBuild(store, request, options) : null
}

function compilerRequest(prepared: PreparedAppBackendProviderPlan): CompilerBackendProviderRequest {
  return Object.freeze({
    selection: prepared.selection,
    application: prepared.plan.application
  })
}

/**
 * Resolve a document's data-only declaration against the live Host lifecycle
 * immediately before ordinary Compiler plan/emit. The Compiler receives no App
 * store or executable Host capability. A pre-populated request plus a document
 * declaration is rejected so two explicit authorities can never be merged.
 */
export function prepareAppBackendProviderCompilerOptions(
  store: AppBackendProviderHostStore,
  graph: AppBackendProviderDocumentGraph,
  options: CompilerOptions
): CompilerOptions {
  const request = readAppBackendProviderDocumentRequest(graph)
  if (!request) return options
  if (options.backendProvider !== undefined) {
    throw new AppBackendProviderBuildError(
      'request-invalid',
      'Backend Provider authority must be resolved exactly once for this compile.'
    )
  }
  const prepared = prepareAppBackendProviderPlan(store, request, {
    target: options.target,
    mode: options.backendCompilationMode ?? (options.devMode ? 'preview' : 'production')
  })
  return Object.freeze({
    ...options,
    backendProvider: compilerRequest(prepared)
  })
}

/** Resolve live Host authority and synchronously compile without a stale async hand-off window. */
export function compileAppBackendProviderDocument(
  store: AppBackendProviderHostStore,
  input: CompilerInput
): CompilerOutput {
  return compile({
    ...input,
    options: prepareAppBackendProviderCompilerOptions(store, input.graph, input.options)
  })
}

/** Maps only a freshly re-resolved descriptor into Release Core's data-only authority. */
export function resolveAppBackendProviderReleaseAuthority(
  store: AppBackendProviderHostStore,
  expected: AppBackendProviderDescriptor
): BackendReleaseProviderAuthorityV1 | null {
  const current = resolveAppBackendProviderDescriptor(store, expected)
  if (!current) return null
  const normalized = normalizeBackendReleaseProviderAuthority({
    publisherId: current.packageAuthority.publisherId,
    packageDigest: current.packageAuthority.packageDigest,
    pluginId: current.pluginId,
    contributionId: current.contributionId,
    providerId: current.providerId,
    adapterId: current.adapterId,
    adapterVersion: current.adapterVersion,
    contractVersion: current.contractVersion,
    supportedModelVersions: current.supportedModelVersions,
    capabilities: current.capabilities,
    permissions: current.permissions,
    outputKinds: current.outputKinds
  })
  return Object.freeze({
    ...normalized,
    supportedModelVersions: Object.freeze([...normalized.supportedModelVersions]),
    capabilities: Object.freeze([...normalized.capabilities]),
    permissions: Object.freeze([...normalized.permissions]),
    outputKinds: Object.freeze([...normalized.outputKinds])
  })
}
