import type { BackendReleaseProviderAuthorityV1 } from '@open-pencil/lowcode/backend'
import type { SupabaseConfig } from '@open-pencil/scene-graph'
import { digestCanonicalManifest } from '@open-pencil/scene-graph/signed-manifest'

import {
  normalizeSupabaseSchemaName,
  projectRefFromSupabaseURL
} from '@/app/lowcode/supabase/management-client'
import type {
  AppBackendProviderDocumentGraph,
  PreparedAppBackendProviderBuild
} from '@/app/plugins/host/backend-provider'

export function sameAuthority(
  left: BackendReleaseProviderAuthorityV1,
  right: BackendReleaseProviderAuthorityV1
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export async function requireSameBackendProviderAuthority(
  expected: BackendReleaseProviderAuthorityV1,
  resolve: () =>
    | BackendReleaseProviderAuthorityV1
    | null
    | Promise<BackendReleaseProviderAuthorityV1 | null>,
  unavailable: () => never
): Promise<void> {
  let current: BackendReleaseProviderAuthorityV1 | null
  try {
    current = await resolve()
  } catch {
    return unavailable()
  }
  if (!current || !sameAuthority(current, expected)) return unavailable()
}

export function sameBuild(
  left: PreparedAppBackendProviderBuild,
  right: PreparedAppBackendProviderBuild
): boolean {
  return (
    JSON.stringify(left.request) === JSON.stringify(right.request) &&
    left.plan.applicationDigest === right.plan.applicationDigest &&
    left.plan.planDigest === right.plan.planDigest &&
    left.emission.manifestDigest === right.emission.manifestDigest
  )
}

export function normalizedConfig(
  value: SupabaseConfig | undefined
): Readonly<{ projectRef: string; schema: 'public' }> | null {
  try {
    const projectRef = projectRefFromSupabaseURL(value?.url ?? '')
    const schema = normalizeSupabaseSchemaName(value?.schema)
    return schema === 'public' ? Object.freeze({ projectRef, schema }) : null
  } catch {
    return null
  }
}

export async function backendDocumentDigest(
  graph: AppBackendProviderDocumentGraph,
  build: PreparedAppBackendProviderBuild,
  projectRef: string,
  schema: 'public'
): Promise<string> {
  return digestCanonicalManifest({
    format: 'openpencil.desktop-supabase-backend-review-document.v1',
    rootId: graph.rootId,
    projectRef,
    schema,
    backendProviderRequest: build.request
  })
}
