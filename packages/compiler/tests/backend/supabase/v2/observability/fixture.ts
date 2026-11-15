import { expect } from 'bun:test'

import {
  createBackendProviderPlanV2,
  createBackendProviderRegistryV2,
  emitBackendProviderPlanV2,
  SUPABASE_OBSERVABILITY_PROVIDER_BUNDLE_V2
} from '@open-pencil/compiler'

import { supabaseObservabilityApplicationV2, supabasePrivateRealtimeSelectionV2 } from '#tests/helpers/compiler/backend/supabase/v2/helpers'

export function createPlan(
  application = supabaseObservabilityApplicationV2(),
  mode: 'preview' | 'source-only-prototype' | 'production' = 'production'
) {
  const registry = createBackendProviderRegistryV2([SUPABASE_OBSERVABILITY_PROVIDER_BUNDLE_V2])
  const selection = supabasePrivateRealtimeSelectionV2(SUPABASE_OBSERVABILITY_PROVIDER_BUNDLE_V2)
  const result = createBackendProviderPlanV2(registry, {
    selection,
    application,
    target: 'react',
    mode
  })
  return { registry, selection, result }
}

export function emittedArtifacts(application = supabaseObservabilityApplicationV2()) {
  const planned = createPlan(application)
  expect(planned.result.ok).toBe(true)
  if (!planned.result.ok) throw new Error(JSON.stringify(planned.result.diagnostics))
  const emitted = emitBackendProviderPlanV2(planned.registry, {
    plan: planned.result.plan,
    selection: planned.selection
  })
  expect(emitted.ok).toBe(true)
  if (!emitted.ok) throw new Error(JSON.stringify(emitted.diagnostics))
  const artifact = (path: string): string => {
    const content = emitted.emission.files.get(path)
    if (typeof content !== 'string') throw new Error(`Missing text artifact: ${path}`)
    return content
  }
  return { ...planned, plan: planned.result.plan, emission: emitted.emission, artifact }
}
