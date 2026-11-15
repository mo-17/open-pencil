import { hitsConnectorLine } from './connectors/hit'
import { getWorldMatrix } from './coordinate'
import type { SceneGraph } from './graph'
import Matrix from './matrix'
import { clipsChildren } from './node-defaults'
import { hitsShape, strokeReach } from './outline/hit'
import { paintShows } from './paints/shows'
import type { Rect } from './primitives'
import { isAutoLayoutMode } from './types'

/** Host-owned presentation supplies input boundaries without changing authored paints or visibility. */
export interface HitTestOptions {
  /** Optional view boundary: ancestors outside it do not clip or hide this scope. */
  rootId?: string
  includeChild?: (parent: SceneNode, child: SceneNode) => boolean
  childClip?: (parent: SceneNode) => Rect | null
  /** Renderer-owned content can make an unpainted container pickable within its node bounds. */
  hasOwnContent?: (node: SceneNode) => boolean
}
import type { SceneNode, NodeType } from './types'

const CONTAINER_TYPES = new Set<NodeType>([
  'CANVAS',
  'FRAME',
  'FORM',
  'LIST',
  'GROUP',
  'SECTION',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE'
])
const OPAQUE_CONTAINER_TYPES = new Set<NodeType>(['COMPONENT', 'INSTANCE'])

/** Whether a container's own paints show, so its empty area is drawn (`paintShows`). */
function showsPaint(node: SceneNode): boolean {
  return node.fills.some(paintShows) || node.strokes.some(paintShows)
}

function isTopLevel(graph: SceneGraph, node: SceneNode): boolean {
  const parent = node.parentId ? graph.nodes.get(node.parentId) : undefined
  return parent?.type === 'CANVAS' || parent?.type === 'SECTION'
}

/**
 * An open container whose empty area still belongs to it, as in Figma: a top-level frame with auto
 * layout is selected, hovered, and dragged by its gaps and padding, while its children stay one
 * click away, with or without a fill. A plain top-level frame's empty area is background, and a
 * nested frame's empty area belongs to it only as a click target (see `frameChildAt`).
 */
function ownsItsEmptyArea(graph: SceneGraph, node: SceneNode): boolean {
  return node.type === 'FRAME' && isAutoLayoutMode(node.layoutMode) && isTopLevel(graph, node)
}

function hasTransformedAncestor(
  node: SceneNode,
  graph: SceneGraph,
  cache: Map<string, boolean>
): boolean {
  const cached = cache.get(node.id)
  if (cached !== undefined) return cached
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  const transformed =
    node.rotation !== 0 ||
    node.flipX ||
    node.flipY ||
    (parent ? hasTransformedAncestor(parent, graph, cache) : false)
  cache.set(node.id, transformed)
  return transformed
}

/** Whether the point lies in the node's box, grown by `pad` canvas units on every side. */
function containsPoint(
  px: number,
  py: number,
  node: SceneNode,
  graph: SceneGraph,
  transformCache: Map<string, boolean>,
  padOrBounds: number | Rect = 0
): boolean {
  const bounds =
    typeof padOrBounds === 'number'
      ? {
          x: -padOrBounds,
          y: -padOrBounds,
          width: node.width + padOrBounds * 2,
          height: node.height + padOrBounds * 2
        }
      : padOrBounds
  if (!hasTransformedAncestor(node, graph, transformCache)) {
    const absolute = graph.getAbsolutePosition(node.id)
    return (
      px >= absolute.x + bounds.x &&
      px <= absolute.x + bounds.x + bounds.width &&
      py >= absolute.y + bounds.y &&
      py <= absolute.y + bounds.y + bounds.height
    )
  }

  const m = getWorldMatrix(node, graph)

  const inv = Matrix.invert(m)
  if (!inv) return false

  const [localX, localY] = Matrix.mapPoints(inv, [px, py])
  return (
    localX >= bounds.x &&
    localX <= bounds.x + bounds.width &&
    localY >= bounds.y &&
    localY <= bounds.y + bounds.height
  )
}

