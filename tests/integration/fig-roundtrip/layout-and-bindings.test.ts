import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { uint8ArrayToArrayBuffer } from '@open-pencil/test-support/paths'
setDefaultTimeout(30_000)

describe('.fig roundtrip lowcode layout and bindings', () => {
  beforeAll(async () => {
    await initCodec()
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

  test('all 10 lowcode NodeTypes survive round-trip (Phase 2 §8 adds 4)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    // BUTTON/INPUT/CHECKBOX/FORM/LIST/SELECT (Phase 0) + RADIO/TEXTAREA/
    // DATEPICKER/SWITCH (Phase 2 §8) — all ride the lowcode/nodeType
    // pluginData channel; without it the kiwi codec demotes them to RECTANGLE.
    const types = [
      'BUTTON',
      'INPUT',
      'CHECKBOX',
      'FORM',
      'LIST',
      'SELECT',
      'RADIO',
      'TEXTAREA',
      'DATEPICKER',
      'SWITCH'
    ] as const
    for (const type of types) {
      graph.createNode(type, page.id, { name: `${type}-node` })
    }

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedTypes = [...reimported.getAllNodes()]
      .filter((n) => (types as readonly string[]).includes(n.type))
      .map((n) => n.type)
      .sort()
    expect(reimportedTypes).toEqual([...types].sort())
  })

  test('RADIO default interactiveProps (options/value/groupName) round-trip (Phase 2 §8)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('RADIO', page.id, {
      name: 'Radio-node',
      interactiveProps: { options: ['a', 'b'], value: 'b', groupName: 'choice' }
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const radio = findFirst(reimported, 'RADIO')

    expect(radio.type).toBe('RADIO')
    expect(radio.interactiveProps).toEqual({ options: ['a', 'b'], value: 'b', groupName: 'choice' })
  })

  test('LIST supabaseQuery dataSourceRef round-trips through .fig (Phase 4 §17)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const dataSourceRef = {
      kind: 'supabaseQuery',
      query: {
        table: 'products',
        columns: 'id,name,price',
        filters: [{ column: 'category', op: 'eq', valueExpr: 'category' }],
        orderBy: [{ column: 'price', ascending: true }],
        limit: 20
      }
    }
    graph.createNode('LIST', page.id, { name: 'Products', interactiveProps: { dataSourceRef } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const list = findFirst(reimported, 'LIST')

    expect(list.interactiveProps).toEqual({ dataSourceRef })
  })

  test('INPUT upload interactiveProp round-trips through .fig (Phase 4 §18)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const upload = {
      bucket: 'avatars',
      resultTarget: 'avatarUrl',
      pathExpr: '$currentUser.id',
      accept: 'image/*'
    }
    graph.createNode('INPUT', page.id, { name: 'Avatar', interactiveProps: { upload } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(findFirst(reimported, 'INPUT').interactiveProps).toEqual({ upload })
  })

  test('INPUT text styling and validation interactiveProps round-trip through .fig', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const validation = {
      required: true,
      pattern: '^[^@]+@[^@]+$',
      minLength: 5,
      messages: { required: 'Email required', pattern: 'Bad email', custom: 'Blocked' },
      customExpr: 'email !== "blocked@x.com"'
    }
    const interactiveProps = {
      placeholder: 'Email address',
      value: '',
      textColor: '#F7F4EE',
      placeholderColor: '#8B8B93',
      validation
    }
    graph.createNode('INPUT', page.id, { name: 'Email', interactiveProps })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(findFirst(reimported, 'INPUT').interactiveProps).toEqual(interactiveProps)
  })

  test('image + aspectRatio interactiveProps round-trip through .fig (Phase 4 §24)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const interactiveProps = {
      image: { src: 'https://x.com/a.png', alt: 'Hero', objectFit: 'cover' },
      aspectRatio: '16/9'
    }
    graph.createNode('RECTANGLE', page.id, { name: 'Hero', interactiveProps })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(findFirst(reimported, 'RECTANGLE').interactiveProps).toEqual(interactiveProps)
  })

  test('TEXT with bindings.text → ref(stateId) round-trips through .fig', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(page.id, {
      state: [{ id: 's-count', name: 'count', type: 'number', defaultValue: 0 }]
    })
    graph.createNode('TEXT', page.id, {
      text: '0',
      bindings: { text: { kind: 'ref', stateId: 's-count' } }
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedText = findFirst(reimported, 'TEXT')

    expect(reimportedText.bindings).toEqual({ text: { kind: 'ref', stateId: 's-count' } })
  })

  test('graph without lowcode fields → reimported nodes have all five fields undefined', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('RECTANGLE', page.id, {
      name: 'Plain rect',
      width: 80,
      height: 60
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedPage = reimported.getPages()[0]
    const reimportedRect = findFirst(reimported, 'RECTANGLE')

    expect(reimportedPage.state).toBeUndefined()
    expect(reimportedPage.bindings).toBeUndefined()
    expect(reimportedPage.events).toBeUndefined()
    expect(reimportedPage.interactiveProps).toBeUndefined()
    expect(reimportedPage.renderCondition).toBeUndefined()
    expect(reimportedPage.lowcodeRoutePattern).toBeUndefined()
    expect(reimportedRect.state).toBeUndefined()
    expect(reimportedRect.bindings).toBeUndefined()
    expect(reimportedRect.renderCondition).toBeUndefined()

    // pluginData stays clean of any `lowcode/*` entries when nothing was set.
    // Other entries (e.g. textDirection on TEXT, layoutDirection on FRAME)
    // may exist as part of normal serialization — only filter for ours.
    const ourLowcodeEntries = reimportedRect.pluginData.filter(
      (e) => e.pluginId === 'open-pencil' && e.key.startsWith('lowcode/')
    )
    expect(ourLowcodeEntries).toEqual([])
  })

  test('renderCondition expression round-trips through .fig (Phase 2 §9)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(page.id, {
      state: [{ id: 's-flag', name: 'flag', type: 'boolean', defaultValue: false }]
    })
    graph.createNode('FRAME', page.id, {
      name: 'Conditional frame',
      width: 200,
      height: 80,
      renderCondition: 'flag'
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    // findFirst('FRAME') would return the document root (also typed FRAME);
    // look up by the unique node name instead.
    const reimportedFrame = findByName(reimported, 'Conditional frame')

    expect(reimportedFrame.renderCondition).toBe('flag')
  })

  test('bindings.text with kind=expr round-trips through .fig (Phase 2 §9)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('TEXT', page.id, {
      text: 'placeholder',
      bindings: { text: { kind: 'expr', expr: 'item.name' } }
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedText = findFirst(reimported, 'TEXT')

    expect(reimportedText.bindings).toEqual({
      text: { kind: 'expr', expr: 'item.name' }
    })
  })

  test('document-level lowcodeDocumentState round-trips on the root node (Phase 2 §2)', async () => {
    const graph = new SceneGraph()
    const docState = [
      { id: 'd-username', name: 'username', type: 'string' as const, defaultValue: 'guest' },
      {
        id: 'd-cart',
        name: 'cartCount',
        type: 'number' as const,
        defaultValue: 0,
        persist: true,
        storageKey: 'demo:cart',
        storageVersion: 'v1'
      },
      { id: 'd-on', name: 'isLoggedIn', type: 'boolean' as const, defaultValue: false }
    ]
    graph.updateNode(graph.rootId, { lowcodeDocumentState: docState })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedRoot = reimported.getNode(reimported.rootId)

    expect(reimportedRoot?.lowcodeDocumentState).toEqual(docState)
  })

  test('bindings.text with kind=docState round-trips through .fig (Phase 2 §2)', async () => {
    const graph = new SceneGraph()
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [{ id: 'd-cart', name: 'cartCount', type: 'number', defaultValue: 0 }]
    })
    const page = graph.getPages()[0]
    graph.createNode('TEXT', page.id, {
      text: '0',
      bindings: { text: { kind: 'docState', docStateName: 'cartCount' } }
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedText = findFirst(reimported, 'TEXT')

    expect(reimportedText.bindings).toEqual({
      text: { kind: 'docState', docStateName: 'cartCount' }
    })
  })

  test('graph without lowcodeDocumentState → reimported root has the field undefined (byte regression)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('RECTANGLE', page.id, { name: 'Plain rect', width: 80, height: 60 })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedRoot = reimported.getNode(reimported.rootId)

    expect(reimportedRoot?.lowcodeDocumentState).toBeUndefined()
  })

  test('FRAME with layoutMode FREE round-trips through .fig (Phase 2 §6)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('FRAME', page.id, {
      name: 'FreeCard',
      width: 300,
      height: 200,
      layoutMode: 'FREE'
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedFrame = findByName(reimported, 'FreeCard')

    expect(reimportedFrame.layoutMode).toBe('FREE')
  })

  test('FRAME without FREE → reimported FRAME keeps the original layoutMode (byte regression)', async () => {
    // Pre-§6 .fig files have no `lowcode/freeLayout` entry, so a FRAME with
    // a non-FREE layoutMode (NONE / HORIZONTAL / VERTICAL / GRID) must
    // round-trip unchanged — `freeLayoutOverride` stays undefined and the
    // kiwi-restored mode wins.
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('FRAME', page.id, {
      name: 'FlexRow',
      width: 400,
      height: 80,
      layoutMode: 'HORIZONTAL',
      itemSpacing: 16,
      primaryAxisSizing: 'FIXED',
      counterAxisSizing: 'FIXED'
    })
    graph.createNode('FRAME', page.id, {
      name: 'PlainBox',
      width: 100,
      height: 100,
      layoutMode: 'NONE'
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(findByName(reimported, 'FlexRow').layoutMode).toBe('HORIZONTAL')
    expect(findByName(reimported, 'PlainBox').layoutMode).toBe('NONE')
  })

  test('root lowcodeSupabaseConfig round-trips through .fig (Phase 3 §2)', async () => {
    const graph = new SceneGraph()
    const config = {
      url: 'https://abc.supabase.co',
      anonKey: 'eyJhbGc.anonpayload.sig',
      schema: 'public'
    }
    graph.updateNode(graph.rootId, { lowcodeSupabaseConfig: config })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedRoot = reimported.getNode(reimported.rootId)

    expect(reimportedRoot?.lowcodeSupabaseConfig).toEqual(config)
  })

  test('root lowcodeSupabaseConfig round-trips without optional schema field', async () => {
    const graph = new SceneGraph()
    const config = { url: 'https://x.supabase.co', anonKey: 'anon' }
    graph.updateNode(graph.rootId, { lowcodeSupabaseConfig: config })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedRoot = reimported.getNode(reimported.rootId)

    expect(reimportedRoot?.lowcodeSupabaseConfig).toEqual(config)
  })

  test('graph without supabaseConfig → reimported root has the field undefined (byte regression)', async () => {
    // Pre-Phase-3 §2 .fig files have no `lowcode/supabaseConfig` entry, so a
    // graph without Supabase wiring must round-trip unchanged — the field
    // stays undefined and the compiler skips the `_lowcode_supabase.ts` emit.
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('RECTANGLE', page.id, { name: 'Plain rect', width: 80, height: 60 })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedRoot = reimported.getNode(reimported.rootId)

    expect(reimportedRoot?.lowcodeSupabaseConfig).toBeUndefined()
  })

  test('FRAME responsiveOverrides round-trip through .fig (Phase 3 §7)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const frame = graph.createNode('FRAME', page.id, {
      name: 'ResponsiveStack',
      width: 400,
      height: 200,
      layoutMode: 'VERTICAL',
      itemSpacing: 8
    })
    const overrides = {
      md: { layoutMode: 'HORIZONTAL' as const, itemSpacing: 24 },
      lg: { counterAxisAlign: 'CENTER' as const, visible: false }
    }
    graph.updateNode(frame.id, { responsiveOverrides: overrides })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedFrame = findByName(reimported, 'ResponsiveStack')

    expect(reimportedFrame.responsiveOverrides).toEqual(overrides)
  })

  test('graph without responsiveOverrides → reimported node has the field undefined (byte regression)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('FRAME', page.id, {
      name: 'PlainStack',
      width: 400,
      height: 200,
      layoutMode: 'VERTICAL'
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(findByName(reimported, 'PlainStack').responsiveOverrides).toBeUndefined()
  })

  test('FRAME stateOverrides round-trip through .fig (Phase 4 §20)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const frame = graph.createNode('FRAME', page.id, {
      name: 'StatefulCard',
      width: 200,
      height: 80,
      fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true }]
    })
    const overrides = {
      hover: {
        fills: [
          { type: 'SOLID' as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }
        ]
      },
      disabled: { opacity: 0.5 }
    }
    graph.updateNode(frame.id, { stateOverrides: overrides })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(findByName(reimported, 'StatefulCard').stateOverrides).toEqual(overrides)
  })

  test('graph without stateOverrides → reimported node has the field undefined (byte regression)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('FRAME', page.id, { name: 'PlainCard', width: 200, height: 80 })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(findByName(reimported, 'PlainCard').stateOverrides).toBeUndefined()
  })
})
