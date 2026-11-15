import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

import type { DeployEnvironment } from '@open-pencil/core/lowcode-deployment'

import { readLocalStorageText, writeLocalStorageText } from '@/app/cache'

import {
  validateDeployRuntimeConfig,
  deployBuildOptionsSnapshot,
  deployRuntimeConfigSnapshot
} from './history/build-config'
import { objectFields, type UnknownFields } from './history/fields'
export {
  deployRuntimeConfigSnapshot,
  validateDeployRuntimeConfig,
  deployBuildOptionsSnapshot
} from './history/build-config'

export {
  type DeployRollbackDraft,
  type DeployRollbackSupport,
  type DeployRollbackContract,
  type CloudflarePagesTargetMetadata,
  type VercelProjectTargetMetadata,
  type NetlifyRollbackTarget,
  type DeployRollbackResult,
  deployRollbackDraft,
  deployDashboardURL,
  parseCloudflarePagesTarget,
  parseVercelProjectTarget,
  deployRollbackContract,
  deployRollbackContractLabel,
  deployRollbackContractTitle,
  restoreNetlifyDeploy
} from './history/rollback'

export type { DeployEnvironment }

export type DeployHistoryProvider = 'netlify' | 'vercel' | 'cloudflare'

export type DeployHistoryUIKit = 'none' | 'shadcn'

export interface DeployHistoryEntry {
  id: string
  provider: string
  environment: DeployEnvironment
  url: string
  deployId: string
  fileCount: number
  createdAt: string
  site?: string
  uiKit?: DeployHistoryUIKit
  i18nEnabled?: boolean
  locales?: string[]
  buildOptions?: DeployBuildOptions
  runtimeConfig?: DeployRuntimeConfig
  artifactLabel?: string
  compat?: DeployHistoryCompat
}

export interface DeployBuildOptions {
  uiKit: DeployHistoryUIKit
  i18nEnabled: boolean
  locales: string[]
}

/** Public runtime values that may differ between preview, staging, and
 * production. Supabase publishable/anon keys are intentionally allowed here;
 * provider access tokens and service-role/secret keys are not. */
export interface DeployRuntimeConfig {
  supabaseUrl?: string
  supabasePublishableKey?: string
  /** @deprecated Persisted compatibility field; migrated on snapshot. */
  supabaseAnonKey?: string
  supabaseSchema?: string
}

export type DeployRuntimeConfigValidation =
  | { ok: true; value: DeployRuntimeConfig | undefined }
  | { ok: false; reason: string }

export interface DeployHistoryCompat {
  schema: 1
}

export type DeployDocumentIdentity =
  | { kind: 'path'; path: string }
  | {
      kind: 'storage'
      providerId: string
      profileId?: string
      accountId?: string
      documentId: string
    }
  | { kind: 'transient'; id: string }

export interface DeployTargetPreset {
  environment: DeployEnvironment
  provider: DeployHistoryProvider
  site?: string
  buildOptions: DeployBuildOptions
  runtimeConfig?: DeployRuntimeConfig
  updatedAt: string
}

const DEPLOY_HISTORY_KEY = 'open-pencil:lowcode-deploy-history:v1'

const DEPLOY_TARGETS_KEY = 'open-pencil:lowcode-deploy-targets:v1'

const DEPLOY_HISTORY_LIMIT = 8

const DEPLOY_HISTORY_SCHEMA = 1

const VOLATILE_SCOPE_PREFIX = 'volatile:'

const volatileStorage = new Map<string, string>()

function storageIdentityValue(
  identity: Extract<DeployDocumentIdentity, { kind: 'storage' }>
): string | undefined {
  const providerId = identity.providerId.trim()
  const profileId = identity.profileId?.trim()
  const accountId = identity.accountId?.trim()
  const documentId = identity.documentId.trim()
  if (!providerId || !documentId) return undefined
  if (identity.profileId !== undefined && !profileId) return undefined
  if (identity.accountId !== undefined && !accountId) return undefined
  return profileId === undefined && accountId === undefined
    ? `storage\0${providerId}\0${documentId}`
    : `storage\0${providerId}\0${profileId ?? 'default'}\0${accountId ?? ''}\0${documentId}`
}

/** Scope deploy metadata without writing a local path or remote document id to
 * localStorage. Saved/remote identities use a collision-resistant SHA-256
 * digest. Unsaved tab identities are process-local and never persisted. */