function childrenContainPoint(
  graph: SceneGraph,
  px: number,
  py: number,
  parent: SceneNode,
  transformCache: Map<string, boolean>,
  options?: HitTestOptions
): boolean {
  if (clipsChildren(parent) && !containsPoint(px, py, parent, graph, transformCache)) return false
  const clip = options?.childClip?.(parent)
  return (
    !clip ||
    (clip.width > 0 &&
      clip.height > 0 &&
      containsPoint(px, py, parent, graph, transformCache, clip))
  )
}

function scopeIncludesPoint(
  graph: SceneGraph,
  px: number,
  py: number,
  scopeId: string,
  transformCache: Map<string, boolean>,
  options?: HitTestOptions
): boolean {
  let node = graph.getNode(scopeId)
  while (node) {
    if (!node.visible || node.internalOnly) return false
    if (node.id === options?.rootId) return true
    const parent = node.parentId ? graph.getNode(node.parentId) : undefined
    if (!parent) return options?.rootId === undefined
    if (
      options?.includeChild?.(parent, node) === false ||
      !childrenContainPoint(graph, px, py, parent, transformCache, options)
    )
      return false
    node = parent
  }
  return false
}

/**
 * How a walk down the layers takes a click. `deep` reaches past containers to the deepest layer;
 * `pad`, in canvas units, grows each leaf layer's box, as Figma takes a click a few screen pixels
 * outside a shape; `instanceBodies` lets a deep walk take an instance's empty area whatever its
 * fill, as a plain click does, where a ⌘-click counts only a fill that shows.
 */
interface HitWalk {
  deep: boolean
  pad: number
  instanceBodies: boolean
  locked: boolean
  options?: HitTestOptions
  transformCache: Map<string, boolean>
}

function walkOf(
  deep: boolean,
  pad = 0,
  instanceBodies = false,
  options?: HitTestOptions,
  locked = false
): HitWalk {
  return { deep, pad, instanceBodies, locked, options, transformCache: new Map() }
}

/** Whether a container's empty area under the point takes a click reaching past containers. */
function takesEmptyArea(graph: SceneGraph, node: SceneNode, walk: HitWalk): boolean {
  // Figma counts an empty area only where a paint shows, except a main component's, which always
  // counts, and an instance's when the click is a plain one.
  if (node.type === 'COMPONENT' || showsPaint(node) || ownsItsEmptyArea(graph, node)) return true
  if (walk.options?.hasOwnContent?.(node)) return true
  return walk.instanceBodies && node.type === 'INSTANCE'
}

/**
 * What a hit inside a container reports: the container itself when it is locked (a locked layer,
 * where one is hit at all, stands in for everything inside it) or the walk stops at containers.
 */
function standIn(container: SceneNode, hit: SceneNode, deep: boolean): SceneNode {
  return container.locked || !deep ? container : hit
}

function hitTestTransparentContainer(
  graph: SceneGraph,
  px: number,
  py: number,
  child: SceneNode,
  walk: HitWalk
): SceneNode | null {
  if (child.type === 'GROUP') {
    // A group fits its layers, so a padded click on one at its edge falls just outside it.
    if (!containsPoint(px, py, child, graph, walk.transformCache, walk.pad)) return null
    // A group has no area of its own, as in Figma: between its layers the click falls through to
    // whatever lies under the group.
    const childHit = hitTestChildren(graph, px, py, child.id, walk)
    return childHit ? standIn(child, childHit, walk.deep) : null
  }

  const childHit = hitTestChildren(graph, px, py, child.id, walk)
  if (childHit) return standIn(child, childHit, true)

  if (
    containsPoint(px, py, child, graph, walk.transformCache) &&
    takesEmptyArea(graph, child, walk)
  )
    return child
  return null
}

