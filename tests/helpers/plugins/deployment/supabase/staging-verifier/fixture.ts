import {
  createSupabaseInspectedMigrationReview,
  createSupabaseInspectedMigrationSnapshot,
  type BackendCapabilityDecision,
  type CreateSupabaseInspectedMigrationSnapshotInputV1
} from '@open-pencil/compiler/backend'
import type {
  BackendApplicationSpecV1,
  BackendReleaseProviderAuthorityV1
} from '@open-pencil/lowcode/backend'
import { digestCanonicalManifest } from '@open-pencil/scene-graph/signed-manifest'

import type { SupabaseEdgeFunctionReleaseReceipt } from '@/app/plugins/host/deployment/supabase/edge-function-release'
import { type SupabaseStagingVerificationInput } from '@/app/plugins/host/deployment/supabase/staging-verifier'
import type { SupabaseStorageIsolationReceipt } from '@/app/plugins/host/deployment/supabase/storage-isolation-verifier'

export const NOW = '2026-09-02T02:00:00.000Z'

export const EDGE_ARTIFACT_DIGEST = 'E'.repeat(43)

export const EDGE_HEALTH_IDENTITY = 'H'.repeat(43)

const EDGE_SECRET_NAMES = Object.freeze([
  'EMAIL_API_TOKEN',
  'SUPABASE_PUBLISHABLE_KEYS',
  'SUPABASE_URL'
])

export const STORAGE_POLICY_DIGEST = 'S'.repeat(43)

export const EVIDENCE_DIGEST = 'V'.repeat(43)

const STORAGE_CHECK_IDS = [
  'owner-create',
  'owner-read',
  'owner-update',
  'owner-upsert',
  'anonymous-read-denied',
  'second-user-read-denied',
  'second-user-update-denied',
  'second-user-delete-denied',
  'second-user-create-owner-path-denied',
  'path-prefix-escape-denied',
  'mime-limit-denied',
  'size-limit-denied',
  'owner-delete'
] as const

export const PROVIDER: BackendReleaseProviderAuthorityV1 = {
  publisherId: 'open-pencil',
  packageDigest: `app-bundle-sha256:${'A'.repeat(43)}`,
  pluginId: 'open-pencil.supabase-backend-provider',
  contributionId: 'supabase',
  providerId: 'supabase',
  adapterId: 'supabase',
  adapterVersion: '1.0.0',
  contractVersion: 1,
  supportedModelVersions: [1],
  capabilities: ['migrations.schema'],
  permissions: [],
  outputKinds: ['database-schema', 'migration-plan']
}

const COVERAGE = {
  schemas: 'complete',
  tables: 'complete',
  columns: 'complete',
  enums: 'complete',
  constraints: 'complete',
  indexes: 'complete',
  sequences: 'complete',
  views: 'complete',
  functions: 'complete',
  roles: 'complete',
  roleMemberships: 'complete',
  rls: 'complete',
  policies: 'complete',
  storageBuckets: 'complete',
  storagePolicies: 'complete',
  privileges: 'complete'
} as const

function emptySnapshot(): CreateSupabaseInspectedMigrationSnapshotInputV1 {
  return {
    provenance: {
      projectRef: 'enekobitnhobuiuamvqj',
      accountId: 'org-123',
      querySchemaVersion: 'catalog-v1',
      databaseRole: 'postgres',
      observedAt: NOW,
      completeness: 'complete',
      truncated: false
    },
    currentModel: { version: 1, entities: [], enums: [], relations: [] },
    coverage: COVERAGE,
    objects: [],
    columns: [],
    constraints: [],
    indexes: [],
    roles: [
      { roleName: 'postgres', superuser: true, bypassRls: true, inherit: true },
      { roleName: 'anon', superuser: false, bypassRls: false, inherit: true },
      { roleName: 'authenticated', superuser: false, bypassRls: false, inherit: true }
    ],
    roleMemberships: [],
    policies: [],
    storageBuckets: [],
    storagePolicies: [],
    privileges: [],
    defaultPrivileges: []
  }
}

export function application(withTable = false): BackendApplicationSpecV1 {
  return {
    format: 'openpencil.backend-application',
    version: 1,
    applicationId: 'staging-verifier',
    dataModel: {
      version: 1,
      entities: withTable
        ? [
            {
              id: 'tasks',
              name: 'tasks',
              management: 'managed',
              fields: [{ id: 'id', name: 'id', type: 'uuid', nullable: false }],
              primaryKey: { fields: ['id'] },
              indexes: []
            }
          ]
        : [],
      enums: [],
      relations: []
    },
    auth: { version: 1, identities: [], roles: [], ownership: [], tenants: [], rowAccess: [] },
    workflows: { version: 1, workflows: [] },
    capabilities: [],
    secrets: []
  }
}

