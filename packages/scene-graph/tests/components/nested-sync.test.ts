import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import {
  assignmentOverrideField,
  deleteInstanceOverride,
  setInstanceOverride
} from '@open-pencil/scene-graph/instances/overrides'

test('outer sync preserves a nested edit without blocking sibling or other-field inheritance', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const inner = graph.createNode('COMPONENT', page.id)
  graph.createNode('TEXT', inner.id, { text: 'Default', opacity: 1 })
  const outer = graph.createNode('COMPONENT', page.id)
  const nestedSource = graph.createInstance(inner.id, outer.id)
  const first = graph.createInstance(outer.id, page.id)
  const second = graph.createInstance(outer.id, page.id)
  if (!nestedSource || !first || !second) throw new Error('Missing instances')
  const firstNested = graph.getChildren(first.id)[0]
  const firstText = graph.getChildren(firstNested.id)[0]
  const secondText = graph.getChildren(graph.getChildren(second.id)[0].id)[0]
  const sourceText = graph.getChildren(nestedSource.id)[0]
  graph.updateNode(firstText.id, { text: 'Local edit' })
  recordInstanceOverride(graph, firstText.id, ['text'])
  graph.updateNode(sourceText.id, { text: 'Component edit', opacity: 0.5 })
  graph.syncInstances(outer.id)
  expect(firstText.text).toBe('Local edit')
  expect(firstText.opacity).toBe(0.5)
  expect(secondText.text).toBe('Component edit')
  expect(graph.getChildren(firstNested.id)).toHaveLength(1)

  deleteInstanceOverride(firstNested.instanceOverrides, firstNested.id, firstText.id, 'text')
  graph.syncInstances(outer.id)
  expect(firstText.text).toBe('Component edit')
})

test('nested component reorders keep copies under their actual parent and publish the move', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const component = graph.createNode('COMPONENT', page.id)
  const frame = graph.createNode('FRAME', component.id)
  graph.createNode('RECTANGLE', frame.id, { name: 'First' })
  const second = graph.createNode('RECTANGLE', frame.id, { name: 'Second' })
  const instance = graph.createInstance(component.id, page.id)
  if (!instance) throw new Error('Missing instance')
  const copyFrame = graph.getChildren(instance.id)[0]
  const [copyFirst, copySecond] = graph.getChildren(copyFrame.id)
  graph.insertChildAt(second.id, frame.id, 0)
  const moves: Array<{
    id: string
    parentId: string
    index: number
    previousParentId: string | null
  }> = []
  const stop = graph.onNodeEvents({
    reordered: (id, parentId, index, previousParentId) =>
      moves.push({ id, parentId, index, previousParentId })
  })
  graph.syncInstance(instance.id)
  stop()
  expect(instance.childIds).toEqual([copyFrame.id])
  expect(copyFrame.childIds).toEqual([copySecond.id, copyFirst.id])
  expect(copyFirst.parentId).toBe(copyFrame.id)
  expect(copySecond.parentId).toBe(copyFrame.id)
  expect(moves).toEqual([
    { id: copySecond.id, parentId: copyFrame.id, index: 0, previousParentId: copyFrame.id }
  ])
})

/** A card whose badge the card's component assigns "Multiplier", and two instances of the card. */
function cardWithAssignedBadge() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const badge = graph.createNode('COMPONENT', page.id, {
    componentPropertyDefinitions: [
      { id: 'badge-label', name: 'Label', type: 'TEXT', defaultValue: 'Default' }
    ]
  })
  graph.createNode('TEXT', badge.id, {
    text: 'Default',
    componentPropertyReferences: [{ propertyId: 'badge-label', field: 'TEXT' }]
  })
  const card = graph.createNode('COMPONENT', page.id)
  const sourceBadge = graph.createInstance(badge.id, card.id, {
    componentPropertyAssignments: { 'badge-label': 'Multiplier' }
  })
  const instance = graph.createInstance(card.id, page.id)
  const sibling = graph.createInstance(card.id, page.id)
  if (!sourceBadge || !instance || !sibling) throw new Error('Missing instances')
  const nested = graph.getChildren(instance.id)[0]
  const label = graph.getChildren(nested.id)[0]
  const siblingLabel = graph.getChildren(graph.getChildren(sibling.id)[0].id)[0]
  // The card instance edits the label, as a Figma file records a text override on it.
  graph.updateNode(label.id, { text: 'Bonus amount' })
  setInstanceOverride(instance.instanceOverrides, instance.id, label.id, 'text')
  return { graph, badge, card, instance, nested, label, siblingLabel }
}

test('a text edit in the outer instance outranks the assignment its component makes', () => {
  const { graph, badge, card, instance, label, siblingLabel } = cardWithAssignedBadge()
  graph.updateNode(graph.getChildren(badge.id)[0].id, { opacity: 0.5 })

  for (const component of [card, badge, card]) {
    graph.syncInstances(component.id)
    expect(label.text).toBe('Bonus amount')
    expect(siblingLabel.text).toBe('Multiplier')
  }
  expect(label.opacity).toBe(0.5)
  deleteInstanceOverride(instance.instanceOverrides, instance.id, label.id, 'text')
  graph.syncInstances(card.id)
  expect(label.text).toBe('Multiplier')
})

test('an assignment the same instance overrides outranks its text edit', () => {
  const { graph, card, instance, nested, label } = cardWithAssignedBadge()
  graph.updateNode(nested.id, { componentPropertyAssignments: { 'badge-label': 'Assigned' } })
  setInstanceOverride(
    instance.instanceOverrides,
    instance.id,
    nested.id,
    assignmentOverrideField('badge-label'),
    'Assigned'
  )

  graph.syncInstances(card.id)

  expect(label.text).toBe('Assigned')
})
