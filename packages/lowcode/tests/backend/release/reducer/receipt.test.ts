import { describe, expect, test } from 'bun:test'

import {
  assessFrontendDeployment,
  backendReleaseSingleFlightKey,
  createBackendReleaseReceipt,
  reduceBackendReleaseState,
  validateBackendReleaseReceipt
} from '@open-pencil/lowcode/backend'

import { fixturePlan, advanceToApply, required, NOW, passedGates, digest } from './fixture'

describe('Backend Release receipt and production gates', () => {
  test('maps post-dispatch timeout to outcome-unknown and records no secret-bearing receipt fields', async () => {
    const plan = await fixturePlan()
    let state = await advanceToApply(plan)
    state = reduceBackendReleaseState(state, {
      type: 'apply-reinspection-completed',
      snapshot: { planDigest: plan.planDigest, authority: plan.authority }
    })
    state = reduceBackendReleaseState(state, {
      type: 'apply-dispatched',
      planDigest: plan.planDigest,
      singleFlightKey: backendReleaseSingleFlightKey(
        plan,
        required(state.artifacts, 'release artifacts')
      ),
      dispatchedAt: NOW
    })
    state = reduceBackendReleaseState(state, {
      type: 'apply-error',
      planDigest: plan.planDigest,
      kind: 'timeout',
      code: 'provider-timeout',
      occurredAt: NOW,
      remoteOperationIds: ['remote-op-1']
    })
    expect(state).toMatchObject({
      phase: 'receipt',
      outcome: 'outcome-unknown',
      automaticRetryAllowed: false,
      reconcileRequired: true,
      backendDeploymentRequired: true
    })

    const receipt = createBackendReleaseReceipt(state, { receiptId: 'receipt-1' })
    expect(validateBackendReleaseReceipt(receipt).ok).toBe(true)
    const serialized = JSON.stringify(receipt)
    expect(serialized).not.toContain('Verified snapshot created')
    expect(serialized).not.toContain('Restore snapshot')
    expect(serialized).not.toContain('secretValue')
    expect(receipt.failure).toEqual({ code: 'provider-timeout', outcomeUnknown: true })

    const unsafe = { ...receipt, secretValue: 'must-not-be-recorded' }
    expect(validateBackendReleaseReceipt(unsafe).ok).toBe(false)
  })

  test('blocks production receipt on unknown gates and succeeds only after all gates pass', async () => {
    const plan = await fixturePlan()
    let applied = await advanceToApply(plan)
    applied = reduceBackendReleaseState(applied, {
      type: 'apply-reinspection-completed',
      snapshot: { planDigest: plan.planDigest, authority: plan.authority }
    })
    applied = reduceBackendReleaseState(applied, {
      type: 'apply-dispatched',
      planDigest: plan.planDigest,
      singleFlightKey: backendReleaseSingleFlightKey(
        plan,
        required(applied.artifacts, 'release artifacts')
      ),
      dispatchedAt: NOW
    })
    applied = reduceBackendReleaseState(applied, {
      type: 'apply-completed',
      planDigest: plan.planDigest,
      remoteOperationIds: ['remote-op-1'],
      completedAt: NOW
    })

    const blocked = reduceBackendReleaseState(applied, {
      type: 'verification-completed',
      planDigest: plan.planDigest,
      gates: [],
      verifiedAt: NOW
    })
    expect(blocked).toMatchObject({ outcome: 'blocked', releaseReady: false })
    expect(
      blocked.gates.find((gate) => gate.gate === 'target-capabilities-supported')
    ).toMatchObject({ status: 'unknown' })

    const succeeded = reduceBackendReleaseState(applied, {
      type: 'verification-completed',
      planDigest: plan.planDigest,
      gates: await passedGates(),
      verifiedAt: NOW
    })
    expect(succeeded).toMatchObject({
      phase: 'receipt',
      outcome: 'succeeded',
      releaseReady: true,
      backendDeploymentRequired: false
    })
    const receipt = createBackendReleaseReceipt(succeeded, { receiptId: 'receipt-success' })
    const recorded = reduceBackendReleaseState(succeeded, {
      type: 'receipt-recorded',
      receipt
    })
    expect(recorded.receipt?.receiptId).toBe('receipt-success')

    const substitutedOperationDigest = await digest('substituted-operation')
    const substitutedReceipts = [
      {
        ...receipt,
        backendProvider: {
          ...receipt.backendProvider,
          packageDigest: `sha256:${await digest('substituted-package')}`
        }
      },
      {
        ...receipt,
        artifacts: {
          ...receipt.artifacts,
          schemaArtifactDigest: await digest('substituted-schema-artifact')
        }
      },
      {
        ...receipt,
        migration: {
          ...receipt.migration,
          operations: receipt.migration.operations.map((operation, index) =>
            index === 0 ? { ...operation, checksum: substitutedOperationDigest } : operation
          )
        }
      }
    ]
    for (const substituted of substitutedReceipts) {
      expect(validateBackendReleaseReceipt(substituted).ok).toBe(true)
      expect(() =>
        reduceBackendReleaseState(succeeded, {
          type: 'receipt-recorded',
          receipt: substituted
        })
      ).toThrow('does not bind this release state')
    }
  })

  test('never reports a frontend-only deployment as a complete application release', () => {
    expect(
      assessFrontendDeployment({
        frontendHostingProvider: 'static-host',
        backendProvider: 'fake-provider',
        frontendDeployed: true,
        backendRequired: true,
        backendDeployed: false
      })
    ).toEqual({
      frontendHostingProvider: 'static-host',
      backendProvider: 'fake-provider',
      frontendDeployed: true,
      backendDeploymentRequired: true,
      applicationReleaseComplete: false
    })
  })
})
