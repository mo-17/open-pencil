import * as v from 'valibot'

export const jobIdSchema = v.pipe(v.string(), v.regex(/^publish-[a-f0-9]{24}$/u))
export const jobSchema = v.strictObject({
  id: jobIdSchema,
  createdAt: v.string(),
  digest: v.string(),
  pluginId: v.string(),
  version: v.string(),
  title: v.string(),
  destination: v.string(),
  baselineCount: v.number(),
  outcome: v.picklist(['ready', 'running', 'interrupted', 'published'])
})
export const workerStateSchema = v.object({
  phase: v.picklist(['staging', 'prepared', 'sign-started', 'signed', 'imported', 'verified'])
})
export const publicationReportSchema = v.object({
  ok: v.literal(true),
  sequence: v.number(),
  packageCount: v.number(),
  rootSignatureVerified: v.literal(true),
  catalogSignatureVerified: v.literal(true),
  snapshotDigest: v.optional(v.string()),
  verifiedAt: v.optional(v.string())
})
export const jobResponseSchema = v.strictObject({
  ...jobSchema.entries,
  phase: v.string(),
  receipt: v.nullable(publicationReportSchema)
})
export const stateResponseSchema = v.strictObject({
  name: v.string(),
  destination: v.string(),
  publisherId: v.string(),
  jobs: v.array(jobSchema)
})
export const errorResponseSchema = v.strictObject({ error: v.string() })
export const listingInputSchema = v.strictObject({
  displayName: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  summary: v.pipe(v.string(), v.minLength(1), v.maxLength(512)),
  description: v.pipe(v.string(), v.minLength(1), v.maxLength(8000)),
  categories: v.pipe(
    v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(64))),
    v.minLength(1),
    v.maxLength(8)
  ),
  homepageUrl: v.nullable(v.pipe(v.string(), v.url())),
  iconUrl: v.nullable(v.pipe(v.string(), v.url()))
})
