import { backendModelFixture } from '#lowcode-tests/backend/fixture'

import {
  BACKEND_PRODUCTION_GATE_IDS,
  createBackendReleasePlan,
  createBackendReleaseState,
  planBackendMigration,
  reduceBackendReleaseState,
  type BackendProductionGateResultV1,
  type BackendReleaseAuthorityV1,
  type BackendReleaseDestructiveConfirmationV1,
  type BackendReleaseStateV1,
  type VerifiedBackendReleasePlanV1
} from '@open-pencil/lowcode/backend'
import { digestCanonicalManifest } from '@open-pencil/scene-graph/signed-manifest'

export const NOW = '2026-08-30T00:00:00Z'

export async function digest(label: string): Promise<string> {
  return digestCanonicalManifest({ label })
}

export function required<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${label}`)
  return value
}

export async function fixturePlan(): Promise<VerifiedBackendReleasePlanV1> {
  const authority: BackendReleaseAuthorityV1 = {
    documentDigest: await digest('document'),
    irDigest: await digest('ir'),
    inspectedSchemaDigest: await digest('schema'),
    compilerVersion: '0.15.0',
    target: 'project-main',
    environment: 'production',
    projectId: 'project-1',
    accountId: 'account-1',
    grantGeneration: 'grant-1',
    backendProvider: {
      publisherId: 'open-pencil',
      packageDigest: `app-bundle-sha256:${await digest('package')}`,
      pluginId: 'open-pencil.backend-provider',
      contributionId: 'backend-provider',
      providerId: 'fake-provider',
      adapterId: 'fake-adapter',
      adapterVersion: '1.0.0',
      contractVersion: 1,
      supportedModelVersions: [1],
      capabilities: ['migrations.schema'],
      permissions: [],
      outputKinds: ['database-schema', 'server-runtime']
    }
  }
  const migrationPlan = await planBackendMigration(backendModelFixture(), {
    version: 1,
    entities: [],
    enums: [],
    relations: []
  })
  return createBackendReleasePlan({
    planId: 'plan-1',
    authority,
    migrationPlan,
    requiredArtifactKinds: ['server', 'schema'],
    requiredEnvironmentNames: ['BACKEND_ADMIN_TOKEN'],
    requiredCredentialRefs: ['credential.123e4567-e89b-42d3-a456-426614174000']
  })
}

export async function advanceToApply(
  plan: VerifiedBackendReleasePlanV1
): Promise<BackendReleaseStateV1> {
  let state = await advanceToReview(plan)
  const destructiveOperationIds = plan.migration.operations
    .filter((operation) => operation.risk === 'destructive')
    .map((operation) => operation.operationId)
  state = reduceBackendReleaseState(state, {
    type: 'review-completed',
    review: {
      planDigest: plan.planDigest,
      reviewedAt: NOW,
      destructiveOperationIds,
      backupRequired: true
    }
  })
  const confirmations: BackendReleaseDestructiveConfirmationV1[] = destructiveOperationIds.map(
    (operationId) => ({
      planDigest: plan.planDigest,
      operationId,
      confirmed: true,
      backendProviderId: plan.authority.backendProvider.providerId,
      backupDescription: 'Verified snapshot created before dispatch.',
      providerRecoveryDescription: 'Restore snapshot through the provider and then inspect drift.',
      confirmedAt: NOW
    })
  )
  return reduceBackendReleaseState(state, {
    type: 'release-confirmed',
    planDigest: plan.planDigest,
    confirmations
  })
}

export async function advanceToReview(
  plan: VerifiedBackendReleasePlanV1
): Promise<BackendReleaseStateV1> {
  let state = createBackendReleaseState('release-1')
  state = reduceBackendReleaseState(state, {
    type: 'inspection-completed',
    authority: plan.authority
  })
  state = reduceBackendReleaseState(state, { type: 'plan-created', plan })
  state = reduceBackendReleaseState(state, {
    type: 'artifacts-emitted',
    planDigest: plan.planDigest,
    artifacts: {
      staticArtifactDigest: null,
      serverArtifactDigest: await digest('server-artifact'),
      schemaArtifactDigest: await digest('schema-artifact')
    }
  })
  return state
}

export async function passedGates(): Promise<BackendProductionGateResultV1[]> {
  const evidenceDigest = await digest('gate-evidence')
  return BACKEND_PRODUCTION_GATE_IDS.map((gate) => ({
    gate,
    status: 'passed',
    checkedAt: NOW,
    evidenceDigest
  }))
}
