import { lineStrokeEnds } from '@open-pencil/scene-graph/arrow-caps'
import type { RenderColorSpace } from '@open-pencil/scene-graph/color'
import { shaderContentNode } from '@open-pencil/scene-graph/shaders'

import { normalizeDashPattern } from '#core/canvas/strokes'
import { fittedDashPattern } from '#core/canvas/strokes/sides'
import { computeContentBounds } from '#core/io/formats/raster'

import {
  createFilterDef,
  formatColor,
  nextDefId,
  resolveFill,
  SVG_BLEND_MODE,
  SVG_STROKE_CAP,
  SVG_STROKE_JOIN
} from './defs'
import {
  arcPath,
  geometryBlobToSVGPath,
  hasRadius,
  makePolygonPoints,
  round,
  roundedPolygonPath,
  roundedRectPath,
  vectorNetworkToSVGPaths
} from './paths'

export {
  geometryBlobToSVGPath,
  nodeOutlinePath,
  vectorNetworkToSVGPaths,
  type OutlineNode
} from './paths'

import type { SceneGraph, SceneNode, Fill, Stroke } from '@open-pencil/scene-graph'

import type { SVGExportContext, SVGFontAlias } from './defs'
import { svg, renderSVGNode } from './node'
import type { SVGNode } from './node'
import { renderTextNode } from './text/export'
import type { SVGTextLayout } from './text/lines'

// --- Node rendering ---

function fillGeometryElements(
  node: SceneNode,
  common: Record<string, string | number | undefined>,
  ctx: SVGExportContext,
  fallbackFills?: Fill[]
): SVGNode[] {
  const elements: SVGNode[] = []
  for (const geo of node.fillGeometry) {
    const d = geometryBlobToSVGPath(geo.commandsBlob)
    if (!d) continue
    const attrs = {
      d,
      'fill-rule': geo.windingRule === 'EVENODD' ? 'evenodd' : undefined,
      ...common
    }
    const pathFills = geo.fills?.length ? geo.fills : fallbackFills
    if (!pathFills) {
      elements.push(svg('path', attrs))
      continue
    }
    const visibleFills = pathFills.filter((fill) => fill.visible)
    if (visibleFills.length === 0) {
      elements.push(svg('path', { ...attrs, fill: 'none' }))
      continue
    }
    for (const [index, fill] of visibleFills.entries()) {
      const fillAttr = resolveFill(fill, node, ctx)
      if (!fillAttr) continue
      elements.push(
        svg('path', {
          ...attrs,
          fill: fillAttr,
          stroke: index === visibleFills.length - 1 ? common.stroke : 'none'
        })
      )
    }
  }
  return elements
}

function vectorShapeElements(
  node: SceneNode,
  common: Record<string, string | number | undefined>,
  strokeAttrs: Record<string, string | number | undefined>,
  ctx: SVGExportContext,
  fallbackFills?: Fill[],
  includeStrokeGeometry = true
): SVGNode[] {
  const elements: SVGNode[] = []
  if (node.fillGeometry.length > 0) {
    elements.push(...fillGeometryElements(node, common, ctx, fallbackFills))
  } else if (node.vectorNetwork) {
    const paths = vectorNetworkToSVGPaths(node.vectorNetwork)
    for (const d of paths) {
      elements.push(svg('path', { d, ...common }))
    }
  }
  if (
    includeStrokeGeometry &&
    node.strokeGeometry.length > 0 &&
    strokeAttrs.stroke &&
    strokeAttrs.stroke !== 'none'
  ) {
    for (const geo of node.strokeGeometry) {
      const d = geometryBlobToSVGPath(geo.commandsBlob)
      if (d) {
        elements.push(
          svg('path', {
            ...common,
            d,
            fill: strokeAttrs.stroke as string,
            'fill-opacity': strokeAttrs['stroke-opacity'],
            stroke: 'none',
            'data-op-paint': 'stroke-outline'
          })
        )
      }
    }
  }
  // A VECTOR with no network or imported geometry is visually empty in
  // CanvasKit. Do not synthesize a rectangular SVG shape for it: that fallback
  // would make static paints and box/effect Motion animate pixels that do not
  // exist on the OpenPencil canvas.
  return elements
}

