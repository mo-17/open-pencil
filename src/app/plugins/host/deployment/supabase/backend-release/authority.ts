import { type SupabaseInspectedMigrationReviewV1 } from '@open-pencil/compiler/backend'
import { type BackendReleaseProviderAuthorityV1 } from '@open-pencil/lowcode/backend'

import type { SupabaseBackendReleaseBuild } from '../backend-release'

function sorted(values: readonly string[]): readonly string[] {
  return [...values].sort((left, right) => left.localeCompare(right, 'en'))
}

interface ProviderAuthorityProjectionSource {
  readonly packageDigest: string
  readonly pluginId: string
  readonly contributionId: string
  readonly providerId: string
  readonly adapterId: string
  readonly adapterVersion: string
  readonly contractVersion: number
  readonly supportedModelVersions: readonly (number | string)[]
  readonly capabilities: readonly string[]
}

function providerAuthorityProjection(source: ProviderAuthorityProjectionSource) {
  return {
    packageDigest: source.packageDigest,
    pluginId: source.pluginId,
    contributionId: source.contributionId,
    providerId: source.providerId,
    adapterId: source.adapterId,
    adapterVersion: source.adapterVersion,
    contractVersion: source.contractVersion,
    supportedModelVersions: sorted(source.supportedModelVersions.map(String)),
    capabilities: sorted(source.capabilities)
  }
}

export function isStrictApproval(value: unknown): value is true {
  return value === true
}

export function assertBuildAuthority(
  build: SupabaseBackendReleaseBuild,
  backendProvider: BackendReleaseProviderAuthorityV1
): void {
  if (backendProvider.providerId !== 'supabase') {
    throw new TypeError('Supabase Backend Release requires exact Supabase provider authority.')
  }
  if (
    build.emission.manifest.planDigest !== build.plan.planDigest ||
    build.emission.manifest.applicationDigest !== build.plan.applicationDigest ||
    JSON.stringify(build.emission.manifest.authority) !== JSON.stringify(build.plan.authority)
  ) {
    throw new TypeError(
      'Supabase Backend Release compiler plan and emission authority do not match.'
    )
  }
  const selected = build.request.selection
  const releaseHostProjection = {
    publisherId: backendProvider.publisherId,
    ...providerAuthorityProjection(backendProvider),
    permissions: sorted(backendProvider.permissions),
    outputKinds: sorted(backendProvider.outputKinds)
  }
  const selectedHostProjection = {
    publisherId: selected.packageAuthority.publisherId,
    ...providerAuthorityProjection({
      ...selected,
      packageDigest: selected.packageAuthority.packageDigest
    }),
    permissions: sorted(selected.permissions),
    outputKinds: sorted(selected.outputKinds)
  }
  if (JSON.stringify(releaseHostProjection) !== JSON.stringify(selectedHostProjection)) {
    throw new TypeError(
      'Supabase Backend Release provider authority differs from the Host selection.'
    )
  }
  const compilerAuthority = build.plan.authority
  const releaseProjection = {
    ...providerAuthorityProjection(backendProvider),
    outputs: sorted(backendProvider.outputKinds)
  }
  const compilerProjection = {
    ...providerAuthorityProjection(compilerAuthority),
    outputs: sorted(compilerAuthority.outputs)
  }
  if (JSON.stringify(releaseProjection) !== JSON.stringify(compilerProjection)) {
    throw new TypeError(
      'Supabase Backend Release provider authority differs from the compiler plan.'
    )
  }
}

export function sameMigrationPlan(
  left: SupabaseInspectedMigrationReviewV1['manifest']['migrationPlan'],
  right: SupabaseInspectedMigrationReviewV1['manifest']['migrationPlan']
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}
