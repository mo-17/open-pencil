import {
  Button as RekaButton,
  Checkbox as RekaCheckbox,
  Switch as RekaSwitch,
  Textarea as RekaTextarea
} from '../behaviours/elements'
import { LOWCODE_INTRINSIC_ELEMENTS } from '../lowcode'
import {
  node,
  type BaseProps,
  type EllipseProps,
  type VectorProps,
  type ComponentProps,
  type InstanceProps,
  type ParagraphProps,
  type SpanProps,
  type TextProps,
  type TreeNode
} from '../tree'

type Child = TreeNode | string

function withChildren(type: string, props: Record<string, unknown>, children: Child[]): TreeNode {
  if (children.length > 0) {
    return node(type, { ...props, children })
  }
  return node(type, props)
}

export function Frame(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('frame', props, children)
}

export function Text(props: TextProps, ...children: Child[]): TreeNode {
  return withChildren('text', props, children)
}

export function Span(props: SpanProps, ...children: Child[]): TreeNode {
  return withChildren('text-span', props, children)
}

export function Paragraph(props: ParagraphProps, ...children: Child[]): TreeNode {
  return withChildren('text-paragraph', props, children)
}

export function Rectangle(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('rectangle', props, children)
}

export function Ellipse(props: BaseProps & EllipseProps, ...children: Child[]): TreeNode {
  return withChildren('ellipse', props, children)
}

export function Line(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('line', props, children)
}

export function Star(
  props: BaseProps & { points?: number; innerRadius?: number },
  ...children: Child[]
): TreeNode {
  return withChildren('star', props, children)
}

export function Polygon(
  props: BaseProps & { pointCount?: number },
  ...children: Child[]
): TreeNode {
  return withChildren('polygon', props, children)
}

export function Vector(props: BaseProps & VectorProps, ...children: Child[]): TreeNode {
  return withChildren('vector', props, children)
}

export function Group(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('group', props, children)
}

export function Section(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('section', props, children)
}

export function Component(props: ComponentProps, ...children: Child[]): TreeNode {
  return withChildren('component', props, children)
}

export function ComponentSet(props: ComponentProps, ...children: Child[]): TreeNode {
  return withChildren('component-set', props, children)
}

export function Instance(props: InstanceProps, ...children: Child[]): TreeNode {
  return withChildren('instance', props, children)
}

function lowcodeButton(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('button', props, children)
}

export function Input(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('input', props, children)
}

export function Select(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('select', props, children)
}

function lowcodeCheckbox(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('checkbox', props, children)
}

export function Form(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('form', props, children)
}

export function List(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('list', props, children)
}

export function Radio(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('radio', props, children)
}

function lowcodeTextarea(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('textarea', props, children)
}

export function DatePicker(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('datepicker', props, children)
}

function lowcodeSwitch(props: BaseProps, ...children: Child[]): TreeNode {
  return withChildren('switch', props, children)
}

export const View = Frame
export const Rect = Rectangle
export const Page = Frame

export const INTRINSIC_ELEMENTS = [
  'frame',
  'text',
  'text-span',
  'text-paragraph',
  'rectangle',
  'ellipse',
  'line',
  'star',
  'polygon',
  'vector',
  'group',
  'section',
  'component',
  'component-set',
  'instance',
  ...LOWCODE_INTRINSIC_ELEMENTS
] as const

/** The fork control function also exposes the official Reka namespace. */
export const Button = Object.assign(lowcodeButton, RekaButton)

/** The fork control function also exposes the official Reka namespace. */
export const Checkbox = Object.assign(lowcodeCheckbox, RekaCheckbox)

/** The fork control function also exposes the official Reka namespace. */
export const Switch = Object.assign(lowcodeSwitch, RekaSwitch)

/** The fork control function also exposes the official Reka namespace. */
export const Textarea = Object.assign(lowcodeTextarea, RekaTextarea)
