import { describe, expect, mock, spyOn, test } from 'bun:test'

import { OPEN_PENCIL_PLUGIN_ID } from '@open-pencil/fig/node-change'
import type { PluginData } from '@open-pencil/kiwi/fig/codec'
import type { StateDef, DocumentStateDef } from '@open-pencil/scene-graph'

import {
  extractLowcodeAndPluginData,
  LOWCODE_BINDINGS_KEY,
  LOWCODE_DOCUMENT_STATE_KEY,
  LOWCODE_EVENTS_KEY,
  LOWCODE_INTERACTIVE_PROPS_KEY,
  LOWCODE_NODE_TYPE_KEY,
  LOWCODE_RENDER_CONDITION_KEY,
  LOWCODE_STATE_KEY
} from '#core/kiwi/fig/node-change/lowcode/plugin-data'

/** Build a minimal NodeChange-shaped object for `extractLowcodeAndPluginData`.
 *  The helper takes `Pick<NodeChange, 'pluginData'>`, so this typed literal
 *  satisfies the contract without a double-cast. Casing matches the codec:
 *  `pluginID` (uppercase D). */
function makeNc(pluginData: PluginData[]): { pluginData: PluginData[] } {
  return { pluginData }
}

// Use the mock import so oxlint doesn't strip it as unused.
void mock

