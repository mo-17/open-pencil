import {
  isSafeAnalyticsPolicyURL,
  validateAnalyticsConfig,
  validateLowcodeCustomCSS,
  validateLowcodeHeadMeta,
  validateSupabaseConfig
} from '@open-pencil/lowcode'
import type {
  AnalyticsConfig,
  LowcodeHeadMetadata,
  SceneNode,
  SeoMetadata,
  SupabaseConfig
} from '@open-pencil/scene-graph'
import { errorMessage } from '@open-pencil/std/errors'

import { isPlainObject, fail, type FieldResult } from './validation'

/** Shape-check + service_role-reject the SupabaseConfig coming off either
 *  the mega-patch (`update_lowcode_node`) or the dedicated setter
 *  (`set_supabase_config`). Returns the typed config so both call sites
 *  can hand it to `graph.updateNode` directly. */
export function parseSupabaseConfig(
  raw: unknown,
  what: string
): { ok: true; config: SupabaseConfig } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return fail(`${what} must be an object or null`)
  if (typeof raw.url !== 'string' || typeof raw.anonKey !== 'string') {
    return fail(`${what} requires string url + anonKey`)
  }
  const config: SupabaseConfig = { url: raw.url, anonKey: raw.anonKey }
  if (typeof raw.schema === 'string') config.schema = raw.schema
  const r = validateSupabaseConfig(config)
  if (!r.ok) return fail(`${what} — ${r.reason}`)
  return { ok: true, config }
}

export function applySupabaseConfigField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('lowcodeSupabaseConfig' in raw)) return { ok: true }
  if (raw.lowcodeSupabaseConfig === null) {
    patch.lowcodeSupabaseConfig = undefined
    return { ok: true }
  }
  const r = parseSupabaseConfig(raw.lowcodeSupabaseConfig, 'lowcodeSupabaseConfig')
  if (!r.ok) return r
  patch.lowcodeSupabaseConfig = r.config
  return { ok: true }
}

const KNOWN_SEO_METADATA_KEYS = new Set(['title', 'description', 'image', 'canonicalUrl'])

function parseSeoMetadata(
  raw: unknown,
  what: string
): { ok: true; metadata: SeoMetadata } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return fail(`${what} must be an object or null`)
  const metadata: SeoMetadata = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!KNOWN_SEO_METADATA_KEYS.has(key)) {
      return fail(
        `${what}.${key} is not supported — allowed: ${[...KNOWN_SEO_METADATA_KEYS].join(' / ')}`
      )
    }
    if (typeof value !== 'string') return fail(`${what}.${key} must be a string`)
    const trimmed = value.trim()
    if (trimmed !== '') metadata[key as keyof SeoMetadata] = trimmed
  }
  return { ok: true, metadata }
}

export function applySeoMetadataField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('lowcodeSeoMetadata' in raw)) return { ok: true }
  if (raw.lowcodeSeoMetadata === null) {
    patch.lowcodeSeoMetadata = undefined
    return { ok: true }
  }
  const r = parseSeoMetadata(raw.lowcodeSeoMetadata, 'lowcodeSeoMetadata')
  if (!r.ok) return r
  patch.lowcodeSeoMetadata = Object.keys(r.metadata).length > 0 ? r.metadata : undefined
  return { ok: true }
}

const ANALYTICS_PROVIDERS = new Set(['ga4', 'plausible', 'posthog'])

const KNOWN_ANALYTICS_CONFIG_KEYS = new Set([
  'enabled',
  'provider',
  'id',
  'endpoint',
  'pageViews',
  'respectDoNotTrack',
  'consentRequired',
  'consentRegionPreset',
  'consentAnalyticsDefault',
  'consentCopy'
])

const ANALYTICS_CONSENT_REGION_PRESETS = new Set(['eea'])

const ANALYTICS_BOOLEAN_CONFIG_KEYS = [
  'enabled',
  'pageViews',
  'respectDoNotTrack',
  'consentRequired',
  'consentAnalyticsDefault'
] as const

const KNOWN_ANALYTICS_CONSENT_COPY_KEYS = new Set([
  'bannerText',
  'analyticsDescription',
  'privacyPolicyUrl',
  'privacyPolicyLabel'
])

