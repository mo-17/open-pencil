import type { Component } from 'vue'
import IconCalendar from '~icons/lucide/calendar'
import IconCheckSquare from '~icons/lucide/check-square'
import IconChevronDown from '~icons/lucide/chevron-down'
import IconCircle from '~icons/lucide/circle'
import IconCircleDot from '~icons/lucide/circle-dot'
import IconColumns from '~icons/lucide/columns-3'
import IconComponentSet from '~icons/lucide/component'
import IconComponent from '~icons/lucide/diamond'
import IconSpec from '~icons/lucide/file-text'
import IconFormInput from '~icons/lucide/form-input'
import IconFrame from '~icons/lucide/frame'
import IconGrid from '~icons/lucide/grid-3x3'
import IconGroup from '~icons/lucide/group'
import IconHand from '~icons/lucide/hand'
import IconImage from '~icons/lucide/image'
import IconSection from '~icons/lucide/layout-grid'
import IconLayoutList from '~icons/lucide/layout-list'
import IconList from '~icons/lucide/list'
import IconMap from '~icons/lucide/map'
import IconMessageCircle from '~icons/lucide/message-circle'
import IconMinus from '~icons/lucide/minus'
import IconMousePointer from '~icons/lucide/mouse-pointer'
import IconMousePointerSquare from '~icons/lucide/mouse-pointer-square'
import IconPalette from '~icons/lucide/palette'
import IconPenTool from '~icons/lucide/pen-tool'
import IconPencil from '~icons/lucide/pencil'
import IconPipette from '~icons/lucide/pipette'
import IconRows from '~icons/lucide/rows-3'
import IconScaling from '~icons/lucide/scaling'
import IconShapes from '~icons/lucide/shapes'
import IconSmile from '~icons/lucide/smile'
import IconSpline from '~icons/lucide/spline'
import IconSquare from '~icons/lucide/square'
import IconSlot from '~icons/lucide/square-dashed'
import IconMask from '~icons/lucide/squares-intersect'
import IconStar from '~icons/lucide/star'
import IconStickyNote from '~icons/lucide/sticky-note'
import IconText from '~icons/lucide/text'
import IconToggleLeft from '~icons/lucide/toggle-left'
import IconTriangle from '~icons/lucide/triangle'
import IconType from '~icons/lucide/type'

import type { Tool } from '@open-pencil/core'
import { isAutoLayoutMode, type LayoutMode, type SceneNode } from '@open-pencil/scene-graph'
import { readIcon } from '@open-pencil/scene-graph/icons'
import { type ModuleInstanceV1, readModuleInstance } from '@open-pencil/scene-graph/module'
import type { ShapeWithTextType } from '@open-pencil/scene-graph/shape-with-text'
import { slotPropertyId } from '@open-pencil/scene-graph/slots'
import type { JSONObject } from '@open-pencil/std/json'
import type { LayerOutline } from '@open-pencil/vue/primitives/LayerTree'

import { moduleIcon } from '@/app/editor/module-icons'

import { outlineIcon } from './outlines'
import { SHAPE_KIND_ICONS } from './shapes'

export const toolIcons: Record<Tool, Component> = {
  SELECT: IconMousePointer,
  FRAME: IconFrame,
  SECTION: IconSection,
  RECTANGLE: IconSquare,
  ELLIPSE: IconCircle,
  LINE: IconMinus,
  POLYGON: IconTriangle,
  STAR: IconStar,
  PEN: IconPenTool,
  PENCIL: IconPencil,
  TEXT: IconType,
  STICKY: IconStickyNote,
  SPEC: IconSpec,
  SHAPE_WITH_TEXT: IconShapes,
  CONNECTOR: IconSpline,
  HAND: IconHand,
  INPUT: IconFormInput,
  BUTTON: IconMousePointerSquare,
  SELECT_FIELD: IconChevronDown,
  CHECKBOX: IconCheckSquare,
  FORM: IconLayoutList,
  LIST: IconList,
  RADIO: IconCircleDot,
  TEXTAREA: IconText,
  DATEPICKER: IconCalendar,
  SWITCH: IconToggleLeft,
  MAP: IconMap,
  COMMENT: IconMessageCircle,
  EYEDROPPER: IconPipette,
  SCALE: IconScaling
}

export const NODE_ICONS: Partial<Record<string, Component>> = {
  SECTION: IconSection,
  ELLIPSE: IconCircle,
  FRAME: IconFrame,
  GROUP: IconGroup,
  COMPONENT: IconComponent,
  COMPONENT_SET: IconComponentSet,
  INSTANCE: IconComponent,
  LINE: IconMinus,
  TEXT: IconType,
  VECTOR: IconPenTool,
  RECTANGLE: IconSquare,
  INPUT: toolIcons.INPUT,
  BUTTON: toolIcons.BUTTON,
  SELECT: toolIcons.SELECT_FIELD,
  CHECKBOX: toolIcons.CHECKBOX,
  FORM: toolIcons.FORM,
  LIST: toolIcons.LIST,
  RADIO: toolIcons.RADIO,
  TEXTAREA: toolIcons.TEXTAREA,
  DATEPICKER: toolIcons.DATEPICKER,
  SWITCH: toolIcons.SWITCH,
  STICKY: IconStickyNote,
  SPEC: IconSpec,
  CONNECTOR: IconSpline
}

export const AUTO_LAYOUT_ICONS: Partial<Record<string, typeof IconSquare>> = {
  VERTICAL: IconRows,
  HORIZONTAL: IconColumns,
  GRID: IconGrid
}

export const COMPONENT_TYPES = new Set(['COMPONENT', 'COMPONENT_SET', 'INSTANCE'])

export { IconFrame, IconSquare }

interface NodeIconSource {
  type: string
  layoutMode: LayoutMode
  interactiveProps?: JSONObject
  moduleIdentity?: Pick<ModuleInstanceV1, 'pluginId' | 'moduleType'>
  slot?: boolean
  icon?: boolean
  shapeWithTextType?: ShapeWithTextType
  outline?: LayerOutline
  image?: boolean
  mask?: boolean
}

export function nodeIcon(node: NodeIconSource) {
  if (node.slot) return IconSlot
  // Figma marks any masking layer, frames and text too, but marks images on shapes only.
  if (node.mask) return IconMask
  if (node.type === 'SHAPE_WITH_TEXT' && node.shapeWithTextType) {
    return SHAPE_KIND_ICONS[node.shapeWithTextType]
  }
  if (node.outline) {
    if (node.image) return IconImage
    const icon = outlineIcon(node.outline)
    if (icon) return icon
  }
  if (node.icon && node.type === 'FRAME') return IconSmile
  if (node.type === 'INPUT' && node.interactiveProps?.inputType === 'color') return IconPalette
  if (node.type === 'FRAME') return frameIcon(node)
  return NODE_ICONS[node.type] ?? IconSquare
}

function frameIcon(node: NodeIconSource) {
  const module = node.moduleIdentity ?? readModuleInstance(node.interactiveProps?.module)
  if (module) return moduleIcon(module.pluginId, module.moduleType)
  return isAutoLayoutMode(node.layoutMode)
    ? (AUTO_LAYOUT_ICONS[node.layoutMode] ?? IconFrame)
    : IconFrame
}

/** `nodeIcon` for a scene node, which carries slot and icon identity in its data. */
export function sceneNodeIcon(node: SceneNode) {
  return nodeIcon({ ...node, slot: !!slotPropertyId(node), icon: !!readIcon(node) })
}