/** A line's dashes stretched along it as the canvas lays them, half a dash at each end. */
function lineDashAttrs(stroke: Stroke | undefined, length: number) {
  const fitted = fittedDashPattern(length, normalizeDashPattern(stroke?.dashPattern))
  if (!fitted) return {}
  return {
    'stroke-dasharray': fitted.intervals.map((size) => round(size)).join(' '),
    'stroke-dashoffset': round(fitted.offset)
  }
}

function nodeShapeElements(
  node: SceneNode,
  fillAttr: string | null,
  strokeAttrs: Record<string, string | number | undefined>,
  ctx: SVGExportContext,
  fillIndex: number
): SVGNode[] {
  const marker = ctx.includeNodeIds
    ? { 'data-op-node-id': node.id, 'data-op-fill-index': fillIndex }
    : {}
  const common: Record<string, string | number | undefined> = {
    ...marker,
    fill: fillAttr ?? 'none',
    ...strokeAttrs
  }

  switch (node.type) {
    case 'ELLIPSE': {
      if (node.arcData) {
        return [svg('path', { d: arcPath(node), ...common })]
      }
      return [
        svg('ellipse', {
          cx: round(node.width / 2),
          cy: round(node.height / 2),
          rx: round(node.width / 2),
          ry: round(node.height / 2),
          ...common
        })
      ]
    }

    case 'LINE': {
      // Where the canvas strokes it: to one side of the line, with its caps inside its length.
      const stroke = node.strokes.find((item) => item.visible)
      const { start, end } = lineStrokeEnds(
        node.width,
        node.height,
        stroke?.weight ?? 0,
        stroke?.cap ?? node.strokeCap
      )
      return [
        svg('line', {
          ...marker,
          x1: round(start.x),
          y1: round(start.y),
          x2: round(end.x),
          y2: round(end.y),
          fill: 'none',
          ...strokeAttrs,
          ...lineDashAttrs(stroke, Math.hypot(end.x - start.x, end.y - start.y))
        })
      ]
    }

    case 'STAR':
    case 'POLYGON':
      return node.cornerRadius > 0
        ? [svg('path', { d: roundedPolygonPath(node), ...common })]
        : [svg('polygon', { points: makePolygonPoints(node), ...common })]

    case 'VECTOR':
      return vectorShapeElements(node, common, strokeAttrs, ctx)

    case 'BOOLEAN_OPERATION':
      if (node.fillGeometry.length > 0) {
        // CanvasKit paints/strokes the resolved boolean path itself. Imported
        // strokeGeometry is a cache for vector outlines, not an additional
        // boolean result path, so do not render it a second time here.
        return vectorShapeElements(node, common, strokeAttrs, ctx, undefined, false)
      }
      // Headless SVG export cannot evaluate child-only boolean operations. Fail
      // closed instead of inventing a rectangle or rendering the uncombined
      // source children as though they were the boolean result.
      return []

    default: {
      if (hasRadius(node)) {
        if (node.independentCorners) {
          return [svg('path', { d: roundedRectPath(node), ...common })]
        }
        return [
          svg('rect', {
            width: round(node.width),
            height: round(node.height),
            rx: round(node.cornerRadius),
            ry: round(node.cornerRadius),
            ...common
          })
        ]
      }
      return [svg('rect', { width: round(node.width), height: round(node.height), ...common })]
    }
  }
}

// --- Main recursive renderer ---

function buildTransformAttr(node: SceneNode, omitRotation: boolean): string | undefined {
  const transforms: string[] = []
  if (node.x !== 0 || node.y !== 0) transforms.push(`translate(${round(node.x)}, ${round(node.y)})`)
  if (!omitRotation && node.rotation !== 0) {
    transforms.push(
      `rotate(${round(node.rotation)}, ${round(node.width / 2)}, ${round(node.height / 2)})`
    )
  }
  if (node.flipX || node.flipY) {
    const tx = node.flipX ? node.width : 0
    const ty = node.flipY ? node.height : 0
    const sx = node.flipX ? -1 : 1
    const sy = node.flipY ? -1 : 1
    transforms.push(`translate(${round(tx)}, ${round(ty)}) scale(${sx}, ${sy})`)
  }
  return transforms.length > 0 ? transforms.join(' ') : undefined
}

