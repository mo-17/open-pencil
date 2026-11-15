import { describe, expect, mock, test } from 'bun:test'

import { OPEN_PENCIL_PLUGIN_ID } from '@open-pencil/fig/node-change'
import type {
  StateDef,
  DocumentStateDef,
  SceneNode,
  PluginDataEntry
} from '@open-pencil/scene-graph'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'

import {
  LOWCODE_BINDINGS_KEY,
  LOWCODE_DOCUMENT_STATE_KEY,
  LOWCODE_EVENTS_KEY,
  LOWCODE_INTERACTIVE_PROPS_KEY,
  LOWCODE_NODE_TYPE_KEY,
  LOWCODE_RENDER_CONDITION_KEY,
  LOWCODE_STATE_OVERRIDES_KEY,
  LOWCODE_STATE_KEY,
  serializeLowcodeFields
} from '#core/kiwi/fig/node-change/lowcode/plugin-data'

function makeNode(fields: Partial<SceneNode> = {}): SceneNode {
  return createDefaultNode(() => 'test-node', 'RECTANGLE', fields)
}

// Use the mock import so oxlint doesn't strip it as unused.
void mock

describe('serializeLowcodeFields (Phase 1 §12 step 1)', () => {
  test('returns [] when no lowcode field is set', () => {
    expect(serializeLowcodeFields(makeNode())).toEqual([])
  })

  test('skips empty arrays and empty objects so .fig stays byte-identical', () => {
    expect(
      serializeLowcodeFields(
        makeNode({
          state: [],
          bindings: {},
          events: {},
          interactiveProps: {},
          renderCondition: ''
        })
      )
    ).toEqual([])
  })

  test('emits a single lowcode/state entry for a page-scoped state declaration', () => {
    const node = makeNode({
      state: [{ id: 's1', name: 'count', type: 'number', defaultValue: 0 }]
    })
    const entries = serializeLowcodeFields(node)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toEqual({
      pluginId: OPEN_PENCIL_PLUGIN_ID,
      key: LOWCODE_STATE_KEY,
      value: JSON.stringify([{ id: 's1', name: 'count', type: 'number', defaultValue: 0 }])
    })
  })

  test('round-trips computedExpr inside lowcode/state', () => {
    const state: StateDef[] = [
      { id: 's1', name: 'count', type: 'number' as const, defaultValue: 2 },
      {
        id: 's2',
        name: 'doubleCount',
        type: 'number' as const,
        defaultValue: 0,
        computedExpr: 'count * 2'
      }
    ]
    const entries = serializeLowcodeFields(makeNode({ state }))
    expect(entries).toHaveLength(1)
    expect(entries[0].key).toBe(LOWCODE_STATE_KEY)
    expect(JSON.parse(entries[0].value)).toEqual(state)
  })

  test('round-trips stateOverrides inside lowcode/stateOverrides', () => {
    const stateOverrides = { hover: { opacity: 0.8 }, focus: { cornerRadius: 12 } }
    const entries = serializeLowcodeFields(makeNode({ stateOverrides }))
    expect(entries).toHaveLength(1)
    expect(entries[0].key).toBe(LOWCODE_STATE_OVERRIDES_KEY)
    expect(JSON.parse(entries[0].value)).toEqual(stateOverrides)
  })

  test('round-trips all five fields when populated, in stable emit order', () => {
    const node = makeNode({
      state: [{ id: 's1', name: 'count', type: 'number', defaultValue: 0 }],
      bindings: { text: { kind: 'ref', stateId: 's1' } },
      events: {
        onClick: [{ id: 'a1', kind: 'setState', targetStateId: 's1', valueExpr: 'count + 1' }]
      },
      interactiveProps: { text: 'Go' },
      renderCondition: 'count > 0'
    })
    const entries = serializeLowcodeFields(node)
    expect(entries.map((e) => e.key)).toEqual([
      LOWCODE_STATE_KEY,
      LOWCODE_BINDINGS_KEY,
      LOWCODE_EVENTS_KEY,
      LOWCODE_INTERACTIVE_PROPS_KEY,
      LOWCODE_RENDER_CONDITION_KEY
    ])
    for (const entry of entries) expect(entry.pluginId).toBe(OPEN_PENCIL_PLUGIN_ID)

    // Round-trip each value through JSON.parse to confirm we wrote real JSON.
    const byKey = new Map(entries.map((e) => [e.key, e.value]))
    expect(JSON.parse(byKey.get(LOWCODE_STATE_KEY) as string)).toEqual(node.state)
    expect(JSON.parse(byKey.get(LOWCODE_BINDINGS_KEY) as string)).toEqual(node.bindings)
    expect(JSON.parse(byKey.get(LOWCODE_EVENTS_KEY) as string)).toEqual(node.events)
    expect(JSON.parse(byKey.get(LOWCODE_INTERACTIVE_PROPS_KEY) as string)).toEqual(
      node.interactiveProps
    )
    expect(JSON.parse(byKey.get(LOWCODE_RENDER_CONDITION_KEY) as string)).toBe(node.renderCondition)
  })

  test('emits a lowcode/renderCondition entry only for a non-empty expression string', () => {
    expect(serializeLowcodeFields(makeNode({ renderCondition: '' }))).toEqual([])
    const entries = serializeLowcodeFields(makeNode({ renderCondition: 'flag' }))
    expect(entries).toHaveLength(1)
    expect(entries[0]).toEqual({
      pluginId: OPEN_PENCIL_PLUGIN_ID,
      key: LOWCODE_RENDER_CONDITION_KEY,
      value: JSON.stringify('flag')
    })
  })

  test('round-trips a bindings.expr entry (Phase 2 §9 BindingExpr widening)', () => {
    const node = makeNode({
      bindings: { text: { kind: 'expr', expr: 'item.name' } }
    })
    const entries = serializeLowcodeFields(node)
    expect(entries).toHaveLength(1)
    expect(entries[0].key).toBe(LOWCODE_BINDINGS_KEY)
    expect(JSON.parse(entries[0].value)).toEqual({
      text: { kind: 'expr', expr: 'item.name' }
    })
  })

  test('does not mutate node.pluginData; existing pluginData entries are untouched', () => {
    const existing: PluginDataEntry[] = [{ pluginId: 'someone-else', key: 'foo', value: 'bar' }]
    const node = makeNode({
      pluginData: [...existing],
      state: [{ id: 's1', name: 'flag', type: 'boolean', defaultValue: true }]
    })
    const before = JSON.stringify(node.pluginData)
    serializeLowcodeFields(node)
    expect(JSON.stringify(node.pluginData)).toBe(before)
  })

  test('a single non-empty field produces exactly one entry (others stay null)', () => {
    const entries = serializeLowcodeFields(
      makeNode({ interactiveProps: { placeholder: 'name@example.com' } })
    )
    expect(entries).toHaveLength(1)
    expect(entries[0].key).toBe(LOWCODE_INTERACTIVE_PROPS_KEY)
  })

  test('emits lowcode/nodeType for each of the 6 lowcode NodeTypes', () => {
    for (const type of ['BUTTON', 'INPUT', 'CHECKBOX', 'FORM', 'LIST', 'SELECT'] as const) {
      const entries = serializeLowcodeFields(makeNode({ type }))
      const nodeTypeEntry = entries.find((e) => e.key === LOWCODE_NODE_TYPE_KEY)
      expect(nodeTypeEntry).toBeDefined()
      expect(nodeTypeEntry?.value).toBe(JSON.stringify(type))
    }
  })

  test('omits lowcode/nodeType for non-lowcode NodeTypes (RECTANGLE, FRAME, TEXT, ...)', () => {
    for (const type of ['RECTANGLE', 'FRAME', 'TEXT', 'ELLIPSE', 'GROUP'] as const) {
      const entries = serializeLowcodeFields(makeNode({ type }))
      expect(entries.find((e) => e.key === LOWCODE_NODE_TYPE_KEY)).toBeUndefined()
    }
  })

  test('emits a lowcode/documentState entry only when the array is non-empty (Phase 2 §2)', () => {
    expect(serializeLowcodeFields(makeNode({ lowcodeDocumentState: [] }))).toEqual([])
    const docState: DocumentStateDef[] = [
      { id: 'd1', name: 'username', type: 'string' as const, defaultValue: 'guest' }
    ]
    const entries = serializeLowcodeFields(makeNode({ lowcodeDocumentState: docState }))
    expect(entries).toHaveLength(1)
    expect(entries[0]).toEqual({
      pluginId: OPEN_PENCIL_PLUGIN_ID,
      key: LOWCODE_DOCUMENT_STATE_KEY,
      value: JSON.stringify(docState)
    })
  })

  test('appends lowcode/documentState last so older .fig key ordering stays stable', () => {
    // All six fields populated → documentState should be last in the emitted
    // entry order (matching the comment in serializeLowcodeFields).
    const node = makeNode({
      state: [{ id: 's1', name: 'pageState', type: 'number', defaultValue: 0 }],
      bindings: { text: { kind: 'ref', stateId: 's1' } },
      events: { onClick: [{ id: 'a1', kind: 'setState', targetStateId: 's1', valueExpr: '1' }] },
      interactiveProps: { text: 'Go' },
      renderCondition: 'flag',
      lowcodeDocumentState: [
        { id: 'd1', name: 'cartCount', type: 'number' as const, defaultValue: 0 }
      ]
    })
    const keys = serializeLowcodeFields(node).map((e) => e.key)
    expect(keys).toEqual([
      LOWCODE_STATE_KEY,
      LOWCODE_BINDINGS_KEY,
      LOWCODE_EVENTS_KEY,
      LOWCODE_INTERACTIVE_PROPS_KEY,
      LOWCODE_RENDER_CONDITION_KEY,
      LOWCODE_DOCUMENT_STATE_KEY
    ])
  })

  test('round-trips a bindings.docState entry (Phase 2 §2 BindingExpr widening)', () => {
    const node = makeNode({
      bindings: { text: { kind: 'docState', docStateName: 'cartCount' } }
    })
    const entries = serializeLowcodeFields(node)
    expect(entries).toHaveLength(1)
    expect(entries[0].key).toBe(LOWCODE_BINDINGS_KEY)
    expect(JSON.parse(entries[0].value)).toEqual({
      text: { kind: 'docState', docStateName: 'cartCount' }
    })
  })

  test('emits lowcode/freeLayout=true when layoutMode === FREE (Phase 2 §6)', () => {
    const node = makeNode({ layoutMode: 'FREE' })
    const entries = serializeLowcodeFields(node)
    expect(entries).toHaveLength(1)
    expect(entries[0].key).toBe('lowcode/freeLayout')
    expect(JSON.parse(entries[0].value)).toBe(true)
  })

  test('skips lowcode/freeLayout for the other four LayoutMode values', () => {
    for (const mode of ['NONE', 'HORIZONTAL', 'VERTICAL', 'GRID'] as const) {
      const entries = serializeLowcodeFields(makeNode({ layoutMode: mode }))
      expect(entries.map((e) => e.key)).not.toContain('lowcode/freeLayout')
    }
  })

  test('emits lowcode/supabaseConfig when set on root (Phase 3 §2)', () => {
    const config = { url: 'https://x.supabase.co', anonKey: 'anon-key-jwt' }
    const node = makeNode({ lowcodeSupabaseConfig: config })
    const entries = serializeLowcodeFields(node)
    expect(entries).toHaveLength(1)
    expect(entries[0].key).toBe('lowcode/supabaseConfig')
    expect(JSON.parse(entries[0].value)).toEqual(config)
  })

  test('preserves the optional schema field on supabaseConfig', () => {
    const config = { url: 'https://x.supabase.co', anonKey: 'anon', schema: 'public' }
    const entries = serializeLowcodeFields(makeNode({ lowcodeSupabaseConfig: config }))
    expect(JSON.parse(entries[0].value)).toEqual(config)
  })

  test('skips lowcode/supabaseConfig when url or anonKey is empty (defensive)', () => {
    for (const bad of [
      { url: '', anonKey: 'anon' },
      { url: 'https://x', anonKey: '' },
      { url: '', anonKey: '' }
    ]) {
      const entries = serializeLowcodeFields(
        makeNode({
          lowcodeSupabaseConfig: bad as SceneNode['lowcodeSupabaseConfig']
        })
      )
      expect(entries.map((e) => e.key)).not.toContain('lowcode/supabaseConfig')
    }
  })

  test('legacy node without supabaseConfig emits no lowcode/supabaseConfig entry', () => {
    const entries = serializeLowcodeFields(makeNode())
    expect(entries.map((e) => e.key)).not.toContain('lowcode/supabaseConfig')
  })

  test('supabaseConfig appears after freeLayout so older key ordering stays stable', () => {
    const node = makeNode({
      layoutMode: 'FREE',
      lowcodeSupabaseConfig: { url: 'https://x.supabase.co', anonKey: 'anon' }
    })
    const keys = serializeLowcodeFields(node).map((e) => e.key)
    expect(keys).toEqual(['lowcode/freeLayout', 'lowcode/supabaseConfig'])
  })
})
