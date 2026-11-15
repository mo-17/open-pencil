import type {
  AnalyticsConfig,
  LowcodeHeadMetadata,
  SeoMetadata,
  SupabaseConfig
} from '@open-pencil/scene-graph'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'

export function isSupabaseConfig(value: unknown): value is SupabaseConfig {
  if (value === null || typeof value !== 'object') return false
  const v = value as JSONObject
  return (
    typeof v.url === 'string' && v.url !== '' && typeof v.anonKey === 'string' && v.anonKey !== ''
  )
}

export function isSeoMetadata(value: unknown): value is SeoMetadata {
  if (!isPlainRecord(value)) return false
  return (
    optionalString(value.title) &&
    optionalString(value.description) &&
    optionalString(value.image) &&
    optionalString(value.canonicalUrl)
  )
}

export function isAnalyticsConfig(value: unknown): value is AnalyticsConfig {
  if (!isPlainRecord(value)) return false
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') return false
  if (value.pageViews !== undefined && typeof value.pageViews !== 'boolean') return false
  if (value.respectDoNotTrack !== undefined && typeof value.respectDoNotTrack !== 'boolean')
    return false
  if (value.consentRequired !== undefined && typeof value.consentRequired !== 'boolean')
    return false
  if (value.consentRegionPreset !== undefined && value.consentRegionPreset !== 'eea') return false
  if (
    value.consentAnalyticsDefault !== undefined &&
    typeof value.consentAnalyticsDefault !== 'boolean'
  )
    return false
  if (value.consentCopy !== undefined && !isAnalyticsConsentCopy(value.consentCopy)) return false
  if (!['ga4', 'plausible', 'posthog'].includes(String(value.provider))) return false
  return (
    typeof value.id === 'string' &&
    value.id !== '' &&
    (value.endpoint === undefined || typeof value.endpoint === 'string')
  )
}

function isAnalyticsConsentCopy(value: unknown): value is AnalyticsConfig['consentCopy'] {
  if (!isPlainRecord(value)) return false
  return (
    optionalString(value.bannerText) &&
    optionalString(value.analyticsDescription) &&
    optionalString(value.privacyPolicyUrl) &&
    optionalString(value.privacyPolicyLabel)
  )
}

export function isHeadMetadata(value: unknown): value is LowcodeHeadMetadata {
  if (!isPlainRecord(value)) return false
  if (value.meta !== undefined && !isHeadMetaEntries(value.meta)) return false
  if (value.link !== undefined && !isHeadLinkEntries(value.link)) return false
  if (value.styles !== undefined && !isStringArray(value.styles)) return false
  return true
}

function isHeadMetaEntries(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        isPlainRecord(entry) &&
        ['name', 'property', 'httpEquiv'].includes(String(entry.kind)) &&
        typeof entry.key === 'string' &&
        entry.key.trim() !== '' &&
        typeof entry.content === 'string' &&
        entry.content.trim() !== ''
    )
  )
}

function isHeadLinkEntries(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        isPlainRecord(entry) &&
        typeof entry.rel === 'string' &&
        entry.rel.trim() !== '' &&
        typeof entry.href === 'string' &&
        entry.href.trim() !== '' &&
        optionalString(entry.as) &&
        optionalString(entry.type) &&
        optionalString(entry.media) &&
        (entry.crossorigin === undefined ||
          entry.crossorigin === 'anonymous' ||
          entry.crossorigin === 'use-credentials')
    )
  )
}

function isStringArray(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

/** Light guard: a non-null, non-array object. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}
