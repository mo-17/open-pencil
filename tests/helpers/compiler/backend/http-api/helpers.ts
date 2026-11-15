import {
  SUPABASE_BACKEND_PROVIDER_BUNDLE,
  SUPABASE_BACKEND_PROVIDER_BUNDLE_V2,
  createBackendProviderRegistry,
  createBackendProviderRegistryV2,
  lowerSupabaseBackendApplicationV2ToV1
} from '@open-pencil/compiler/backend'
import {
  lowerBackendApplicationSpecV1ToV2,
  parseBackendApplicationSpecV1,
  type BackendApplicationSpecV1
} from '@open-pencil/lowcode/backend'

import {
  backendApplicationV1,
  requiredCapabilities,
  ownedNotesModel
} from '#tests/helpers/compiler/backend/application-fixture'
import { fakeBackendApplicationV2 } from '#tests/helpers/compiler/backend/v2/helpers'

export const HTTP_API_DIAGNOSTIC = {
  code: 'backend-http-api-provider-unimplemented',
  severity: 'error',
  path: '$.application.httpApi'
} as const

const PACKAGE_DIGEST = `sha256:${'A'.repeat(43)}`

export function httpAPIApplication() {
  const source: BackendApplicationSpecV1 = {
    ...backendApplicationV1('http-api.notes'),
    dataModel: ownedNotesModel(false),
    auth: {
      version: 1,
      identities: [{ id: 'user', kind: 'user' }],
      roles: [],
      tenants: [],
      ownership: [{ id: 'note-owner', entityId: 'notes', identityFieldId: 'owner_id' }],
      rowAccess: [
        {
          id: 'owner-select',
          entityId: 'notes',
          effect: 'allow',
          operations: ['select'],
          principal: { kind: 'owner', ownershipId: 'note-owner' }
        }
      ]
    },
    capabilities: requiredCapabilities([
      'auth.identity',
      'data.read',
      'migrations.schema',
      'policy.row-level',
      'server.http'
    ]),
    secrets: ['JWT_ISSUER', 'JWT_AUDIENCE', 'JWT_JWKS_URL'].map((name) => ({
      kind: 'environment',
      name,
      exposure: 'server',
      required: true
    })),
    httpApi: {
      version: 1,
      authentication: {
        kind: 'jwt',
        identityId: 'user',
        issuerEnvironment: 'JWT_ISSUER',
        audienceEnvironment: 'JWT_AUDIENCE',
        jwksUrlEnvironment: 'JWT_JWKS_URL',
        algorithms: ['RS256']
      },
      resources: [
        {
          id: 'notes-api',
          path: '/notes',
          entityId: 'notes',
          operations: ['list'],
          readFields: ['id', 'title'],
          maxPageSize: 20
        }
      ]
    }
  }
  const parsed = parseBackendApplicationSpecV1(source)
  if (!parsed.ok)
    throw new Error(
      `Invalid HTTP fixture: ${parsed.diagnostics.map((entry) => entry.code).join(', ')}`
    )
  if (!parsed.value.httpApi) throw new Error('HTTP fixture normalization discarded the declaration')
  return parsed.value
}

export function httpAPIApplicationV2() {
  const lowered = lowerBackendApplicationSpecV1ToV2(httpAPIApplication())
  if (!lowered.ok)
    throw new Error(
      `Invalid HTTP V2 fixture: ${lowered.diagnostics.map((entry) => entry.code).join(', ')}`
    )
  if (!lowered.value.httpApi) throw new Error('HTTP V2 fixture lowering discarded the declaration')
  return lowered.value
}

export function baselineApplication() {
  return lowerSupabaseBackendApplicationV2ToV1(fakeBackendApplicationV2())
}

export const baselineApplicationV2 = fakeBackendApplicationV2

function recordValidation<Context, Result>(
  calls: string[],
  validate: ((context: Context) => Result) | undefined
) {
  return (context: Context) => {
    calls.push('bundle.validate')
    return validate?.(context) ?? []
  }
}

function fixtureSelection<Descriptor>(descriptor: Descriptor) {
  return { descriptor, packageDigest: PACKAGE_DIGEST, enabled: true }
}

export function trackedSupabaseProvider() {
  const calls: string[] = []
  const base = SUPABASE_BACKEND_PROVIDER_BUNDLE
  const registry = createBackendProviderRegistry([
    {
      ...base,
      validate: recordValidation(calls, base.validate?.bind(base))
    }
  ])
  const selection = fixtureSelection(base.descriptor)
  return { registry, selection, calls }
}

export function trackedSupabaseProviderV2() {
  const calls: string[] = []
  const base = SUPABASE_BACKEND_PROVIDER_BUNDLE_V2
  const registry = createBackendProviderRegistryV2([
    {
      ...base,
      validate: recordValidation(calls, base.validate?.bind(base))
    }
  ])
  const selection = fixtureSelection(base.descriptor)
  return { registry, selection, calls }
}