export function deployDocumentScope(
  identity: string | DeployDocumentIdentity | null | undefined
): string | undefined {
  let normalizedIdentity: DeployDocumentIdentity | undefined
  if (typeof identity === 'string') {
    const path = identity.trim()
    normalizedIdentity = path ? { kind: 'path', path } : undefined
  } else {
    normalizedIdentity = identity ?? undefined
  }
  if (!normalizedIdentity) return undefined
  let value: string
  if (normalizedIdentity.kind === 'path') {
    const path = normalizedIdentity.path.trim()
    if (!path) return undefined
    value = `path\0${path}`
  } else if (normalizedIdentity.kind === 'storage') {
    const storageValue = storageIdentityValue(normalizedIdentity)
    if (!storageValue) return undefined
    value = storageValue
  } else {
    const id = normalizedIdentity.id.trim()
    if (!id) return undefined
    value = `transient\0${id}`
  }
  const digest = bytesToHex(sha256(utf8ToBytes(value)))
  return normalizedIdentity.kind === 'transient'
    ? `${VOLATILE_SCOPE_PREFIX}${digest}`
    : `doc-sha256-${digest}`
}

function scopedStorageKey(base: string, scope?: string): string {
  const normalized = scope?.trim()
  return normalized ? `${base}:${normalized}` : base
}

function readScopedText(base: string, scope?: string): string | null {
  const key = scopedStorageKey(base, scope)
  return scope?.startsWith(VOLATILE_SCOPE_PREFIX)
    ? (volatileStorage.get(key) ?? null)
    : readLocalStorageText(key)
}

function writeScopedText(base: string, scope: string | undefined, value: string): void {
  const key = scopedStorageKey(base, scope)
  if (scope?.startsWith(VOLATILE_SCOPE_PREFIX)) {
    volatileStorage.set(key, value)
    return
  }
  writeLocalStorageText(key, value)
}

function isDeployHistoryEntry(value: unknown): value is DeployHistoryEntry {
  const entry = objectFields(value)
  if (!entry) return false
  if (!isDeployHistoryRequiredFields(entry)) return false
  if (!isDeployHistoryOptionalFields(entry)) return false
  return entry.compat === undefined || isDeployHistoryCompat(entry.compat)
}

function isDeployHistoryRequiredFields(entry: UnknownFields): boolean {
  return (
    typeof entry.id === 'string' &&
    typeof entry.provider === 'string' &&
    typeof entry.url === 'string' &&
    typeof entry.deployId === 'string' &&
    typeof entry.fileCount === 'number' &&
    typeof entry.createdAt === 'string' &&
    isDeployEnvironment(entry.environment)
  )
}

function isDeployHistoryOptionalFields(entry: UnknownFields): boolean {
  return (
    (entry.site === undefined || typeof entry.site === 'string') &&
    (entry.uiKit === undefined || entry.uiKit === 'none' || entry.uiKit === 'shadcn') &&
    (entry.i18nEnabled === undefined || typeof entry.i18nEnabled === 'boolean') &&
    (entry.locales === undefined ||
      (Array.isArray(entry.locales) && entry.locales.every((loc) => typeof loc === 'string'))) &&
    (entry.buildOptions === undefined || isDeployBuildOptions(entry.buildOptions)) &&
    (entry.runtimeConfig === undefined || isDeployRuntimeConfig(entry.runtimeConfig)) &&
    (entry.artifactLabel === undefined || typeof entry.artifactLabel === 'string')
  )
}

function isDeployBuildOptions(value: unknown): value is DeployBuildOptions {
  const options = objectFields(value)
  if (!options) return false
  return (
    (options.uiKit === 'none' || options.uiKit === 'shadcn') &&
    typeof options.i18nEnabled === 'boolean' &&
    Array.isArray(options.locales) &&
    options.locales.every((loc) => typeof loc === 'string')
  )
}

function isDeployHistoryCompat(value: unknown): value is DeployHistoryCompat {
  return objectFields(value)?.schema === DEPLOY_HISTORY_SCHEMA
}

function isDeployTargetPreset(value: unknown): value is DeployTargetPreset {
  const preset = objectFields(value)
  if (!preset) return false
  return (
    isDeployEnvironment(preset.environment) &&
    (preset.provider === 'netlify' ||
      preset.provider === 'vercel' ||
      preset.provider === 'cloudflare') &&
    (preset.site === undefined || typeof preset.site === 'string') &&
    isDeployBuildOptions(preset.buildOptions) &&
    (preset.runtimeConfig === undefined || isDeployRuntimeConfig(preset.runtimeConfig)) &&
    typeof preset.updatedAt === 'string'
  )
}