export function receiptApplication(): BackendApplicationSpecV1 {
  return {
    ...application(),
    storage: {
      version: 1,
      buckets: [
        {
          id: 'user-assets',
          name: 'user-assets',
          access: 'private',
          maxObjectBytes: 64,
          allowedMimeTypes: ['image/png'],
          pathRules: [
            {
              id: 'owner-files',
              prefix: ['users'],
              principal: { kind: 'owner' },
              operations: ['read', 'create', 'update', 'delete', 'upsert']
            },
            {
              id: 'owner-avatars',
              prefix: ['avatars'],
              principal: { kind: 'owner' },
              operations: ['read', 'create', 'update', 'delete', 'upsert']
            }
          ]
        }
      ]
    },
    capabilities: [
      { capability: 'server.functions', required: true },
      { capability: 'storage.objects', required: true }
    ]
  }
}

export function includedCapability(
  capability: 'server.functions' | 'storage.objects'
): BackendCapabilityDecision {
  return {
    capability,
    required: true,
    providerSupported: true,
    targetStatus: capability === 'server.functions' ? 'requires-server-bridge' : 'supported',
    resolution: 'supported',
    included: true
  }
}

export function receiptProvider(): BackendReleaseProviderAuthorityV1 {
  return {
    ...PROVIDER,
    packageDigest: `app-bundle-sha256:${'A'.repeat(43)}`,
    capabilities: ['migrations.schema', 'server.functions', 'storage.objects'],
    outputKinds: ['database-schema', 'migration-plan', 'security-policy', 'server-runtime']
  }
}

export async function edgeReceipt(
  provider: BackendReleaseProviderAuthorityV1,
  overrides: Partial<SupabaseEdgeFunctionReleaseReceipt> = {}
): Promise<SupabaseEdgeFunctionReleaseReceipt> {
  const secretInspectionDigest = await digestCanonicalManifest({
    format: 'openpencil.supabase-edge-secret-inspection-evidence.v1',
    version: 1,
    projectRef: 'enekobitnhobuiuamvqj',
    accountId: 'org-123',
    grantGeneration: '123e4567-e89b-42d3-a456-426614174000',
    providerId: 'supabase',
    functionSlug: 'openpencil-runtime',
    artifactDigest: EDGE_ARTIFACT_DIGEST,
    requiredSecretNames: EDGE_SECRET_NAMES,
    checkedAt: NOW
  })
  const healthEvidenceDigest = await digestCanonicalManifest({
    format: 'openpencil.supabase-edge-health-evidence.v1',
    version: 1,
    projectRef: 'enekobitnhobuiuamvqj',
    accountId: 'org-123',
    grantGeneration: '123e4567-e89b-42d3-a456-426614174000',
    functionSlug: 'openpencil-runtime',
    functionId: 'function-1',
    versionId: 'version-1',
    expectedHealthIdentity: EDGE_HEALTH_IDENTITY,
    authenticated: true,
    healthy: true,
    checkedAt: NOW
  })
  const healthOperationId = `edge-health-${healthEvidenceDigest.slice(0, 32)}`
  return {
    format: 'openpencil.supabase-edge-function-deployment-receipt',
    version: 1,
    releaseId: 'edge-release-1',
    environment: 'staging',
    projectRef: 'enekobitnhobuiuamvqj',
    accountId: 'org-123',
    grantGeneration: '123e4567-e89b-42d3-a456-426614174000',
    provider,
    artifactDigest: EDGE_ARTIFACT_DIGEST,
    healthIdentity: EDGE_HEALTH_IDENTITY,
    functionSlug: 'openpencil-runtime',
    verifyJwt: true,
    requiredSecretNames: EDGE_SECRET_NAMES,
    secretInspection: {
      projectRef: 'enekobitnhobuiuamvqj',
      accountId: 'org-123',
      grantGeneration: '123e4567-e89b-42d3-a456-426614174000',
      providerId: 'supabase',
      functionSlug: 'openpencil-runtime',
      artifactDigest: EDGE_ARTIFACT_DIGEST,
      requiredSecretNames: EDGE_SECRET_NAMES,
      evidenceDigest: secretInspectionDigest,
      checkedAt: NOW
    },
    dispatch: 'dispatched',
    outcome: 'succeeded',
    remote: {
      functionId: 'function-1',
      versionId: 'version-1',
      operationIds: ['deploy-1', healthOperationId]
    },
    health: {
      status: 200,
      authenticated: true,
      healthy: true,
      healthIdentity: EDGE_HEALTH_IDENTITY,
      evidenceDigest: healthEvidenceDigest,
      operationId: healthOperationId,
      checkedAt: NOW
    },
    failureCode: null,
    recordedAt: NOW,
    ...overrides
  }
}

