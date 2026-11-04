import { expect, test } from 'bun:test'

import { effectScope, shallowReactive, shallowRef } from 'vue'

import { createEditor } from '@open-pencil/core'
import { createDataGridModuleFrameOverrides } from '@open-pencil/core/plugins'
import type { SceneNode } from '@open-pencil/scene-graph'

import { useLowcodeEventEditor } from '@/app/lowcode/events/use'

test('only a validated data-grid frame authors selection events and stale targets cannot write', () => {
  const editor = shallowReactive(createEditor())
  const grid = editor.graph.createNode(
    'FRAME',
    editor.state.currentPageId,
    createDataGridModuleFrameOverrides()
  )
  const plain = editor.graph.createNode('FRAME', editor.state.currentPageId)
  const selected = shallowRef<SceneNode | undefined>(grid)
  const scope = effectScope()
  try {
    const events = scope.run(() => useLowcodeEventEditor(editor, selected))
    if (!events) throw new Error('Missing event editor')
    expect(events.availableEvents.value).toEqual(['onChange'])
    events.target.value?.commit([{ id: 'select', kind: 'toast', messageExpr: '$value.id' }])
    expect(grid.events?.onChange?.[0]?.id).toBe('select')
    const stale = events.target.value
    selected.value = plain
    expect(events.availableEvents.value).toEqual([])
    stale?.commit([])
    expect(grid.events?.onChange?.[0]?.id).toBe('select')
    expect(plain.events).toBeUndefined()
  } finally {
    scope.stop()
    editor.dispose()
  }
})
