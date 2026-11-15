import { describe, expect, test } from 'bun:test'

import { effectScope, nextTick, ref } from 'vue'

import type { SupabaseConfig } from '@open-pencil/scene-graph'
import { repoPath } from '@open-pencil/test-support/paths'

import { useSupabaseBackendProviderReview } from '@/app/lowcode/supabase/backend/provider-review'
import type { AppBackendProviderDocumentGraph } from '@/app/plugins/host/backend-provider'
import {
  DesktopSupabaseBackendReviewError,
  type DesktopSupabaseBackendReviewResult,
  type DesktopSupabaseBackendReviewService
} from '@/app/plugins/host/deployment/desktop/supabase/backend/review'
import type { DesktopSupabaseBackendTarget } from '@/app/plugins/host/deployment/desktop/supabase/backend/target'

const PROJECT_URL = 'https://enekobitnhobuiuamvqj.supabase.co'
const GRAPH: AppBackendProviderDocumentGraph = {
  rootId: 'root-1',
  getNode: () => undefined
}
const SECOND_GRAPH: AppBackendProviderDocumentGraph = {
  rootId: 'root-2',
  getNode: () => undefined
}
const THIRD_GRAPH: AppBackendProviderDocumentGraph = {
  rootId: 'root-3',
  getNode: () => undefined
}
// The composable treats the artifact as opaque; artifact validation belongs to the service tests.
const OPAQUE_ARTIFACT = Object.freeze({}) as DesktopSupabaseBackendReviewResult['artifact']
const RESULT: DesktopSupabaseBackendReviewResult = {
  artifact: OPAQUE_ARTIFACT,
  documentDigest: 'document-digest',
  projectRef: 'enekobitnhobuiuamvqj',
  accountId: 'org-1',
  grantGeneration: '123e4567-e89b-42d3-a456-426614174000',
  reviewReady: true,
  blockerCount: 0,
  applyAvailable: false,
  applyPerformed: false
}

