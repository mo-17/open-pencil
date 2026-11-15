import { describe, expect, test } from 'bun:test'

import { VERCEL_DEPLOYMENT_PLUGIN } from '@/app/plugins/host/deployment/contract'
import {
  createDeploymentPluginHostAdapter,
  type DeploymentPluginRunner
} from '@/app/plugins/host/deployment/provider'

import {
  resolver,
  successfulRunner,
  errorCode,
  editor,
  expectedReview,
  mutableEditor
} from '#tests/helpers/plugins/deployment/provider/fixture'

describe('reviewed deployment provider execution', () => {
  test('requires a saved document and a configured credential', async () => {
    const runnerCalls: unknown[][] = []
    const missingPath = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      resolver('token'),
      successfulRunner(runnerCalls)
    )
    expect(
      await errorCode(missingPath.execute(editor(''), {}, { confirm: async () => true }))
    ).toBe('saved-document-required')

    const missingCredential = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      resolver(null),
      successfulRunner(runnerCalls)
    )
    const savedStore = editor()
    expect(
      await errorCode(
        missingCredential.execute(
          savedStore,
          {},
          {
            confirm: async () => true,
            expectedReview: expectedReview(missingCredential, savedStore)
          }
        )
      )
    ).toBe('credential-missing')
    expect(runnerCalls).toEqual([])
  })

  test('fails closed when Save As changes the document after host review', async () => {
    const credentialCalls: string[] = []
    const runnerCalls: unknown[][] = []
    const adapter = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      resolver('token', credentialCalls),
      successfulRunner(runnerCalls)
    )
    const document = mutableEditor('/tmp/original.fig')
    const reviewed = adapter.review(document.store, {})

    document.setPath('/tmp/save-as.fig')
    expect(
      await errorCode(
        adapter.execute(
          document.store,
          {},
          {
            confirm: async () => true,
            expectedReview: reviewed
          }
        )
      )
    ).toBe('review-changed')
    expect(credentialCalls).toEqual([])
    expect(runnerCalls).toEqual([])
  })

  test('revalidates the reviewed document across confirmation and credential awaits', async () => {
    const confirmationCredentialCalls: string[] = []
    const confirmationRunnerCalls: unknown[][] = []
    const confirmationDocument = mutableEditor('/tmp/original.fig')
    const confirmationAdapter = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      resolver('token', confirmationCredentialCalls),
      successfulRunner(confirmationRunnerCalls)
    )
    const confirmationReview = confirmationAdapter.review(confirmationDocument.store, {})
    expect(
      await errorCode(
        confirmationAdapter.execute(
          confirmationDocument.store,
          {},
          {
            confirm: async () => {
              confirmationDocument.setPath('/tmp/changed-during-confirmation.fig')
              return true
            },
            expectedReview: confirmationReview
          }
        )
      )
    ).toBe('review-changed')
    expect(confirmationCredentialCalls).toEqual([])
    expect(confirmationRunnerCalls).toEqual([])

    const credentialRunnerCalls: unknown[][] = []
    const credentialDocument = mutableEditor('/tmp/original.fig')
    const credentialAdapter = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      {
        async resolve() {
          credentialDocument.setPath('/tmp/changed-during-credential-read.fig')
          return 'token'
        }
      },
      successfulRunner(credentialRunnerCalls)
    )
    const credentialReview = credentialAdapter.review(credentialDocument.store, {})
    expect(
      await errorCode(
        credentialAdapter.execute(
          credentialDocument.store,
          {},
          {
            confirm: async () => true,
            expectedReview: credentialReview
          }
        )
      )
    ).toBe('review-changed')
    expect(credentialRunnerCalls).toEqual([])
  })

  test('distinguishes safe pre-dispatch aborts from unknown post-dispatch outcomes', async () => {
    const before = new AbortController()
    before.abort()
    const runnerCalls: unknown[][] = []
    const adapter = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      resolver('token'),
      successfulRunner(runnerCalls)
    )
    const beforeStore = editor()
    expect(
      await errorCode(
        adapter.execute(
          beforeStore,
          {},
          {
            confirm: async () => true,
            expectedReview: expectedReview(adapter, beforeStore),
            signal: before.signal
          }
        )
      )
    ).toBe('aborted')
    expect(runnerCalls).toEqual([])

    const after = new AbortController()
    const failingRunner: DeploymentPluginRunner = async () => {
      after.abort()
      throw new Error('transport closed')
    }
    const afterAdapter = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      resolver('token'),
      failingRunner
    )
    const afterStore = editor()
    expect(
      await errorCode(
        afterAdapter.execute(
          afterStore,
          {},
          {
            confirm: async () => true,
            expectedReview: expectedReview(afterAdapter, afterStore),
            signal: after.signal
          }
        )
      )
    ).toBe('outcome-unknown')

    for (const message of ['request timed out', 'transport connection closed']) {
      const uncertainRunner: DeploymentPluginRunner = async () => {
        throw new Error(message)
      }
      const uncertainAdapter = createDeploymentPluginHostAdapter(
        VERCEL_DEPLOYMENT_PLUGIN,
        resolver('token'),
        uncertainRunner
      )
      const uncertainStore = editor()
      expect(
        await errorCode(
          uncertainAdapter.execute(
            uncertainStore,
            {},
            {
              confirm: async () => true,
              expectedReview: expectedReview(uncertainAdapter, uncertainStore)
            }
          )
        )
      ).toBe('outcome-unknown')
    }
  })

  test('rejects a runner result outside the reviewed provider authority', async () => {
    const forged: DeploymentPluginRunner = async () => ({
      provider: 'cloudflare',
      environment: 'preview',
      url: 'https://example.com',
      deployId: 'dep',
      fileCount: 1
    })
    const adapter = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      resolver('token'),
      forged
    )
    const forgedStore = editor()
    expect(
      await errorCode(
        adapter.execute(
          forgedStore,
          {},
          {
            confirm: async () => true,
            expectedReview: expectedReview(adapter, forgedStore)
          }
        )
      )
    ).toBe('result-mismatch')

    const unsafeURL: DeploymentPluginRunner = async () => ({
      provider: 'vercel',
      environment: 'preview',
      url: 'http://example.com',
      deployId: 'dep',
      fileCount: 1
    })
    const unsafeURLAdapter = createDeploymentPluginHostAdapter(
      VERCEL_DEPLOYMENT_PLUGIN,
      resolver('token'),
      unsafeURL
    )
    const unsafeURLStore = editor()
    expect(
      await errorCode(
        unsafeURLAdapter.execute(
          unsafeURLStore,
          {},
          {
            confirm: async () => true,
            expectedReview: expectedReview(unsafeURLAdapter, unsafeURLStore)
          }
        )
      )
    ).toBe('result-mismatch')
  })
})
