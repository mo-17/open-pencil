import {
  SUPABASE_BACKEND_PROVIDER_DESCRIPTOR_V2,
  type BackendProviderBundleV2
} from '@open-pencil/compiler'
import type { BackendApplicationSpecV2 } from '@open-pencil/lowcode/backend'

import {
  backendApplicationV2,
  requiredCapabilities,
  backendDataModel
} from '#tests/helpers/compiler/backend/application-fixture'

export const SUPABASE_V2_TEST_PACKAGE_DIGEST = `sha256:${'A'.repeat(43)}`

type TaskField = BackendApplicationSpecV2['dataModel']['entities'][number]['fields'][number]
type TaskAccessOperation =
  BackendApplicationSpecV2['auth']['rowAccess'][number]['operations'][number]

function taskModel(extraFields: TaskField[] = []) {
  return backendDataModel([
    {
      id: 'tasks',
      name: 'tasks',
      management: 'managed',
      fields: [
        {
          id: 'task-id',
          name: 'id',
          type: 'uuid',
          nullable: false,
          default: { kind: 'generated', generator: 'uuid' }
        },
        { id: 'task-owner-id', name: 'owner_id', type: 'uuid', nullable: false },
        ...extraFields,
        { id: 'task-title', name: 'title', type: 'string', nullable: false }
      ],
      primaryKey: { fields: ['task-id'] }
    }
  ])
}

function taskOwnerAuth(
  id: string,
  operations: TaskAccessOperation[]
): BackendApplicationSpecV2['auth'] {
  return {
    version: 1,
    identities: [{ id: 'supabase-user', kind: 'user' }],
    roles: [],
    ownership: [{ id: 'task-owner', entityId: 'tasks', identityFieldId: 'task-owner-id' }],
    tenants: [],
    rowAccess: [
      {
        id,
        entityId: 'tasks',
        effect: 'allow',
        operations,
        principal: { kind: 'owner', ownershipId: 'task-owner' }
      }
    ]
  }
}

export function supabasePrivateRealtimeApplicationV2(): BackendApplicationSpecV2 {
  return {
    ...backendApplicationV2('test.supabase-private-realtime'),
    dataModel: taskModel(),
    auth: taskOwnerAuth('task-owner-select', ['select']),
    realtime: {
      version: 1,
      subscriptions: [
        {
          id: 'task-list-invalidation',
          entityId: 'tasks',
          events: ['delete', 'insert', 'update'],
          principal: { kind: 'owner', ownershipId: 'task-owner' },
          delivery: { kind: 'invalidate-query', queryKey: 'tasks' }
        }
      ]
    },
    capabilities: requiredCapabilities([
      'auth.identity',
      'events.data-change',
      'migrations.schema',
      'policy.row-level',
      'realtime.subscribe'
    ])
  }
}

export function supabaseAtomicTransactionApplicationV2(): BackendApplicationSpecV2 {
  return {
    ...backendApplicationV2('test.supabase-atomic-transaction'),
    dataModel: taskModel([
      { id: 'task-score', name: 'score', type: 'number', nullable: true },
      {
        id: 'task-version',
        name: 'version',
        type: 'integer',
        nullable: false,
        default: { kind: 'literal', value: 0 }
      }
    ]),
    auth: taskOwnerAuth('task-owner-select-update', ['select', 'update']),
    transactions: {
      version: 1,
      transactions: [
        {
          id: 'update-task-title',
          name: 'Update task title',
          access: 'authenticated',
          principal: { kind: 'owner', ownershipId: 'task-owner' },
          isolation: 'serializable',
          parameters: [
            { name: 'expectedVersion', type: 'integer', required: true },
            { name: 'score', type: 'number', required: true },
            { name: 'taskId', type: 'uuid', required: true },
            { name: 'title', type: 'string', required: true }
          ],
          conflictPolicy: {
            kind: 'expected-version',
            entityId: 'tasks',
            fieldId: 'task-version',
            parameter: 'expectedVersion'
          },
          steps: [
            {
              id: 'read-task',
              kind: 'data.read',
              entityId: 'tasks',
              resultName: 'currentTask',
              fields: ['task-id', 'task-version'],
              filters: [
                {
                  field: 'task-id',
                  operator: 'eq',
                  value: { kind: 'parameter', name: 'taskId' }
                }
              ],
              single: true,
              limit: 1
            },
            {
              id: 'assert-task-exists',
              kind: 'assert',
              assertion: { kind: 'result-exists', resultName: 'currentTask' }
            },
            {
              id: 'update-task',
              kind: 'data.mutate',
              entityId: 'tasks',
              operation: 'update',
              values: [
                {
                  field: 'task-score',
                  value: { kind: 'parameter', name: 'score' }
                },
                {
                  field: 'task-title',
                  value: { kind: 'parameter', name: 'title' }
                }
              ],
              increments: [{ field: 'task-version', by: 1 }],
              filters: [
                {
                  field: 'task-id',
                  operator: 'eq',
                  value: { kind: 'parameter', name: 'taskId' }
                },
                {
                  field: 'task-version',
                  operator: 'eq',
                  value: { kind: 'parameter', name: 'expectedVersion' }
                }
              ],
              resultName: 'updatedTask',
              maxAffectedRows: 1
            },
            {
              id: 'assert-one-update',
              kind: 'assert',
              assertion: {
                kind: 'result-count',
                resultName: 'updatedTask',
                operator: 'eq',
                value: 1
              }
            }
          ]
        }
      ]
    },
    capabilities: requiredCapabilities([
      'auth.identity',
      'data.read',
      'data.write',
      'migrations.schema',
      'policy.row-level',
      'transactions.atomic'
    ])
  }
}

