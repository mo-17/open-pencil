import { detectSupabaseSecretKey } from '@open-pencil/lowcode'

import type {
  DeployRuntimeConfig,
  DeployRuntimeConfigValidation,
  DeployHistoryUIKit,
  DeployBuildOptions
} from '../history'

export function deployRuntimeConfigSnapshot(
  config: DeployRuntimeConfig | undefined
): DeployRuntimeConfig | undefined {
  const validated = validateDeployRuntimeConfig(config)
  if (!validated.ok) throw new TypeError(validated.reason)
  return validated.value
}

function validateRuntimeSupabaseURL(supabaseURL: string | undefined): string | undefined {
  if (!supabaseURL) return undefined
  try {
    const parsed = new URL(supabaseURL)
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      parsed.username ||
      parsed.password
    ) {
      return 'Supabase URL must be an HTTP(S) URL without credentials.'
    }
  } catch {
    return 'Supabase URL is invalid.'
  }
  return undefined
}

type RuntimeSupabasePublicKeyValidation =
  | { ok: true; value: string | undefined }
  | { ok: false; reason: string }

function trimmedRuntimeValue(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

function validateRuntimeSupabasePublicKey(
  config: DeployRuntimeConfig
): RuntimeSupabasePublicKeyValidation {
  const publishableKey = trimmedRuntimeValue(config.supabasePublishableKey)
  const legacyAnonKey = trimmedRuntimeValue(config.supabaseAnonKey)
  if (
    (publishableKey && detectSupabaseSecretKey(publishableKey)) ||
    (legacyAnonKey && detectSupabaseSecretKey(legacyAnonKey))
  ) {
    return {
      ok: false,
      reason:
        'Supabase secret/service-role/management keys cannot be saved or sent to a browser build.'
    }
  }
  if (publishableKey && legacyAnonKey && publishableKey !== legacyAnonKey) {
    return {
      ok: false,
      reason: 'Supabase publishable and legacy anon key overrides conflict.'
    }
  }
  return { ok: true, value: publishableKey || legacyAnonKey }
}

export function validateDeployRuntimeConfig(
  config: DeployRuntimeConfig | undefined
): DeployRuntimeConfigValidation {
  if (!config) return { ok: true, value: undefined }
  const supabaseURL = trimmedRuntimeValue(config.supabaseUrl)
  const publicKeyValidation = validateRuntimeSupabasePublicKey(config)
  if (!publicKeyValidation.ok) return publicKeyValidation
  const publicKey = publicKeyValidation.value
  const supabaseSchema = trimmedRuntimeValue(config.supabaseSchema)
  if (!supabaseURL && !publicKey && !supabaseSchema) return { ok: true, value: undefined }
  if (!!supabaseURL !== !!publicKey) {
    return {
      ok: false,
      reason: 'Supabase URL and publishable/anon key must be overridden together.'
    }
  }
  const urlError = validateRuntimeSupabaseURL(supabaseURL)
  if (urlError) return { ok: false, reason: urlError }
  if (supabaseSchema && !/^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(supabaseSchema)) {
    return {
      ok: false,
      reason: 'Supabase schema must be a plain PostgreSQL identifier (up to 63 characters).'
    }
  }
  const value: DeployRuntimeConfig = {
    ...(supabaseURL ? { supabaseUrl: supabaseURL } : {}),
    ...(publicKey ? { supabasePublishableKey: publicKey } : {}),
    ...(supabaseSchema ? { supabaseSchema } : {})
  }
  return { ok: true, value }
}

export function deployBuildOptionsSnapshot(entry: {
  uiKit?: DeployHistoryUIKit
  i18nEnabled?: boolean
  locales?: readonly string[]
  buildOptions?: DeployBuildOptions
}): DeployBuildOptions {
  return {
    uiKit: entry.buildOptions?.uiKit ?? entry.uiKit ?? 'none',
    i18nEnabled: entry.buildOptions?.i18nEnabled ?? entry.i18nEnabled ?? false,
    locales: [...(entry.buildOptions?.locales ?? entry.locales ?? [])]
  }
}
