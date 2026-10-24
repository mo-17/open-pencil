import * as v from 'valibot'

import { WEB_FONT_PROVIDER_IDS, type FontFamilyLicenseDisplay } from '@open-pencil/core/text'

const licenseScopeSchema = v.picklist(['catalog_source', 'loaded_faces'])
const licenseIdsSchema = v.array(v.string())
const cachedLicenseDisplaySchema = v.union([
  v.object({
    status: v.literal('free'),
    scope: licenseScopeSchema,
    evidence: v.literal('reviewed_bundled_manifest'),
    licenseIds: licenseIdsSchema,
    hasConditions: v.boolean()
  }),
  v.object({
    status: v.literal('free'),
    scope: v.literal('catalog_source'),
    evidence: v.literal('provider_policy'),
    provider: v.picklist(WEB_FONT_PROVIDER_IDS),
    policyUrl: v.string(),
    policyCheckedAt: v.string(),
    licenseIds: licenseIdsSchema,
    hasConditions: v.literal(true)
  }),
  v.object({
    status: v.literal('declared_open'),
    scope: v.literal('loaded_faces'),
    evidence: v.literal('embedded_name_table'),
    licenseIds: licenseIdsSchema,
    hasConditions: v.literal(true)
  }),
  v.object({
    status: v.literal('requires_license'),
    scope: licenseScopeSchema,
    evidence: v.literal('explicit_restriction'),
    restriction: v.picklist(['commercial', 'general', 'embedding'])
  }),
  v.object({
    status: v.literal('unknown'),
    scope: licenseScopeSchema,
    evidence: v.literal('insufficient')
  })
]) satisfies v.GenericSchema<unknown, FontFamilyLicenseDisplay>

const cachedFontEntrySchema = v.object({
  family: v.string(),
  style: v.string(),
  file: v.string(),
  byteLength: v.number(),
  sha256: v.string(),
  updatedAt: v.number(),
  source: v.optional(v.picklist(['remote', 'imported'])),
  format: v.optional(v.picklist(['truetype', 'opentype', 'woff'])),
  characters: v.optional(v.string()),
  fullFace: v.optional(v.boolean()),
  licenseDisplay: v.optional(cachedLicenseDisplaySchema)
})

export const cachedFontManifestSchema = v.object({
  version: v.literal(1),
  entries: v.record(v.string(), cachedFontEntrySchema)
})

export type FontCacheEntry = v.InferOutput<typeof cachedFontEntrySchema>
type ParsedFontManifest = v.InferOutput<typeof cachedFontManifestSchema>
export type FontCacheManifest = Omit<ParsedFontManifest, 'entries'> & {
  entries: Partial<ParsedFontManifest['entries']>
}

export { cachedFontManifestSchema as CachedFontManifest }
