import { describe, expect, test } from 'bun:test'

import { digestBackendApplication } from '@open-pencil/lowcode/backend'

import { verifySupabaseStagingRelease } from '@/app/plugins/host/deployment/supabase/staging-verifier'

import {
  receiptApplication,
  receiptProvider,
  verificationInputFor,
  includedCapability,
  EDGE_ARTIFACT_DIGEST,
  STORAGE_POLICY_DIGEST,
  edgeReceipt,
  EDGE_HEALTH_IDENTITY,
  EVIDENCE_DIGEST,
  NOW,
  storageReceipt
} from '#tests/helpers/plugins/deployment/supabase/staging-verifier/fixture'

describe('Supabase staging verification receipts', () => {
  test('keeps receipt-dependent gates unknown when live Edge and Storage evidence is absent', async () => {
    const app = receiptApplication()
    const provider = receiptProvider()
    const result = await verifySupabaseStagingRelease(
      await verificationInputFor(app, {
        backendProvider: provider,
        capabilities: [
          includedCapability('server.functions'),
          includedCapability('storage.objects')
        ],
        requiredEnvironmentNames: ['EMAIL_API_TOKEN'],
        expectedEdgeFunctionArtifactDigest: EDGE_ARTIFACT_DIGEST,
        expectedStoragePolicyArtifactDigest: STORAGE_POLICY_DIGEST
      })
    )
    const byId = new Map(result.gates.map((gate) => [gate.gate, gate]))

    expect(byId.get('server-workflows-deployed')?.status).toBe('unknown')
    expect(byId.get('required-secrets-present')?.status).toBe('unknown')
    expect(byId.get('storage-policy-verified')?.status).toBe('unknown')
    expect(byId.get('backend-health-check')?.status).toBe('unknown')
  })

  test('fails closed for stale authority, artifact, health, incomplete secrets, and partial Storage coverage', async () => {
    const app = receiptApplication()
    const provider = receiptProvider()
    const applicationDigest = await digestBackendApplication(app)
    const staleEdge = await edgeReceipt(provider, {
      projectRef: 'different-project',
      artifactDigest: 'X'.repeat(43),
      requiredSecretNames: ['SUPABASE_URL'],
      health: {
        status: 200,
        authenticated: true,
        healthy: true,
        healthIdentity: EDGE_HEALTH_IDENTITY,
        evidenceDigest: EVIDENCE_DIGEST,
        operationId: 'health-1',
        checkedAt: NOW
      }
    })
    if (!staleEdge.health) throw new TypeError('Expected edge health fixture.')
    Reflect.set(staleEdge.health, 'authenticated', false)
    const result = await verifySupabaseStagingRelease(
      await verificationInputFor(app, {
        backendProvider: provider,
        capabilities: [
          includedCapability('server.functions'),
          includedCapability('storage.objects')
        ],
        requiredEnvironmentNames: ['EMAIL_API_TOKEN'],
        expectedEdgeFunctionArtifactDigest: EDGE_ARTIFACT_DIGEST,
        edgeFunctionReceipt: staleEdge,
        expectedStoragePolicyArtifactDigest: STORAGE_POLICY_DIGEST,
        storageIsolationReceipts: [storageReceipt(provider, applicationDigest, 'owner-files')]
      })
    )
    const byId = new Map(result.gates.map((gate) => [gate.gate, gate]))

    expect(byId.get('server-workflows-deployed')?.status).toBe('failed')
    expect(byId.get('required-secrets-present')?.status).toBe('failed')
    expect(byId.get('backend-health-check')?.status).toBe('failed')
    expect(byId.get('storage-policy-verified')?.status).toBe('failed')
  })

  test('fails Storage verification for a receipt bound to another policy artifact', async () => {
    const app = receiptApplication()
    const provider = receiptProvider()
    const applicationDigest = await digestBackendApplication(app)
    const result = await verifySupabaseStagingRelease(
      await verificationInputFor(app, {
        backendProvider: provider,
        capabilities: [includedCapability('storage.objects')],
        expectedStoragePolicyArtifactDigest: STORAGE_POLICY_DIGEST,
        storageIsolationReceipts: [
          storageReceipt(provider, applicationDigest, 'owner-files'),
          storageReceipt(provider, applicationDigest, 'owner-avatars', {
            storagePolicyArtifactDigest: 'X'.repeat(43)
          })
        ]
      })
    )
    const storageGate = result.gates.find((gate) => gate.gate === 'storage-policy-verified')

    expect(storageGate?.status).toBe('failed')
  })

  test('does not let an Edge receipt prove host credential references', async () => {
    const app = receiptApplication()
    const provider = receiptProvider()
    const result = await verifySupabaseStagingRelease(
      await verificationInputFor(app, {
        backendProvider: provider,
        capabilities: [includedCapability('server.functions')],
        requiredEnvironmentNames: ['EMAIL_API_TOKEN'],
        requiredCredentialRefs: ['credential.123e4567-e89b-42d3-a456-426614174000'],
        expectedEdgeFunctionArtifactDigest: EDGE_ARTIFACT_DIGEST,
        edgeFunctionReceipt: await edgeReceipt(provider)
      })
    )
    const secretGate = result.gates.find((gate) => gate.gate === 'required-secrets-present')

    expect(secretGate?.status).toBe('unknown')
  })

  test('rejects future receipts and health evidence recorded after its deployment receipt', async () => {
    const app = receiptApplication()
    const provider = receiptProvider()
    const verifierTime = '2026-09-02T02:00:02.000Z'
    const healthAfterReceipt = await edgeReceipt(provider, {
      health: {
        status: 200,
        authenticated: true,
        healthy: true,
        healthIdentity: EDGE_HEALTH_IDENTITY,
        evidenceDigest: EVIDENCE_DIGEST,
        operationId: 'health-1',
        checkedAt: '2026-09-02T02:00:01.000Z'
      }
    })
    const healthResult = await verifySupabaseStagingRelease(
      await verificationInputFor(app, {
        backendProvider: provider,
        capabilities: [includedCapability('server.functions')],
        checkedAt: verifierTime,
        expectedEdgeFunctionArtifactDigest: EDGE_ARTIFACT_DIGEST,
        edgeFunctionReceipt: healthAfterReceipt
      })
    )
    expect(healthResult.gates.find((gate) => gate.gate === 'backend-health-check')?.status).toBe(
      'failed'
    )

    const futureReceiptResult = await verifySupabaseStagingRelease(
      await verificationInputFor(app, {
        backendProvider: provider,
        capabilities: [includedCapability('server.functions')],
        checkedAt: verifierTime,
        expectedEdgeFunctionArtifactDigest: EDGE_ARTIFACT_DIGEST,
        edgeFunctionReceipt: await edgeReceipt(provider, {
          recordedAt: '2026-09-02T02:00:03.000Z',
          health: {
            status: 200,
            authenticated: true,
            healthy: true,
            healthIdentity: EDGE_HEALTH_IDENTITY,
            evidenceDigest: EVIDENCE_DIGEST,
            operationId: 'health-1',
            checkedAt: '2026-09-02T02:00:03.000Z'
          }
        })
      })
    )
    expect(
      futureReceiptResult.gates.find((gate) => gate.gate === 'server-workflows-deployed')?.status
    ).toBe('failed')

    const applicationDigest = await digestBackendApplication(app)
    const storageResult = await verifySupabaseStagingRelease(
      await verificationInputFor(app, {
        backendProvider: provider,
        capabilities: [includedCapability('storage.objects')],
        checkedAt: verifierTime,
        expectedStoragePolicyArtifactDigest: STORAGE_POLICY_DIGEST,
        storageIsolationReceipts: [
          storageReceipt(provider, applicationDigest, 'owner-files', {
            checkedAt: '2026-09-02T02:00:03.000Z'
          }),
          storageReceipt(provider, applicationDigest, 'owner-avatars')
        ]
      })
    )
    expect(
      storageResult.gates.find((gate) => gate.gate === 'storage-policy-verified')?.status
    ).toBe('failed')
  })

  test('fails Storage when any bucket is public-read or any private rule lacks full CRUD/upsert coverage', async () => {
    const provider = receiptProvider()
    const publicApp = structuredClone(receiptApplication())
    publicApp.storage?.buckets.push({
      id: 'public-assets',
      name: 'public-assets',
      access: 'public-read',
      maxObjectBytes: 64,
      allowedMimeTypes: ['image/png'],
      pathRules: [
        {
          id: 'public-owner-files',
          prefix: ['users'],
          principal: { kind: 'owner' },
          operations: ['read', 'create', 'update', 'delete', 'upsert']
        }
      ]
    })
    const publicDigest = await digestBackendApplication(publicApp)
    const publicResult = await verifySupabaseStagingRelease(
      await verificationInputFor(publicApp, {
        backendProvider: provider,
        capabilities: [includedCapability('storage.objects')],
        expectedStoragePolicyArtifactDigest: STORAGE_POLICY_DIGEST,
        storageIsolationReceipts: [
          storageReceipt(provider, publicDigest, 'owner-files'),
          storageReceipt(provider, publicDigest, 'owner-avatars')
        ]
      })
    )
    expect(publicResult.gates.find((gate) => gate.gate === 'storage-policy-verified')?.status).toBe(
      'failed'
    )

    const incompleteApp = structuredClone(receiptApplication())
    const incompleteRule = incompleteApp.storage?.buckets[0]?.pathRules[1]
    if (!incompleteRule) throw new Error('Expected incomplete Storage rule fixture.')
    incompleteRule.operations = ['read']
    const incompleteDigest = await digestBackendApplication(incompleteApp)
    const incompleteResult = await verifySupabaseStagingRelease(
      await verificationInputFor(incompleteApp, {
        backendProvider: provider,
        capabilities: [includedCapability('storage.objects')],
        expectedStoragePolicyArtifactDigest: STORAGE_POLICY_DIGEST,
        storageIsolationReceipts: [storageReceipt(provider, incompleteDigest, 'owner-files')]
      })
    )
    expect(
      incompleteResult.gates.find((gate) => gate.gate === 'storage-policy-verified')?.status
    ).toBe('failed')
  })
})