function parseAnalyticsConfig(
  raw: unknown,
  what: string
): { ok: true; config: AnalyticsConfig } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return fail(`${what} must be an object or null`)
  for (const key of Object.keys(raw)) {
    if (!KNOWN_ANALYTICS_CONFIG_KEYS.has(key)) {
      return fail(
        `${what}.${key} is not supported — allowed: ${[...KNOWN_ANALYTICS_CONFIG_KEYS].join(' / ')}`
      )
    }
  }
  if (!ANALYTICS_PROVIDERS.has(String(raw.provider))) {
    return fail(`${what}.provider must be one of ga4 / plausible / posthog`)
  }
  if (typeof raw.id !== 'string' || raw.id.trim() === '') {
    return fail(`${what}.id must be a non-empty string`)
  }
  const config: AnalyticsConfig = {
    provider: raw.provider as AnalyticsConfig['provider'],
    id: raw.id.trim()
  }
  for (const key of ANALYTICS_BOOLEAN_CONFIG_KEYS) {
    const r = parseOptionalBoolean(raw, key, what)
    if (!r.ok) return r
    if (r.value !== undefined) config[key] = r.value
  }
  const consentRegionPreset = raw.consentRegionPreset
  if (consentRegionPreset !== undefined) {
    if (
      typeof consentRegionPreset !== 'string' ||
      !ANALYTICS_CONSENT_REGION_PRESETS.has(consentRegionPreset)
    ) {
      return fail(`${what}.consentRegionPreset must be one of eea`)
    }
    config.consentRegionPreset = consentRegionPreset as AnalyticsConfig['consentRegionPreset']
  }
  const endpoint = parseOptionalTrimmedString(raw, 'endpoint', what)
  if (!endpoint.ok) return endpoint
  if (endpoint.value) config.endpoint = endpoint.value
  const copy = parseOptionalAnalyticsConsentCopy(raw, what)
  if (!copy.ok) return copy
  if (copy.value) config.consentCopy = copy.value
  const safe = validateAnalyticsConfig(config)
  if (!safe.ok) return fail(`${what}.${safe.reason ?? 'is invalid'}`)
  return { ok: true, config }
}

function parseOptionalBoolean(
  raw: Record<string, unknown>,
  key: (typeof ANALYTICS_BOOLEAN_CONFIG_KEYS)[number],
  what: string
): { ok: true; value: boolean | undefined } | { ok: false; error: string } {
  const value = raw[key]
  if (value === undefined) return { ok: true, value: undefined }
  if (typeof value !== 'boolean') return fail(`${what}.${key} must be a boolean`)
  return { ok: true, value }
}

function parseOptionalTrimmedString(
  raw: Record<string, unknown>,
  key: string,
  what: string
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  const value = raw[key]
  if (value === undefined) return { ok: true, value: undefined }
  if (typeof value !== 'string') return fail(`${what}.${key} must be a string`)
  const trimmed = value.trim()
  return { ok: true, value: trimmed || undefined }
}

function parseOptionalAnalyticsConsentCopy(
  raw: Record<string, unknown>,
  what: string
): { ok: true; value: AnalyticsConfig['consentCopy'] } | { ok: false; error: string } {
  if (raw.consentCopy === undefined) return { ok: true, value: undefined }
  const r = parseAnalyticsConsentCopy(raw.consentCopy, `${what}.consentCopy`)
  if (!r.ok) return r
  return { ok: true, value: Object.keys(r.copy).length > 0 ? r.copy : undefined }
}

function parseAnalyticsConsentCopy(
  raw: unknown,
  what: string
): { ok: true; copy: NonNullable<AnalyticsConfig['consentCopy']> } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return fail(`${what} must be an object`)
  for (const key of Object.keys(raw)) {
    if (!KNOWN_ANALYTICS_CONSENT_COPY_KEYS.has(key)) {
      return fail(
        `${what}.${key} is not supported — allowed: ${[...KNOWN_ANALYTICS_CONSENT_COPY_KEYS].join(' / ')}`
      )
    }
  }

  const copy: NonNullable<AnalyticsConfig['consentCopy']> = {}
  for (const key of KNOWN_ANALYTICS_CONSENT_COPY_KEYS) {
    const value = raw[key]
    if (value === undefined) continue
    if (typeof value !== 'string') return fail(`${what}.${key} must be a string`)
    const trimmed = value.trim()
    if (trimmed) copy[key as keyof NonNullable<AnalyticsConfig['consentCopy']>] = trimmed
  }
  if (copy.privacyPolicyUrl && !isSafeAnalyticsPolicyURL(copy.privacyPolicyUrl)) {
    return fail(`${what}.privacyPolicyUrl must be http(s) or root-relative`)
  }
  return { ok: true, copy }
}

