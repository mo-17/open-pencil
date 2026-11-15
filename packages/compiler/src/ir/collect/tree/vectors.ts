import { renderNodesToSVG } from '@open-pencil/core/io/formats/svg'
import {
  isAutoLayoutMode,
  type NodeType,
  type SceneGraph,
  type SceneNode
} from '@open-pencil/scene-graph'
import { getMotionChannels } from '@open-pencil/scene-graph/motion'

// Pure-vector shape types whose appearance IS the path geometry. As plain
// `<div>`s they emit only size + fill→bg, i.e. a solid colored box (icons show
// up as squares in the preview). Instead we emit the node's geometry as inline
// SVG (reusing core's headless SVG exporter) inside the layout wrapper.
// RECTANGLE / ELLIPSE / ROUNDED_RECTANGLE / FRAME stay CSS boxes — a div with a
// background / border-radius is the faithful (and lighter) representation.
const SVG_SHAPE_TYPES: ReadonlySet<NodeType> = new Set([
  'VECTOR',
  'BOOLEAN_OPERATION',
  'STAR',
  'POLYGON',
  'LINE'
])

// Container types that fold into a single inline SVG when their whole visible
// subtree is vectors — i.e. a multi-path icon. `import_svg` wraps a multi-path
// icon in a FRAME of full-size VECTOR children (each path is a separate node at
// 0,0 spanning the frame). Emitting each child as its own SVG div left them
// unpositioned, so they stacked / overlapped (icon paths misaligned). Folding
// the container to one `renderNodesToSVG([containerId])` puts every path in one
// shared viewBox at its true coordinates. RECTANGLE / ELLIPSE / FORM are
// excluded — they carry their own CSS-box / form semantics.
const VECTOR_FOLDABLE_CONTAINERS: ReadonlySet<NodeType> = new Set([
  'FRAME',
  'GROUP',
  'SECTION',
  'COMPONENT',
  'INSTANCE'
])

/**
 * A node is an "icon" emittable as one inline SVG when it is a vector shape, or
 * a foldable container whose every visible child is itself such a node
 * (recursively). Empty containers don't qualify (nothing to render).
 */
function isVectorIcon(node: SceneNode, graph: SceneGraph): boolean {
  if (SVG_SHAPE_TYPES.has(node.type)) return true
  if (!VECTOR_FOLDABLE_CONTAINERS.has(node.type)) return false
  if (node.motionScene) return false
  // The folded SVG wrapper uses vector Motion semantics. Keep a CSS box
  // boundary when the container itself animates a box-only channel so values
  // such as border radius are not silently lowered to an inert vector target.
  if (requiresBoxMotionTarget(node)) return false
  // An auto-layout container of several icons is layout, not one icon. Folding
  // it removes the children that provide HUG sizing and leaves a 100%-sized SVG
  // with no intrinsic wrapper dimensions (the browser expands it to 300×150).
  // Imported multi-path icon wrappers use non-auto layout and still fold.
  if (isAutoLayoutMode(node.layoutMode)) return false
  const visibleChildren = graph.getChildren(node.id).filter((c) => c.visible)
  // Folding descendants into one raw SVG would erase their individual DOM
  // identity, Motion tokens, and event targets. Keep an element boundary for
  // every behavioral descendant instead.
  if (visibleChildren.some((child) => subtreeRequiresRuntimeElement(child, graph))) return false
  return visibleChildren.length > 0 && visibleChildren.every((c) => isVectorIcon(c, graph))
}

function requiresBoxMotionTarget(node: SceneNode): boolean {
  if (!node.motion || node.motion.version < 2) return false
  return (
    getMotionChannels(node.motion.tracks.flatMap((track) => track.keyframes)).cornerRadius === true
  )
}

function subtreeRequiresRuntimeElement(node: SceneNode, graph: SceneGraph): boolean {
  if (node.motion || node.motionScene || node.prototype || node.transitionKey) return true
  if (Object.values(node.events ?? {}).some((actions) => actions.length > 0)) return true
  return graph
    .getChildren(node.id)
    .some((child) => child.visible && subtreeRequiresRuntimeElement(child, graph))
}

