import { describe, expect, test } from 'bun:test'

import { digestBackendApplication } from '@open-pencil/lowcode/backend'

import { verifySupabaseStagingRelease } from '@/app/plugins/host/deployment/supabase/staging-verifier'

import {
  verificationInput,
  NOW,
  verificationInputFor,
  application,
  PROVIDER,
  includedCapability,
  receiptApplication,
  receiptProvider,
  EDGE_ARTIFACT_DIGEST,
  edgeReceipt,
  STORAGE_POLICY_DIGEST,
  storageReceipt
} from '#tests/helpers/plugins/deployment/supabase/staging-verifier/fixture'

describe('Supabase staging catalog verifier', () => {
  test('emits complete digest-bound evidence for a no-drift migration-only target', async () => {
    const result = await verifySupabaseStagingRelease(await verificationInput())

    expect(result.schemaApplied).toBe(true)
    expect(result.gates).toHaveLength(10)
    expect(result.gates.every((gate) => gate.status === 'passed')).toBe(true)
    expect(result.gates.every((gate) => gate.checkedAt === NOW)).toBe(true)
    expect(result.gates.every((gate) => gate.evidenceDigest?.length === 43)).toBe(true)
  })

  test('fails schema gates when the post-Apply catalog still has the baseline model', async () => {
    const result = await verifySupabaseStagingRelease(await verificationInput(true))
    const byId = new Map(result.gates.map((gate) => [gate.gate, gate]))

    expect(result.schemaApplied).toBe(false)
    expect(byId.get('migration-applied')?.status).toBe('failed')
    expect(byId.get('schema-drift-none')?.status).toBe('failed')
    expect(byId.get('backend-health-check')?.status).toBe('passed')
  })

  test('fails Provider authority when it is malformed, differs from review, or lacks a required capability', async () => {
    const malformed = await verifySupabaseStagingRelease(
      await verificationInputFor(application(), {
        backendProvider: { ...PROVIDER, outputKinds: ['schema'] },
        reviewedBackendProvider: PROVIDER
      })
    )
    expect(malformed.gates.find((gate) => gate.gate === 'provider-authority-valid')?.status).toBe(
      'failed'
    )

    const changed = await verifySupabaseStagingRelease(
      await verificationInputFor(application(), {
        backendProvider: PROVIDER,
        reviewedBackendProvider: {
          ...PROVIDER,
          packageDigest: `app-bundle-sha256:${`${'B'.repeat(42)}A`}`
        }
      })
    )
    expect(changed.gates.find((gate) => gate.gate === 'provider-authority-valid')?.status).toBe(
      'failed'
    )

    const unsupported = await verifySupabaseStagingRelease(
      await verificationInputFor(application(), {
        capabilities: [includedCapability('storage.objects')]
      })
    )
    expect(unsupported.gates.find((gate) => gate.gate === 'provider-authority-valid')?.status).toBe(
      'failed'
    )
  })

  test('passes Edge deployment, authenticated health, secret, and every private Storage rule from exact receipts', async () => {
    const app = receiptApplication()
    const provider = receiptProvider()
    const applicationDigest = await digestBackendApplication(app)
    const input = await verificationInputFor(app, {
      backendProvider: provider,
      capabilities: [includedCapability('server.functions'), includedCapability('storage.objects')],
      requiredEnvironmentNames: ['EMAIL_API_TOKEN'],
      expectedEdgeFunctionArtifactDigest: EDGE_ARTIFACT_DIGEST,
      edgeFunctionReceipt: await edgeReceipt(provider),
      expectedStoragePolicyArtifactDigest: STORAGE_POLICY_DIGEST,
      storageIsolationReceipts: [
        storageReceipt(provider, applicationDigest, 'owner-files'),
        storageReceipt(provider, applicationDigest, 'owner-avatars')
      ]
    })
    const result = await verifySupabaseStagingRelease(input)
    const byId = new Map(result.gates.map((gate) => [gate.gate, gate]))

    expect(byId.get('server-workflows-deployed')?.status).toBe('passed')
    expect(byId.get('required-secrets-present')?.status).toBe('passed')
    expect(byId.get('storage-policy-verified')?.status).toBe('passed')
    expect(byId.get('backend-health-check')?.status).toBe('passed')
    expect(byId.get('server-workflows-deployed')?.evidenceDigest).toHaveLength(43)
    expect(byId.get('storage-policy-verified')?.evidenceDigest).toHaveLength(43)
  })

  test('rejects replayed receipts that are not bound to exact operation IDs and time window', async () => {
    const app = receiptApplication()
    const provider = receiptProvider()
    const applicationDigest = await digestBackendApplication(app)
    const edge = await edgeReceipt(provider)
    const storage = [
      storageReceipt(provider, applicationDigest, 'owner-files'),
      storageReceipt(provider, applicationDigest, 'owner-avatars')
    ]
    const result = await verifySupabaseStagingRelease(
      await verificationInputFor(app, {
        backendProvider: provider,
        capabilities: [
          includedCapability('server.functions'),
          includedCapability('storage.objects')
        ],
        requiredEnvironmentNames: ['EMAIL_API_TOKEN'],
        expectedEdgeFunctionArtifactDigest: EDGE_ARTIFACT_DIGEST,
        edgeFunctionReceipt: edge,
        expectedStoragePolicyArtifactDigest: STORAGE_POLICY_DIGEST,
        storageIsolationReceipts: storage,
        checkedAt: '2026-09-02T02:00:02.000Z',
        receiptAuthority: {
          startedAt: '2026-09-02T02:00:01.000Z',
          edgeFunctionReleaseId: 'different-edge-release',
          storageVerificationIds: storage.map((receipt, index) => ({
            bucketId: receipt.bucketId,
            ruleId: receipt.ruleId,
            verificationId: index === 0 ? 'different-storage-verification' : receipt.verificationId
          }))
        }
      })
    )
    const byId = new Map(result.gates.map((gate) => [gate.gate, gate]))

    expect(byId.get('server-workflows-deployed')?.status).toBe('failed')
    expect(byId.get('backend-health-check')?.status).toBe('failed')
    expect(byId.get('storage-policy-verified')?.status).toBe('failed')
  })
})