/** The topmost layer under the point among a container's children. */
function hitTestChildren(
  graph: SceneGraph,
  px: number,
  py: number,
  parentId: string,
  walk: HitWalk
): SceneNode | null {
  const parent = graph.nodes.get(parentId)
  if (!parent) return null
  const { transformCache, pad, options } = walk

  if (!childrenContainPoint(graph, px, py, parent, transformCache, options)) return null

  for (let i = parent.childIds.length - 1; i >= 0; i--) {
    const child = graph.nodes.get(parent.childIds[i])
    if (!child || child.internalOnly || !child.visible || (child.locked && !walk.locked)) continue
    if (options?.includeChild?.(parent, child) === false) continue
    if (CONTAINER_TYPES.has(child.type)) {
      if (OPAQUE_CONTAINER_TYPES.has(child.type) && !walk.deep) {
        // A plain click takes an instance or component anywhere in its box, with a fill or
        // without, as in Figma.
        if (containsPoint(px, py, child, graph, transformCache)) return child
        continue
      }
      const hit = hitTestTransparentContainer(graph, px, py, child, walk)
      if (hit) return hit
      continue
    }

    if (child.type === 'CONNECTOR') {
      if (hitsConnectorLine(graph, child, px, py, pad)) return child
      continue
    }
    if (hitsLeaf(graph, px, py, child, transformCache, pad)) return child
  }

  return null
}

function hitTestInScope(
  graph: SceneGraph,
  px: number,
  py: number,
  deep: boolean,
  scopeId?: string,
  options?: HitTestOptions,
  pad = 0
): SceneNode | null {
  const scope = scopeId ?? graph.rootId
  const transformCache = new Map<string, boolean>()
  if (options && !scopeIncludesPoint(graph, px, py, scope, transformCache, options)) return null
  return hitTestChildren(graph, px, py, scope, walkOf(deep, pad, false, options))
}

/**
 * Whether a click lands on a leaf layer: on what its paints draw, as Figma tests shapes (see
 * `hitsShape`), or on its box for layers without an outline to test, such as text.
 */
function hitsLeaf(
  graph: SceneGraph,
  px: number,
  py: number,
  node: SceneNode,
  transformCache: Map<string, boolean>,
  pad: number
): boolean {
  if (!containsPoint(px, py, node, graph, transformCache, pad + strokeReach(node))) return false
  return (
    hitsShape(graph, node, px, py, pad) ?? containsPoint(px, py, node, graph, transformCache, pad)
  )
}

export function hitTest(
  graph: SceneGraph,
  px: number,
  py: number,
  scopeId?: string,
  options?: HitTestOptions
): SceneNode | null {
  return hitTestInScope(graph, px, py, false, scopeId, options)
}

export function hitTestDeep(
  graph: SceneGraph,
  px: number,
  py: number,
  scopeId?: string,
  padOrOptions: number | HitTestOptions = 0,
  options?: HitTestOptions
): SceneNode | null {
  return hitTestInScope(
    graph,
    px,
    py,
    true,
    scopeId,
    typeof padOrOptions === 'number' ? options : padOrOptions,
    typeof padOrOptions === 'number' ? padOrOptions : 0
  )
}

function hitTestFrameChildren(
  graph: SceneGraph,
  px: number,
  py: number,
  parentId: string,
  excludeIds: Set<string>,
  transformCache: Map<string, boolean>,
  options?: HitTestOptions
): SceneNode | null {
  const parent = graph.nodes.get(parentId)
  if (!parent) return null
  if (!childrenContainPoint(graph, px, py, parent, transformCache, options)) return null

  let best: SceneNode | null = null

  for (const childId of parent.childIds) {
    if (excludeIds.has(childId)) continue
    const child = graph.nodes.get(childId)
    if (!child || child.internalOnly || !child.visible) continue
    if (options?.includeChild?.(parent, child) === false) continue

    if (!CONTAINER_TYPES.has(child.type)) continue
    if (!containsPoint(px, py, child, graph, transformCache)) continue

    best = child

    const deeper = hitTestFrameChildren(graph, px, py, childId, excludeIds, transformCache, options)
    if (deeper) best = deeper
  }

  return best
}

