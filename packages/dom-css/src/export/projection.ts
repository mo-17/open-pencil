import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { readIcon } from '@open-pencil/scene-graph/icons'
import { imageDataURL } from '@open-pencil/scene-graph/images'
import { shaderContentNode, shaderOfPaint } from '@open-pencil/scene-graph/shaders'

import { type CSSModes, DesignTokens } from '../tokens/references'
import {
  type DesignDocument,
  type DesignElement,
  type DesignNode,
  type DesignStyleDeclaration
} from '../types'
import {
  addImageStyle,
  BOX_PAINT,
  type FieldCSS,
  styleFromTextNode,
  styleFromSceneNode,
  layerShader,
  addShaderLayerStyle
} from './projection/style'
import { insideRightToLeftFrame, textElementContent } from './text'
export { isPositioned } from './projection/style'

const DOM_CSS_PLUGIN_ID = 'open-pencil-dom-css'

const IMAGE_SOURCE_URL_KEY = 'image-source-url'

/**
 * Draws a vector-shaped layer as an inline `<svg>` element sized to the layer, from the
 * engine's own SVG export. dom-css cannot depend on that engine, so it comes in as an option.
 */
export type VectorElementRenderer = (graph: SceneGraph, node: SceneNode) => DesignElement | null

export interface SceneGraphToDesignOptions {
  rootId?: string
  includeSourceIds?: boolean
  /** Write variable-bound values as `var(--name)` where CSS resolves them as drawn. Default true. */
  tokens?: boolean
  /** Vector, boolean, star, polygon, and icon layers as inline SVG; without it they project as boxes. */
  vectorElement?: VectorElementRenderer
  /** Match the canvas to the pixel, as preview does, rather than write the CSS one would by hand. */
  canvasMetrics?: CanvasMetrics
  /** Hidden layers to project as shown, such as the tab panels a component reveals itself. */
  shown?: ReadonlySet<string>
  /** Whether roots keep their place in their parents; false for roots a host places, as islands. */
  placeRoots?: boolean
}

/** What the canvas measures and CSS would work out differently. */
export interface CanvasMetrics {
  /** The line height of text with an automatic one, in pixels, when it has one for every line. */
  autoLineHeight: (node: SceneNode) => number | undefined
}

/** Layers whose shape only paths describe, which CSS boxes cannot draw. */
const VECTOR_SHAPES = new Set<SceneNode['type']>(['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON'])

function nodeChildren(graph: SceneGraph, node: SceneNode): SceneNode[] {
  return node.childIds
    .map((id) => graph.getNode(id))
    .filter((child): child is SceneNode => child !== undefined)
}

function imageSourceURL(node: SceneNode): string | undefined {
  return node.pluginData.find(
    (entry) => entry.pluginId === DOM_CSS_PLUGIN_ID && entry.key === IMAGE_SOURCE_URL_KEY
  )?.value
}

function imageSourceForNode(graph: SceneGraph, node: SceneNode): string | undefined {
  const fill = node.fills.at(0)
  const bytes =
    fill?.type === 'IMAGE' && fill.imageHash ? graph.images.get(fill.imageHash) : undefined
  return bytes ? imageDataURL(bytes) : imageSourceURL(node)
}

/** A button keeps its native content while its image fill sits behind it. */
function buttonImage(graph: SceneGraph, node: SceneNode): DesignElement | undefined {
  const fill = node.fills.at(0)
  if (fill?.type === 'IMAGE' && !fill.visible) return undefined
  const src = imageSourceForNode(graph, node)
  if (!src) return undefined
  const inlineStyle: DesignStyleDeclaration = {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '100%',
    height: '100%',
    'pointer-events': 'none',
    'border-radius': 'inherit',
    'z-index': '-1'
  }
  addImageStyle(inlineStyle, node)
  if (fill?.type === 'IMAGE' && fill.opacity < 1) inlineStyle.opacity = String(fill.opacity)
  return {
    type: 'element',
    tagName: 'img',
    attrs: { src, alt: '', 'aria-hidden': 'true' },
    inlineStyle,
    children: []
  }
}

