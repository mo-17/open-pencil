import type {
  BackendApplicationSpecV1,
  BackendApplicationSpecV2
} from '@open-pencil/lowcode/backend'

export function emptyBackendAuth(): BackendApplicationSpecV1['auth'] {
  return { version: 1, identities: [], roles: [], ownership: [], tenants: [], rowAccess: [] }
}

export function backendDataModel(
  entities: BackendApplicationSpecV1['dataModel']['entities'] = []
): BackendApplicationSpecV1['dataModel'] {
  return { version: 1, entities, enums: [], relations: [] }
}

export function backendApplicationV1(applicationId: string): BackendApplicationSpecV1 {
  return {
    format: 'openpencil.backend-application',
    version: 1,
    applicationId,
    dataModel: backendDataModel(),
    auth: emptyBackendAuth(),
    workflows: { version: 1, workflows: [] },
    capabilities: [],
    secrets: []
  }
}

export function backendApplicationV2(applicationId: string): BackendApplicationSpecV2 {
  return {
    ...backendApplicationV1(applicationId),
    version: 2,
    realtime: { version: 1, subscriptions: [] },
    transactions: { version: 1, transactions: [] },
    dataMigrations: { version: 1, migrations: [] },
    automations: {
      version: 1,
      queues: [],
      webhookDestinations: [],
      automations: [],
      telemetry: { logs: false, metrics: false, traces: false, auditEvents: false },
      driftDetection: { enabled: false }
    }
  }
}

export function requiredCapabilities<Capability extends string>(
  capabilities: readonly Capability[]
) {
  return capabilities.map((capability) => ({ capability, required: true }))
}

export function ownedNotesModel(nullableTitle: boolean, ownerIndex = false) {
  return backendDataModel([
    {
      id: 'notes',
      name: 'notes',
      management: 'managed',
      fields: [
        { id: 'id', name: 'id', type: 'uuid', nullable: false },
        { id: 'owner_id', name: 'owner_id', type: 'uuid', nullable: false },
        { id: 'title', name: 'title', type: 'string', nullable: nullableTitle }
      ],
      primaryKey: { fields: ['id'] },
      ...(ownerIndex ? { indexes: [{ id: 'notes_owner_idx', fields: ['owner_id'] }] } : {})
    }
  ])
}