export function hitTestFrame(
  graph: SceneGraph,
  px: number,
  py: number,
  excludeIds: Set<string>,
  scopeId?: string,
  options?: HitTestOptions
): SceneNode | null {
  const scope = scopeId ?? graph.rootId
  const transformCache = new Map<string, boolean>()
  if (options && !scopeIncludesPoint(graph, px, py, scope, transformCache, options)) return null
  return hitTestFrameChildren(graph, px, py, scope, excludeIds, transformCache, options)
}
/**
 * A container a click looks into by itself, as in Figma: a top-level frame (on the page or in a
 * section) or a section that holds layers, and a component set. On a FigJam board frames stay
 * closed (`framesOpen` false): a click inside one selects the frame.
 */
function opensByItself(
  graph: SceneGraph,
  node: SceneNode,
  framesOpen = true,
  options?: HitTestOptions
): boolean {
  if (node.type === 'COMPONENT_SET') return true
  if (node.childIds.length === 0) return false
  if (node.type === 'SECTION') return true
  return (
    framesOpen &&
    node.type === 'FRAME' &&
    (isTopLevel(graph, node) || options?.hasOwnContent?.(node) === true)
  )
}

/** Empty authored freeform frames in a host are transparent. FIG frames keep the click target. */
function isTransparentHostFrame(node: SceneNode, options?: HitTestOptions): boolean {
  return (
    !!options?.hasOwnContent &&
    node.source.format !== 'fig' &&
    !isAutoLayoutMode(node.layoutMode) &&
    !showsPaint(node) &&
    !options.hasOwnContent(node)
  )
}

/**
 * The topmost frame among a container's children whose bounds hold the point, filled or not: in
 * Figma a click on the empty area of a frame inside an open container, or of an empty frame on the
 * page or in a section, selects that frame, while a deep (⌘) click looks through it.
 */
function frameChildAt(
  graph: SceneGraph,
  container: SceneNode,
  px: number,
  py: number,
  framesOpen = true,
  options?: HitTestOptions,
  locked = false
): SceneNode | null {
  const transformCache = new Map<string, boolean>()
  for (let i = container.childIds.length - 1; i >= 0; i--) {
    const child = graph.nodes.get(container.childIds[i])
    if (!child || child.internalOnly || !child.visible || child.type !== 'FRAME') continue
    if (child.locked && !locked) continue
    if (options?.includeChild?.(container, child) === false) continue
    if (isTransparentHostFrame(child, options)) continue
    // A board, such as a top-level frame in a section, keeps its empty area as background.
    if (opensByItself(graph, child, framesOpen, options) && !ownsItsEmptyArea(graph, child))
      continue
    if (containsPoint(px, py, child, graph, transformCache)) return child
  }
  return null
}

/**
 * The containers the selection opens: every ancestor of a selected layer inside the scope, so a
 * click reaches the siblings of selected layers, and a selected container itself, so hover and a
 * read-only click reach the layer under the point. A plain press inside a selected frame still
 * drags the frame, as in Figma, which `pressesSelection` in the Vue input decides. A selected group
 * or boolean stays closed: clicking inside it keeps it selected.
 */
function openedBySelection(
  graph: SceneGraph,
  selectedIds: ReadonlySet<string>,
  scopeId: string,
  framesOpen: boolean,
  enteredId: string | null
): Set<string> {
  const ancestors = new Set<string>()
  // An entered container is open whatever its kind, so a double-click into a board's frame
  // reaches its layers; its ancestors open with it.
  for (let id = enteredId; id && id !== scopeId && !ancestors.has(id);) {
    ancestors.add(id)
    id = graph.nodes.get(id)?.parentId ?? null
  }
  for (const id of selectedIds) {
    const node = graph.nodes.get(id)
    if (
      node &&
      node.childIds.length > 0 &&
      node.type !== 'GROUP' &&
      node.type !== 'BOOLEAN_OPERATION' &&
      // A board's frame stays closed when selected: a click inside keeps it selected.
      (framesOpen || node.type !== 'FRAME' || !isTopLevel(graph, node))
    )
      ancestors.add(id)
    let parentId = node?.parentId
    while (parentId && parentId !== scopeId && !ancestors.has(parentId)) {
      ancestors.add(parentId)
      parentId = graph.nodes.get(parentId)?.parentId
    }
  }
  return ancestors
}

