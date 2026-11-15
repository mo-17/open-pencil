import type { IRElement, IRImage } from '#compiler/ir/types'

import { type SceneNode } from '@open-pencil/scene-graph'

import { resolveEvents } from '../bindings'
import { collectNodeMotionDrivers } from '../drivers'
import { collectLayoutFields } from '../layout'
import { collectNodeMotion } from '../motion'
import { collectPrototypeDecoration } from '../prototype'
import type { WalkCtx } from './context'
import { resolveReactiveExpr } from './expressions'
import { joinClass } from './semantics'

/** Phase 4 §24.1: the raw `interactiveProps.image` config a node may carry to
 *  render as an `<img>` (rides the interactiveProps blob round-trip, zero codec). */
interface ImageConfig {
  src?: unknown
  srcExpr?: unknown
  alt?: unknown
  objectFit?: unknown
  loading?: unknown
  sources?: unknown
}

interface ImageSourceConfig {
  src?: unknown
  srcSet?: unknown
  srcExpr?: unknown
  srcSetExpr?: unknown
  media?: unknown
  type?: unknown
  sizes?: unknown
}

/** object-fit value → Tailwind utility. `Partial` so the index access is
 *  `string | undefined` (the `?? ''` stays necessary under type-aware lint). */
const OBJECT_FIT_CLASS: Partial<Record<string, string>> = {
  cover: 'object-cover',
  contain: 'object-contain',
  fill: 'object-fill',
  none: 'object-none',
  'scale-down': 'object-scale-down'
}

/** "16/9", "4/3", or a bare number like "1.5". */
const ASPECT_RATIO_RE = /^\d+(\.\d+)?(\/\d+(\.\d+)?)?$/

/** Phase 4 §24.3: append `aspect-[<ratio>]` when the node carries a valid
 *  `interactiveProps.aspectRatio`. Applies to any node; a malformed ratio warns
 *  and is dropped. The class rides `className` → auto-safelisted by
 *  `collectClassNames`. */
export function appendAspectRatio(className: string, node: SceneNode, ctx: WalkCtx): string {
  const ip = node.interactiveProps as { aspectRatio?: unknown } | undefined
  const raw = typeof ip?.aspectRatio === 'string' ? ip.aspectRatio.trim() : ''
  if (raw === '') return className
  if (!ASPECT_RATIO_RE.test(raw)) {
    ctx.warnings.push({
      code: 'aspect-ratio-invalid',
      message: `${node.type} ${node.id} interactiveProps.aspectRatio "${raw}" is not a valid ratio (e.g. "16/9" or "1.5")`,
      nodeId: node.id
    })
    return className
  }
  return joinClass(className, `aspect-[${raw}]`)
}

/** Phase 4 §24.1: resolve a node's `interactiveProps.image` into an IRImage +
 *  its object-fit utility. `srcExpr` (an expression, e.g. a doc-state binding to
 *  a §18 upload result) wins over a literal `src` URL; a bad expression or a
 *  missing src warns and returns undefined (the node stays a normal element). */
export function resolveImageNode(
  node: SceneNode,
  ctx: WalkCtx
): { descriptor: IRImage; objectFitClass: string } | undefined {
  const ip = node.interactiveProps as { image?: ImageConfig } | undefined
  const cfg = ip?.image
  if (!cfg || typeof cfg !== 'object') return undefined
  const srcExprSrc = typeof cfg.srcExpr === 'string' ? cfg.srcExpr.trim() : ''
  const srcLiteral = typeof cfg.src === 'string' ? cfg.src.trim() : ''
  const alt = typeof cfg.alt === 'string' ? cfg.alt : ''
  let descriptor: IRImage
  if (srcExprSrc !== '') {
    const resolved = resolveReactiveExpr(node, srcExprSrc, 'image-src', ctx)
    if (resolved === null) return undefined
    descriptor = { srcExpr: resolved.ast, alt }
  } else if (srcLiteral !== '') {
    descriptor = { srcLiteral, alt }
  } else {
    ctx.warnings.push({
      code: 'image-missing-src',
      message: `${node.type} ${node.id} interactiveProps.image has no src or srcExpr`,
      nodeId: node.id
    })
    return undefined
  }
  const objectFit = typeof cfg.objectFit === 'string' ? cfg.objectFit : ''
  const loading = imageLoading(cfg.loading)
  if (loading) descriptor.loading = loading
  const sources = imageSources(node, cfg.sources, ctx)
  if (sources.length > 0) descriptor.sources = sources
  return { descriptor, objectFitClass: OBJECT_FIT_CLASS[objectFit] ?? '' }
}

function imageLoading(value: unknown): IRImage['loading'] | undefined {
  return value === 'lazy' || value === 'eager' ? value : undefined
}

function imageSources(
  node: SceneNode,
  value: unknown,
  ctx: WalkCtx
): NonNullable<IRImage['sources']> {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const source = imageSource(node, entry as ImageSourceConfig, ctx)
    return source ? [source] : []
  })
}

function imageSource(
  node: SceneNode,
  cfg: ImageSourceConfig,
  ctx: WalkCtx
): NonNullable<IRImage['sources']>[number] | undefined {
  const srcExpr = firstString(cfg.srcSetExpr, cfg.srcExpr)
  const srcLiteral = firstString(cfg.srcSet, cfg.src)
  const media = firstString(cfg.media)
  const type = firstString(cfg.type)
  const sizes = firstString(cfg.sizes)
  if (srcExpr !== '') {
    const resolved = resolveReactiveExpr(node, srcExpr, 'image-source', ctx)
    if (resolved === null) return undefined
    return {
      srcExpr: resolved.ast,
      ...(media ? { media } : {}),
      ...(type ? { type } : {}),
      ...(sizes ? { sizes } : {})
    }
  }
  if (srcLiteral === '') return undefined
  return {
    srcLiteral,
    ...(media ? { media } : {}),
    ...(type ? { type } : {}),
    ...(sizes ? { sizes } : {})
  }
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed !== '') return trimmed
  }
  return ''
}

/** Phase 4 §24.1: build the void `<img>` element for an image node — its src/alt
 *  ride `IRElement.image`, object-fit joins `className`. Events (e.g. onClick)
 *  still resolve so an image can be interactive. */
export function buildImageElement(
  node: SceneNode,
  ctx: WalkCtx,
  className: string,
  image: { descriptor: IRImage; objectFitClass: string }
): IRElement {
  const events = resolveEvents(
    node,
    ctx.states,
    ctx.warnings,
    ctx.docStates,
    ctx.docStateWrites,
    ctx.inScope,
    ctx.docStateReads,
    ctx.workflows,
    ctx.serverWorkflows,
    ctx.graph,
    ctx.backendApplication
  )
  const motion = collectNodeMotion(node, ctx.warnings, undefined, ctx.motionCache)
  const motionDrivers = collectNodeMotionDrivers(ctx.graph, node, ctx.warnings)
  const prototype = collectPrototypeDecoration(
    node,
    ctx.prototypeContext,
    (node.events?.onClick?.length ?? 0) > 0
  )
  return {
    kind: 'element',
    sourceId: node.id,
    ...collectLayoutFields(node, ctx.graph, ctx.styleOptions),
    ...prototype,
    ...(motion ? { motion } : {}),
    ...(motionDrivers ? { motionDrivers } : {}),
    ...(ctx.motionDriverNodeIds.has(node.id) ? { motionDriverMarker: true as const } : {}),
    tag: 'img',
    className: joinClass(className, image.objectFitClass),
    attrs: {},
    children: [],
    ...(events && Object.keys(events).length > 0 ? { events } : {}),
    image: image.descriptor
  }
}