export function supabaseBackfillApplicationV2(): BackendApplicationSpecV2 {
  return {
    ...backendApplicationV2('test.supabase-receipt-backfill'),
    dataModel: backendDataModel([
      {
        id: 'accounts',
        name: 'accounts',
        management: 'managed',
        fields: [
          {
            id: 'account-id',
            name: 'id',
            type: 'integer',
            nullable: false,
            default: { kind: 'generated', generator: 'identity' }
          },
          {
            id: 'account-status',
            name: 'status',
            type: 'string',
            nullable: false,
            default: { kind: 'literal', value: 'pending' }
          }
        ],
        primaryKey: { fields: ['account-id'] }
      }
    ]),
    dataMigrations: {
      version: 1,
      migrations: [
        {
          id: 'backfill-account-status',
          name: 'Backfill account status',
          entityId: 'accounts',
          cursor: { kind: 'monotonic-identity-primary-key', fieldId: 'account-id' },
          batchSize: 250,
          predicate: { kind: 'field-is-null', fieldId: 'account-status' },
          transforms: [{ kind: 'set-literal', fieldId: 'account-status', value: 'pending' }],
          postconditions: [
            { kind: 'field-not-null', fieldId: 'account-status' },
            { kind: 'matched-row-count', minimum: 1 }
          ],
          dryRunRequired: true,
          resumePolicy: 'from-receipt'
        }
      ]
    },
    capabilities: requiredCapabilities([
      'migrations.backfill',
      'migrations.data',
      'migrations.schema'
    ])
  }
}

