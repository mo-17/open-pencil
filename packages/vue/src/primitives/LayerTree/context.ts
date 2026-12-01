import { type ComputedRef, type InjectionKey, type Ref, inject, provide } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { LayoutMode, SceneNode } from '@open-pencil/scene-graph'
import type { ModuleInstanceV1 } from '@open-pencil/scene-graph/module'
import type { ShapeWithTextType } from '@open-pencil/scene-graph/shape-with-text'

/** What a shape layer's row draws as its icon: its outline in its box, turned and reflected. */
export const LAYER_OUTLINE_FIELDS = [
  'type',
  'width',
  'height',
  'rotation',
  'flipX',
  'flipY',
  'cornerRadius',
  'independentCorners',
  'topLeftRadius',
  'topRightRadius',
  'bottomRightRadius',
  'bottomLeftRadius',
  'cornerSmoothing',
  'arcData',
  'pointCount',
  'starInnerRadius',
  'vectorNetwork'
] as const satisfies readonly (keyof SceneNode)[]

export type LayerOutline = Pick<SceneNode, (typeof LAYER_OUTLINE_FIELDS)[number]>

export interface LayerNode {
  id: string
  name: string
  type: string
  layoutMode: LayoutMode
  /** Whether the layer holds a slot property's content. */
  slot?: boolean
  /** Whether the layer is an icon from a set. */
  icon?: boolean
  /** A shape with text's kind, which its row draws. */
  shapeWithTextType?: ShapeWithTextType
  /** A shape layer's own outline, which its row draws as its icon. */
  outline?: LayerOutline
  /** Whether the layer shows an image, which its row marks in place of the outline. */
  image?: boolean
  /** Whether the layer masks the layers above it. */
  mask?: boolean
  visible: boolean
  locked: boolean
  moduleIdentity?: Pick<ModuleInstanceV1, 'pluginId' | 'moduleType'>
  /** The variable modes set on the layer itself by collection id, which Figma tags its row with. */
  variableModes?: Record<string, string>
  children?: LayerNode[]
}

export interface LayerRow {
  node: LayerNode
  level: number
  hasChildren: boolean
}

export interface LayerSelectionMode {
  additive: boolean
  range: boolean
}

export interface LayerTreeVirtualizer {
  scrollToIndex: (index: number, options?: { align?: 'auto' | 'center' | 'end' | 'start' }) => void
}

export interface LayerDragInstruction {
  // `reparent` only fires in `last-in-group` mode and only when the cursor is
  // in the indent gutter to the left of the row icon — useLayerDrag currently
  // treats it as a no-op so the user can keep using on-row drops for their
  // intended level. A future pass can map it to a parent-level reorder.
  type: 'reorder-above' | 'reorder-below' | 'make-child' | 'reparent'
}

export interface LayerTreeContext {
  editor: Editor
  items: Ref<LayerNode[]>
  expanded: Ref<string[]>
  visibleRows: ComputedRef<LayerRow[]>
  treeVersion: Ref<number>
  selectedIds: ComputedRef<Set<string>>
  focused: Ref<boolean>
  indentPerLevel: number
  draggingId: Ref<string | null>
  instruction: Ref<LayerDragInstruction | null>
  instructionTargetId: Ref<string | null>
  setupDrag: (
    el: Ref<HTMLElement | null>,
    item: () => { id: string; level: number; hasChildren: boolean; parentId: string | null }
  ) => void
  select: (id: string, selection: boolean | LayerSelectionMode) => void
  toggleExpand: (id: string) => void
  setFocused: (focused: boolean) => void
  setVirtualizer: (virtualizer: LayerTreeVirtualizer) => void
  toggleVisibility: (id: string) => void
  toggleLock: (id: string) => void
  rename: (id: string, name: string) => void
  setRowRef: (id: string, el: HTMLElement | null) => void
}

export const LAYER_TREE_KEY: InjectionKey<LayerTreeContext> = Symbol('layer-tree')

export function provideLayerTree(ctx: LayerTreeContext) {
  provide(LAYER_TREE_KEY, ctx)
}

export function useLayerTree(): LayerTreeContext {
  const ctx = inject(LAYER_TREE_KEY)
  if (!ctx) throw new Error('[open-pencil] useLayerTree() called outside <LayerTreeRoot>')
  return ctx
}
