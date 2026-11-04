import { uniq } from 'es-toolkit'
import * as v from 'valibot'

const emailSchema = v.pipe(v.string(), v.trim(), v.toLowerCase(), v.email(), v.maxLength(254))
const passwordSchema = v.pipe(v.string(), v.minLength(12), v.maxLength(128))
const tokenSchema = v.pipe(v.string(), v.minLength(16), v.maxLength(4096))

export const registrationSchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  email: emailSchema,
  password: passwordSchema
})
export const loginSchema = v.strictObject({
  email: emailSchema,
  password: v.pipe(v.string(), v.maxLength(128))
})
export const emailRequestSchema = v.strictObject({ email: emailSchema })
export const verificationSchema = v.strictObject({ token: tokenSchema })
export const resetPasswordSchema = v.strictObject({
  token: tokenSchema,
  newPassword: passwordSchema
})
export const accountMarketplaceConfigSchema = v.strictObject({
  databasePath: v.string(),
  artifactsPath: v.string(),
  marketplaceId: v.string(),
  publicBaseUrl: v.pipe(v.string(), v.url()),
  rootPublicKeyPath: v.string(),
  rootKeyId: v.string()
})

export const accountConfigSchema = v.strictObject({
  publicURL: v.pipe(v.string(), v.url()),
  databasePath: v.pipe(v.string(), v.minLength(1)),
  secretEnvironment: v.pipe(v.string(), v.regex(/^[A-Z][A-Z0-9_]+$/)),
  port: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1024), v.maxValue(65535)), 43123),
  marketplace: v.optional(accountMarketplaceConfigSchema)
})

export const pluginAdminQuerySchema = v.strictObject({
  search: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(100)), ''),
  status: v.optional(v.picklist(['all', 'listed', 'suspended', 'withdrawn']), 'all'),
  page: v.optional(v.pipe(v.string(), v.regex(/^[1-9]\d{0,3}$/), v.transform(Number)), '1')
})
export const pluginAdminMutationSchema = v.strictObject({
  pluginId: v.pipe(v.string(), v.maxLength(128)),
  version: v.pipe(v.string(), v.maxLength(100)),
  channel: v.picklist(['stable', 'beta']),
  action: v.picklist(['suspend', 'restore']),
  reason: v.pipe(v.string(), v.trim(), v.minLength(3), v.maxLength(1000)),
  confirmation: v.pipe(v.string(), v.maxLength(260)),
  expectedHead: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/))
})
export const pluginAdminEntrySchema = v.strictObject({
  pluginId: v.string(),
  version: v.string(),
  channel: v.picklist(['stable', 'beta']),
  name: v.string(),
  summary: v.string(),
  description: v.string(),
  publisherId: v.string(),
  categories: v.array(v.string()),
  displayRevision: v.number(),
  sourceName: v.string(),
  sourceSummary: v.string(),
  sourceCategories: v.array(v.string()),
  status: v.picklist(['listed', 'suspended', 'withdrawn']),
  publishedAt: v.string(),
  manifestDigest: v.string(),
  reason: v.nullable(v.string())
})
export const pluginAdminDirectorySchema = v.strictObject({
  plugins: v.array(pluginAdminEntrySchema),
  total: v.number(),
  page: v.number(),
  pageSize: v.literal(20),
  head: v.string(),
  reauthenticatedUntil: v.number(),
  logs: v.array(
    v.strictObject({
      sequence: v.number(),
      plugin: v.string(),
      action: v.picklist(['release.suspended', 'release.restored', 'display.updated']),
      actor: v.string(),
      reason: v.string(),
      time: v.string()
    })
  )
})

const displayIdentitySchema = v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9._-]{0,127}$/))
const displayFieldsSchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80), v.regex(/^[^\p{Cc}]+$/u)),
  summary: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  categories: v.pipe(
    v.array(v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9._-]{0,63}$/))),
    v.minLength(1),
    v.maxLength(16),
    v.check((values) => uniq(values).length === values.length)
  )
})
export const catalogDisplayEntrySchema = v.strictObject({
  ...displayFieldsSchema.entries,
  pluginId: displayIdentitySchema,
  publisherId: displayIdentitySchema,
  revision: v.pipe(v.number(), v.integer(), v.minValue(1)),
  updatedAt: v.number()
})
export const catalogDisplaySchema = v.strictObject({
  schemaVersion: v.literal(1),
  entries: v.pipe(v.array(catalogDisplayEntrySchema), v.maxLength(8192))
})
export const pluginDisplayMutationSchema = v.strictObject({
  ...displayFieldsSchema.entries,
  pluginId: displayIdentitySchema,
  version: v.pipe(v.string(), v.maxLength(100)),
  channel: v.picklist(['stable', 'beta']),
  confirmation: v.pipe(v.string(), v.maxLength(260)),
  reason: v.pipe(v.string(), v.trim(), v.minLength(3), v.maxLength(1000)),
  expectedHead: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)),
  expectedDisplayRevision: v.pipe(v.number(), v.integer(), v.minValue(0))
})

