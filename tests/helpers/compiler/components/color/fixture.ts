import { compile, withDefaults } from '@open-pencil/compiler'

import { createBoundInputForm } from '../bound-input-form'

export function colorInputGraph() {
  const { graph, page, form, field } = createBoundInputForm({
    inputType: 'color',
    name: 'Color form',
    primaryState: 'color',
    initialValue: '#2563eb',
    savedStateID: 'docColor',
    savedState: 'docColor',
    savedValue: '#ea580c'
  })
  const color = field('Primary color', {
    validation: {
      required: true,
      messages: { required: 'Choose a color', pattern: 'Use six hex digits' }
    }
  })
  graph.updateNode(color.id, { bindings: { value: { kind: 'ref', stateId: 'color' } } })
  const doc = field('Document color', {})
  graph.updateNode(doc.id, { bindings: { value: { kind: 'docState', docStateName: 'docColor' } } })
  field('Read only color', { value: '#112233', readOnly: true })
  field('Disabled color', { value: '#998877', disabled: true })
  field('Uncontrolled color', { value: '#abcdef' })
  const button = (text: string, valueExpr?: string) =>
    graph.createNode('BUTTON', form.id, {
      width: 300,
      height: 36,
      interactiveProps: { text },
      ...(valueExpr
        ? {
            events: {
              onClick: [{ id: text, kind: 'setState' as const, targetStateId: 'color', valueExpr }]
            }
          }
        : {})
    })
  button('Empty color', '""')
  button('Invalid color', '"not-a-color"')
  button('Submit colors')
  graph.createNode('TEXT', form.id, {
    width: 300,
    height: 50,
    text: 'Colors',
    bindings: {
      text: {
        kind: 'expr',
        expr: '"Color[" + color + "] Doc[" + docColor + "] Submitted[" + submits + "]"'
      }
    }
  })
  return { graph, page, color, doc, form }
}
export function colorInputFixture(target: 'react' | 'vue') {
  const { graph, page } = colorInputGraph()
  const result = compile({
    graph,
    pageIds: [page.id],
    options: withDefaults({ target, devMode: false, router: 'none', sourceLocale: 'en' })
  })
  if (result.warnings.length) throw new Error(JSON.stringify(result.warnings))
  return { files: [...result.files] }
}