function attrsForNode(
  graph: SceneGraph,
  node: SceneNode,
  includeSourceIds: boolean
): Record<string, string> {
  const attrs: Record<string, string> = includeSourceIds
    ? { 'data-open-pencil-node-id': node.id }
    : {}
  if (node.type === 'BUTTON') {
    attrs.type = 'button'
    if (node.interactiveProps?.disabled === true) attrs.disabled = 'disabled'
    return attrs
  }
  const sourceURL = imageSourceURL(node)
  if (sourceURL) attrs.src = sourceURL
  const fill = node.fills.at(0)
  if (
    fill?.type !== 'IMAGE' ||
    !fill.imageHash ||
    (shaderOfPaint(node, fill) && !shaderOfPaint(node, fill)?.input)
  )
    return attrs
  const bytes = graph.images.get(fill.imageHash)
  if (!bytes) return attrs
  return { ...attrs, src: imageDataURL(bytes) }
}

function tagNameForNode(node: SceneNode): string {
  if (node.type === 'BUTTON') return 'button'
  if (node.type === 'SECTION') return 'section'
  const fill = node.fills.at(0)
  const image =
    fill?.type === 'IMAGE' && (!shaderOfPaint(node, fill) || shaderOfPaint(node, fill)?.input)
  if ((image || imageSourceURL(node)) && node.childIds.length === 0) return 'img'
  return 'div'
}

interface ProjectionContext {
  graph: SceneGraph
  includeSourceIds: boolean
  tokens: DesignTokens | undefined
  vectorElement: VectorElementRenderer | undefined
  canvasMetrics: CanvasMetrics | undefined
  shown: ReadonlySet<string> | undefined
  placeRoots: boolean
}

/**
 * A vector layer as the renderer's `<svg>`, placed where the layer's box would be: its
 * position, size, opacity, and transform stay, and its paint is the SVG's, not the box's.
 */
function vectorDesignNode(
  context: ProjectionContext,
  node: SceneNode,
  attrs: Record<string, string>,
  style: DesignStyleDeclaration
): DesignElement | null {
  const drawn = context.vectorElement?.(context.graph, node)
  if (!drawn) return null
  const placement = Object.fromEntries(
    Object.entries(style).filter(([property]) => !BOX_PAINT.test(property))
  )
  return {
    ...drawn,
    attrs: { ...drawn.attrs, ...attrs },
    inlineStyle: { ...drawn.inlineStyle, ...placement },
    sourceSceneNodeId: node.id,
    sourceSceneNode: node
  }
}

function addButtonImageStyle(style: DesignStyleDeclaration): void {
  // Contain the decorative image without placing it above text or other layers.
  if (!('position' in style)) style.position = 'relative'
  style.isolation = 'isolate'
  delete style['object-fit']
  delete style['aspect-ratio']
}

function addDefaultButtonLabel(node: SceneNode, children: DesignNode[]): void {
  if (node.type !== 'BUTTON' || children.length > 0) return
  const label = node.interactiveProps?.text
  children.push({
    type: 'text',
    text: typeof label === 'string' && label.trim() ? label : 'Button'
  })
}

