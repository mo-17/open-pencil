import {
  BACKEND_INTEGER_RANGE,
  type DataFieldIR,
  type DataModelIR
} from '@open-pencil/lowcode/backend'
import type { SceneNode, StateDef } from '@open-pencil/scene-graph'

export function notesFieldStateType(field: DataFieldIR): StateDef['type'] {
  if (field.type === 'boolean') return 'boolean'
  if (field.type === 'integer' || field.type === 'number') return 'number'
  return 'string'
}

export function notesFieldControlType(field: DataFieldIR): SceneNode['type'] {
  if (field.type === 'boolean') return 'CHECKBOX'
  if (field.type === 'enum') return 'SELECT'
  if (field.id === 'content' && field.type === 'string') return 'TEXTAREA'
  return 'INPUT'
}

/** Keep the editable form's integer bounds aligned with its generated API. */
export function notesFieldProps(
  field: DataFieldIR,
  model: DataModelIR
): SceneNode['interactiveProps'] {
  if (field.type === 'integer')
    return {
      inputType: 'number',
      step: 1,
      ...BACKEND_INTEGER_RANGE,
      validation: { required: true, ...BACKEND_INTEGER_RANGE, pattern: '^[+-]?[0-9]+$' }
    }
  if (field.type === 'enum') {
    const definition = model.enums.find((entry) => entry.id === field.enumId)
    if (!definition) throw new Error('Missing notes field enum.')
    return {
      ariaLabel: field.name,
      options: ['', ...definition.values],
      validation: { required: true }
    }
  }
  return {}
}