function buildGroupAttrs(
  node: SceneNode,
  ctx: SVGExportContext
): { attrs: Record<string, string | number | undefined>; clipId?: string } {
  const attrs: Record<string, string | number | undefined> = {}
  const presentationOwned = ctx.presentationOwnedNodeIds?.has(node.id) === true

  const transform = buildTransformAttr(node, presentationOwned)
  if (transform) attrs.transform = transform

  if (!presentationOwned && node.opacity < 1) attrs.opacity = round(node.opacity)

  const blend = SVG_BLEND_MODE[node.blendMode]
  if (!presentationOwned && blend && blend !== 'normal' && node.blendMode !== 'PASS_THROUGH') {
    attrs.style = `mix-blend-mode: ${blend}`
  }

  const filterDef = createFilterDef(node.effects, ctx, node)
  if (filterDef) {
    ctx.defs.push(filterDef.node)
    attrs.filter = `url(#${filterDef.id})`
  }

  let clipId: string | undefined
  if (node.clipsContent && node.childIds.length > 0) {
    clipId = nextDefId(ctx, 'clip')
    ctx.defs.push(
      svg(
        'clipPath',
        { id: clipId },
        svg('rect', { width: round(node.width), height: round(node.height) })
      )
    )
  }

  return { attrs, clipId }
}

function buildSVGStrokeAttrs(
  visibleStrokes: Stroke[],
  colorSpace: 'srgb' | 'display-p3',
  nodeCap: SceneNode['strokeCap']
): Record<string, string | number | undefined> {
  if (visibleStrokes.length === 0) return {}
  const stroke = visibleStrokes[0]
  const cap = stroke.cap ?? nodeCap
  const attrs: Record<string, string | number | undefined> = {
    stroke: formatColor(stroke.color, 1, colorSpace),
    'stroke-width': round(stroke.weight)
  }
  if (stroke.opacity < 1) attrs['stroke-opacity'] = round(stroke.opacity)
  if (cap !== 'NONE') attrs['stroke-linecap'] = SVG_STROKE_CAP[cap] ?? 'butt'
  if (stroke.join && stroke.join !== 'MITER') {
    attrs['stroke-linejoin'] = SVG_STROKE_JOIN[stroke.join] ?? 'miter'
  }
  if (stroke.dashPattern && stroke.dashPattern.length > 0) {
    attrs['stroke-dasharray'] = stroke.dashPattern.map((n) => round(n)).join(' ')
  }
  return attrs
}

function hasPathLevelFills(node: SceneNode): boolean {
  return node.type === 'VECTOR' && node.fillGeometry.some((geometry) => geometry.fills?.length)
}

function buildShapeChildren(
  node: SceneNode,
  visibleFills: Fill[],
  fillAttr: string | null,
  strokeAttrs: Record<string, string | number | undefined>,
  visibleStrokeCount: number,
  ctx: SVGExportContext
): SVGNode[] {
  if (hasPathLevelFills(node)) {
    return vectorShapeElements(
      node,
      { fill: fillAttr ?? 'none', ...strokeAttrs },
      strokeAttrs,
      ctx,
      visibleFills
    )
  }

  if (visibleFills.length > 1) {
    const elements: SVGNode[] = []
    for (const [fillIndex, fill] of visibleFills.entries()) {
      const ref = resolveFill(fill, node, ctx)
      if (ref) {
        elements.push(
          ...nodeShapeElements(
            node,
            ref,
            fill === visibleFills[visibleFills.length - 1] ? strokeAttrs : {},
            ctx,
            fillIndex
          )
        )
      }
    }
    return elements
  }

  const hasFillOrStroke = fillAttr || visibleStrokeCount > 0
  if (hasFillOrStroke && !isGroupLike(node)) {
    return nodeShapeElements(node, fillAttr, strokeAttrs, ctx, 0)
  }

  return []
}

