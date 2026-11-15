import {
  SUPABASE_BACKEND_PROVIDER_DESCRIPTOR,
  createBackendProviderPlan,
  createBuiltinBackendProviderRegistry,
  emitBackendProviderPlan,
  type BackendProviderSelection
} from '@open-pencil/compiler/backend'
import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'

export const PACKAGE_DIGEST = `app-bundle-sha256:${'A'.repeat(43)}`

export function selection(enabled = true): BackendProviderSelection {
  return {
    descriptor: SUPABASE_BACKEND_PROVIDER_DESCRIPTOR,
    packageDigest: PACKAGE_DIGEST,
    enabled
  }
}

export function supabaseApplication(): BackendApplicationSpecV1 {
  return {
    format: 'openpencil.backend-application',
    version: 1,
    applicationId: 'notes-app',
    dataModel: {
      version: 1,
      entities: [
        {
          id: 'notes',
          name: 'notes',
          management: 'managed',
          fields: [
            { id: 'id', name: 'id', type: 'uuid', nullable: false },
            { id: 'owner_id', name: 'owner_id', type: 'uuid', nullable: false },
            { id: 'title', name: 'title', type: 'string', nullable: true }
          ],
          primaryKey: { fields: ['id'] },
          indexes: [{ id: 'notes_owner_idx', fields: ['owner_id'] }]
        }
      ],
      enums: [],
      relations: []
    },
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
          operations: ['select', 'insert', 'update', 'delete'],
          principal: { kind: 'owner', ownershipId: 'note-owner' }
        }
      ]
    },
    workflows: {
      version: 1,
      workflows: [
        {
          id: 'mutate-notes',
          name: 'Mutate notes',
          trigger: { kind: 'http', method: 'POST', access: 'authenticated' },
          parameters: ['id', 'title'],
          steps: [
            {
              id: 'read',
              kind: 'data.read',
              entityId: 'notes',
              fields: ['id', 'title', 'owner_id'],
              resultName: 'rows'
            },
            {
              id: 'insert',
              kind: 'data.mutate',
              entityId: 'notes',
              operation: 'insert',
              resultName: 'created',
              values: [
                { field: 'id', value: { kind: 'expression', expression: 'id' } },
                {
                  field: 'owner_id',
                  value: { kind: 'expression', expression: '$currentUser.id' }
                },
                { field: 'title', value: { kind: 'expression', expression: 'title' } }
              ]
            },
            {
              id: 'update',
              kind: 'data.mutate',
              entityId: 'notes',
              operation: 'update',
              values: [{ field: 'title', value: { kind: 'expression', expression: 'title' } }],
              filters: [
                {
                  field: 'id',
                  operator: 'eq',
                  value: { kind: 'expression', expression: 'id' }
                }
              ]
            },
            {
              id: 'delete',
              kind: 'data.mutate',
              entityId: 'notes',
              operation: 'delete',
              filters: [
                {
                  field: 'id',
                  operator: 'eq',
                  value: { kind: 'expression', expression: 'id' }
                }
              ]
            },
            {
              id: 'upsert',
              kind: 'data.mutate',
              entityId: 'notes',
              operation: 'upsert',
              values: [
                { field: 'id', value: { kind: 'expression', expression: 'id' } },
                {
                  field: 'owner_id',
                  value: { kind: 'expression', expression: '$currentUser.id' }
                },
                { field: 'title', value: { kind: 'expression', expression: 'title' } }
              ]
            },
            { id: 'respond', kind: 'respond', status: 204 }
          ]
        }
      ]
    },
    capabilities: [
      { capability: 'auth.identity', required: true },
      { capability: 'data.read', required: true },
      { capability: 'data.write', required: true },
      { capability: 'migrations.schema', required: true },
      { capability: 'policy.row-level', required: true },
      { capability: 'server.functions', required: true },
      { capability: 'server.http', required: true },
      { capability: 'storage.objects', required: true }
    ],
    secrets: [
      {
        kind: 'environment',
        name: 'BACKEND_PUBLIC_URL',
        exposure: 'client-public',
        required: true
      },
      {
        kind: 'environment',
        name: 'BACKEND_PUBLIC_KEY',
        exposure: 'client-public',
        required: true
      }
    ]
  }
}

export function emitApplication(application = supabaseApplication()) {
  const registry = createBuiltinBackendProviderRegistry()
  const plan = createBackendProviderPlan(registry, {
    selection: selection(),
    application,
    target: 'react',
    mode: 'production'
  })
  if (!plan.ok) throw new Error(plan.diagnostics.map((entry) => entry.code).join(', '))
  const emitted = emitBackendProviderPlan(registry, {
    plan: plan.plan,
    selection: selection()
  })
  if (!emitted.ok) throw new Error(emitted.diagnostics.map((entry) => entry.code).join(', '))
  return { plan, emission: emitted.emission }
}

export function fileText(files: ReadonlyMap<string, string | Uint8Array>, path: string): string {
  const value = files.get(path)
  if (typeof value !== 'string') throw new Error(`Expected text artifact ${path}`)
  return value
}
