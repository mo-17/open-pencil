import { describe, expect, test } from 'bun:test'

import { withDefaults, type CompilerBackendProviderRequest } from '@open-pencil/compiler'
import {
  BACKEND_ARTIFACT_MANIFEST_PATH,
  SUPABASE_BACKEND_PROVIDER_DESCRIPTOR
} from '@open-pencil/compiler/backend'

import {
  SUPABASE_BACKEND_PROVIDER_PACKAGE_DIGEST,
  SUPABASE_BACKEND_PROVIDER_PLUGIN_ID,
  compileAppBackendProviderDocument,
  prepareAppBackendProviderCompilerOptions
} from '@/app/plugins/host/backend-provider'

import {
  activeProvider,
  onlyDescriptor,
  providerDocumentGraph,
  thrownCode,
  changedInstalled,
  hostStore
} from '#tests/helpers/plugins/backend-provider/fixture'

describe('backend provider compiler authority', () => {
  test('injects one live Host-resolved request into ordinary Compiler plan/emit', async () => {
    const { store } = await activeProvider()
    const descriptor = onlyDescriptor(store)
    const graph = providerDocumentGraph(descriptor)
    const pageId = graph.getPages()[0].id
    const baseOptions = withDefaults({ devMode: false })
    const options = prepareAppBackendProviderCompilerOptions(store, graph, baseOptions)
    const publicRequest: CompilerBackendProviderRequest | undefined = options.backendProvider

    expect(publicRequest?.selection).toMatchObject({
      enabled: true,
      packageDigest: SUPABASE_BACKEND_PROVIDER_PACKAGE_DIGEST,
      descriptor: SUPABASE_BACKEND_PROVIDER_DESCRIPTOR
    })
    const first = compileAppBackendProviderDocument(store, {
      graph,
      pageIds: [pageId],
      options: baseOptions
    })
    const second = compileAppBackendProviderDocument(store, {
      graph,
      pageIds: [pageId],
      options: baseOptions
    })
    const backendEntries = [...first.files]
      .filter(([path]) => path.startsWith('backend/') || path === BACKEND_ARTIFACT_MANIFEST_PATH)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
    expect(backendEntries.length).toBeGreaterThan(1)
    expect(
      [...second.files]
        .filter(([path]) => path.startsWith('backend/') || path === BACKEND_ARTIFACT_MANIFEST_PATH)
        .sort(([left], [right]) => left.localeCompare(right, 'en'))
    ).toEqual(backendEntries)
    const manifest = first.files.get(BACKEND_ARTIFACT_MANIFEST_PATH)
    if (typeof manifest !== 'string') throw new Error('Expected Backend artifact manifest')
    expect(JSON.parse(manifest)).toMatchObject({
      authority: { packageDigest: SUPABASE_BACKEND_PROVIDER_PACKAGE_DIGEST }
    })
  })

  test('blocks disabled, blocked, and digest-substituted Host authority before Compiler build', async () => {
    const { installed, store } = await activeProvider()
    const descriptor = onlyDescriptor(store)
    const graph = providerDocumentGraph(descriptor)
    const options = withDefaults({ devMode: false })

    await store.setEnabled(SUPABASE_BACKEND_PROVIDER_PLUGIN_ID, false)
    expect(
      thrownCode(() =>
        compileAppBackendProviderDocument(store, {
          graph,
          pageIds: [graph.getPages()[0].id],
          options
        })
      )
    ).toBe('provider-unavailable')

    const blocked = changedInstalled(installed, (value) => {
      ;(value.plugin as { blockedReason?: string }).blockedReason = 'blocked by policy'
    })
    expect(
      thrownCode(() =>
        compileAppBackendProviderDocument(hostStore(blocked), {
          graph,
          pageIds: [graph.getPages()[0].id],
          options
        })
      )
    ).toBe('provider-unavailable')

    const substitutedDigest = changedInstalled(installed, (value) => {
      ;(value.plugin.package as { digest: string }).digest = `app-bundle-sha256:${'A'.repeat(43)}`
    })
    expect(
      thrownCode(() =>
        compileAppBackendProviderDocument(hostStore(substitutedDigest), {
          graph,
          pageIds: [graph.getPages()[0].id],
          options
        })
      )
    ).toBe('provider-unavailable')
  })

  test('rejects duplicate explicit document authority before Compiler build', async () => {
    const { store } = await activeProvider()
    const descriptor = onlyDescriptor(store)
    const graph = providerDocumentGraph(descriptor)
    const declaration = graph.getNode(graph.rootId)?.pluginData?.[0]
    if (!declaration) throw new Error('Expected Backend Provider declaration')
    graph.updateNode(graph.rootId, { pluginData: [declaration, structuredClone(declaration)] })

    expect(
      thrownCode(() =>
        prepareAppBackendProviderCompilerOptions(store, graph, withDefaults({ devMode: false }))
      )
    ).toBe('request-invalid')

    const request = prepareAppBackendProviderCompilerOptions(
      store,
      providerDocumentGraph(descriptor),
      withDefaults({ devMode: false })
    ).backendProvider
    const secondGraph = providerDocumentGraph(descriptor)
    expect(
      thrownCode(() =>
        prepareAppBackendProviderCompilerOptions(
          store,
          secondGraph,
          withDefaults({ devMode: false, backendProvider: request })
        )
      )
    ).toBe('request-invalid')
  })
})
