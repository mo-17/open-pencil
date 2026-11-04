export const BACKEND_LIMITS = Object.freeze({
  maxCanonicalBytes: 1_048_576,
  maxDepth: 24,
  maxNodes: 20_000,
  maxIdentifierLength: 64,
  maxTextLength: 1_024,
  maxReasonLength: 512,
  maxEntities: 256,
  maxFieldsPerEntity: 256,
  maxEnums: 128,
  maxEnumValues: 256,
  maxRelations: 512,
  maxConstraintsPerEntity: 256,
  maxPolicies: 1_024,
  maxWorkflows: 256,
  maxWorkflowSteps: 2_048,
  maxStorageBuckets: 128,
  maxStoragePathRules: 512,
  maxStoragePrefixSegments: 16,
  maxStorageMimeTypes: 64,
  maxStorageObjectBytes: 5_368_709_120,
  maxHttpApiResources: 64,
  maxHttpApiPathLength: 128,
  maxHttpApiPageSize: 100,
  maxCapabilities: 64,
  maxSecretRefs: 128,
  maxMigrationOperations: 2_048
})

/** PostgreSQL integer columns and their HTTP request validators share this range. */
export const BACKEND_INTEGER_RANGE = Object.freeze({ min: -2_147_483_648, max: 2_147_483_647 })