function ownsSelectableContent(
  graph: SceneGraph,
  node: SceneNode,
  options?: HitTestOptions
): boolean {
  return ownsItsEmptyArea(graph, node) || options?.hasOwnContent?.(node) === true
}

/**
 * The layer a click selects, as in Figma. It walks from the scope down to the deepest layer under
 * the point and stops at the first layer that is not open. Top-level frames and sections with
 * layers and component sets are open, and so is every ancestor of the selection, so clicks reach
 * the siblings of selected layers. Where every layer under the point is open, a container opened
 * by the selection is selected, so is a top-level frame with auto layout, and a plain top-level
 * frame or a section is not.
 */
export interface SelectableHitOptions extends HitTestOptions {
  /** Canvas units a leaf layer's box grows by, as Figma takes a click a few pixels outside. */
  pad?: number
  /** Whether top-level frames are looked into (a design) or selected whole (a board). */
  framesOpen?: boolean
  /** The container a double-click entered, open along with its ancestors. */
  enteredId?: string | null
  /**
   * Whether locked layers are hit, each standing in for everything inside it: a right-click
   * selects one, as in Figma, while a press and hover pass through it.
   */
  locked?: boolean
}

function selectableAncestry(graph: SceneGraph, deepest: SceneNode, scopeId: string): SceneNode[] {
  const chain: SceneNode[] = []
  for (let node: SceneNode | undefined = deepest; node && node.id !== scopeId;) {
    chain.unshift(node)
    node = node.parentId ? graph.nodes.get(node.parentId) : undefined
  }
  return chain
}

export function hitTestSelectable(
  graph: SceneGraph,
  px: number,
  py: number,
  scopeId: string,
  selectedIds: ReadonlySet<string>,
  options: SelectableHitOptions = {}
): SceneNode | null {
  const { pad = 0, framesOpen = true, enteredId = null, locked = false } = options
  // A plain click: the walk takes an instance's empty area whatever its fill.
  const walk = walkOf(true, pad, true, options, locked)
  if (!scopeIncludesPoint(graph, px, py, scopeId, walk.transformCache, options)) return null
  const deepest = hitTestChildren(graph, px, py, scopeId, walk)
  if (!deepest) {
    const scope = graph.nodes.get(scopeId)
    return scope ? frameChildAt(graph, scope, px, py, framesOpen, options, locked) : null
  }

  const chain = selectableAncestry(graph, deepest, scopeId)

  const opened = openedBySelection(graph, selectedIds, scopeId, framesOpen, enteredId)

  for (const node of chain) {
    // A locked layer, hit only with `locked`, stands in for everything inside it.
    if (node.locked) return node
    if (!opened.has(node.id) && !opensByItself(graph, node, framesOpen, options)) return node
  }
  const last = chain.at(-1)
  if (!last) return null
  const frame = frameChildAt(graph, last, px, py, framesOpen, options, locked)
  if (frame) return frame
  if (ownsSelectableContent(graph, last, options)) return last
  return opened.has(last.id) && !opensByItself(graph, last, framesOpen, options) ? last : null
}

/** Whether a click looks into this container rather than selecting it; see `hitTestSelectable`. */
export function isOpenContainer(graph: SceneGraph, nodeId: string, framesOpen = true): boolean {
  const node = graph.nodes.get(nodeId)
  return node !== undefined && opensByItself(graph, node, framesOpen)
}

/**
 * The innermost open container under the point when every layer there is open: a marquee starting
 * here selects that container's layers, as in Figma.
 */