export function supabaseAutomationApplicationV2(): BackendApplicationSpecV2 {
  const signature = {
    kind: 'hmac-sha256' as const,
    canonicalEnvelope: 'raw-body-v1' as const,
    signedComponents: ['method', 'path', 'timestamp', 'idempotency-key', 'raw-body-sha256'] as [
      'method',
      'path',
      'timestamp',
      'idempotency-key',
      'raw-body-sha256'
    ],
    signatureEncoding: 'lowercase-hex' as const,
    timestampFormat: 'unix-seconds' as const,
    signatureHeaderName: 'X-OpenPencil-Signature' as const,
    timestampHeaderName: 'X-OpenPencil-Timestamp' as const,
    idempotencyHeaderName: 'Idempotency-Key' as const
  }
  return {
    ...backendApplicationV2('test.supabase-automations'),
    dataModel: backendDataModel([
      {
        id: 'events',
        name: 'events',
        management: 'managed',
        fields: [
          {
            id: 'event-id',
            name: 'id',
            type: 'uuid',
            nullable: false,
            default: { kind: 'generated', generator: 'uuid' }
          },
          { id: 'event-kind', name: 'kind', type: 'string', nullable: false }
        ],
        primaryKey: { fields: ['event-id'] }
      }
    ]),
    automations: {
      version: 1,
      queues: [
        {
          id: 'events',
          name: 'Events',
          visibility: 'private',
          delivery: 'at-least-once',
          maxPayloadBytes: 65_536,
          visibilityTimeoutSeconds: 60,
          retentionSeconds: 86_400
        },
        {
          id: 'dead-letter',
          name: 'Dead letter',
          visibility: 'private',
          delivery: 'at-least-once',
          maxPayloadBytes: 65_536,
          visibilityTimeoutSeconds: 60,
          retentionSeconds: 604_800
        }
      ],
      webhookDestinations: [
        {
          id: 'audit-endpoint',
          name: 'Audit endpoint',
          endpointCredentialRef: 'credential.00000000-0000-4000-8000-000000000002',
          method: 'POST',
          contentType: 'application/json',
          maxPayloadBytes: 65_536,
          signingCredentialRef: 'credential.00000000-0000-4000-8000-000000000003',
          signature
        }
      ],
      automations: [
        {
          id: 'scheduled-publish',
          name: 'Scheduled publish',
          subject: 'system',
          trigger: { kind: 'schedule', cron: '0 * * * *', timezone: 'UTC' },
          action: { kind: 'queue.publish', queueId: 'events', payloadExpression: 'input' },
          retry: {
            maxAttempts: 3,
            initialDelayMs: 1_000,
            maxDelayMs: 10_000,
            backoff: 'exponential',
            jitter: 'full',
            deadLetterQueueId: 'dead-letter'
          },
          idempotency: { kind: 'event-id', retentionHours: 24 },
          causation: { kind: 'required', idField: 'causationId', maxHop: 8 }
        },
        {
          id: 'event-delivery',
          name: 'Event delivery',
          subject: 'system',
          trigger: { kind: 'queue', queueId: 'events' },
          action: {
            kind: 'webhook.deliver',
            destinationId: 'audit-endpoint',
            payloadExpression: 'input'
          },
          retry: {
            maxAttempts: 5,
            initialDelayMs: 1_000,
            maxDelayMs: 60_000,
            backoff: 'exponential',
            jitter: 'full',
            deadLetterQueueId: 'dead-letter'
          },
          idempotency: { kind: 'event-id', retentionHours: 72 },
          causation: { kind: 'required', idField: 'causationId', maxHop: 8 }
        },
        {
          id: 'webhook-ingress',
          name: 'Webhook ingress',
          subject: 'system',
          trigger: {
            kind: 'webhook',
            method: 'POST',
            path: '/hooks/events',
            signature: {
              ...signature,
              credentialRef: 'credential.00000000-0000-4000-8000-000000000001',
              maxAgeSeconds: 300
            }
          },
          action: { kind: 'queue.publish', queueId: 'events', payloadExpression: 'input' },
          retry: {
            maxAttempts: 3,
            initialDelayMs: 1_000,
            maxDelayMs: 10_000,
            backoff: 'fixed',
            jitter: 'none',
            deadLetterQueueId: 'dead-letter'
          },
          idempotency: {
            kind: 'request-header',
            headerName: 'Idempotency-Key',
            retentionHours: 24
          },
          causation: { kind: 'required', idField: 'causationId', maxHop: 8 }
        }
      ],
      telemetry: { logs: false, metrics: false, traces: false, auditEvents: false },
      driftDetection: { enabled: false }
    },
    capabilities: requiredCapabilities([
      'jobs.schedule',
      'migrations.schema',
      'queues.consume',
      'queues.publish',
      'server.functions',
      'webhooks.deliver',
      'webhooks.receive',
      'workflows.durable-execution',
      'workflows.idempotency',
      'workflows.retry'
    ]),
    secrets: [
      {
        kind: 'credential',
        credentialRef: 'credential.00000000-0000-4000-8000-000000000001',
        name: 'WEBHOOK_INGRESS_HMAC',
        exposure: 'server',
        required: true
      },
      {
        kind: 'credential',
        credentialRef: 'credential.00000000-0000-4000-8000-000000000002',
        name: 'WEBHOOK_EGRESS_ENDPOINT',
        exposure: 'server',
        required: true
      },
      {
        kind: 'credential',
        credentialRef: 'credential.00000000-0000-4000-8000-000000000003',
        name: 'WEBHOOK_EGRESS_HMAC',
        exposure: 'server',
        required: true
      }
    ]
  }
}

export function supabaseObservabilityApplicationV2(): BackendApplicationSpecV2 {
  const application = supabaseAutomationApplicationV2()
  return {
    ...application,
    applicationId: 'test.supabase-observability',
    automations: {
      ...application.automations,
      automations: [
        ...application.automations.automations,
        {
          id: 'schema-drift-check',
          name: 'Schema drift check',
          subject: 'system',
          trigger: { kind: 'schedule', cron: '15 3 * * *', timezone: 'UTC' },
          action: { kind: 'drift.detect', scope: 'declared-schema', mode: 'read-only' },
          retry: {
            maxAttempts: 3,
            initialDelayMs: 1_000,
            maxDelayMs: 10_000,
            backoff: 'exponential',
            jitter: 'full'
          },
          idempotency: { kind: 'event-id', retentionHours: 24 },
          causation: { kind: 'required', idField: 'causationId', maxHop: 4 }
        }
      ],
      telemetry: { logs: true, metrics: true, traces: true, auditEvents: true },
      driftDetection: { enabled: true, scheduleAutomationId: 'schema-drift-check' }
    },
    capabilities: [
      ...application.capabilities,
      ...requiredCapabilities([
        'audit.events',
        'drift.detect',
        'observability.logs',
        'observability.metrics',
        'observability.traces'
      ] as const)
    ].sort((left, right) => left.capability.localeCompare(right.capability)),
    secrets: application.secrets
  }
}

export function supabasePrivateRealtimeSelectionV2(bundle: BackendProviderBundleV2) {
  return {
    descriptor: bundle.descriptor,
    packageDigest: SUPABASE_V2_TEST_PACKAGE_DIGEST,
    enabled: true
  } as const
}

export function supabasePrivateRealtimeDescriptorSelectionV2() {
  return {
    descriptor: SUPABASE_BACKEND_PROVIDER_DESCRIPTOR_V2,
    packageDigest: SUPABASE_V2_TEST_PACKAGE_DIGEST,
    enabled: true
  } as const
}
