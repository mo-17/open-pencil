import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io'
import { createMapModuleInstance } from '@open-pencil/core/plugins'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type SceneNode, type ActionDef } from '@open-pencil/scene-graph'
import { uint8ArrayToArrayBuffer } from '@open-pencil/test-support/paths'

import {
  createBackendProviderDocumentRequest,
  createEmptyBackendApplication,
  readBackendProviderDocumentRequest,
  upsertBackendProviderPluginData
} from '@/app/lowcode/backend/document'
import {
  createAppPluginStore,
  createBundledPluginCatalog,
  createMemoryAppPluginStateStorage,
  type AppBundlePluginCatalogEntry
} from '@/app/plugins'
import {
  SUPABASE_BACKEND_PROVIDER_PLUGIN_ID,
  listAppBackendProviderDescriptors,
  type AppBackendProviderDescriptor
} from '@/app/plugins/host/backend-provider'

setDefaultTimeout(30_000)

const CHECKOUT_ENDPOINT = `/api/\${priceId}/checkout`

describe('lowcode-roundtrip — .fig export → parse preserves lowcode fields (Phase 1 §12)', () => {
  let backendProviderDescriptor: AppBackendProviderDescriptor

  beforeAll(async () => {
    await initCodec()
    const bundled = createBundledPluginCatalog().find(
      ({ manifest }) => manifest.plugin.id === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
    )
    if (bundled?.trustSource !== 'app-bundle') {
      throw new Error('Missing bundled Supabase Backend Provider')
    }
    const store = createAppPluginStore({
      storage: createMemoryAppPluginStateStorage(),
      catalog: [bundled as AppBundlePluginCatalogEntry],
      activationCompatibilityPolicy: () => ({ ok: true }),
      engineVersion: '0.13.2'
    })
    await store.load()
    const descriptors = listAppBackendProviderDescriptors(store)
    if (descriptors.length !== 1) throw new Error('Expected one active Backend Provider')
    backendProviderDescriptor = descriptors[0]
  })

  function findFirst(graph: SceneGraph, type: SceneNode['type']): SceneNode {
    const node = [...graph.getAllNodes()].find((n) => n.type === type)
    if (!node) throw new Error(`No ${type} node in reimported graph`)
    return node
  }

  function findByName(graph: SceneGraph, name: string): SceneNode {
    const node = [...graph.getAllNodes()].find((n) => n.name === name)
    if (!node) throw new Error(`No node named "${name}" in reimported graph`)
    return node
  }

  test('page-scoped state and computed metadata round-trip through .fig', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const state = [
      { id: 's-count', name: 'count', type: 'number' as const, defaultValue: 0 },
      { id: 's-on', name: 'on', type: 'boolean' as const, defaultValue: false },
      {
        id: 's-double',
        name: 'doubleCount',
        type: 'number' as const,
        defaultValue: 0,
        computedExpr: 'count * 2'
      }
    ]
    graph.updateNode(page.id, { state })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedPage = reimported.getPages()[0]

    expect(reimportedPage.state).toEqual(state)
  })

  test('Phase 4 §16.1: page-level lowcodeRoutePattern round-trips through .fig', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(page.id, { lowcodeRoutePattern: '/product/:id' })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedPage = reimported.getPages()[0]

    expect(reimportedPage.lowcodeRoutePattern).toBe('/product/:id')
  })

  test('Phase 4 §16.3: page requiresAuth + root authRedirect round-trip through .fig', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(page.id, { lowcodeRequiresAuth: true })
    graph.updateNode(graph.rootId, { lowcodeAuthRedirect: '/signin' })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(reimported.getPages()[0].lowcodeRequiresAuth).toBe(true)
    expect(reimported.getNode(reimported.rootId)?.lowcodeAuthRedirect).toBe('/signin')
  })

  test('root Backend Provider declaration and unrelated generic pluginData round-trip through .fig', async () => {
    const graph = new SceneGraph()
    const request = createBackendProviderDocumentRequest(
      backendProviderDescriptor,
      createEmptyBackendApplication('fig-backend-roundtrip')
    )
    graph.updateNode(graph.rootId, {
      pluginData: upsertBackendProviderPluginData(
        [{ pluginId: 'example.plugin', key: 'future/root-data', value: 'preserved' }],
        request
      )
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const root = reimported.getNode(reimported.rootId)

    expect(root?.pluginData).toContainEqual({
      pluginId: 'example.plugin',
      key: 'future/root-data',
      value: 'preserved'
    })
    expect(readBackendProviderDocumentRequest(reimported)).toEqual(request)
  })

  test('Phase 5 §3: root and page SEO metadata round-trip through .fig', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const rootMetadata = {
      title: 'Root SEO',
      description: 'Root description.',
      canonicalUrl: 'https://example.com'
    }
    const pageMetadata = {
      title: 'Page SEO',
      image: 'https://example.com/og.png'
    }
    graph.updateNode(graph.rootId, { lowcodeSeoMetadata: rootMetadata })
    graph.updateNode(page.id, { lowcodeSeoMetadata: pageMetadata })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(reimported.getNode(reimported.rootId)?.lowcodeSeoMetadata).toEqual(rootMetadata)
    expect(reimported.getPages()[0].lowcodeSeoMetadata).toEqual(pageMetadata)
  })

  test('Phase 5 §11: root custom head metadata and CSS round-trip through .fig', async () => {
    const graph = new SceneGraph()
    const headMetadata = {
      meta: [{ kind: 'name' as const, key: 'theme-color', content: '#111827' }],
      link: [
        {
          rel: 'preconnect',
          href: 'https://cdn.example.com',
          crossorigin: 'anonymous' as const
        }
      ],
      styles: [':root { color-scheme: light; }']
    }
    graph.updateNode(graph.rootId, {
      lowcodeHeadMetadata: headMetadata,
      lowcodeCustomCss: 'body { scroll-behavior: smooth; }'
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(reimported.getNode(reimported.rootId)?.lowcodeHeadMetadata).toEqual(headMetadata)
    expect(reimported.getNode(reimported.rootId)?.lowcodeCustomCss).toBe(
      'body { scroll-behavior: smooth; }'
    )
  })

  test('BUTTON with events + interactiveProps round-trips through .fig (including NodeType)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(page.id, {
      state: [{ id: 's-count', name: 'count', type: 'number', defaultValue: 0 }]
    })
    graph.createNode('BUTTON', page.id, {
      width: 120,
      height: 40,
      interactiveProps: { text: 'Click me', textColor: '#F9FAFB' },
      events: {
        onClick: [{ id: 'a1', kind: 'setState', targetStateId: 's-count', valueExpr: 'count + 1' }]
      }
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedBtn = findFirst(reimported, 'BUTTON')

    // Type override (decision §12.3 #7): without lowcode/nodeType the kiwi
    // codec would have demoted this to RECTANGLE.
    expect(reimportedBtn.type).toBe('BUTTON')
    expect(reimportedBtn.interactiveProps).toEqual({ text: 'Click me', textColor: '#F9FAFB' })
    expect(reimportedBtn.events).toEqual({
      onClick: [{ id: 'a1', kind: 'setState', targetStateId: 's-count', valueExpr: 'count + 1' }]
    })
  })

  test('map module remains a native FRAME and preserves its versioned config through .fig', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const module = createMapModuleInstance({
      center: [121.4737, 31.2304],
      zoom: 12.5,
      style: 'dark',
      interactive: false,
      markers: [
        { id: 'the-bund', lng: 121.4904, lat: 31.2417, label: 'The Bund' },
        { id: 'museum', lng: 121.4752, lat: 31.2303 }
      ]
    })
    graph.createNode('FRAME', page.id, {
      name: 'Shanghai Map',
      width: 360,
      height: 240,
      interactiveProps: { module }
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const importedMap = findByName(reimported, 'Shanghai Map')

    expect(importedMap.type).toBe('FRAME')
    expect(importedMap.interactiveProps?.module).toEqual(module)
  })

  test('motion action node references resolve across events and workflows after export', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const target = graph.createNode('RECTANGLE', page.id, {
      name: 'Animated target',
      width: 100,
      height: 80,
      motion: {
        version: 1,
        tracks: [
          {
            id: 'entrance',
            trigger: 'mount',
            keyframes: [
              { offset: 0, opacity: 0 },
              { offset: 1, opacity: 1 }
            ],
            timing: { durationMs: 300 }
          }
        ]
      }
    })
    const onClick: ActionDef[] = [
      {
        id: 'play-entrance',
        kind: 'playMotion',
        targetNodeId: target.id,
        trackId: 'entrance'
      },
      { id: 'stop-all', kind: 'stopMotion', targetNodeId: target.id }
    ]
    graph.createNode('BUTTON', page.id, { name: 'Motion trigger', events: { onClick } })
    graph.updateNode(graph.rootId, {
      lowcodeWorkflows: [
        {
          id: 'replay',
          name: 'Replay entrance',
          actions: [
            {
              id: 'if-ready',
              kind: 'condition',
              condExpr: 'true',
              consequent: [
                {
                  id: 'workflow-play',
                  kind: 'playMotion',
                  targetNodeId: target.id,
                  trackId: 'entrance'
                }
              ]
            }
          ]
        }
      ]
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const importedTarget = findByName(reimported, 'Animated target')
    const importedButton = findByName(reimported, 'Motion trigger')
    const importedActions = importedButton.events?.onClick
    const importedWorkflowActions = reimported.getNode(reimported.rootId)?.lowcodeWorkflows?.[0]
      ?.actions

    expect(importedActions).toEqual([
      {
        id: 'play-entrance',
        kind: 'playMotion',
        targetNodeId: importedTarget.id,
        trackId: 'entrance'
      },
      { id: 'stop-all', kind: 'stopMotion', targetNodeId: importedTarget.id }
    ])
    expect(importedWorkflowActions).toEqual([
      {
        id: 'if-ready',
        kind: 'condition',
        condExpr: 'true',
        consequent: [
          {
            id: 'workflow-play',
            kind: 'playMotion',
            targetNodeId: importedTarget.id,
            trackId: 'entrance'
          }
        ]
      }
    ])
  })

  test('Phase 3 §10 workflow: nested condition / delay / stop survive round-trip', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    // events serialize as one JSON blob (lowcode/events), so the nested
    // then/else ActionDef chains of a `condition` round-trip with no codec
    // change — this pins that the deep structure is preserved.
    const onClick: ActionDef[] = [
      { id: 'q1', kind: 'navigate', to: '/start' },
      {
        id: 'c1',
        kind: 'condition',
        condExpr: 'count > 3',
        consequent: [{ id: 't1', kind: 'stop' }],
        alternate: [
          { id: 'e1', kind: 'delay', ms: 250 },
          { id: 'e2', kind: 'navigate', to: '/end' }
        ]
      }
    ]
    graph.updateNode(page.id, {
      state: [{ id: 's-count', name: 'count', type: 'number', defaultValue: 0 }]
    })
    graph.createNode('BUTTON', page.id, { name: 'wf-btn', events: { onClick } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const btn = findByName(reimported, 'wf-btn')
    expect(btn.events).toEqual({ onClick })
  })

  test('Phase 5 §12 stripeCheckout action survives round-trip', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd-error', name: 'checkoutError', type: 'object', defaultValue: null }
      ]
    })
    graph.updateNode(page.id, {
      state: [
        { id: 's-price', name: 'priceId', type: 'string', defaultValue: 'price_basic' },
        { id: 's-qty', name: 'qty', type: 'number', defaultValue: 1 }
      ]
    })
    const onClick: ActionDef[] = [
      {
        id: 'checkout-1',
        kind: 'stripeCheckout',
        endpoint: CHECKOUT_ENDPOINT,
        payloadEntries: [
          { key: 'priceId', valueExpr: 'priceId' },
          { key: 'quantity', valueExpr: 'qty' }
        ],
        includeAuthToken: true,
        errorTarget: 'checkoutError'
      }
    ]
    graph.createNode('BUTTON', page.id, { name: 'checkout-btn', events: { onClick } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const btn = findByName(reimported, 'checkout-btn')
    expect(btn.events).toEqual({ onClick })
    expect(reimported.getNode(reimported.rootId)?.lowcodeDocumentState).toEqual([
      { id: 'd-error', name: 'checkoutError', type: 'object', defaultValue: null }
    ])
  })

  test('Phase 5 §12 stripeCustomerPortal action survives round-trip', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd-error', name: 'portalError', type: 'object', defaultValue: null }
      ]
    })
    graph.updateNode(page.id, {
      state: [{ id: 's-customer', name: 'customerId', type: 'string', defaultValue: 'cus_123' }]
    })
    const onClick: ActionDef[] = [
      {
        id: 'portal-1',
        kind: 'stripeCustomerPortal',
        endpoint: '/api/customer-portal',
        payloadEntries: [{ key: 'customerId', valueExpr: 'customerId' }],
        includeAuthToken: true,
        errorTarget: 'portalError'
      }
    ]
    graph.createNode('BUTTON', page.id, { name: 'portal-btn', events: { onClick } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const btn = findByName(reimported, 'portal-btn')
    expect(btn.events).toEqual({ onClick })
    expect(reimported.getNode(reimported.rootId)?.lowcodeDocumentState).toEqual([
      { id: 'd-error', name: 'portalError', type: 'object', defaultValue: null }
    ])
  })

  test('Phase 4 §16.2 navigate route params survive round-trip (events JSON blob, zero codec change)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(page.id, {
      state: [{ id: 's-pid', name: 'pid', type: 'string', defaultValue: '' }]
    })
    const onClick: ActionDef[] = [
      { id: 'n1', kind: 'navigate', to: '/product/:id', params: { id: 'pid' } }
    ]
    graph.createNode('BUTTON', page.id, { name: 'nav-btn', events: { onClick } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const btn = findByName(reimported, 'nav-btn')
    expect(btn.events).toEqual({ onClick })
  })

  test('Phase 3 §10 v2 toast (message + variant, incl nested in condition) survives round-trip', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const onClick: ActionDef[] = [
      { id: 'to1', kind: 'toast', messageExpr: '"Saved"', variant: 'success' },
      {
        id: 'c1',
        kind: 'condition',
        condExpr: 'count > 0',
        consequent: [{ id: 'to2', kind: 'toast', messageExpr: '"Has items"', variant: 'info' }]
      }
    ]
    graph.updateNode(page.id, {
      state: [{ id: 's-count', name: 'count', type: 'number', defaultValue: 0 }]
    })
    graph.createNode('BUTTON', page.id, { name: 'toast-btn', events: { onClick } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const btn = findByName(reimported, 'toast-btn')
    expect(btn.events).toEqual({ onClick })
  })

  test('Phase 3 §10 v3 confirm (nested then/else) + clipboard survive round-trip', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const onClick: ActionDef[] = [
      {
        id: 'cf1',
        kind: 'confirm',
        messageExpr: '"Delete?"',
        consequent: [{ id: 'cb1', kind: 'clipboard', valueExpr: '"copied"' }],
        alternate: [{ id: 'to1', kind: 'toast', messageExpr: '"Cancelled"', variant: 'info' }]
      }
    ]
    graph.createNode('BUTTON', page.id, { name: 'confirm-btn', events: { onClick } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const btn = findByName(reimported, 'confirm-btn')
    expect(btn.events).toEqual({ onClick })
  })

  test('Phase 3 §10 v5 toast position/duration + confirm labels survive round-trip', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const onClick: ActionDef[] = [
      {
        id: 'to1',
        kind: 'toast',
        messageExpr: '"Saved"',
        variant: 'success',
        position: 'top-center',
        durationMs: 5000
      },
      {
        id: 'cf1',
        kind: 'confirm',
        messageExpr: '"Delete?"',
        consequent: [{ id: 's1', kind: 'stop' }],
        confirmLabel: 'Delete',
        cancelLabel: 'Keep'
      }
    ]
    graph.createNode('BUTTON', page.id, { name: 'cfg-btn', events: { onClick } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const btn = findByName(reimported, 'cfg-btn')
    expect(btn.events).toEqual({ onClick })
  })
})