/** The paint CSS `color` sets, for a tinted icon path. */
const CURRENT_COLOR = 'currentColor'

function appendChildContent(
  children: (SVGNode | null)[],
  node: SceneNode,
  clipId: string | undefined,
  ctx: SVGExportContext
) {
  // BOOLEAN_OPERATION children are source operands, not visible descendants.
  // Imported final geometry above is the only headless-safe result; when it is
  // absent the exporter deliberately emits no pixels.
  const childNodes = node.type === 'BOOLEAN_OPERATION' ? [] : ctx.graph.getChildren(node.id)
  const childContent: SVGNode[] = []
  for (const child of childNodes) {
    const rendered = renderNode(child, ctx)
    if (rendered) childContent.push(rendered)
  }

  if (clipId && childContent.length > 0) {
    children.push(svg('g', { 'clip-path': `url(#${clipId})` }, ...childContent))
  } else {
    children.push(...childContent)
  }
}

function renderNode(node: SceneNode, ctx: SVGExportContext): SVGNode | null {
  node = shaderContentNode(ctx.graph, node)
  if (!node.visible) return null

  const { attrs: groupAttrs, clipId } = buildGroupAttrs(node, ctx)
  if (ctx.includeNodeIds) groupAttrs['data-op-node-group'] = node.id

  if (node.type === 'TEXT') {
    const firstFill = node.fills.find((f) => f.visible)
    const fillAttr = firstFill ? resolveFill(firstFill, node, ctx) : null
    const textEl = renderTextNode(node, fillAttr, ctx)
    return svg('g', groupAttrs, textEl)
  }

  const visibleFills = node.fills.filter((f) => f.visible)
  const visibleStrokes = node.strokes.filter((s) => s.visible)
  const tint = ctx.tint?.(node) ?? []
  const ownFill =
    visibleFills.length > 0 && !hasPathLevelFills(node)
      ? resolveFill(visibleFills[0], node, ctx)
      : null
  const fillAttr = ownFill && tint.includes('fill') ? CURRENT_COLOR : ownFill
  const ownStrokes = buildSVGStrokeAttrs(visibleStrokes, ctx.colorSpace, node.strokeCap)
  const strokeAttrs =
    ownStrokes.stroke && tint.includes('stroke')
      ? { ...ownStrokes, stroke: CURRENT_COLOR }
      : ownStrokes

  const children: (SVGNode | null)[] = buildShapeChildren(
    node,
    visibleFills,
    fillAttr,
    strokeAttrs,
    visibleStrokes.length,
    ctx
  )

  appendChildContent(children, node, clipId, ctx)

  const validChildren = children.filter((c): c is SVGNode => c !== null)

  if (validChildren.length === 0 && Object.keys(groupAttrs).length === 0) {
    return null
  }

  if (validChildren.length === 1 && Object.keys(groupAttrs).length === 0) {
    return validChildren[0]
  }

  return svg('g', groupAttrs, ...validChildren)
}

function isGroupLike(node: SceneNode): boolean {
  return node.type === 'GROUP'
}

// --- Public API ---

export interface SVGExportOptions {
  /** Include XML declaration (default: true) */
  xmlDeclaration?: boolean
  /** Target export color space (default: srgb) */
  colorSpace?: 'srgb' | 'display-p3'
  /** Add source-node markers used by compiler-side SVG motion instrumentation. */
  includeNodeIds?: boolean
  /** Let an outer wrapper own root opacity, rotation, and blend presentation. */
  presentationOwnedNodeIds?: ReadonlySet<string>
  /** Select authored effects included in generated SVG filters. */
  effectFilter?: SVGExportContext['effectFilter']
  /**
   * Line breaks of text nodes as the editor laid them out. Without them each text node is one
   * line of SVG text, which renderers that do not wrap SVG text (such as PDF) keep on one line.
   */
  textLayout?: SVGTextLayout
  /**
   * A family to name a font face by instead of its own, such as the one a PDF embeds the face's
   * file under. Text in an aliased face is written in that family at normal weight and style.
   */
  fontAlias?: SVGFontAlias
}

