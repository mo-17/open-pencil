import { parsePluginObjectParameterValue } from '@open-pencil/plugin-contracts'

import {
  deployRuntimeConfigSnapshot,
  type DeployEnvironment,
  type DeployRuntimeConfig
} from '@/app/lowcode/preview-pane/deploy/history'
import { type DeployUIKit } from '@/app/lowcode/preview-pane/deploy/runner'

import { type DeploymentPluginDefinition } from '../contract'

export type DeploymentPluginErrorCode =
  | 'invalid-parameters'
  | 'desktop-required'
  | 'saved-document-required'
  | 'review-required'
  | 'review-changed'
  | 'confirmation-required'
  | 'confirmation-denied'
  | 'runtime-preflight-failed'
  | 'backend-provider-request-invalid'
  | 'backend-provider-unavailable'
  | 'backend-provider-build-failed'
  | 'credential-missing'
  | 'aborted'
  | 'outcome-unknown'
  | 'result-mismatch'

export class DeploymentPluginError extends Error {
  constructor(
    readonly code: DeploymentPluginErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = 'DeploymentPluginError'
  }
}

export interface DeploymentPluginParameters {
  readonly environment: DeployEnvironment
  readonly target?: string
  readonly uiKit: DeployUIKit
  readonly locales: readonly string[]
  readonly runtimeConfig?: DeployRuntimeConfig
}

const LOCALE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/

const VERCEL_PROJECT = /^[a-z0-9](?:[a-z0-9._-]{0,98}[a-z0-9])?$/

const CLOUDFLARE_ACCOUNT = /^[A-Za-z0-9_-]{1,64}$/

const CLOUDFLARE_PROJECT = /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/

interface ParsedParameterRecord {
  environment?: unknown
  target?: unknown
  uiKit?: unknown
  locales?: unknown
  runtimeConfig?: unknown
}

function invalidParameters(message: string, cause?: unknown): never {
  throw new DeploymentPluginError(
    'invalid-parameters',
    message,
    cause instanceof Error ? { cause } : undefined
  )
}

function normalizedTarget(
  definition: DeploymentPluginDefinition,
  value: unknown
): string | undefined {
  if (value === undefined) {
    if (definition.ui.targetRequired) invalidParameters(`${definition.name} requires a target.`)
    return undefined
  }
  if (typeof value !== 'string') invalidParameters(`${definition.name} target must be a string.`)
  const target = value.normalize('NFC').trim()
  if (!target) {
    if (definition.ui.targetRequired) invalidParameters(`${definition.name} requires a target.`)
    return undefined
  }
  if (definition.provider === 'vercel') {
    if (!VERCEL_PROJECT.test(target)) {
      invalidParameters(
        'Vercel project must be a lowercase project name of at most 100 characters.'
      )
    }
    return target
  }
  const parts = target.split('/')
  if (
    parts.length !== 2 ||
    !CLOUDFLARE_ACCOUNT.test(parts[0] ?? '') ||
    !CLOUDFLARE_PROJECT.test(parts[1] ?? '')
  ) {
    invalidParameters('Cloudflare target must use account-id/project-name format.')
  }
  return target
}

function normalizedLocales(value: unknown): readonly string[] {
  if (value === undefined) return Object.freeze([])
  if (!Array.isArray(value)) invalidParameters('Deployment locales must be an array.')
  const normalized = value.map((entry) => {
    if (typeof entry !== 'string' || !LOCALE.test(entry)) {
      invalidParameters('Deployment locales must use bounded BCP 47-style language tags.')
    }
    return entry
  })
  if (new Set(normalized.map((locale) => locale.toLowerCase())).size !== normalized.length) {
    invalidParameters('Deployment locales must not contain duplicates.')
  }
  return Object.freeze(normalized)
}

function normalizedRuntimeConfig(value: unknown): DeployRuntimeConfig | undefined {
  if (value === undefined) return undefined
  try {
    return deployRuntimeConfigSnapshot(value as DeployRuntimeConfig)
  } catch (cause) {
    return invalidParameters(
      cause instanceof Error ? cause.message : 'Runtime configuration is invalid.',
      cause
    )
  }
}

export function parseDeploymentPluginParameters(
  definition: DeploymentPluginDefinition,
  value: unknown
): DeploymentPluginParameters {
  let parsed: ParsedParameterRecord
  try {
    parsed = parsePluginObjectParameterValue(
      value ?? {},
      definition.parameters.schema,
      definition.parameters.maxBytes,
      `${definition.name} parameters`
    )
  } catch (cause) {
    invalidParameters(
      cause instanceof Error ? cause.message : 'Deployment parameters are invalid.',
      cause
    )
  }
  const environment = (parsed.environment ?? 'preview') as DeployEnvironment
  const uiKit = (parsed.uiKit ?? 'none') as DeployUIKit
  const target = normalizedTarget(definition, parsed.target)
  return Object.freeze({
    environment,
    ...(target ? { target } : {}),
    uiKit,
    locales: normalizedLocales(parsed.locales),
    runtimeConfig: normalizedRuntimeConfig(parsed.runtimeConfig)
  })
}