export function hitTestOpenContainer(
  graph: SceneGraph,
  px: number,
  py: number,
  scopeId: string
): SceneNode | null {
  const deepest = hitTestChildren(graph, px, py, scopeId, walkOf(true))
  for (let node: SceneNode | undefined = deepest ?? undefined; node && node.id !== scopeId;) {
    if (!opensByItself(graph, node) || ownsItsEmptyArea(graph, node)) return null
    node = node.parentId ? graph.nodes.get(node.parentId) : undefined
  }
  return deepest
}

/** Whether the point lies inside the node's rotated and flipped bounds. */
export function isPointInNode(graph: SceneGraph, nodeId: string, px: number, py: number): boolean {
  const node = graph.nodes.get(nodeId)
  return node !== undefined && containsPoint(px, py, node, graph, new Map())
}

/** Which layers take a drop, and which are only looked through, as in Figma. */
interface DropRules {
  takes: (node: SceneNode) => boolean
  passThrough: ReadonlySet<NodeType>
}

const LAYER_TARGETS = new Set<NodeType>([
  'FRAME',
  'FORM',
  'LIST',
  'SECTION',
  'COMPONENT',
  'INSTANCE'
])
const COMPONENT_TARGETS = new Set<NodeType>(['FRAME', 'SECTION', 'INSTANCE'])

function dropRules(options: DropTargetOptions): DropRules {
  const { componentSetIds } = options
  if (!componentSetIds) {
    return {
      takes: (node) => LAYER_TARGETS.has(node.type),
      passThrough: new Set(['GROUP', 'COMPONENT_SET'])
    }
  }
  // Components never go into other components, and a set only takes back its own variants.
  return {
    takes: (node) =>
      COMPONENT_TARGETS.has(node.type) ||
      (node.type === 'COMPONENT_SET' && componentSetIds.has(node.id)),
    passThrough: new Set(['GROUP'])
  }
}

function dropTargetIn(
  graph: SceneGraph,
  px: number,
  py: number,
  parent: SceneNode,
  excludeIds: ReadonlySet<string>,
  rules: DropRules,
  transformCache: Map<string, boolean>,
  options?: HitTestOptions
): SceneNode | null {
  if (!childrenContainPoint(graph, px, py, parent, transformCache, options)) return null
  // A clipped-away part of a child is not under the cursor.
  if (clipsChildren(parent) && !containsPoint(px, py, parent, graph, transformCache)) return null

  for (let i = parent.childIds.length - 1; i >= 0; i--) {
    const childId = parent.childIds[i]
    if (excludeIds.has(childId)) continue
    const child = graph.nodes.get(childId)
    if (!child || child.internalOnly || !child.visible || child.locked) continue
    if (options?.includeChild?.(parent, child) === false) continue
    const target = rules.takes(child)
    if (!target && !rules.passThrough.has(child.type)) continue

    const deeper = dropTargetIn(graph, px, py, child, excludeIds, rules, transformCache, options)
    if (deeper) return deeper
    if (target && containsPoint(px, py, child, graph, transformCache)) return child
  }

  return null
}

export interface DropTargetOptions extends HitTestOptions {
  /**
   * Set when the dropped layers are all main components: the component sets they come from.
   * Components then go only into frames, sections, instances, and those sets.
   */
  componentSetIds?: ReadonlySet<string>
}

/**
 * The topmost unlocked frame, section, component, or instance under the point, in its rotated
 * shape and inside its clipping ancestors. Groups and component sets are looked through but never
 * returned, except that a set takes dropped components; locked layers and their contents are
 * skipped.
 */
export function hitTestDropTarget(
  graph: SceneGraph,
  px: number,
  py: number,
  excludeIds: ReadonlySet<string>,
  scopeId?: string,
  options: DropTargetOptions = {}
): SceneNode | null {
  const scope = graph.nodes.get(scopeId ?? graph.rootId)
  if (!scope) return null
  return dropTargetIn(graph, px, py, scope, excludeIds, dropRules(options), new Map(), options)
}
