import { type BackendProviderSelection } from '@open-pencil/compiler/backend'
import { type PluginBackendProviderContributionV1 } from '@open-pencil/plugin-contracts'

import { type InstalledPluginBackendProvider } from '@/app/plugins/types'

import { sameJSONAuthority } from '../contribution-authority'
import { type ReviewedBackendProviderAdapter, REVIEWED_BACKEND_PROVIDER_ADAPTERS } from './bundled'
import type {
  AppBackendProviderCompatibilityStatus,
  AppBackendProviderCompatibility,
  AppBackendProviderPackageAuthority,
  AppBackendProviderDescriptor,
  AppBackendProviderHostStore
} from './contracts'
import { APP_BACKEND_PROVIDER_MCP_OPERATIONS } from './mcp/contract'
import { cloneAndFreezeBackendProviderData } from './request'

function incompatible(
  status: Exclude<AppBackendProviderCompatibilityStatus, 'compatible'>,
  reason: string
): AppBackendProviderCompatibility {
  return Object.freeze({ ok: false, status, reason })
}

function exactDeclaredContribution(
  installed: InstalledPluginBackendProvider
): PluginBackendProviderContributionV1 | null {
  const manifest = installed.plugin.package.manifest
  if (manifest.schemaVersion !== 2) return null
  const matches = (manifest.contributions.backendProviders ?? []).filter(
    ({ contributionId }) => contributionId === installed.contribution.contributionId
  )
  if (matches.length !== 1 || !sameJSONAuthority(matches[0], installed.contribution)) return null
  return matches[0]
}

function packageAuthority(
  installed: InstalledPluginBackendProvider,
  reviewed: ReviewedBackendProviderAdapter
): AppBackendProviderPackageAuthority | AppBackendProviderCompatibility {
  const pluginPackage = installed.plugin.package
  const manifest = pluginPackage.manifest
  const verifiedKeyId = pluginPackage.verifiedPackage?.verifiedKeyId ?? manifest.publisher.keyId
  if (pluginPackage.trustSource !== reviewed.trustSource) {
    return incompatible(
      'trust-source-mismatch',
      `Backend adapter ${reviewed.contribution.adapterId} is available only from the reviewed app bundle`
    )
  }
  if (manifest.publisher.id !== reviewed.publisherId) {
    return incompatible(
      'publisher-mismatch',
      `Publisher ${manifest.publisher.id} is not authorized for backend adapter ${reviewed.contribution.adapterId}`
    )
  }
  if (verifiedKeyId !== reviewed.publisherKeyId) {
    return incompatible(
      'publisher-key-mismatch',
      `Publisher key ${verifiedKeyId} is not authorized for backend adapter ${reviewed.contribution.adapterId}`
    )
  }
  if (
    !pluginPackage.digest ||
    pluginPackage.verifiedPackage !== undefined ||
    pluginPackage.marketplaceAuthority != null
  ) {
    return incompatible(
      'package-authority-invalid',
      'The app-bundled backend provider package has unexpected publisher review authority'
    )
  }
  if (pluginPackage.digest !== reviewed.packageDigest) {
    return incompatible(
      'package-digest-mismatch',
      'The app-bundled backend provider package no longer matches the host-reviewed digest'
    )
  }
  if (manifest.plugin.version !== reviewed.pluginVersion) {
    return incompatible(
      'plugin-version-mismatch',
      `Plugin version ${manifest.plugin.version} is not reviewed for backend adapter ${reviewed.contribution.adapterId}`
    )
  }
  if (
    installed.plugin.pinnedDigest !== null &&
    installed.plugin.pinnedDigest !== pluginPackage.digest
  ) {
    return incompatible(
      'digest-pin-mismatch',
      'The backend provider package no longer matches its pinned digest'
    )
  }
  return Object.freeze({
    trustSource: pluginPackage.trustSource,
    publisherId: manifest.publisher.id,
    publisherKeyId: verifiedKeyId,
    packageDigest: pluginPackage.digest,
    pluginVersion: manifest.plugin.version,
    pinnedDigest: installed.plugin.pinnedDigest,
    marketplaceAuthority: null
  })
}

function descriptor(
  installed: InstalledPluginBackendProvider,
  reviewed: ReviewedBackendProviderAdapter,
  authority: AppBackendProviderPackageAuthority
): AppBackendProviderDescriptor {
  const contribution = installed.contribution
  return cloneAndFreezeBackendProviderData({
    descriptorVersion: 1,
    packageAuthority: authority,
    pluginId: installed.plugin.package.manifest.plugin.id,
    contributionId: contribution.contributionId,
    providerId: contribution.providerId,
    adapterId: contribution.adapterId,
    adapterVersion: reviewed.adapterVersion,
    contractVersion: contribution.contractVersion,
    supportedModelVersions: [...contribution.supportedModelVersions] as readonly [1],
    capabilities: [...contribution.capabilities],
    configuration: contribution.configuration,
    outputKinds: [...contribution.outputKinds],
    permissions: [] as readonly [],
    mcp: {
      operations: APP_BACKEND_PROVIDER_MCP_OPERATIONS,
      credentials: 'forbidden',
      sideEffects: 'none'
    }
  })
}

