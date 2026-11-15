import { fromUint8Array } from 'js-base64'

import { createSupabaseInspectedMigrationSnapshot } from '@open-pencil/compiler/backend'
import type { BackendReleaseProviderAuthorityV1 } from '@open-pencil/lowcode/backend'
import { digestCanonicalManifest } from '@open-pencil/scene-graph/signed-manifest'

import { createMemoryBackendHostReleaseDispatchJournal } from '@/app/plugins/host/deployment/backend/release/journal'
import {
  createSupabaseBackendRelease,
  type SupabaseBackendReleaseSnapshotRequest,
  type SupabaseBackendStagingApplyCapability,
  type SupabaseBackendStagingApplyContext
} from '@/app/plugins/host/deployment/supabase/backend-release'
import {
  SupabaseManagementDatabaseApplyTransportError,
  type SupabaseManagementDatabaseApplyFetch
} from '@/app/plugins/host/deployment/supabase/management/database-apply-transport'

import {
  ownerApplication,
  prepared
} from '#tests/helpers/plugins/deployment/supabase/backend-release/fixture'
import { emptyCatalogSnapshot } from '#tests/helpers/plugins/deployment/supabase/catalog-fixture'
import type { RecordedRequest } from '#tests/helpers/plugins/deployment/supabase/management/helpers'

const NOW = '2026-09-02T09:00:00.000Z'
export const PROJECT_REF = 'enekobitnhobuiuamvqj'
const ORGANIZATION_ID = 'org-123'
const GRANT_GENERATION = '123e4567-e89b-42d3-a456-426614174000'
export const PAT = 'sbp_apply_secret_canary_1234567890'

export interface DatabaseApplyBody {
  readonly query: string
  readonly read_only: false
}

async function createReleaseFixture() {
  const { build, backendProvider } = await prepared(
    ownerApplication('supabase-management-apply-test')
  )
  const snapshot = await createSupabaseInspectedMigrationSnapshot(
    emptyCatalogSnapshot(PROJECT_REF, ORGANIZATION_ID, NOW)
  )
  return { build, backendProvider, snapshot }
}

type ReleaseFixture = Awaited<ReturnType<typeof createReleaseFixture>>
let releaseFixturePromise: Promise<ReleaseFixture> | undefined
let releaseSequence = 0

function releaseFixture(): Promise<ReleaseFixture> {
  releaseFixturePromise ??= createReleaseFixture()
  return releaseFixturePromise
}

export async function runBrandedApply(
  prepareApply: SupabaseBackendStagingApplyCapability['prepareApply'],
  dispatchJournal = createMemoryBackendHostReleaseDispatchJournal()
) {
  const { build, backendProvider, snapshot } = await releaseFixture()
  const sequence = ++releaseSequence
  let expectedReviewArtifactDigest = ''
  const stagingApply: SupabaseBackendStagingApplyCapability = {
    get expectedReviewArtifactDigest() {
      return expectedReviewArtifactDigest
    },
    prepareApply,
    async reconcile() {
      return {
        outcome: 'outcome-unknown' as const,
        code: 'test-context-capture-only',
        remoteOperationIds: []
      }
    }
  }
  const bridge = createSupabaseBackendRelease({
    build,
    backendProvider: backendProvider as BackendReleaseProviderAuthorityV1,
    documentDigest: await digestCanonicalManifest({ document: 'management-apply-test' }),
    compilerVersion: '0.15.0',
    environment: 'staging',
    projectRef: PROJECT_REF,
    accountId: ORGANIZATION_ID,
    grantGeneration: GRANT_GENERATION,
    dispatchJournal,
    revalidateLocalAuthority: async () => undefined,
    snapshotProvider: async (_input: SupabaseBackendReleaseSnapshotRequest) => ({
      snapshot,
      expectedInspectedSchemaDigest: snapshot.inspectedSchemaDigest
    }),
    reviewBackendRelease({ artifact }) {
      expectedReviewArtifactDigest = artifact.manifestDigest
      return true
    },
    confirmBackendRelease: () => [],
    stagingApply,
    now: () => NOW
  })
  return bridge.run({
    releaseId: `management-apply-release-${sequence}`,
    planId: `management-apply-plan-${sequence}`,
    receiptId: `management-apply-receipt-${sequence}`
  })
}

export async function captureBrandedApplyContext(): Promise<SupabaseBackendStagingApplyContext> {
  let captured: SupabaseBackendStagingApplyContext | undefined
  await runBrandedApply(async (context) => {
    captured = context
    return Object.freeze({
      async dispatch() {
        return {
          ok: false as const,
          kind: 'precondition' as const,
          code: 'test-context-capture-only'
        }
      }
    })
  })
  if (!captured) throw new Error('Release Controller did not mint a staging Apply context')
  return captured
}

export function jsonResponse(value: unknown, status: number, url = ''): Response {
  const response = new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  })
  if (url) Object.defineProperty(response, 'url', { value: url })
  return response
}

export function projectResponse(url = '', overrides: Record<string, unknown> = {}): Response {
  return jsonResponse(
    {
      ref: PROJECT_REF,
      organization_id: ORGANIZATION_ID,
      organization_slug: 'open-pencil-staging',
      name: 'Staging',
      ...overrides
    },
    200,
    url
  )
}

export function successfulFetcher(
  requests?: RecordedRequest[]
): SupabaseManagementDatabaseApplyFetch {
  return async (input, init, maximum, timeout) => {
    const url = String(input)
    requests?.push({ url, init: init ?? {}, maximum, timeout })
    return init?.method === 'GET' ? projectResponse(url) : jsonResponse([], 201, url)
  }
}

export function errorCode(operation: Promise<unknown>): Promise<string | undefined> {
  return operation.then(
    () => undefined,
    (cause) =>
      cause instanceof SupabaseManagementDatabaseApplyTransportError ? cause.code : undefined
  )
}

export async function transportError(operation: Promise<unknown>) {
  try {
    await operation
  } catch (cause) {
    if (cause instanceof SupabaseManagementDatabaseApplyTransportError) return cause
  }
  throw new TypeError('Expected a typed Supabase Management Apply transport error')
}

function encodeBase64URL(bytes: Uint8Array): string {
  return fromUint8Array(bytes, true)
}

export async function sqlDigest(sql: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sql))
  return encodeBase64URL(new Uint8Array(digest))
}