export function applyAnalyticsConfigField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('lowcodeAnalyticsConfig' in raw)) return { ok: true }
  if (raw.lowcodeAnalyticsConfig === null) {
    patch.lowcodeAnalyticsConfig = undefined
    return { ok: true }
  }
  const r = parseAnalyticsConfig(raw.lowcodeAnalyticsConfig, 'lowcodeAnalyticsConfig')
  if (!r.ok) return r
  patch.lowcodeAnalyticsConfig = r.config
  return { ok: true }
}

const HEAD_META_KINDS = new Set(['name', 'property', 'httpEquiv'])

const HEAD_LINK_CROSSORIGIN = new Set(['anonymous', 'use-credentials'])

function parseHeadMetadata(
  raw: unknown,
  what: string
): { ok: true; metadata: LowcodeHeadMetadata } | { ok: false; error: string } {
  if (!isPlainObject(raw)) return fail(`${what} must be an object or null`)
  const metadata: LowcodeHeadMetadata = {}
  for (const key of Object.keys(raw)) {
    if (key !== 'meta' && key !== 'link' && key !== 'styles') {
      return fail(`${what}.${key} is not supported — allowed: meta / link / styles`)
    }
  }
  if (raw.meta !== undefined) {
    if (!Array.isArray(raw.meta)) return fail(`${what}.meta must be an array`)
    const meta = parseHeadMetaEntries(raw.meta, `${what}.meta`)
    if (!meta.ok) return meta
    if (meta.entries.length > 0) metadata.meta = meta.entries
  }
  if (raw.link !== undefined) {
    if (!Array.isArray(raw.link)) return fail(`${what}.link must be an array`)
    const link = parseHeadLinkEntries(raw.link, `${what}.link`)
    if (!link.ok) return link
    if (link.entries.length > 0) metadata.link = link.entries
  }
  if (raw.styles !== undefined) {
    if (!Array.isArray(raw.styles)) return fail(`${what}.styles must be an array`)
    const styles = parseHeadStyleEntries(raw.styles, `${what}.styles`)
    if (!styles.ok) return styles
    if (styles.entries.length > 0) metadata.styles = styles.entries
  }
  return { ok: true, metadata }
}

function parseHeadStyleEntries(
  entries: unknown[],
  what: string
): { ok: true; entries: string[] } | { ok: false; error: string } {
  const styles: string[] = []
  for (const [index, entry] of entries.entries()) {
    if (typeof entry !== 'string') return fail(`${what}[${index}] must be a string`)
    const style = entry.trim()
    if (!style) continue
    const result = validateLowcodeCustomCSS(style)
    if (!result.ok) return fail(`${what}[${index}] ${result.reason ?? 'is unsafe'}`)
    styles.push(style)
  }
  return { ok: true, entries: styles }
}

function parseHeadMetaEntries(
  entries: unknown[],
  what: string
): { ok: true; entries: NonNullable<LowcodeHeadMetadata['meta']> } | { ok: false; error: string } {
  const out: NonNullable<LowcodeHeadMetadata['meta']> = []
  for (const [index, entry] of entries.entries()) {
    if (!isPlainObject(entry)) return fail(`${what}[${index}] must be an object`)
    for (const key of Object.keys(entry)) {
      if (key !== 'kind' && key !== 'key' && key !== 'content') {
        return fail(`${what}[${index}].${key} is not supported`)
      }
    }
    if (!HEAD_META_KINDS.has(String(entry.kind))) {
      return fail(`${what}[${index}].kind must be name / property / httpEquiv`)
    }
    if (typeof entry.key !== 'string' || entry.key.trim() === '') {
      return fail(`${what}[${index}].key must be a non-empty string`)
    }
    if (typeof entry.content !== 'string' || entry.content.trim() === '') {
      return fail(`${what}[${index}].content must be a non-empty string`)
    }
    const kind = entry.kind as NonNullable<LowcodeHeadMetadata['meta']>[number]['kind']
    const key = entry.key.trim()
    const content = entry.content.trim()
    const result = validateLowcodeHeadMeta(kind, key, content)
    if (!result.ok) return fail(`${what}[${index}] ${result.reason ?? 'is unsafe'}`)
    out.push({
      kind,
      key,
      content
    })
  }
  return { ok: true, entries: out }
}