/** Accept only the complete reviewed manifest declaration and current live package authority. */
export function inspectInstalledBackendProviderCompatibility(
  installed: InstalledPluginBackendProvider
): AppBackendProviderCompatibility {
  if (!installed.plugin.enabled || installed.plugin.blockedReason) {
    return incompatible(
      'inactive',
      installed.plugin.blockedReason ?? 'Backend provider plugin is disabled'
    )
  }
  const contribution = exactDeclaredContribution(installed)
  if (!contribution) {
    return incompatible(
      'contribution-identity-mismatch',
      'Backend provider contribution does not match the installed manifest'
    )
  }
  const reviewed = REVIEWED_BACKEND_PROVIDER_ADAPTERS.get(contribution.adapterId)
  if (!reviewed) {
    return incompatible(
      'untrusted-adapter',
      `Backend provider adapter is not host-reviewed: ${contribution.adapterId}`
    )
  }
  const pluginId = installed.plugin.package.manifest.plugin.id
  if (pluginId !== reviewed.pluginId) {
    return incompatible(
      'plugin-identity-mismatch',
      `Plugin ${pluginId} is not authorized for backend adapter ${contribution.adapterId}`
    )
  }
  if (
    contribution.providerId !== reviewed.contribution.providerId ||
    contribution.contributionId !== reviewed.contribution.contributionId
  ) {
    return incompatible(
      'contribution-identity-mismatch',
      `Backend adapter ${contribution.adapterId} does not authorize this provider identity`
    )
  }
  if (!sameJSONAuthority(contribution, reviewed.contribution)) {
    return incompatible(
      'declaration-mismatch',
      `Backend adapter ${contribution.adapterId} requires its exact reviewed versions, capabilities, permissions, configuration, and outputs`
    )
  }
  const authority = packageAuthority(installed, reviewed)
  if ('ok' in authority) return authority
  return Object.freeze({
    ok: true,
    status: 'compatible',
    descriptor: descriptor(installed, reviewed, authority)
  })
}

function descriptorIdentity(value: AppBackendProviderDescriptor): string {
  return `${value.pluginId}\0${value.contributionId}\0${value.providerId}\0${value.adapterId}`
}

/**
 * Enumerates only installed, enabled, unblocked, exact-reviewed providers. The store lookup is pure:
 * it never connects an account, resolves a credential, proposes a migration, or starts deployment.
 */
export function listAppBackendProviderDescriptors(
  store: AppBackendProviderHostStore
): readonly AppBackendProviderDescriptor[] {
  const descriptors = store.installedBackendProviders().flatMap((installed) => {
    const compatibility = inspectInstalledBackendProviderCompatibility(installed)
    return compatibility.ok ? [compatibility.descriptor] : []
  })
  const counts = new Map<string, number>()
  for (const value of descriptors) {
    const identity = descriptorIdentity(value)
    counts.set(identity, (counts.get(identity) ?? 0) + 1)
  }
  return Object.freeze(
    descriptors
      .filter((value) => counts.get(descriptorIdentity(value)) === 1)
      .sort((left, right) => descriptorIdentity(left).localeCompare(descriptorIdentity(right)))
      .map((value) => cloneAndFreezeBackendProviderData(value))
  )
}

/**
 * Re-resolves an earlier descriptor against the live store. Package digest, pin, publisher key,
 * Marketplace review authority, lifecycle state, and every contribution field must still match.
 */
export function resolveAppBackendProviderDescriptor(
  store: AppBackendProviderHostStore,
  expected: AppBackendProviderDescriptor
): AppBackendProviderDescriptor | null {
  return (
    listAppBackendProviderDescriptors(store).find((candidate) =>
      sameJSONAuthority(candidate, expected)
    ) ?? null
  )
}

export function compilerBackendProviderSelection(
  descriptor: AppBackendProviderDescriptor
): BackendProviderSelection {
  return Object.freeze({
    descriptor: Object.freeze({
      pluginId: descriptor.pluginId,
      contributionId: descriptor.contributionId,
      providerId: descriptor.providerId,
      adapterId: descriptor.adapterId,
      adapterVersion: descriptor.adapterVersion,
      contractVersion: descriptor.contractVersion,
      supportedModelVersions: Object.freeze([...descriptor.supportedModelVersions]),
      capabilities: Object.freeze([...descriptor.capabilities]),
      outputs: Object.freeze([...descriptor.outputKinds])
    }),
    packageDigest: descriptor.packageAuthority.packageDigest,
    enabled: true
  })
}
