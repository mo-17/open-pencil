// Supabase deployment-domain acceptance tests.
import { describe, expect, test } from 'bun:test'

import { createSupabaseInspectedMigrationSnapshot } from '@open-pencil/compiler/backend'

import {
  createSupabaseBackendRelease,
  type SupabaseBackendStagingApplyCapability
} from '@/app/plugins/host/deployment/supabase/backend-release'

import { prepared, ownerApplication, emptyInspection, baseOptions, documentDigest } from '#tests/helpers/plugins/deployment/supabase/backend-release/fixture'

describe('Supabase Backend Host Release staging lifecycle', () => {
  test('accepts only a literal true review decision', async () => {
    const { build, backendProvider } = await prepared(ownerApplication())
    const snapshot = await createSupabaseInspectedMigrationSnapshot(emptyInspection())
    let confirmCalls = 0
    const truthyOptions = {
      ...baseOptions(build, backendProvider, snapshot),
      documentDigest: await documentDigest(),
      reviewBackendRelease: () => true,
      confirmBackendRelease() {
        confirmCalls += 1
        return []
      }
    }
    Reflect.set(truthyOptions, 'reviewBackendRelease', () => 1)
    const bridge = createSupabaseBackendRelease(truthyOptions)

    const state = await bridge.run({
      releaseId: 'supabase-release-truthy-review',
      planId: 'supabase-plan-truthy-review',
      receiptId: 'supabase-receipt-truthy-review'
    })

    expect(confirmCalls).toBe(0)
    expect(state).toMatchObject({
      phase: 'receipt',
      outcome: 'cancelled',
      dispatch: 'not-dispatched',
      failureCode: 'review-denied'
    })
  })

  test('keeps repeat migrations reviewable but rejects them from live staging Apply', async () => {
    const application = ownerApplication()
    application.dataModel.entities = []
    application.dataModel.enums = [
      { id: 'note-status', name: 'note_status', values: ['draft', 'published'] }
    ]
    application.auth.identities = []
    application.auth.ownership = []
    application.auth.rowAccess = []
    application.workflows.workflows = []
    const { build, backendProvider } = await prepared(application)
    const snapshot = await createSupabaseInspectedMigrationSnapshot({
      ...emptyInspection(),
      currentModel: {
        version: 1,
        entities: [],
        enums: [{ id: 'note-status', name: 'note_status', values: ['draft'] }],
        relations: []
      },
      objects: [
        {
          kind: 'enum',
          schema: 'public',
          name: 'note_status',
          management: 'managed',
          openPencilId: 'note-status',
          values: ['draft'],
          address: { classOid: '1247', objectOid: '50000', subId: 0 }
        }
      ]
    })
    let expectedReviewArtifactDigest = ''
    let prepareApplyCalls = 0
    const stagingApply: SupabaseBackendStagingApplyCapability = {
      get expectedReviewArtifactDigest() {
        return expectedReviewArtifactDigest
      },
      async prepareApply() {
        prepareApplyCalls += 1
        throw new Error('repeat staging Apply must remain unreachable')
      },
      async reconcile() {
        return {
          outcome: 'outcome-unknown',
          code: 'repeat-staging-reconcile-unreachable',
          remoteOperationIds: []
        }
      }
    }
    const bridge = createSupabaseBackendRelease({
      ...baseOptions(build, backendProvider, snapshot),
      documentDigest: await documentDigest(),
      reviewBackendRelease({ artifact }) {
        expectedReviewArtifactDigest = artifact.manifestDigest
        expect(
          artifact.inspectedReview.manifest.migrationPlan.operations.map(
            (entry) => entry.operation.kind
          )
        ).toEqual(['add-enum-value'])
        return true
      },
      confirmBackendRelease: () => [],
      stagingApply
    })

    const state = await bridge.run({
      releaseId: 'supabase-release-repeat-staging',
      planId: 'supabase-plan-repeat-staging',
      receiptId: 'supabase-receipt-repeat-staging'
    })

    expect(prepareApplyCalls).toBe(0)
    expect(state).toMatchObject({
      phase: 'receipt',
      outcome: 'failed',
      dispatch: 'not-dispatched',
      receipt: {
        failure: { code: 'supabase-staging-apply-not-eligible', outcomeUnknown: false }
      }
    })
  })

  test('rejects concurrent runs and releases the active lifecycle in finally', async () => {
    const { build, backendProvider } = await prepared(ownerApplication())
    const snapshot = await createSupabaseInspectedMigrationSnapshot(emptyInspection())
    const options = baseOptions(build, backendProvider, snapshot)
    let releaseSnapshot: (() => void) | undefined
    const snapshotBarrier = new Promise<void>((resolve) => {
      releaseSnapshot = resolve
    })
    let markSnapshotStarted: (() => void) | undefined
    const snapshotStarted = new Promise<void>((resolve) => {
      markSnapshotStarted = resolve
    })
    let snapshotCalls = 0
    const bridge = createSupabaseBackendRelease({
      ...options,
      documentDigest: await documentDigest(),
      async snapshotProvider(input) {
        snapshotCalls += 1
        if (snapshotCalls === 1) {
          markSnapshotStarted?.()
          await snapshotBarrier
        }
        return options.snapshotProvider(input)
      },
      reviewBackendRelease: () => true,
      confirmBackendRelease: () => []
    })
    const first = bridge.run({
      releaseId: 'supabase-release-active-1',
      planId: 'supabase-plan-active-1',
      receiptId: 'supabase-receipt-active-1'
    })
    await snapshotStarted

    await expect(
      bridge.run({
        releaseId: 'supabase-release-active-2',
        planId: 'supabase-plan-active-2',
        receiptId: 'supabase-receipt-active-2'
      })
    ).rejects.toThrow('already active')
    releaseSnapshot?.()
    await first

    const afterCleanup = await bridge.run({
      releaseId: 'supabase-release-active-3',
      planId: 'supabase-plan-active-3',
      receiptId: 'supabase-receipt-active-3'
    })
    expect(afterCleanup.failureCode).toBe('supabase-live-apply-unavailable')
    expect(snapshotCalls).toBe(2)
  })
})