function parseHeadLinkEntries(
  entries: unknown[],
  what: string
): { ok: true; entries: NonNullable<LowcodeHeadMetadata['link']> } | { ok: false; error: string } {
  const out: NonNullable<LowcodeHeadMetadata['link']> = []
  for (const [index, entry] of entries.entries()) {
    if (!isPlainObject(entry)) return fail(`${what}[${index}] must be an object`)
    for (const key of Object.keys(entry)) {
      if (!['rel', 'href', 'as', 'type', 'media', 'crossorigin'].includes(key)) {
        return fail(`${what}[${index}].${key} is not supported`)
      }
    }
    if (typeof entry.rel !== 'string' || entry.rel.trim() === '') {
      return fail(`${what}[${index}].rel must be a non-empty string`)
    }
    if (typeof entry.href !== 'string' || entry.href.trim() === '') {
      return fail(`${what}[${index}].href must be a non-empty string`)
    }
    if (!isSafeHeadLinkHref(entry.href)) {
      return fail(`${what}[${index}].href must be http(s), mailto, tel, or relative`)
    }
    const crossorigin = entry.crossorigin
    if (crossorigin !== undefined) {
      if (typeof crossorigin !== 'string' || !HEAD_LINK_CROSSORIGIN.has(crossorigin)) {
        return fail(`${what}[${index}].crossorigin must be anonymous / use-credentials`)
      }
    }
    const link: NonNullable<LowcodeHeadMetadata['link']>[number] = {
      rel: entry.rel.trim(),
      href: entry.href.trim()
    }
    for (const key of ['as', 'type', 'media'] as const) {
      if (entry[key] !== undefined) {
        if (typeof entry[key] !== 'string') return fail(`${what}[${index}].${key} must be a string`)
        const trimmed = entry[key].trim()
        if (trimmed) link[key] = trimmed
      }
    }
    if (crossorigin) {
      link.crossorigin = crossorigin as NonNullable<
        LowcodeHeadMetadata['link']
      >[number]['crossorigin']
    }
    out.push(link)
  }
  return { ok: true, entries: out }
}

function isSafeHeadLinkHref(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (/^(?:https?|mailto|tel):/i.test(trimmed)) return true
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return false
  return true
}

export function applyHeadMetadataField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('lowcodeHeadMetadata' in raw)) return { ok: true }
  if (raw.lowcodeHeadMetadata === null) {
    patch.lowcodeHeadMetadata = undefined
    return { ok: true }
  }
  try {
    const r = parseHeadMetadata(raw.lowcodeHeadMetadata, 'lowcodeHeadMetadata')
    if (!r.ok) return r
    patch.lowcodeHeadMetadata = Object.keys(r.metadata).length > 0 ? r.metadata : undefined
    return { ok: true }
  } catch (err) {
    return fail(errorMessage(err))
  }
}

export function applyCustomCSSField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('lowcodeCustomCss' in raw)) return { ok: true }
  if (raw.lowcodeCustomCss === null) {
    patch.lowcodeCustomCss = undefined
    return { ok: true }
  }
  if (typeof raw.lowcodeCustomCss !== 'string')
    return fail('lowcodeCustomCss must be a string or null')
  const css = raw.lowcodeCustomCss.trim()
  if (css) {
    const result = validateLowcodeCustomCSS(css)
    if (!result.ok) return fail(`lowcodeCustomCss ${result.reason ?? 'is unsafe'}`)
  }
  patch.lowcodeCustomCss = css ? css : undefined
  return { ok: true }
}