function isDeployRuntimeConfig(value: unknown): value is DeployRuntimeConfig {
  const config = objectFields(value)
  if (!config) return false
  const fieldsValid =
    (config.supabaseUrl === undefined || typeof config.supabaseUrl === 'string') &&
    (config.supabasePublishableKey === undefined ||
      typeof config.supabasePublishableKey === 'string') &&
    (config.supabaseAnonKey === undefined || typeof config.supabaseAnonKey === 'string') &&
    (config.supabaseSchema === undefined || typeof config.supabaseSchema === 'string')
  return fieldsValid && validateDeployRuntimeConfig(config).ok
}

function isDeployEnvironment(value: unknown): value is DeployEnvironment {
  return value === 'preview' || value === 'staging' || value === 'production'
}

export function readDeployHistory(scope?: string): DeployHistoryEntry[] {
  const raw = readScopedText(DEPLOY_HISTORY_KEY, scope)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isDeployHistoryEntry)
  } catch {
    return []
  }
}

export function writeDeployHistory(
  entries: readonly DeployHistoryEntry[],
  scope?: string
): DeployHistoryEntry[] {
  const next = entries.slice(0, DEPLOY_HISTORY_LIMIT)
  writeScopedText(DEPLOY_HISTORY_KEY, scope, JSON.stringify(next))
  return next
}

export function recordDeployHistory(
  entry: Omit<DeployHistoryEntry, 'id' | 'createdAt'>,
  scope?: string
): DeployHistoryEntry[] {
  const createdAt = new Date().toISOString()
  const buildOptions = deployBuildOptionsSnapshot(entry)
  const nextEntry: DeployHistoryEntry = {
    ...entry,
    buildOptions,
    runtimeConfig: deployRuntimeConfigSnapshot(entry.runtimeConfig),
    artifactLabel: entry.artifactLabel ?? deployArtifactLabel({ ...entry, buildOptions }),
    compat: { schema: DEPLOY_HISTORY_SCHEMA },
    id: `${createdAt}:${entry.provider}:${entry.environment}:${entry.deployId}`,
    createdAt
  }
  return writeDeployHistory([nextEntry, ...readDeployHistory(scope)], scope)
}

export function readDeployTargetPresets(
  scope?: string
): Record<DeployEnvironment, DeployTargetPreset | null> {
  const empty = { preview: null, staging: null, production: null }
  const raw = readScopedText(DEPLOY_TARGETS_KEY, scope)
  if (!raw) return empty
  try {
    const parsed = JSON.parse(raw) as unknown
    const record = objectFields(parsed)
    if (!record) return empty
    return {
      preview: isDeployTargetPreset(record.preview) ? record.preview : null,
      staging: isDeployTargetPreset(record.staging) ? record.staging : null,
      production: isDeployTargetPreset(record.production) ? record.production : null
    }
  } catch {
    return empty
  }
}

export function writeDeployTargetPresets(
  presets: Record<DeployEnvironment, DeployTargetPreset | null>,
  scope?: string
): Record<DeployEnvironment, DeployTargetPreset | null> {
  writeScopedText(DEPLOY_TARGETS_KEY, scope, JSON.stringify(presets))
  return presets
}

export function saveDeployTargetPreset(
  draft: Omit<DeployTargetPreset, 'updatedAt'>,
  scope?: string
): Record<DeployEnvironment, DeployTargetPreset | null> {
  const presets = readDeployTargetPresets(scope)
  const next: DeployTargetPreset = {
    ...draft,
    buildOptions: deployBuildOptionsSnapshot(draft.buildOptions),
    runtimeConfig: deployRuntimeConfigSnapshot(draft.runtimeConfig),
    updatedAt: new Date().toISOString()
  }
  return writeDeployTargetPresets({ ...presets, [draft.environment]: next }, scope)
}

export function deployArtifactLabel(entry: {
  provider: string
  environment: DeployEnvironment
  site?: string
  buildOptions?: DeployBuildOptions
  uiKit?: DeployHistoryUIKit
  i18nEnabled?: boolean
  locales?: readonly string[]
}): string {
  const options = deployBuildOptionsSnapshot(entry)
  const parts = [entry.environment, entry.provider]
  if (entry.site) parts.push(entry.site)
  if (options.uiKit !== 'none') parts.push(options.uiKit)
  if (options.i18nEnabled) {
    parts.push(options.locales.length > 0 ? `i18n:${options.locales.join(',')}` : 'i18n')
  }
  return parts.join(' · ')
}
