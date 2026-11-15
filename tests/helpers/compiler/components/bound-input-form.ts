import { SceneGraph } from '@open-pencil/scene-graph'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'

interface BoundInputFormOptions {
  inputType: 'time' | 'datetime-local' | 'color'
  primaryState: string
  initialValue: string
  savedStateID: string
  savedState: string
  savedValue: string
  name?: string
}

export function createBoundInputForm({
  inputType,
  primaryState,
  initialValue,
  savedStateID,
  savedState,
  savedValue,
  name
}: BoundInputFormOptions) {
  const graph = new SceneGraph(),
    page = graph.getPages()[0]
  graph.updateNode(page.id, {
    state: [
      { id: primaryState, name: primaryState, type: 'string', defaultValue: initialValue },
      { id: 'submits', name: 'submits', type: 'number', defaultValue: 0 }
    ]
  })
  graph.updateNode(graph.rootId, {
    lowcodeDocumentState: [
      { id: savedStateID, name: savedState, type: 'string', defaultValue: savedValue }
    ]
  })
  const form = graph.createNode('FORM', page.id, {
    ...(name ? { name } : {}),
    width: 340,
    height: 650,
    layoutMode: 'VERTICAL',
    itemSpacing: 12,
    paddingLeft: 12,
    paddingTop: 12,
    events: {
      onSubmit: [
        {
          id: 'fixture-action-1',
          kind: 'setState',
          targetStateId: 'submits',
          valueExpr: 'submits + 1'
        }
      ]
    }
  })
  const field = (label: string, props: JSONObject) =>
    graph.createNode('INPUT', form.id, {
      name: label,
      width: 300,
      height: 44,
      paddingLeft: 12,
      paddingRight: 12,
      fontSize: 16,
      interactiveProps: { inputType, ariaLabel: label, ...props }
    })
  return { graph, page, form, field }
}

export function addFixtureSubmitButton(graph: SceneGraph, formId: string) {
  return graph.createNode('BUTTON', formId, {
    width: 320,
    height: 44,
    interactiveProps: { text: 'Submit' }
  })
}
