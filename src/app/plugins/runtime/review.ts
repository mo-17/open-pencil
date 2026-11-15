import {
  type PluginRuntimeCapabilityV1,
  type VerifiedPluginPackage
} from '@open-pencil/plugin-contracts'

import {
  sameAppPluginMarketplaceAuthority,
  type AppPluginMarketplaceAuthority,
  type InstalledAppPlugin
} from '../types'
import type { PluginRuntimeReview, CreatePluginRuntimeManagerOptions } from './manager'
import {
  PLUGIN_RUNTIME_POLICY_LIMITS,
  PLUGIN_RUNTIME_POLICY_SCHEMA_VERSION,
  parsePluginRuntimePolicyRecord,
  type PluginRuntimeAuditAction,
  type PluginRuntimePolicyRecord,
  type PluginRuntimePolicyRecordV2
} from './storage'

function sameCapabilities(
  left: readonly PluginRuntimeCapabilityV1[],
  right: readonly PluginRuntimeCapabilityV1[]
): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

export function sameReviewedRuntime(
  left: PluginRuntimeReview,
  right: PluginRuntimeReview
): boolean {
  return (
    left.pluginId === right.pluginId &&
    left.installationIncarnation === right.installationIncarnation &&
    left.declarativeManifestDigest === right.declarativeManifestDigest &&
    left.runtimePackageDigest === right.runtimePackageDigest &&
    sameAppPluginMarketplaceAuthority(left.marketplaceAuthority, right.marketplaceAuthority) &&
    left.kind === right.kind &&
    left.executionStatus === right.executionStatus &&
    sameCapabilities(left.capabilities, right.capabilities)
  )
}

export function executionBlockReason(
  policy: PluginRuntimePolicyRecord | undefined,
  review: PluginRuntimeReview
): string | null {
  if (review.executionStatus !== 'eligible') return 'runtime-unavailable'
  if (!policy?.grantedAt || policy.revokedAt) return 'grant-required'
  if (
    !sameAppPluginMarketplaceAuthority(
      policy.schemaVersion === PLUGIN_RUNTIME_POLICY_SCHEMA_VERSION
        ? policy.marketplaceAuthority
        : undefined,
      review.marketplaceAuthority
    )
  ) {
    return 'marketplace-authority-changed'
  }
  if (
    policy.runtimePackageDigest !== review.runtimePackageDigest ||
    policy.declarativeManifestDigest !== review.declarativeManifestDigest
  ) {
    return 'runtime-digest-changed'
  }
  return sameCapabilities(policy.grantedCapabilities, review.capabilities)
    ? null
    : 'capability-grant-mismatch'
}

export function installedDeclarativePackage(
  plugin: InstalledAppPlugin | undefined
): VerifiedPluginPackage {
  if (!plugin) throw new Error('Plugin is not installed')
  if (!plugin.enabled) throw new Error('Plugin is disabled')
  if (plugin.blockedReason) throw new Error(`Plugin is blocked: ${plugin.blockedReason}`)
  const accepted = plugin.installedState?.accepted ?? plugin.package.verifiedPackage
  if (!accepted || accepted.verifiedDigest !== plugin.package.digest) {
    throw new Error('Plugin does not have an active publisher-signed package')
  }
  return accepted
}

export function reviewOf(
  loaded: Awaited<ReturnType<CreatePluginRuntimeManagerOptions['loadRuntime']>>,
  marketplaceAuthority: AppPluginMarketplaceAuthority | null,
  installationIncarnation: string
): PluginRuntimeReview {
  const runtime = loaded.runtime.verifiedRuntimePackage
  return {
    pluginId: runtime.runtimePackage.plugin.id,
    installationIncarnation,
    declarativeManifestDigest: runtime.runtimePackage.declarativeManifestDigest,
    runtimePackageDigest: runtime.verifiedDigest,
    marketplaceAuthority,
    kind: runtime.runtimePackage.runtime.kind,
    capabilities: runtime.runtimePackage.runtime.capabilities,
    executionStatus: runtime.executionStatus,
    executionReason: runtime.executionReason,
    source: loaded.source
  }
}

function emptyPolicy(
  review: PluginRuntimeReview,
  audit: PluginRuntimePolicyRecord['audit'] = [],
  auditSequence = 0
): PluginRuntimePolicyRecordV2 {
  return {
    schemaVersion: PLUGIN_RUNTIME_POLICY_SCHEMA_VERSION,
    pluginId: review.pluginId,
    declarativeManifestDigest: review.declarativeManifestDigest,
    runtimePackageDigest: review.runtimePackageDigest,
    marketplaceAuthority: review.marketplaceAuthority
      ? structuredClone(review.marketplaceAuthority)
      : null,
    grantedCapabilities: [],
    grantedAt: null,
    revokedAt: null,
    auditSequence,
    audit
  }
}

export function auditPolicy(
  current: PluginRuntimePolicyRecord | undefined,
  review: PluginRuntimeReview,
  action: PluginRuntimeAuditAction,
  occurredAt: string,
  reasonCode: string | null,
  state: Partial<
    Pick<PluginRuntimePolicyRecordV2, 'grantedCapabilities' | 'grantedAt' | 'revokedAt'>
  > = {}
): PluginRuntimePolicyRecordV2 {
  const sameRuntime =
    current?.runtimePackageDigest === review.runtimePackageDigest &&
    current.declarativeManifestDigest === review.declarativeManifestDigest &&
    sameAppPluginMarketplaceAuthority(
      current.schemaVersion === PLUGIN_RUNTIME_POLICY_SCHEMA_VERSION
        ? current.marketplaceAuthority
        : undefined,
      review.marketplaceAuthority
    )
  const base: PluginRuntimePolicyRecordV2 = sameRuntime
    ? {
        ...current,
        schemaVersion: PLUGIN_RUNTIME_POLICY_SCHEMA_VERSION,
        marketplaceAuthority: review.marketplaceAuthority
          ? structuredClone(review.marketplaceAuthority)
          : null
      }
    : emptyPolicy(review, current?.audit ?? [], current?.auditSequence ?? 0)
  const sequence = base.auditSequence + 1
  const audit = [
    ...base.audit,
    {
      sequence,
      occurredAt,
      action,
      runtimePackageDigest: review.runtimePackageDigest,
      reasonCode
    }
  ].slice(-PLUGIN_RUNTIME_POLICY_LIMITS.maxAuditEvents)
  return parsePluginRuntimePolicyRecord({
    ...base,
    ...state,
    auditSequence: sequence,
    audit
  }) as PluginRuntimePolicyRecordV2
}