describe('Supabase Backend Provider review composable', () => {
  test('keeps Review non-mutating and exposes Apply only in the separate staging section', async () => {
    const source = await Bun.file(
      repoPath('src/components/properties/Lowcode/SupabaseSchemaInspector.vue')
    ).text()
    const reviewStart = source.indexOf('data-test-id="lowcode-supabase-backend-review"')
    const stagingStart = source.indexOf('data-test-id="lowcode-supabase-backend-staging-release"')
    const reviewSection = source.slice(reviewStart, stagingStart)
    const stagingSection = source.slice(stagingStart)

    expect(reviewStart).toBeGreaterThan(-1)
    expect(stagingStart).toBeGreaterThan(reviewStart)
    expect(reviewSection).toContain('data-test-id="lowcode-supabase-backend-review-action"')
    expect(reviewSection).toContain('@click="runBackendReview"')
    expect(reviewSection).toContain('data-test-id="lowcode-supabase-backend-staged-plan-file"')
    expect(source).toContain('stagedMigrationPlan.plan.value ?? undefined')
    expect(reviewSection).toContain('panels.lowcodeSupabaseBackendReviewOnly')
    expect(reviewSection).toContain('panels.lowcodeSupabaseBackendReviewApplyUnavailable')
    expect(reviewSection).toContain('data-test-id="lowcode-supabase-backend-review-copy-sql"')
    expect(reviewSection).toContain('@click="copyReviewSql"')
    expect(source).toContain('navigator.clipboard.writeText(sql)')
    expect(reviewSection).toContain('panels.lowcodeSupabaseBackendReviewCopySql')
    expect(reviewSection).toContain('panels.lowcodeSupabaseBackendReviewCopied')
    expect(reviewSection).toContain('panels.lowcodeSupabaseBackendReviewCopyFailed')
    expect(reviewSection).not.toMatch(/@click="[^"]*(?:apply|deploy)/iu)

    expect(stagingSection).toContain('data-test-id="lowcode-supabase-backend-staging-apply"')
    expect(stagingSection).toContain('@click="runStagingRelease"')
    expect(stagingSection).toContain(':disabled="!stagingCanApply"')
    expect(stagingSection).toContain('lowcodeSupabaseBackendStagingProductionBlocked')
    expect(stagingSection).toContain('lowcodeSupabaseBackendStagingRlsManual')
    expect(stagingSection).toContain('lowcodeSupabaseBackendStagingBadge')
    expect(stagingSection).toContain('lowcodeSupabaseBackendStagingWriteCredentialIndependent')
    expect(stagingSection).toContain('lowcodeSupabaseBackendStagingNoRetry')
    expect(stagingSection).toContain('stagingRelease.result.value.receipt.gates')
    expect(source).toContain('if (!stagingCanApply.value) return')
    expect(source).toContain("stagingRelease.state.value !== 'outcome-unknown'")
    expect(source).toContain("stagingRelease.state.value === 'outcome-unknown'")
    expect(source).toContain(
      "if (stagingWritePatInput.value) stagingWritePatInput.value.value = ''"
    )
  })

  test('runs only after an explicit review call and exposes the result', async () => {
    let calls = 0
    const config = ref<SupabaseConfig>({ url: PROJECT_URL, anonKey: '' })
    const service: DesktopSupabaseBackendReviewService = {
      async review(input) {
        calls += 1
        expect(input.readConfig?.()).toBe(config.value)
        expect(input.target).toBe('react')
        return RESULT
      }
    }
    const scope = effectScope()
    const review = scope.run(() =>
      useSupabaseBackendProviderReview(config, () => GRAPH, { service })
    )
    if (!review) throw new Error('Missing composable')

    expect(calls).toBe(0)
    expect(review.state.value).toBe('idle')
    await review.review()
    expect(calls).toBe(1)
    expect(review.state.value).toBe('ready')
    expect(review.result.value).toBe(RESULT)
    scope.stop()
  })

  test('forwards a transient staged execution plan only for the explicit review call', async () => {
    const stagedExecutionPlan = Object.freeze({ format: 'test-staged-plan' })
    let captured: unknown
    const service: DesktopSupabaseBackendReviewService = {
      async review(input) {
        captured = input.stagedExecutionPlan
        return RESULT
      }
    }
    const scope = effectScope()
    const review = scope.run(() =>
      useSupabaseBackendProviderReview(
        ref<SupabaseConfig>({ url: PROJECT_URL, anonKey: '' }),
        () => GRAPH,
        { service }
      )
    )
    if (!review) throw new Error('Missing composable')

    await review.review(stagedExecutionPlan)
    expect(captured).toBe(stagedExecutionPlan)
    expect(review.state.value).toBe('ready')
    scope.stop()
  })

  test('aborts and clears a stale result when the project configuration changes', async () => {
    let resolveReview: ((value: DesktopSupabaseBackendReviewResult) => void) | undefined
    let capturedSignal: AbortSignal | undefined
    const pending = new Promise<DesktopSupabaseBackendReviewResult>((resolve) => {
      resolveReview = resolve
    })
    const config = ref<SupabaseConfig>({ url: PROJECT_URL, anonKey: '' })
    const service: DesktopSupabaseBackendReviewService = {
      review(input) {
        capturedSignal = input.signal
        return pending
      }
    }
    const scope = effectScope()
    const review = scope.run(() =>
      useSupabaseBackendProviderReview(config, () => GRAPH, { service })
    )
    if (!review) throw new Error('Missing composable')

    const operation = review.review()
    expect(review.state.value).toBe('loading')
    config.value = { ...config.value, schema: 'private' }
    await nextTick()
    expect(capturedSignal?.aborted).toBe(true)
    expect(review.state.value).toBe('idle')
    resolveReview?.(RESULT)
    await operation
    expect(review.result.value).toBeNull()
    scope.stop()
  })

  test('maps typed fail-closed errors without exposing an internal message', async () => {
    const service: DesktopSupabaseBackendReviewService = {
      async review() {
        throw new DesktopSupabaseBackendReviewError('desktop-required')
      }
    }
    const scope = effectScope()
    const review = scope.run(() =>
      useSupabaseBackendProviderReview(
        ref<SupabaseConfig>({ url: PROJECT_URL, anonKey: '' }),
        () => GRAPH,
        { service }
      )
    )
    if (!review) throw new Error('Missing composable')

    await review.review()
    expect(review.state.value).toBe('error')
    expect(review.error.value).toBe('desktop-required')
    scope.stop()
  })

  test('reviews the current document graph after a tab switch or graph replacement', async () => {
    let currentGraph = GRAPH
    const observedRootIds: string[] = []
    const service: DesktopSupabaseBackendReviewService = {
      async review(input) {
        observedRootIds.push(input.graph.rootId)
        currentGraph = THIRD_GRAPH
        observedRootIds.push(input.graph.rootId)
        return RESULT
      }
    }
    const scope = effectScope()
    const review = scope.run(() =>
      useSupabaseBackendProviderReview(
        ref<SupabaseConfig>({ url: PROJECT_URL, anonKey: '' }),
        () => currentGraph,
        { service }
      )
    )
    if (!review) throw new Error('Missing composable')

    currentGraph = SECOND_GRAPH
    await review.review()
    expect(observedRootIds).toEqual(['root-2', 'root-3'])
    expect(review.state.value).toBe('ready')
    scope.stop()
  })

  test('binds explicit reviews to the selected framework and clears the previous result', async () => {
    const target = ref<DesktopSupabaseBackendTarget>('vue')
    const targets: unknown[] = []
    const scope = effectScope()
    const review = scope.run(() =>
      useSupabaseBackendProviderReview(
        ref<SupabaseConfig>({ url: PROJECT_URL, anonKey: '' }),
        () => GRAPH,
        {
          readTarget: () => target.value,
          service: {
            async review(input) {
              targets.push(input.target)
              return RESULT
            }
          }
        }
      )
    )
    if (!review) throw new Error('Missing composable')
    try {
      expect(targets).toEqual([])
      await review.review()
      expect(targets).toEqual(['vue'])
      expect(review.result.value).toBe(RESULT)
      target.value = 'react'
      expect(review.state.value).toBe('idle')
      expect(review.result.value).toBeNull()
      expect(targets).toEqual(['vue'])
      await review.review()
      expect(targets).toEqual(['vue', 'react'])
      expect(review.result.value).toBe(RESULT)
    } finally {
      scope.stop()
    }
  })

  test.each(['resolve', 'reject'] as const)(
    'does not restore a stale %s after changing frameworks and immediately switching back',
    async (completion) => {
      const target = ref<DesktopSupabaseBackendTarget>('react')
      const pending = Promise.withResolvers<DesktopSupabaseBackendReviewResult>()
      let firstSignal: AbortSignal | undefined
      let calls = 0
      const scope = effectScope()
      const review = scope.run(() =>
        useSupabaseBackendProviderReview(
          ref<SupabaseConfig>({ url: PROJECT_URL, anonKey: '' }),
          () => GRAPH,
          {
            readTarget: () => target.value,
            service: {
              review(input) {
                calls += 1
                if (calls === 1) {
                  firstSignal = input.signal
                  return pending.promise
                }
                return Promise.resolve(RESULT)
              }
            }
          }
        )
      )
      if (!review) throw new Error('Missing composable')
      const first = review.review()
      try {
        target.value = 'vue'
        target.value = 'react'
        expect(firstSignal?.aborted).toBe(true)
        expect(review.state.value).toBe('idle')
        expect(calls).toBe(1)
        await review.review()
        expect(review.result.value).toBe(RESULT)
        if (completion === 'resolve') {
          pending.resolve({ ...RESULT, documentDigest: 'stale-document' })
        } else {
          pending.reject(new DesktopSupabaseBackendReviewError('review-stale'))
        }
        await first
        expect(review.state.value).toBe('ready')
        expect(review.error.value).toBeNull()
        expect(review.result.value).toBe(RESULT)
        expect(calls).toBe(2)
      } finally {
        pending.resolve(RESULT)
        await first
        scope.stop()
      }
    }
  )
})
