// Supabase deployment-domain acceptance tests.
import { describe, expect, test } from 'bun:test'

import { createSupabaseInspectedMigrationSnapshot } from '@open-pencil/compiler/backend'
import { digestCanonicalManifest } from '@open-pencil/scene-graph/signed-manifest'

import {
  createSupabaseBackendRelease,
  type SupabaseBackendReleaseReviewArtifactV1,
  type SupabaseBackendReleaseSnapshotRequest
} from '@/app/plugins/host/deployment/supabase/backend-release'

import {
  prepared,
  ownerApplication,
  emptyInspection,
  baseOptions,
  documentDigest,
  CREDENTIAL_REF,
  NOW
} from '#tests/helpers/plugins/deployment/supabase/backend-release/fixture'

describe('Supabase Backend Host Release review bridge', () => {
  test('exposes an independent review artifact then fails closed before dispatch', async () => {
    const { build, backendProvider } = await prepared(ownerApplication())
    const snapshot = await createSupabaseInspectedMigrationSnapshot(emptyInspection())
    const calls: string[] = []
    const transitions: string[] = []
    let visibleArtifact!: SupabaseBackendReleaseReviewArtifactV1
    let snapshotRequest!: SupabaseBackendReleaseSnapshotRequest
    const options = baseOptions(build, backendProvider, snapshot)
    const bridge = createSupabaseBackendRelease({
      ...options,
      documentDigest: await documentDigest(),
      async revalidateLocalAuthority({ stage }) {
        calls.push(`local-authority:${stage}`)
      },
      async snapshotProvider(input) {
        calls.push('snapshot')
        snapshotRequest = input
        return options.snapshotProvider(input)
      },
      reviewBackendRelease({ artifact }) {
        calls.push('backend-review')
        visibleArtifact = artifact
        return true
      },
      confirmBackendRelease({ artifact }) {
        calls.push('backend-confirm')
        expect(artifact).toBe(visibleArtifact)
        return []
      }
    })

    const state = await bridge.run({
      releaseId: 'supabase-release-1',
      planId: 'supabase-plan-1',
      receiptId: 'supabase-receipt-1',
      onTransition: (transition) => transitions.push(transition.phase)
    })

    expect(calls).toEqual([
      'local-authority:initial',
      'snapshot',
      'backend-review',
      'backend-confirm'
    ])
    expect(snapshotRequest?.requiredCredentialRefs).toEqual([CREDENTIAL_REF])
    expect(visibleArtifact?.inspectedReview.manifest.reviewReady).toBe(true)
    expect(visibleArtifact?.inspectedReview.sql).toContain('CREATE TABLE "public"."notes"')
    expect(visibleArtifact?.manifest).toMatchObject({
      compiler: {
        planDigest: build.plan.planDigest,
        emissionManifestDigest: build.emission.manifestDigest
      },
      backendProvider,
      remoteAuthority: {
        projectRef: 'project-ref-1',
        accountId: 'account-1',
        grantGeneration: 'grant-1',
        inspectedSchemaDigest: snapshot.inspectedSchemaDigest
      },
      inspectedReview: { manifestDigest: visibleArtifact?.inspectedReview.manifestDigest }
    })
    expect(state.artifacts?.schemaArtifactDigest).toBe(visibleArtifact?.manifestDigest)
    expect(state).toMatchObject({
      phase: 'receipt',
      outcome: 'failed',
      dispatch: 'not-dispatched',
      automaticRetryAllowed: false,
      releaseReady: false
    })
    expect(state.receipt).toMatchObject({
      receiptId: 'supabase-receipt-1',
      outcome: 'failed',
      requiredEnvironmentNames: ['SUPABASE_URL'],
      requiredCredentialRefs: [CREDENTIAL_REF],
      remoteOperationIds: [],
      failure: { code: 'supabase-live-apply-unavailable', outcomeUnknown: false }
    })
    expect(transitions).not.toContain('verify')
    expect(JSON.stringify({ artifact: visibleArtifact, receipt: state.receipt })).not.toContain(
      'supabase-service-role-secret'
    )
  })

  test('automatically cancels a blocked inspected review even when the callback approves', async () => {
    const { build, backendProvider } = await prepared(ownerApplication())
    const snapshot = await createSupabaseInspectedMigrationSnapshot({
      ...emptyInspection(),
      defaultPrivileges: [
        {
          schema: 'public',
          objectKind: 'table',
          grantor: 'postgres',
          grantee: 'authenticated',
          privilege: 'SELECT',
          isGrantable: false,
          source: 'openpencil'
        }
      ]
    })
    let reviewCalls = 0
    let confirmCalls = 0
    const bridge = createSupabaseBackendRelease({
      ...baseOptions(build, backendProvider, snapshot),
      documentDigest: await documentDigest(),
      reviewBackendRelease({ artifact }) {
        reviewCalls += 1
        expect(artifact.inspectedReview.manifest.reviewReady).toBe(false)
        return true
      },
      confirmBackendRelease() {
        confirmCalls += 1
        return []
      }
    })

    const state = await bridge.run({
      releaseId: 'supabase-release-blocked',
      planId: 'supabase-plan-blocked',
      receiptId: 'supabase-receipt-blocked'
    })

    expect(reviewCalls).toBe(1)
    expect(confirmCalls).toBe(0)
    expect(state).toMatchObject({
      phase: 'receipt',
      outcome: 'cancelled',
      dispatch: 'not-dispatched',
      failureCode: 'review-denied'
    })
    expect(state.receipt).toMatchObject({
      outcome: 'cancelled',
      failure: { code: 'review-denied', outcomeUnknown: false }
    })
  })

  test('revalidates live local authority before inspection and fails before remote snapshot use', async () => {
    const { build, backendProvider } = await prepared(ownerApplication())
    const snapshot = await createSupabaseInspectedMigrationSnapshot(emptyInspection())
    let snapshotCalls = 0
    let reviewCalls = 0
    const options = baseOptions(build, backendProvider, snapshot)
    const bridge = createSupabaseBackendRelease({
      ...options,
      documentDigest: await documentDigest(),
      revalidateLocalAuthority({ stage }) {
        expect(stage).toBe('initial')
        throw new Error('live-local-authority-stale')
      },
      async snapshotProvider(input) {
        snapshotCalls += 1
        return options.snapshotProvider(input)
      },
      reviewBackendRelease() {
        reviewCalls += 1
        return true
      },
      confirmBackendRelease() {
        return []
      }
    })

    await expect(
      bridge.run({
        releaseId: 'supabase-release-local-stale',
        planId: 'supabase-plan-local-stale',
        receiptId: 'supabase-receipt-local-stale'
      })
    ).rejects.toThrow('live-local-authority-stale')
    expect(snapshotCalls).toBe(0)
    expect(reviewCalls).toBe(0)
  })

  test('rejects a snapshot from a different Supabase project before review', async () => {
    const { build, backendProvider } = await prepared(ownerApplication())
    const snapshot = await createSupabaseInspectedMigrationSnapshot(
      emptyInspection('different-project')
    )
    let reviewCalls = 0
    const bridge = createSupabaseBackendRelease({
      ...baseOptions(build, backendProvider, snapshot),
      documentDigest: await documentDigest(),
      reviewBackendRelease() {
        reviewCalls += 1
        return true
      },
      confirmBackendRelease() {
        return []
      }
    })

    await expect(
      bridge.run({
        releaseId: 'supabase-release-mismatch',
        planId: 'supabase-plan-mismatch',
        receiptId: 'supabase-receipt-mismatch'
      })
    ).rejects.toThrow('different project authority')
    expect(reviewCalls).toBe(0)
  })

  test('rejects forged Host publisher and permission authority without echoing input', async () => {
    const { build, backendProvider } = await prepared(ownerApplication())
    const snapshot = await createSupabaseInspectedMigrationSnapshot(emptyInspection())
    const publisherCanary = 'forged-publisher-secret-canary'
    const permissionCanary = 'supabase-service-role-secret'
    const forgedPublisher = structuredClone(backendProvider)
    Reflect.set(forgedPublisher, 'publisherId', publisherCanary)
    const forgedSelection = structuredClone(build.request.selection)
    Reflect.set(forgedSelection, 'permissions', [permissionCanary])
    const forgedPermissionBuild = {
      ...build,
      request: { ...build.request, selection: forgedSelection }
    }
    const common = {
      ...baseOptions(build, backendProvider, snapshot),
      documentDigest: await documentDigest(),
      reviewBackendRelease: () => true,
      confirmBackendRelease: () => []
    }

    const constructionErrors: Error[] = []
    for (const candidate of [
      { ...common, backendProvider: forgedPublisher },
      { ...common, build: forgedPermissionBuild }
    ]) {
      try {
        createSupabaseBackendRelease(candidate)
      } catch (cause) {
        if (cause instanceof Error) constructionErrors.push(cause)
      }
    }

    expect(constructionErrors).toHaveLength(2)
    expect(constructionErrors.every((error) => error instanceof TypeError)).toBe(true)
    expect(constructionErrors[0]?.message).toContain('Host selection')
    expect(constructionErrors[1]?.message).toContain('Host selection')
    expect(JSON.stringify(constructionErrors.map((error) => error.message))).not.toContain(
      publisherCanary
    )
    expect(JSON.stringify(constructionErrors.map((error) => error.message))).not.toContain(
      permissionCanary
    )
  })

  test('snapshots mutable options and callbacks before any asynchronous release work', async () => {
    const { build, backendProvider } = await prepared(ownerApplication())
    const snapshot = await createSupabaseInspectedMigrationSnapshot(emptyInspection())
    const originalDocumentDigest = await documentDigest()
    const originalCalls: string[] = []
    const replacementCalls: string[] = []
    let snapshotRequest!: SupabaseBackendReleaseSnapshotRequest
    let visibleArtifact!: SupabaseBackendReleaseReviewArtifactV1
    const mutableOptions = {
      ...baseOptions(build, backendProvider, snapshot),
      documentDigest: originalDocumentDigest,
      snapshotProvider(input: SupabaseBackendReleaseSnapshotRequest) {
        originalCalls.push('snapshot')
        snapshotRequest = input
        return {
          snapshot,
          expectedInspectedSchemaDigest: snapshot.inspectedSchemaDigest
        }
      },
      reviewBackendRelease({ artifact }: { artifact: SupabaseBackendReleaseReviewArtifactV1 }) {
        originalCalls.push('review')
        visibleArtifact = artifact
        return true
      },
      confirmBackendRelease() {
        originalCalls.push('confirm')
        return []
      }
    }
    const bridge = createSupabaseBackendRelease(mutableOptions)

    Reflect.set(mutableOptions, 'build', null)
    Reflect.set(mutableOptions, 'documentDigest', await digestCanonicalManifest({ mutated: true }))
    Reflect.set(mutableOptions, 'compilerVersion', 'mutated-compiler')
    Reflect.set(mutableOptions, 'environment', 'production')
    Reflect.set(mutableOptions, 'projectRef', 'mutated-project')
    Reflect.set(mutableOptions, 'accountId', 'mutated-account')
    Reflect.set(mutableOptions, 'grantGeneration', 'mutated-grant')
    Reflect.set(mutableOptions, 'snapshotProvider', () => {
      replacementCalls.push('snapshot')
      throw new Error('replacement snapshot callback must remain unreachable')
    })
    Reflect.set(mutableOptions, 'reviewBackendRelease', () => {
      replacementCalls.push('review')
      return false
    })
    Reflect.set(mutableOptions, 'confirmBackendRelease', () => {
      replacementCalls.push('confirm')
      return null
    })
    Reflect.set(mutableOptions, 'now', () => '2099-01-01T00:00:00.000Z')

    const state = await bridge.run({
      releaseId: 'supabase-release-option-snapshot',
      planId: 'supabase-plan-option-snapshot',
      receiptId: 'supabase-receipt-option-snapshot'
    })

    expect(originalCalls).toEqual(['snapshot', 'review', 'confirm'])
    expect(replacementCalls).toEqual([])
    expect(snapshotRequest).toMatchObject({
      projectRef: 'project-ref-1',
      accountId: 'account-1'
    })
    expect(visibleArtifact?.manifest).toMatchObject({
      documentDigest: originalDocumentDigest,
      compilerVersion: '0.15.0',
      environment: 'staging',
      compiler: {
        planDigest: build.plan.planDigest,
        emissionManifestDigest: build.emission.manifestDigest
      },
      remoteAuthority: {
        projectRef: 'project-ref-1',
        accountId: 'account-1',
        grantGeneration: 'grant-1'
      }
    })
    expect(state.plan?.authority).toMatchObject({
      documentDigest: originalDocumentDigest,
      compilerVersion: '0.15.0',
      environment: 'staging',
      projectId: 'project-ref-1',
      accountId: 'account-1',
      grantGeneration: 'grant-1'
    })
    expect(state.review?.reviewedAt).toBe(NOW)
    expect(state).toMatchObject({
      phase: 'receipt',
      outcome: 'failed',
      dispatch: 'not-dispatched'
    })
  })
})