export function renderNodesToSVG(
  graph: SceneGraph,
  _pageId: string,
  nodeIds: string[],
  options: SVGExportOptions = {}
): string | null {
  const presentationRoot =
    nodeIds.length === 1 && options.presentationOwnedNodeIds?.has(nodeIds[0]) === true
      ? graph.getNode(nodeIds[0])
      : undefined
  const presentationRootPosition = presentationRoot
    ? graph.getAbsolutePosition(presentationRoot.id)
    : undefined
  // Compiler-owned wrappers already apply root rotation and expose the authored
  // box. Use that intrinsic local box as the SVG viewBox; deriving bounds from
  // the authored rotation would rotate once for bounds and again on the wrapper,
  // then non-uniformly squeeze the result back into the authored dimensions.
  const bounds =
    presentationRoot && presentationRootPosition
      ? {
          minX: presentationRootPosition.x,
          minY: presentationRootPosition.y,
          maxX: presentationRootPosition.x + presentationRoot.width,
          maxY: presentationRootPosition.y + presentationRoot.height
        }
      : computeContentBounds(graph, nodeIds)
  if (!bounds) return null

  const { minX, minY, maxX, maxY } = bounds
  const width = round(maxX - minX)
  const height = round(maxY - minY)

  const ctx: SVGExportContext = {
    defs: [],
    defIdCounter: 0,
    graph,
    colorSpace: options.colorSpace ?? 'srgb',
    includeNodeIds: options.includeNodeIds === true,
    presentationOwnedNodeIds: options.presentationOwnedNodeIds,
    effectFilter: options.effectFilter,
    textLayout: options.textLayout,
    fontAlias: options.fontAlias
  }

  const contentNodes: SVGNode[] = []

  for (const id of nodeIds) {
    const node = graph.getNode(id)
    if (!node?.visible) continue

    const abs = graph.getAbsolutePosition(id)
    const offsetX = abs.x - minX
    const offsetY = abs.y - minY

    const needsOffset = offsetX !== node.x || offsetY !== node.y
    const clone = needsOffset ? { ...node, x: round(offsetX), y: round(offsetY) } : node

    const rendered = renderNode(clone, ctx)
    if (rendered) contentNodes.push(rendered)
  }

  if (contentNodes.length === 0) return null

  const rootChildren: (SVGNode | string)[] = []
  if (ctx.defs.length > 0) {
    rootChildren.push(svg('defs', {}, ...ctx.defs))
  }
  rootChildren.push(...contentNodes)

  const root = svg(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      'xmlns:xlink': 'http://www.w3.org/1999/xlink',
      width,
      height,
      viewBox: `0 0 ${width} ${height}`
    },
    ...(rootChildren as SVGNode[])
  )

  const svgStr = renderSVGNode(root)
  const xmlDecl = options.xmlDeclaration !== false ? '<?xml version="1.0" encoding="UTF-8"?>\n' : ''
  return xmlDecl + svgStr
}

/**
 * One layer as an `<svg>` element sized to its box, for inlining in HTML where the box already
 * places, rotates, and fades it: the drawing starts at the layer's origin without its rotation
 * or opacity, and keeps its flips.
 */
export function renderNodeSVGElement(
  graph: SceneGraph,
  node: SceneNode,
  {
    idPrefix,
    colorSpace = 'srgb',
    tint
  }: Pick<SVGExportContext, 'tint'> & { idPrefix: string; colorSpace?: RenderColorSpace }
): SVGNode | null {
  const ctx: SVGExportContext = { defs: [], defIdCounter: 0, graph, colorSpace, idPrefix, tint }
  const drawn = renderNode({ ...node, x: 0, y: 0, rotation: 0, opacity: 1 }, ctx)
  if (!drawn) return null
  // A straight line has no height or width, but its stroke still needs a viewport to draw in.
  const width = Math.max(1, round(node.width))
  const height = Math.max(1, round(node.height))
  return svg(
    'svg',
    { width, height, viewBox: `0 0 ${width} ${height}` },
    ctx.defs.length > 0 ? svg('defs', {}, ...ctx.defs) : null,
    drawn
  )
}