/**
 * Render a vector node (or an all-vector container — `renderNodesToSVG` walks
 * descendants) to a self-contained inline `<svg>` string, or undefined when
 * there's no renderable geometry (falls back to the plain div). It normalizes
 * to a `0 0 w h` viewBox; we drop the `<?xml?>` prelude (`xmlDeclaration:
 * false`) and swap the fixed pixel width/height for 100% so the SVG fills the
 * layout wrapper (whose Tailwind size classes already carry the node's
 * dimensions). `preserveAspectRatio="none"` makes responsive flex/grid or
 * animated dimensions scale intrinsic geometry instead of letterboxing it.
 */
function buildVectorSVG(node: SceneNode, graph: SceneGraph): string | undefined {
  const animatedEffects = animatedEffectIndices(node)
  const svg = renderNodesToSVG(graph, '', [node.id], {
    xmlDeclaration: false,
    includeNodeIds: true,
    // The emitted HTML wrapper already carries root opacity/rotation/blend.
    // Keep descendants self-contained in SVG while avoiding double application
    // on the folded source node itself.
    presentationOwnedNodeIds: new Set([node.id]),
    effectFilter: (owner, _effect, index) => owner.id !== node.id || !animatedEffects.has(index)
  })
  if (!svg) return undefined
  return svg.replace(
    /(<svg\b[^>]*?)\swidth="[^"]*"\sheight="[^"]*"/,
    '$1 width="100%" height="100%" preserveAspectRatio="none" overflow="visible"'
  )
}

function animatedEffectIndices(node: SceneNode): Set<number> {
  if (!node.motion || node.motion.version < 2) return new Set()
  const channels = getMotionChannels(node.motion.tracks.flatMap((track) => track.keyframes))
  const result = new Set<number>()
  if (channels.blur || channels.shadow) {
    const index = node.effects.findIndex(
      (effect) =>
        effect.visible && (effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR')
    )
    if (index !== -1) result.add(index)
  }
  if (channels.blur || channels.shadow) {
    const index = node.effects.findIndex(
      (effect) => effect.visible && effect.type === 'DROP_SHADOW'
    )
    if (index !== -1) result.add(index)
  }
  return result
}

/**
 * Drop paint-derived Tailwind classes (fill→`bg-*`, stroke→`border*`, plus
 * `ring-*`/`shadow-*`) from a vector-shape wrapper. The fill/stroke/effects now
 * live in the inline SVG; leaving `bg-[<fill>]` on the wrapper would paint a
 * solid box of the icon's own color behind it — i.e. the square would persist.
 * Layout/size/position/opacity/`rounded-*` classes are kept.
 */
function stripPaintClasses(className: string): string {
  return className
    .split(/\s+/)
    .filter((c) => c !== '' && !/^(bg-|border(-|$)|ring(-|$)|shadow(-|$))/.test(c))
    .join(' ')
}

/**
 * For an icon node (a vector shape or an all-vector container, see
 * isVectorIcon), build its inline SVG and strip paint classes from the wrapper;
 * for everything else (or a node with no renderable geometry) pass the className
 * through unchanged. Returns `extra` to spread onto the IRElement (`{ rawHtml }`
 * or `{}`) so the caller adds no extra branches.
 * Registered module hosts preserve their box boundary because their adapter
 * owns the background layer while authored vector children remain DOM overlays.
 */
export function resolveVectorSVG(
  node: SceneNode,
  graph: SceneGraph,
  className: string,
  preserveContainer = false
): { className: string; extra: { rawHtml?: string } } {
  if (preserveContainer || !isVectorIcon(node, graph)) return { className, extra: {} }
  const svg = buildVectorSVG(node, graph)
  if (svg === undefined) return { className, extra: {} }
  return { className: stripPaintClasses(className), extra: { rawHtml: svg } }
}
