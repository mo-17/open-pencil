import type { CreateSupabaseInspectedMigrationSnapshotInputV1 } from '@open-pencil/compiler/backend'

import { backendDataModel } from '#tests/helpers/compiler/backend/application-fixture'

const COMPLETE_COVERAGE = {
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

export function emptyCatalogSnapshot(
  projectRef: string,
  accountId: string,
  observedAt: string
): CreateSupabaseInspectedMigrationSnapshotInputV1 {
  return {
    provenance: {
      projectRef,
      accountId,
      querySchemaVersion: 'catalog-v1',
      databaseRole: 'postgres',
      observedAt,
      completeness: 'complete',
      truncated: false
    },
    currentModel: backendDataModel(),
    coverage: COMPLETE_COVERAGE,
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
