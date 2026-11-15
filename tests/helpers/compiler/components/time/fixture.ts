import { compile, withDefaults } from '@open-pencil/compiler'

import { createBoundInputForm } from '../bound-input-form'

const INPUT_SCENARIOS = {
  time: {
    initial: '09:30:15',
    saved: '21:00',
    label: '预约时间',
    required: '请选择预约时间',
    min: '08:00',
    max: '18:00',
    readOnly: '10:00',
    disabled: '11:00',
    uncontrolled: '12:00',
    status: 'Time'
  },
  'datetime-local': {
    initial: '2028-02-29T09:30:15',
    saved: '2028-03-01T21:00',
    label: '预约日期时间',
    required: '请选择预约日期时间',
    min: '2028-02-29T08:00',
    max: '2028-03-01T18:00',
    readOnly: '2028-02-29T10:00',
    disabled: '2028-02-29T11:00',
    uncontrolled: '2028-02-29T12:00',
    status: 'DateTime'
  }
} as const

export function timeInputFixture(
  target: 'react' | 'vue',
  kind: keyof typeof INPUT_SCENARIOS = 'time'
) {
  const config = INPUT_SCENARIOS[kind]
  const { graph, page, form, field } = createBoundInputForm({
    inputType: kind,
    primaryState: 'appointment',
    initialValue: config.initial,
    savedStateID: 'remembered',
    savedState: 'rememberedTime',
    savedValue: config.saved
  })
  const appointment = field(config.label, {
    min: config.min,
    max: config.max,
    step: 15,
    validation: { required: true, messages: { required: config.required } }
  })
  graph.updateNode(appointment.id, { bindings: { value: { kind: 'ref', stateId: 'appointment' } } })
  const documentTime = field('Document time', {})
  graph.updateNode(documentTime.id, {
    bindings: { value: { kind: 'docState', docStateName: 'rememberedTime' } }
  })
  if (kind === 'time') field('Night shift', { value: '23:00', min: '22:00', max: '02:00' })
  field('Read only time', { value: config.readOnly, readOnly: true })
  field('Disabled time', { value: config.disabled, disabled: true })
  field('Uncontrolled time', { value: config.uncontrolled })
  graph.createNode('BUTTON', form.id, {
    width: 300,
    height: 44,
    interactiveProps: { text: 'Clear time' },
    events: {
      onClick: [
        { id: 'fixture-action-2', kind: 'setState', targetStateId: 'appointment', valueExpr: '""' }
      ]
    }
  })
  graph.createNode('BUTTON', form.id, {
    width: 300,
    height: 44,
    interactiveProps: { text: 'Submit time' }
  })
  graph.createNode('TEXT', form.id, {
    width: 300,
    height: 70,
    text: 'Time state',
    bindings: {
      text: {
        kind: 'expr',
        expr: `"${config.status}[" + appointment + "] Doc[" + rememberedTime + "] Submitted[" + submits + "]"`
      }
    }
  })
  const output = compile({
    graph,
    pageIds: [page.id],
    options: withDefaults({ target, devMode: false, router: 'none' })
  })
  if (output.warnings.length) throw new Error(JSON.stringify(output.warnings))
  return { files: [...output.files] }
}
