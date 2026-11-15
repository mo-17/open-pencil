import {
  type BackendProviderEmission,
  type BackendProviderPlan,
  type BackendProviderSelection
} from '@open-pencil/compiler/backend'
import { type BackendApplicationSpecV1, type BackendDiagnostic } from '@open-pencil/lowcode/backend'
import {
  type PLUGIN_BACKEND_PROVIDER_CONTRACT_VERSION,
  type PLUGIN_BACKEND_PROVIDER_MODEL_VERSION,
  type PluginBackendProviderCapabilityV1,
  type PluginBackendProviderContributionV1,
  type PluginBackendProviderOutputKindV1
} from '@open-pencil/plugin-contracts'

import {
  type AppPluginMarketplaceAuthority,
  type AppPluginTrustSource,
  type InstalledPluginBackendProvider
} from '@/app/plugins/types'

import type { AppBackendProviderMCPOperation } from './mcp/contract'

export const APP_BACKEND_PROVIDER_DOCUMENT_PLUGIN_ID = 'open-pencil'

export const APP_BACKEND_PROVIDER_DOCUMENT_KEY = 'lowcode/backendProvider.v1'

export const APP_BACKEND_PROVIDER_REQUEST_FORMAT = 'openpencil.backend-provider-request.v1'

export interface AppBackendProviderMCPPolicy {
  readonly operations: readonly AppBackendProviderMCPOperation[]
  readonly credentials: 'forbidden'
  readonly sideEffects: 'none'
}

export interface AppBackendProviderPackageAuthority {
  readonly trustSource: AppPluginTrustSource
  readonly publisherId: string
  readonly publisherKeyId: string
  readonly packageDigest: string
  readonly pluginVersion: string
  readonly pinnedDigest: string | null
  readonly marketplaceAuthority: AppPluginMarketplaceAuthority | null
}

/**
 * Pure authority descriptor for a host-reviewed provider adapter. It deliberately contains no
 * executor, CredentialResolver, endpoint, migration SQL, network callback, or deployment command.
 * Callers must resolve the descriptor against the live store again immediately before use.
 */
export interface AppBackendProviderDescriptor {
  readonly descriptorVersion: 1
  readonly packageAuthority: AppBackendProviderPackageAuthority
  readonly pluginId: string
  readonly contributionId: string
  readonly providerId: string
  readonly adapterId: string
  readonly adapterVersion: string
  readonly contractVersion: typeof PLUGIN_BACKEND_PROVIDER_CONTRACT_VERSION
  readonly supportedModelVersions: readonly [typeof PLUGIN_BACKEND_PROVIDER_MODEL_VERSION]
  readonly capabilities: readonly PluginBackendProviderCapabilityV1[]
  readonly configuration: PluginBackendProviderContributionV1['configuration']
  readonly outputKinds: readonly PluginBackendProviderOutputKindV1[]
  readonly permissions: readonly []
  readonly mcp: AppBackendProviderMCPPolicy
}

export type AppBackendProviderCompatibilityStatus =
  | 'compatible'
  | 'inactive'
  | 'trust-source-mismatch'
  | 'publisher-mismatch'
  | 'publisher-key-mismatch'
  | 'package-authority-invalid'
  | 'package-digest-mismatch'
  | 'digest-pin-mismatch'
  | 'untrusted-adapter'
  | 'plugin-identity-mismatch'
  | 'plugin-version-mismatch'
  | 'contribution-identity-mismatch'
  | 'declaration-mismatch'

export type AppBackendProviderCompatibility =
  | Readonly<{
      ok: true
      status: 'compatible'
      descriptor: AppBackendProviderDescriptor
    }>
  | Readonly<{
      ok: false
      status: Exclude<AppBackendProviderCompatibilityStatus, 'compatible'>
      reason: string
    }>

export interface AppBackendProviderHostStore {
  installedBackendProviders(): readonly InstalledPluginBackendProvider[]
}

export interface AppBackendProviderBuildRequest {
  readonly format: typeof APP_BACKEND_PROVIDER_REQUEST_FORMAT
  readonly selection: AppBackendProviderDescriptor
  readonly application: BackendApplicationSpecV1
}

export interface AppBackendProviderBuildOptions {
  readonly target: BackendProviderPlan['target']
  readonly mode: BackendProviderPlan['mode']
}

export interface PreparedAppBackendProviderBuild {
  readonly request: AppBackendProviderBuildRequest
  readonly descriptor: AppBackendProviderDescriptor
  readonly selection: BackendProviderSelection
  readonly plan: BackendProviderPlan
  readonly emission: BackendProviderEmission
}

export interface PreparedAppBackendProviderPlan {
  readonly request: AppBackendProviderBuildRequest
  readonly descriptor: AppBackendProviderDescriptor
  readonly selection: BackendProviderSelection
  readonly plan: BackendProviderPlan
  readonly diagnostics: readonly BackendDiagnostic[]
}

export type AppBackendProviderBuildErrorCode =
  | 'request-invalid'
  | 'provider-unavailable'
  | 'provider-plan-failed'
  | 'provider-emit-failed'

export class AppBackendProviderBuildError extends Error {
  constructor(
    readonly code: AppBackendProviderBuildErrorCode,
    message: string,
    readonly diagnostics: readonly BackendDiagnostic[] = []
  ) {
    super(message)
    this.name = 'AppBackendProviderBuildError'
  }
}

export interface AppBackendProviderDocumentGraph {
  readonly rootId: string
  getNode(id: string):
    | Readonly<{
        pluginData: readonly Readonly<{ pluginId: string; key: string; value: string }>[]
      }>
    | undefined
}