export function storageReceipt(
  provider: BackendReleaseProviderAuthorityV1,
  applicationDigest: string,
  ruleId: 'owner-files' | 'owner-avatars',
  overrides: Partial<SupabaseStorageIsolationReceipt> = {}
): SupabaseStorageIsolationReceipt {
  const checkOperationIds = STORAGE_CHECK_IDS.map((_, index) => `probe-${index + 1}`)
  return {
    format: 'openpencil.supabase-storage-isolation-receipt',
    version: 1,
    verificationId: `verify-${ruleId}`,
    environment: 'staging',
    projectRef: 'enekobitnhobuiuamvqj',
    accountId: 'org-123',
    grantGeneration: '123e4567-e89b-42d3-a456-426614174000',
    provider,
    applicationDigest,
    storagePolicyArtifactDigest: STORAGE_POLICY_DIGEST,
    bucketId: 'user-assets',
    bucketName: 'user-assets',
    ruleId,
    principal: 'owner',
    actorEvidenceDigest: EVIDENCE_DIGEST,
    bucketEvidenceDigest: EVIDENCE_DIGEST,
    checks: STORAGE_CHECK_IDS.map((check, index) => ({
      check,
      passed: true,
      evidenceDigest: EVIDENCE_DIGEST,
      operationId: checkOperationIds[index]
    })),
    remoteOperationIds: [
      'inspect-bucket',
      'resolve-actors-initial',
      ...checkOperationIds,
      'resolve-actors-final'
    ],
    residualObjectPaths: [],
    dispatch: 'dispatched',
    outcome: 'succeeded',
    failureCode: null,
    checkedAt: NOW,
    ...overrides
  }
}

export async function verificationInputFor(
  app: BackendApplicationSpecV1,
  overrides: Partial<SupabaseStagingVerificationInput> = {}
): Promise<SupabaseStagingVerificationInput> {
  const snapshot = await createSupabaseInspectedMigrationSnapshot(emptySnapshot())
  const reviewed = await createSupabaseInspectedMigrationReview({
    application: app,
    snapshot,
    expectedProjectRef: 'enekobitnhobuiuamvqj',
    expectedAccountId: 'org-123',
    expectedInspectedSchemaDigest: snapshot.inspectedSchemaDigest
  })
  const edgeFunctionReceipt = overrides.edgeFunctionReceipt
  const storageIsolationReceipts = overrides.storageIsolationReceipts ?? []
  const receiptAuthority =
    edgeFunctionReceipt || storageIsolationReceipts.length > 0
      ? {
          startedAt: NOW,
          edgeFunctionReleaseId: edgeFunctionReceipt?.releaseId ?? null,
          storageVerificationIds: storageIsolationReceipts.map((receipt) => ({
            bucketId: receipt.bucketId,
            ruleId: receipt.ruleId,
            verificationId: receipt.verificationId
          }))
        }
      : undefined
  return {
    application: app,
    capabilities: [],
    backendProvider: PROVIDER,
    reviewedBackendProvider: overrides.backendProvider ?? PROVIDER,
    projectRef: 'enekobitnhobuiuamvqj',
    accountId: 'org-123',
    grantGeneration: '123e4567-e89b-42d3-a456-426614174000',
    planDigest: 'b'.repeat(43),
    reviewedArtifactDigest: 'c'.repeat(43),
    expectedReviewedArtifactDigest: 'c'.repeat(43),
    reviewed,
    postApplySnapshot: snapshot,
    expectedPostApplySchemaDigest: snapshot.inspectedSchemaDigest,
    remoteOperationIds: [],
    requiredEnvironmentNames: [],
    requiredCredentialRefs: [],
    expectedEdgeFunctionHealthIdentity: overrides.edgeFunctionReceipt
      ? EDGE_HEALTH_IDENTITY
      : undefined,
    expectedEdgeFunctionRequiredSecretNames: overrides.edgeFunctionReceipt
      ? EDGE_SECRET_NAMES
      : undefined,
    ...(receiptAuthority ? { receiptAuthority } : {}),
    checkedAt: NOW,
    ...overrides
  }
}

export async function verificationInput(
  withTable = false
): Promise<SupabaseStagingVerificationInput> {
  return verificationInputFor(application(withTable))
}