export const smtpSettingsSchema = v.strictObject({
  host: v.pipe(
    v.string(),
    v.trim(),
    v.toLowerCase(),
    v.maxLength(253),
    v.regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
  ),
  port: v.union([v.literal(465), v.literal(587)]),
  user: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(254)),
  from: emailSchema,
  enabled: v.boolean()
})
export const smtpSecretSettingsSchema = v.strictObject({
  ...smtpSettingsSchema.entries,
  password: v.pipe(v.string(), v.minLength(1), v.maxLength(2048))
})
export const smtpAdminRequestSchema = v.strictObject({
  ...smtpSettingsSchema.entries,
  password: v.optional(v.pipe(v.string(), v.maxLength(2048)), ''),
  currentPassword: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  revision: v.pipe(v.number(), v.integer(), v.minValue(0))
})
export const smtpAdminSnapshotSchema = v.object({
  revision: v.number(),
  settings: v.nullable(
    v.object({ ...smtpSettingsSchema.entries, passwordConfigured: v.boolean() })
  ),
  queue: v.object({ pending: v.number(), failed: v.number() }),
  administrator: v.object({ email: emailSchema })
})
export const accountMessageSchema = v.object({ message: v.string() })

const directoryPageSchema = v.object({
  search: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(100)), ''),
  page: v.optional(
    v.pipe(v.string(), v.regex(/^[1-9]\d{0,4}$/), v.transform(Number), v.maxValue(10000)),
    '1'
  ),
  pageSize: v.optional(
    v.pipe(v.string(), v.regex(/^[1-9]\d?$/), v.transform(Number), v.maxValue(50)),
    '20'
  )
})
export const userDirectoryQuerySchema = v.strictObject({
  ...directoryPageSchema.entries,
  verified: v.optional(v.picklist(['all', 'verified', 'unverified']), 'all'),
  role: v.optional(v.picklist(['all', 'administrator', 'user']), 'all'),
  status: v.optional(v.picklist(['current', 'active', 'disabled', 'deleted', 'all']), 'current')
})
export const verificationDirectoryQuerySchema = v.strictObject({
  ...directoryPageSchema.entries,
  purpose: v.optional(v.picklist(['all', 'verify', 'reset']), 'all'),
  delivery: v.optional(
    v.picklist(['all', 'queued', 'accepted', 'failed', 'expired', 'cancelled']),
    'all'
  ),
  usage: v.optional(v.picklist(['all', 'active', 'used', 'invalidated', 'expired']), 'all')
})
export const userDirectorySchema = v.object({
  users: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      email: v.string(),
      emailVerified: v.boolean(),
      role: v.picklist(['administrator', 'user']),
      createdAt: v.nullable(v.number()),
      activeSessions: v.number(),
      status: v.picklist(['active', 'disabled', 'deleted']),
      version: v.number(),
      statusChangedAt: v.nullable(v.number())
    })
  ),
  total: v.number(),
  page: v.number(),
  pageSize: v.number(),
  reauthenticatedUntil: v.number()
})
export const userActionSchema = v.picklist(['disable', 'enable', 'delete', 'restore'])
const auditTimeBoundSchema = v.optional(
  v.pipe(
    v.string(),
    v.regex(/^(?:|-?(?:0|[1-9]\d{0,15}))$/),
    v.transform((value) => (value === '' ? null : Number(value))),
    v.check((value) => value === null || Math.abs(value) <= 8_640_000_000_000_000)
  ),
  ''
)
export const userAuditQuerySchema = v.pipe(
  v.strictObject({
    ...directoryPageSchema.entries,
    actor: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(100)), ''),
    action: v.optional(v.union([v.literal('all'), userActionSchema]), 'all'),
    from: auditTimeBoundSchema,
    to: auditTimeBoundSchema
  }),
  v.check((query) => query.from === null || query.to === null || query.from <= query.to)
)
export const userAuditDirectorySchema = v.object({
  logs: v.array(
    v.object({
      id: v.string(),
      userId: v.string(),
      userName: v.nullable(v.string()),
      userEmail: v.nullable(v.string()),
      actorId: v.string(),
      actorName: v.nullable(v.string()),
      actorEmail: v.nullable(v.string()),
      action: userActionSchema,
      version: v.number(),
      at: v.number()
    })
  ),
  total: v.number(),
  page: v.number(),
  pageSize: v.number()
})
export const userMutationSchema = v.strictObject({
  confirmationEmail: emailSchema,
  version: v.pipe(v.number(), v.integer(), v.minValue(0))
})
export const administratorReauthenticationSchema = v.strictObject({
  currentPassword: v.pipe(v.string(), v.minLength(1), v.maxLength(128))
})
export const administratorReauthenticationResultSchema = v.object({ expiresAt: v.number() })
export const verificationDirectorySchema = v.object({
  records: v.array(
    v.object({
      id: v.string(),
      email: v.string(),
      purpose: v.picklist(['verify', 'reset']),
      createdAt: v.nullable(v.number()),
      queuedAt: v.nullable(v.number()),
      expiresAt: v.number(),
      deliveryState: v.picklist(['queued', 'accepted', 'failed', 'expired', 'cancelled']),
      usageState: v.picklist(['active', 'used', 'invalidated', 'expired']),
      attempts: v.number(),
      lastAttemptAt: v.nullable(v.number()),
      acceptedAt: v.nullable(v.number()),
      redeemedAt: v.nullable(v.number()),
      usedAt: v.nullable(v.number()),
      lastErrorCode: v.nullable(v.literal('smtp_failed'))
    })
  ),
  total: v.number(),
  page: v.number(),
  pageSize: v.number(),
  retentionDays: v.literal(30)
})