function sceneNodeToDesignNode(
  context: ProjectionContext,
  node: SceneNode,
  inherited: CSSModes,
  root: boolean
): DesignNode | null {
  if ((!node.visible && !context.shown?.has(node.id)) || node.internalOnly) return null
  const { graph, includeSourceIds, tokens, canvasMetrics: metrics } = context
  node = shaderContentNode(graph, node)
  // A root its host places is projected alone, as a page's top-level layer is.
  const placed = (!root || context.placeRoots) && node.parentId
  const parent = placed ? graph.getNode(placed) : undefined
  const entered = tokens?.enter(node, inherited, root)
  const modes = entered?.modes ?? inherited
  const attrs = { ...attrsForNode(graph, node, includeSourceIds), ...entered?.attrs }
  const css: FieldCSS = (field, literal) => tokens?.reference(node, field, modes) ?? literal
  const profile = graph.documentColorSpace

  if (node.type === 'TEXT') {
    const content = textElementContent(
      node,
      styleFromTextNode(
        graph,
        node,
        parent,
        css,
        profile,
        metrics,
        insideRightToLeftFrame(graph, node)
      ),
      profile
    )
    return {
      type: 'element',
      tagName: content.tagName,
      attrs,
      inlineStyle: content.style,
      sourceSceneNodeId: node.id,
      sourceSceneNode: node,
      children: content.children
    }
  }

  // An icon is one drawing, however many paths it has.
  if (VECTOR_SHAPES.has(node.type) || readIcon(node)) {
    const vector = vectorDesignNode(
      context,
      node,
      attrs,
      styleFromSceneNode(graph, node, parent, css, profile, metrics)
    )
    if (vector) return vector
  }

  const children = nodeChildren(graph, node)
    .map((child) => sceneNodeToDesignNode(context, child, modes, false))
    .filter((child): child is DesignNode => child !== null)

  addDefaultButtonLabel(node, children)

  const tagName = tagNameForNode(node)
  const inlineStyle = styleFromSceneNode(graph, node, parent, css, profile, metrics, tagName === 'img')
  const image = node.type === 'BUTTON' ? buttonImage(graph, node) : undefined
  if (image) {
    children.unshift(image)
    addButtonImageStyle(inlineStyle)
  }

  if (node.type === 'CANVAS') {
    return {
      type: 'element',
      tagName: 'main',
      attrs,
      sourceSceneNodeId: node.id,
      sourceSceneNode: node,
      children
    }
  }

  const style = inlineStyle
  const shader = layerShader(graph, node)
  if (shader) addShaderLayerStyle(style)
  return {
    type: 'element',
    tagName,
    attrs,
    inlineStyle: style,
    sourceSceneNodeId: node.id,
    sourceSceneNode: node,
    children,
    shader
  }
}

function projectionContext(
  graph: SceneGraph,
  { includeSourceIds = true, tokens = true, placeRoots = true, ...rest }: SceneGraphToDesignOptions
): ProjectionContext {
  const { vectorElement, canvasMetrics, shown } = rest
  const designTokens = tokens ? new DesignTokens(graph) : undefined
  return {
    graph,
    includeSourceIds,
    tokens: designTokens,
    vectorElement,
    canvasMetrics,
    shown,
    placeRoots
  }
}

export function sceneGraphToDesignDocument(
  graph: SceneGraph,
  options: SceneGraphToDesignOptions = {}
): DesignDocument {
  const root = graph.getNode(options.rootId ?? graph.rootId)
  const context = projectionContext(graph, options)
  const modes = context.tokens?.defaultModes() ?? new Map<string, string>()
  const children = root
    ? nodeChildren(graph, root)
        .map((child) => sceneNodeToDesignNode(context, child, modes, true))
        .filter((child): child is DesignNode => child !== null)
    : []

  return {
    type: 'document',
    sourceGraph: graph,
    tokens: context.tokens,
    children
  }
}

/** Project one node, including its own box, instead of the children of a root. */
export function sceneNodeToDesignDocument(
  graph: SceneGraph,
  nodeId: string,
  options: Omit<SceneGraphToDesignOptions, 'rootId'> = {}
): DesignDocument {
  return sceneNodesToDesignDocument(graph, [nodeId], options)
}

/**
 * Project several nodes, each with its own box, as one document: the tokens any of them
 * references are the document's, so its stylesheet defines them all.
 */
export function sceneNodesToDesignDocument(
  graph: SceneGraph,
  nodeIds: readonly string[],
  options: Omit<SceneGraphToDesignOptions, 'rootId'> = {}
): DesignDocument {
  const context = projectionContext(graph, options)
  const modes = context.tokens?.defaultModes() ?? new Map<string, string>()
  const children = nodeIds.flatMap((id) => {
    const node = graph.getNode(id)
    const projected = node ? sceneNodeToDesignNode(context, node, modes, true) : null
    return projected ? [projected] : []
  })
  return { type: 'document', sourceGraph: graph, tokens: context.tokens, children }
}

export type { SceneGraphToDesignOptions as ToDesignDocumentOptions }