describe('extractLowcodeAndPluginData (Phase 1 §12 step 2)', () => {
  test('empty pluginData → pluginData=[] and no lowcode fields', () => {
    const result = extractLowcodeAndPluginData(makeNc([]))
    expect(result).toEqual({ pluginData: [] })
  })

  test('hydrates a single lowcode/state entry into the structured field', () => {
    const state: StateDef[] = [{ id: 's1', name: 'count', type: 'number', defaultValue: 0 }]
    const result = extractLowcodeAndPluginData(
      makeNc([
        { pluginID: OPEN_PENCIL_PLUGIN_ID, key: LOWCODE_STATE_KEY, value: JSON.stringify(state) }
      ])
    )
    expect(result.state).toEqual(state)
    // Owned entries are stripped from the returned pluginData.
    expect(result.pluginData).toEqual([])
  })

  test('hydrates all four lowcode fields when all four entries are present', () => {
    const state: StateDef[] = [{ id: 's1', name: 'count', type: 'number', defaultValue: 0 }]
    const bindings = { text: { kind: 'ref' as const, stateId: 's1' } }
    const events = {
      onClick: [
        { id: 'a1', kind: 'setState' as const, targetStateId: 's1', valueExpr: 'count + 1' }
      ]
    }
    const interactiveProps = { text: 'Go' }
    const result = extractLowcodeAndPluginData(
      makeNc([
        { pluginID: OPEN_PENCIL_PLUGIN_ID, key: LOWCODE_STATE_KEY, value: JSON.stringify(state) },
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: LOWCODE_BINDINGS_KEY,
          value: JSON.stringify(bindings)
        },
        { pluginID: OPEN_PENCIL_PLUGIN_ID, key: LOWCODE_EVENTS_KEY, value: JSON.stringify(events) },
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: LOWCODE_INTERACTIVE_PROPS_KEY,
          value: JSON.stringify(interactiveProps)
        }
      ])
    )
    expect(result.state).toEqual(state)
    expect(result.bindings).toEqual(bindings)
    expect(result.events).toEqual(events)
    expect(result.interactiveProps).toEqual(interactiveProps)
    expect(result.pluginData).toEqual([])
  })

  test('malformed JSON drops the entry, leaves the field undefined, and warns', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const result = extractLowcodeAndPluginData(
        makeNc([{ pluginID: OPEN_PENCIL_PLUGIN_ID, key: LOWCODE_STATE_KEY, value: '{not-json' }])
      )
      expect(result.state).toBeUndefined()
      expect(result.pluginData).toEqual([])
      expect(warn).toHaveBeenCalledTimes(1)
      const [msg] = warn.mock.calls[0]
      expect(String(msg)).toContain(LOWCODE_STATE_KEY)
    } finally {
      warn.mockRestore()
    }
  })

  test('one malformed lowcode entry does not block the others on the same node', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const interactiveProps = { text: 'Go' }
      const result = extractLowcodeAndPluginData(
        makeNc([
          { pluginID: OPEN_PENCIL_PLUGIN_ID, key: LOWCODE_STATE_KEY, value: '{broken' },
          {
            pluginID: OPEN_PENCIL_PLUGIN_ID,
            key: LOWCODE_INTERACTIVE_PROPS_KEY,
            value: JSON.stringify(interactiveProps)
          }
        ])
      )
      expect(result.state).toBeUndefined()
      expect(result.interactiveProps).toEqual(interactiveProps)
    } finally {
      warn.mockRestore()
    }
  })

  test('unknown lowcode/* key (forward-compat) passes through pluginData unchanged', () => {
    const result = extractLowcodeAndPluginData(
      makeNc([{ pluginID: OPEN_PENCIL_PLUGIN_ID, key: 'lowcode/futureField', value: '"unknown"' }])
    )
    expect(result.pluginData).toEqual([
      { pluginId: OPEN_PENCIL_PLUGIN_ID, key: 'lowcode/futureField', value: '"unknown"' }
    ])
    expect(result.state).toBeUndefined()
  })

  test('non-lowcode OPEN_PENCIL entries (e.g. textDirection) pass through', () => {
    const result = extractLowcodeAndPluginData(
      makeNc([{ pluginID: OPEN_PENCIL_PLUGIN_ID, key: 'textDirection', value: 'rtl' }])
    )
    expect(result.pluginData).toEqual([
      { pluginId: OPEN_PENCIL_PLUGIN_ID, key: 'textDirection', value: 'rtl' }
    ])
  })

  test('foreign plugin entries are preserved alongside hydrated lowcode entries', () => {
    const state: StateDef[] = [{ id: 's1', name: 'count', type: 'number', defaultValue: 0 }]
    const result = extractLowcodeAndPluginData(
      makeNc([
        { pluginID: 'other-plugin', key: 'foo', value: 'bar' },
        { pluginID: OPEN_PENCIL_PLUGIN_ID, key: LOWCODE_STATE_KEY, value: JSON.stringify(state) },
        { pluginID: 'other-plugin', key: 'baz', value: 'qux' }
      ])
    )
    expect(result.state).toEqual(state)
    expect(result.pluginData).toEqual([
      { pluginId: 'other-plugin', key: 'foo', value: 'bar' },
      { pluginId: 'other-plugin', key: 'baz', value: 'qux' }
    ])
  })

  test('hydrates lowcode/nodeType into nodeTypeOverride for each of the 6 lowcode NodeTypes', () => {
    for (const type of ['BUTTON', 'INPUT', 'CHECKBOX', 'FORM', 'LIST', 'SELECT'] as const) {
      const result = extractLowcodeAndPluginData(
        makeNc([
          {
            pluginID: OPEN_PENCIL_PLUGIN_ID,
            key: LOWCODE_NODE_TYPE_KEY,
            value: JSON.stringify(type)
          }
        ])
      )
      expect(result.nodeTypeOverride).toBe(type)
      expect(result.pluginData).toEqual([])
    }
  })

  test('hydrates lowcode/renderCondition into renderCondition string (Phase 2 §9)', () => {
    const result = extractLowcodeAndPluginData(
      makeNc([
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: LOWCODE_RENDER_CONDITION_KEY,
          value: JSON.stringify('count > 0')
        }
      ])
    )
    expect(result.renderCondition).toBe('count > 0')
    expect(result.pluginData).toEqual([])
  })

  test('drops a non-string lowcode/renderCondition payload (forward-compat)', () => {
    const result = extractLowcodeAndPluginData(
      makeNc([
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: LOWCODE_RENDER_CONDITION_KEY,
          value: JSON.stringify({ unexpected: 'object' })
        }
      ])
    )
    expect(result.renderCondition).toBeUndefined()
    expect(result.pluginData).toEqual([])
  })

  test('hydrates bindings.expr alongside other bindings kinds (Phase 2 §9)', () => {
    const bindings = {
      text: { kind: 'expr' as const, expr: 'item.name' },
      placeholder: { kind: 'ref' as const, stateId: 's1' }
    }
    const result = extractLowcodeAndPluginData(
      makeNc([
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: LOWCODE_BINDINGS_KEY,
          value: JSON.stringify(bindings)
        }
      ])
    )
    expect(result.bindings).toEqual(bindings)
  })

  test('rejects an unknown nodeType override (decision #5 forward-compat applies — drop value)', () => {
    const result = extractLowcodeAndPluginData(
      makeNc([
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: LOWCODE_NODE_TYPE_KEY,
          value: JSON.stringify('UNKNOWN_FUTURE_TYPE')
        }
      ])
    )
    expect(result.nodeTypeOverride).toBeUndefined()
    expect(result.pluginData).toEqual([])
  })

  test('hydrates lowcode/documentState into lowcodeDocumentState array (Phase 2 §2)', () => {
    const docState: DocumentStateDef[] = [
      { id: 'd1', name: 'username', type: 'string', defaultValue: 'guest' },
      { id: 'd2', name: 'cartCount', type: 'number', defaultValue: 0 },
      { id: 'd3', name: 'isLoggedIn', type: 'boolean', defaultValue: false }
    ]
    const result = extractLowcodeAndPluginData(
      makeNc([
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: LOWCODE_DOCUMENT_STATE_KEY,
          value: JSON.stringify(docState)
        }
      ])
    )
    expect(result.lowcodeDocumentState).toEqual(docState)
    expect(result.pluginData).toEqual([])
  })

  test('hydrates bindings.docState alongside other binding kinds (Phase 2 §2)', () => {
    const bindings = {
      text: { kind: 'docState' as const, docStateName: 'cartCount' },
      placeholder: { kind: 'ref' as const, stateId: 's1' }
    }
    const result = extractLowcodeAndPluginData(
      makeNc([
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: LOWCODE_BINDINGS_KEY,
          value: JSON.stringify(bindings)
        }
      ])
    )
    expect(result.bindings).toEqual(bindings)
  })

  test('hydrates lowcode/freeLayout=true into freeLayoutOverride (Phase 2 §6)', () => {
    const result = extractLowcodeAndPluginData(
      makeNc([
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: 'lowcode/freeLayout',
          value: JSON.stringify(true)
        }
      ])
    )
    expect(result.freeLayoutOverride).toBe(true)
    expect(result.pluginData).toEqual([])
  })

  test('drops a non-true lowcode/freeLayout value defensively', () => {
    // A hand-edited .fig with `false` / `"true"` / `1` / `null` should not
    // accidentally trigger the FREE override.
    for (const bad of [false, 'true', 1, null, {}, 'FREE']) {
      const result = extractLowcodeAndPluginData(
        makeNc([
          {
            pluginID: OPEN_PENCIL_PLUGIN_ID,
            key: 'lowcode/freeLayout',
            value: JSON.stringify(bad)
          }
        ])
      )
      expect(result.freeLayoutOverride).toBeUndefined()
    }
  })

  test('legacy .fig with no lowcode/freeLayout entry leaves freeLayoutOverride undefined', () => {
    // The whole point of pluginData persistence: pre-§6 .fig files round-trip
    // with no FREE flag and no behaviour change.
    const result = extractLowcodeAndPluginData(makeNc([]))
    expect(result.freeLayoutOverride).toBeUndefined()
  })

  test('hydrates lowcode/supabaseConfig into lowcodeSupabaseConfig (Phase 3 §2)', () => {
    const config = { url: 'https://x.supabase.co', anonKey: 'anon-jwt', schema: 'public' }
    const result = extractLowcodeAndPluginData(
      makeNc([
        {
          pluginID: OPEN_PENCIL_PLUGIN_ID,
          key: 'lowcode/supabaseConfig',
          value: JSON.stringify(config)
        }
      ])
    )
    expect(result.lowcodeSupabaseConfig).toEqual(config)
    expect(result.pluginData).toEqual([])
  })

  test('drops a malformed lowcode/supabaseConfig defensively', () => {
    // Hand-edited / corrupt .fig with missing url / anonKey / wrong type.
    for (const bad of [
      { url: 'https://x' }, // missing anonKey
      { anonKey: 'k' }, // missing url
      { url: '', anonKey: 'k' }, // empty url
      { url: 'https://x', anonKey: '' }, // empty anonKey
      'not-an-object',
      null,
      42
    ]) {
      const result = extractLowcodeAndPluginData(
        makeNc([
          {
            pluginID: OPEN_PENCIL_PLUGIN_ID,
            key: 'lowcode/supabaseConfig',
            value: JSON.stringify(bad)
          }
        ])
      )
      expect(result.lowcodeSupabaseConfig).toBeUndefined()
    }
  })

  test('legacy .fig with no lowcode/supabaseConfig entry leaves field undefined', () => {
    // Pre-Phase-3 §2 .fig files round-trip with no Supabase wiring → field
    // stays undefined → compiler skips `_lowcode_supabase.ts` emit.
    const result = extractLowcodeAndPluginData(makeNc([]))
    expect(result.lowcodeSupabaseConfig).toBeUndefined()
  })
})
