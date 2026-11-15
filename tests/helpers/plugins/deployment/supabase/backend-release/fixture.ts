import type { createSupabaseInspectedMigrationSnapshot } from '@open-pencil/compiler/backend'
import type {
  BackendApplicationSpecV1,
  BackendCredentialRef,
  BackendReleaseProviderAuthorityV1
} from '@open-pencil/lowcode/backend'
import { digestCanonicalManifest } from '@open-pencil/scene-graph/signed-manifest'

import {
  APP_BACKEND_PROVIDER_REQUEST_FORMAT,
  prepareAppBackendProviderBuild,
  resolveAppBackendProviderReleaseAuthority
} from '@/app/plugins/host/backend-provider'
import { createMemoryBackendHostReleaseDispatchJournal } from '@/app/plugins/host/deployment/backend/release/journal'
import { type SupabaseBackendReleaseSnapshotRequest } from '@/app/plugins/host/deployment/supabase/backend-release'

import {
  backendApplicationV1,
  requiredCapabilities,
  ownedNotesModel
} from '#tests/helpers/compiler/backend/application-fixture'

import { emptyCatalogSnapshot } from '../catalog-fixture'
import { loadBundledSupabaseProvider } from '../provider-fixture'

export const NOW = '2026-08-30T09:00:00.000Z'

export const CREDENTIAL_REF =
  'credential.123e4567-e89b-42d3-a456-426614174000' as BackendCredentialRef

export function ownerApplication(
  applicationId = 'supabase-release-review'
): BackendApplicationSpecV1 {
  return {
    ...backendApplicationV1(applicationId),
    dataModel: ownedNotesModel(true, true),
    auth: {
      version: 1,
      identities: [{ id: 'user', kind: 'user' }],
      roles: [],
      ownership: [{ id: 'note-owner', entityId: 'notes', identityFieldId: 'owner_id' }],
      tenants: [],
      rowAccess: [
        {
          id: 'owner-access',
          entityId: 'notes',
          effect: 'allow',
          operations: ['select', 'insert'],
          principal: { kind: 'owner', ownershipId: 'note-owner' }
        }
      ]
    },
    capabilities: requiredCapabilities([
      'auth.identity',
      'data.read',
      'data.write',
      'migrations.schema',
      'policy.row-level'
    ]),
    secrets: [
      {
        kind: 'environment',
        name: 'SUPABASE_URL',
        exposure: 'client-public',
        required: true
      },
      {
        kind: 'credential',
        credentialRef: CREDENTIAL_REF,
        name: 'SUPABASE_DEPLOY_AUTHORITY',
        exposure: 'host',
        required: true
      }
    ]
  }
}

export function emptyInspection(projectRef = 'project-ref-1') {
  return emptyCatalogSnapshot(projectRef, 'account-1', NOW)
}

export async function prepared(application: BackendApplicationSpecV1) {
  const { store, descriptor } = await loadBundledSupabaseProvider()
  const build = prepareAppBackendProviderBuild(
    store,
    {
      format: APP_BACKEND_PROVIDER_REQUEST_FORMAT,
      selection: descriptor,
      application
    },
    { target: 'react', mode: 'production' }
  )
  const backendProvider = resolveAppBackendProviderReleaseAuthority(store, descriptor)
  if (!backendProvider) throw new Error('Missing exact Supabase release authority')
  return { build, backendProvider }
}

export async function documentDigest(): Promise<string> {
  return digestCanonicalManifest({ document: 'supabase-host-review' })
}

export function baseOptions(
  build: Awaited<ReturnType<typeof prepared>>['build'],
  backendProvider: BackendReleaseProviderAuthorityV1,
  snapshot: Awaited<ReturnType<typeof createSupabaseInspectedMigrationSnapshot>>
) {
  return {
    build,
    backendProvider,
    compilerVersion: '0.15.0',
    environment: 'staging' as const,
    projectRef: 'project-ref-1',
    accountId: 'account-1',
    grantGeneration: 'grant-1',
    dispatchJournal: createMemoryBackendHostReleaseDispatchJournal(),
    revalidateLocalAuthority: async () => undefined,
    snapshotProvider: async (_input: SupabaseBackendReleaseSnapshotRequest) => ({
      snapshot,
      expectedInspectedSchemaDigest: snapshot.inspectedSchemaDigest
    }),
    now: () => NOW
  }
}
