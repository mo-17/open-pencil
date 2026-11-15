import { describe, expect, test } from 'bun:test'

import {
  backendReleaseDispatchScopeKey,
  backendReleaseSingleFlightKey,
  createBackendReleaseState,
  reduceBackendReleaseState
} from '@open-pencil/lowcode/backend'

import { stripeSecretCanary } from '../fixture'
import {
  fixturePlan,
  advanceToReview,
  NOW,
  advanceToApply,
  required,
  passedGates,
  digest
} from './reducer/fixture'

describe('Backend Release pure reducer and receipt', () => {
  test('rejects an unverified plan with tampered migration and unchanged digest', async () => {
    const plan = await fixturePlan()
    const tampered = {
      ...structuredClone(plan),
      migration: {
        ...structuredClone(plan.migration),
        operations: plan.migration.operations.map((operation, index) =>
          index === 0 ? { ...operation, kind: 'rewrite-data' } : operation
        )
      }
    }
    let state = createBackendReleaseState('tampered-release')
    state = reduceBackendReleaseState(state, {
      type: 'inspection-completed',
      authority: plan.authority
    })
    expect(() =>
      Reflect.apply(reduceBackendReleaseState, undefined, [
        state,
        { type: 'plan-created', plan: tampered }
      ])
    ).toThrow('digest-verified and deeply frozen')
  })

  test('rejects false confirmations and accessor or extension data at reducer boundaries', async () => {
    const plan = await fixturePlan()
    const reviewState = await advanceToReview(plan)
    const destructiveOperationIds = plan.migration.operations
      .filter((operation) => operation.risk === 'destructive')
      .map((operation) => operation.operationId)
    expect(destructiveOperationIds.length).toBeGreaterThan(0)
    const review = {
      planDigest: plan.planDigest,
      reviewedAt: NOW,
      destructiveOperationIds,
      backupRequired: true
    }
    expect(() =>
      Reflect.apply(reduceBackendReleaseState, undefined, [
        reviewState,
        {
          type: 'review-completed',
          review: { ...review, secretValue: 'must-not-enter-state' }
        }
      ])
    ).toThrow('unsupported fields')

    let reviewGetterCalls = 0
    const accessorReview = { ...review }
    Object.defineProperty(accessorReview, 'reviewedAt', {
      enumerable: true,
      get() {
        reviewGetterCalls++
        return NOW
      }
    })
    expect(() =>
      Reflect.apply(reduceBackendReleaseState, undefined, [
        reviewState,
        { type: 'review-completed', review: accessorReview }
      ])
    ).toThrow('enumerable data property')
    expect(reviewGetterCalls).toBe(0)

    const confirmState = reduceBackendReleaseState(reviewState, {
      type: 'review-completed',
      review
    })
    const destructiveOperationId = destructiveOperationIds[0]
    if (!destructiveOperationId) throw new Error('Fixture requires a destructive operation')
    const confirmation = {
      planDigest: plan.planDigest,
      operationId: destructiveOperationId,
      confirmed: true as const,
      backendProviderId: plan.authority.backendProvider.providerId,
      backupDescription: 'Verified snapshot created before dispatch.',
      providerRecoveryDescription: 'Restore the provider snapshot, then inspect drift.',
      confirmedAt: NOW
    }
    for (const substituted of [
      { ...confirmation, confirmed: false },
      { ...confirmation, secretValue: 'must-not-enter-state' },
      {
        ...confirmation,
        backupDescription: stripeSecretCanary('0123456789abcdefghijklmnopqrstuvwxyz')
      },
      { ...confirmation, confirmedAt: '2026-02-30T00:00:00Z' }
    ]) {
      expect(() =>
        Reflect.apply(reduceBackendReleaseState, undefined, [
          confirmState,
          {
            type: 'release-confirmed',
            planDigest: plan.planDigest,
            confirmations: [substituted]
          }
        ])
      ).toThrow()
    }
    const sparseConfirmations: unknown[] = []
    sparseConfirmations.length = 1
    expect(() =>
      Reflect.apply(reduceBackendReleaseState, undefined, [
        confirmState,
        {
          type: 'release-confirmed',
          planDigest: plan.planDigest,
          confirmations: sparseConfirmations
        }
      ])
    ).toThrow('enumerable data property')

    let confirmationGetterCalls = 0
    const accessorConfirmation = { ...confirmation }
    Object.defineProperty(accessorConfirmation, 'backupDescription', {
      enumerable: true,
      get() {
        confirmationGetterCalls++
        return confirmation.backupDescription
      }
    })
    expect(() =>
      Reflect.apply(reduceBackendReleaseState, undefined, [
        confirmState,
        {
          type: 'release-confirmed',
          planDigest: plan.planDigest,
          confirmations: [accessorConfirmation]
        }
      ])
    ).toThrow('enumerable data property')
    expect(confirmationGetterCalls).toBe(0)

    let verifyState = await advanceToApply(plan)
    verifyState = reduceBackendReleaseState(verifyState, {
      type: 'apply-reinspection-completed',
      snapshot: { planDigest: plan.planDigest, authority: plan.authority }
    })
    verifyState = reduceBackendReleaseState(verifyState, {
      type: 'apply-dispatched',
      planDigest: plan.planDigest,
      singleFlightKey: backendReleaseSingleFlightKey(
        plan,
        required(verifyState.artifacts, 'release artifacts')
      ),
      dispatchedAt: NOW
    })
    verifyState = reduceBackendReleaseState(verifyState, {
      type: 'apply-completed',
      planDigest: plan.planDigest,
      remoteOperationIds: [],
      completedAt: NOW
    })
    const passed = await passedGates()
    const gatesWithExtension = passed.map((gate, index) =>
      index === 0 ? { ...gate, secretValue: 'must-not-enter-state' } : gate
    )
    expect(() =>
      Reflect.apply(reduceBackendReleaseState, undefined, [
        verifyState,
        {
          type: 'verification-completed',
          planDigest: plan.planDigest,
          gates: gatesWithExtension,
          verifiedAt: NOW
        }
      ])
    ).toThrow('unsupported fields')

    let gateGetterCalls = 0
    const accessorGate = { ...passed[0] }
    Object.defineProperty(accessorGate, 'status', {
      enumerable: true,
      get() {
        gateGetterCalls++
        return 'passed'
      }
    })
    expect(() =>
      Reflect.apply(reduceBackendReleaseState, undefined, [
        verifyState,
        {
          type: 'verification-completed',
          planDigest: plan.planDigest,
          gates: [accessorGate, ...passed.slice(1)],
          verifiedAt: NOW
        }
      ])
    ).toThrow('enumerable data property')
    expect(gateGetterCalls).toBe(0)
  })

  test('rejects accessor, symbol, prototype, and sparse data across every event envelope', () => {
    const state = createBackendReleaseState('event-envelope-release')
    const eventFields = [
      ['inspection-completed', 'authority'],
      ['plan-created', 'plan'],
      ['artifacts-emitted', 'artifacts'],
      ['review-completed', 'review'],
      ['release-confirmed', 'confirmations'],
      ['apply-reinspection-completed', 'snapshot'],
      ['apply-dispatched', 'dispatchedAt'],
      ['apply-completed', 'remoteOperationIds'],
      ['apply-reconciled', 'reconciledAt'],
      ['apply-error', 'occurredAt'],
      ['release-error', 'occurredAt'],
      ['cancel-requested', 'cancelledAt'],
      ['verification-completed', 'gates'],
      ['receipt-recorded', 'receipt']
    ] as const
    let getterCalls = 0
    const hostileGetter = () => {
      getterCalls++
      return null
    }
    for (const [type, field] of eventFields) {
      const hostile = { type }
      Object.defineProperty(hostile, field, {
        enumerable: true,
        get: hostileGetter
      })
      expect(() => Reflect.apply(reduceBackendReleaseState, undefined, [state, hostile])).toThrow(
        'enumerable data property'
      )
    }
    expect(getterCalls).toBe(0)

    const symbolEvent = {
      type: 'cancel-requested',
      reasonCode: 'operator-cancelled',
      cancelledAt: NOW
    }
    Object.defineProperty(symbolEvent, Symbol('secret'), { enumerable: true, value: 'hidden' })
    expect(() => Reflect.apply(reduceBackendReleaseState, undefined, [state, symbolEvent])).toThrow(
      'symbol keys'
    )

    const inheritedEvent = {
      type: 'cancel-requested',
      reasonCode: 'operator-cancelled',
      cancelledAt: NOW
    }
    Object.setPrototypeOf(inheritedEvent, { inherited: true })
    expect(() =>
      Reflect.apply(reduceBackendReleaseState, undefined, [state, inheritedEvent])
    ).toThrow('plain data object')
  })

  test('permits safe pre-dispatch cancel but rejects cancellation after dispatch', async () => {
    const plan = await fixturePlan()
    const beforeDispatch = await advanceToApply(plan)
    const cancelled = reduceBackendReleaseState(beforeDispatch, {
      type: 'cancel-requested',
      reasonCode: 'operator-cancelled',
      cancelledAt: NOW
    })
    expect(cancelled).toMatchObject({
      phase: 'receipt',
      outcome: 'cancelled',
      dispatch: 'not-dispatched',
      automaticRetryAllowed: false
    })

    let dispatched = reduceBackendReleaseState(beforeDispatch, {
      type: 'apply-reinspection-completed',
      snapshot: { planDigest: plan.planDigest, authority: plan.authority }
    })
    dispatched = reduceBackendReleaseState(dispatched, {
      type: 'apply-dispatched',
      planDigest: plan.planDigest,
      singleFlightKey: backendReleaseSingleFlightKey(
        plan,
        required(dispatched.artifacts, 'release artifacts')
      ),
      dispatchedAt: NOW
    })
    expect(() =>
      reduceBackendReleaseState(dispatched, {
        type: 'cancel-requested',
        reasonCode: 'too-late',
        cancelledAt: NOW
      })
    ).toThrow('unknown remote outcome')
    expect(() =>
      reduceBackendReleaseState(dispatched, {
        type: 'release-error',
        planDigest: plan.planDigest,
        code: 'too-late',
        occurredAt: NOW
      })
    ).toThrow('post-dispatch failure')
  })

  test('requires fresh authority and a semantic project/account single-flight key', async () => {
    const plan = await fixturePlan()
    const state = await advanceToApply(plan)
    expect(() =>
      reduceBackendReleaseState(state, {
        type: 'apply-reinspection-completed',
        snapshot: {
          planDigest: plan.planDigest,
          authority: { ...plan.authority, target: 'stale-target' }
        }
      })
    ).toThrow('stale authority: target')

    const inspected = reduceBackendReleaseState(state, {
      type: 'apply-reinspection-completed',
      snapshot: { planDigest: plan.planDigest, authority: plan.authority }
    })
    expect(() =>
      reduceBackendReleaseState(inspected, {
        type: 'apply-dispatched',
        planDigest: plan.planDigest,
        singleFlightKey: 'backend-release-v1:wrong',
        dispatchedAt: NOW
      })
    ).toThrow('Single-flight key')
    const artifacts = required(inspected.artifacts, 'release artifacts')
    const key = backendReleaseSingleFlightKey(plan, artifacts)
    const dispatchScopeKey = backendReleaseDispatchScopeKey(plan)
    expect(key).toContain('project-1:account-1')
    expect(key).not.toContain('grant-1')
    expect(
      backendReleaseSingleFlightKey(
        {
          ...plan,
          planId: 'rebuilt-plan-id',
          planDigest: 'rebuilt-plan-digest',
          authority: { ...plan.authority, grantGeneration: 'rotated-grant' }
        },
        artifacts
      )
    ).toBe(key)
    const rebuilt = {
      ...plan,
      planId: 'rebuilt-plan-id',
      planDigest: 'rebuilt-plan-digest',
      authority: {
        ...plan.authority,
        grantGeneration: 'rotated-grant',
        environment: 'staging' as const,
        target: 'vue',
        documentDigest: await digest('changed-document')
      }
    }
    expect(backendReleaseSingleFlightKey(rebuilt, artifacts)).not.toBe(key)
    expect(
      backendReleaseSingleFlightKey(plan, {
        ...artifacts,
        schemaArtifactDigest: await digest('corrected-schema-artifact')
      })
    ).not.toBe(key)
    expect(backendReleaseDispatchScopeKey(rebuilt)).toBe(dispatchScopeKey)
    expect(
      backendReleaseDispatchScopeKey({
        ...plan,
        authority: { ...plan.authority, projectId: 'project-2' }
      })
    ).not.toBe(dispatchScopeKey)
  })
})
