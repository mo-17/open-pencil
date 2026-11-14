import { i18n } from '#vue/i18n/create'

export const toolMessageDefaults = {
  move: 'Move',
  frame: 'Frame',
  section: 'Section',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  polygon: 'Polygon',
  star: 'Star',
  pen: 'Pen',
  pencil: 'Pencil',
  text: 'Text',
  sticky: 'Sticky note',
  shape: 'Shape',
  connector: 'Connector',
  hand: 'Hand',
  input: 'Input',
  button: 'Button',
  selectField: 'Select',
  checkbox: 'Checkbox',
  form: 'Form',
  list: 'List',
  textarea: 'Textarea',
  radio: 'Radio',
  switch: 'Switch',
  datepicker: 'Date picker',
  map: 'Map',
  comment: 'Comment',
  eyedropper: 'Eyedropper',
  scale: 'Scale',
  eyedropperSample: 'Pick a color from the canvas'
} as const

export const toolMessages = i18n('tools', toolMessageDefaults)
