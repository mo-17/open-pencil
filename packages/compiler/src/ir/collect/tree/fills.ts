import type { IRAsset } from '#compiler/ir/types'

import { gradientFillCSS } from '@open-pencil/core/io'
import { type Fill, type SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import { colorToHex8 } from '@open-pencil/scene-graph/color'

import type { WalkCtx } from './context'
import { joinClass } from './semantics'

export function appendVisualFillClasses(className: string, node: SceneNode, ctx: WalkCtx): string {
  if (potentialBackgroundFillCount(node) <= 1) return appendImageFillClasses(className, node, ctx)
  const layers = backgroundFillLayers(node, ctx)
  if (layers.length === 0) return stripSingleBackgroundClasses(className)
  if (layers.length === 1) {
    return joinClass(stripSingleBackgroundClasses(className), backgroundLayerClasses(layers[0]))
  }
  return joinClass(stripSingleBackgroundClasses(className), multiBackgroundClasses(layers))
}

function appendImageFillClasses(className: string, node: SceneNode, ctx: WalkCtx): string {
  const fill = node.fills.find(
    (candidate) => candidate.visible && candidate.opacity > 0 && candidate.type === 'IMAGE'
  )
  if (!fill) return className
  const asset = registerImageFillAsset(fill, node, ctx)
  if (!asset) return className
  return joinClass(className, imageFillClasses(fill, asset.path))
}

export interface BackgroundLayer {
  image: string
  size: string
  position: string
  repeat: string
}

function potentialBackgroundFillCount(node: SceneNode): number {
  if (node.type === 'TEXT') return 0
  return node.fills.filter((fill) => fill.visible && fill.opacity > 0 && isBackgroundFill(fill))
    .length
}

export function isBackgroundFill(fill: Fill): boolean {
  return (
    fill.type === 'SOLID' ||
    fill.type === 'IMAGE' ||
    fill.type === 'GRADIENT_LINEAR' ||
    fill.type === 'GRADIENT_RADIAL' ||
    fill.type === 'GRADIENT_ANGULAR' ||
    fill.type === 'GRADIENT_DIAMOND'
  )
}

export function warnUnsupportedVisualSemantics(node: SceneNode, ctx: WalkCtx): void {
  if (node.type === 'TEXT' && (node.textPathData !== null || node.textPathBox !== null)) {
    ctx.warnings.push({
      code: 'text-path-unsupported',
      message: `TEXT ${node.id} uses path text; lowcode compile emits straight text because path layout, glyph outlines, and glyph rotation are not supported yet`,
      nodeId: node.id
    })
  }

  if (node.isMask) {
    ctx.warnings.push({
      code: 'visual-mask-unsupported',
      message: `${node.type} ${node.id} is a ${node.maskType} mask; lowcode compile renders it as a normal node because CSS mask semantics are not emitted yet`,
      nodeId: node.id
    })
  }

  if (
    node.blendMode !== 'PASS_THROUGH' &&
    node.blendMode !== 'NORMAL' &&
    !isCSSBlendMode(node.blendMode)
  ) {
    ctx.warnings.push({
      code: 'visual-blend-mode-unsupported',
      message: `${node.type} ${node.id} uses blendMode ${node.blendMode}; lowcode compile does not emit mix-blend-mode yet`,
      nodeId: node.id
    })
  }

  for (const fill of node.fills) {
    if (!fill.visible || fill.opacity <= 0) continue
    warnUnsupportedFill(node, fill, ctx)
  }
}

function isCSSBlendMode(mode: string): boolean {
  return (
    mode === 'DARKEN' ||
    mode === 'MULTIPLY' ||
    mode === 'COLOR_BURN' ||
    mode === 'LIGHTEN' ||
    mode === 'SCREEN' ||
    mode === 'COLOR_DODGE' ||
    mode === 'OVERLAY' ||
    mode === 'SOFT_LIGHT' ||
    mode === 'HARD_LIGHT' ||
    mode === 'DIFFERENCE' ||
    mode === 'EXCLUSION' ||
    mode === 'HUE' ||
    mode === 'SATURATION' ||
    mode === 'COLOR' ||
    mode === 'LUMINOSITY'
  )
}

function warnUnsupportedFill(node: SceneNode, fill: Fill, ctx: WalkCtx): void {
  if (fill.blendMode && fill.blendMode !== 'NORMAL' && fill.blendMode !== 'PASS_THROUGH') {
    ctx.warnings.push({
      code: 'visual-fill-blend-mode-unsupported',
      message: `${node.type} ${node.id} has a ${fill.type} fill with blendMode ${fill.blendMode}; lowcode compile emits the fill without per-fill blend semantics`,
      nodeId: node.id
    })
  }

  if (isBackgroundFill(fill)) return
  ctx.warnings.push({
    code: 'visual-fill-type-unsupported',
    message: `${node.type} ${node.id} has unsupported ${fill.type} fill; lowcode compile skips this visual layer`,
    nodeId: node.id
  })
}

function backgroundFillLayers(node: SceneNode, ctx: WalkCtx): BackgroundLayer[] {
  const layers: BackgroundLayer[] = []
  for (const fill of node.fills) {
    if (!fill.visible || fill.opacity <= 0 || !isBackgroundFill(fill)) continue
    const layer = backgroundFillLayer(fill, node, ctx)
    if (layer) layers.push(layer)
  }
  return layers.reverse()
}

function backgroundFillLayer(
  fill: Fill,
  node: SceneNode,
  ctx: WalkCtx
): BackgroundLayer | undefined {
  if (fill.type === 'SOLID') return solidFillLayer(fill)
  if (fill.type === 'IMAGE') return imageFillLayer(fill, node, ctx)
  const css = gradientFillCSS(fill, node.width, node.height)
  if (css === null) return undefined
  return { image: css, size: 'auto', position: '0%_0%', repeat: 'no-repeat' }
}

function solidFillLayer(fill: Fill): BackgroundLayer {
  const color = colorToHex8(fill.color, fill.opacity)
  return {
    image: `linear-gradient(${color}, ${color})`,
    size: 'auto',
    position: '0%_0%',
    repeat: 'no-repeat'
  }
}

export function imageFillLayer(
  fill: Fill,
  node: SceneNode,
  ctx: WalkCtx
): BackgroundLayer | undefined {
  const asset = registerImageFillAsset(fill, node, ctx)
  if (!asset) return undefined
  const image = `url(${assetCSSURL(asset.path)})`
  if (fill.imageScaleMode === 'FIT') {
    return { image, size: 'contain', position: 'center', repeat: 'no-repeat' }
  }
  if (fill.imageScaleMode === 'TILE') {
    return { image, size: 'auto', position: 'center', repeat: 'repeat' }
  }
  if (fill.imageScaleMode === 'CROP' && fill.imageTransform) {
    return cropImageTransformLayer(image, fill.imageTransform)
  }
  return { image, size: 'cover', position: 'center', repeat: 'no-repeat' }
}

function cropImageTransformLayer(
  image: string,
  transform: NonNullable<Fill['imageTransform']>
): BackgroundLayer {
  if (!isCSSRepresentableImageTransform(transform)) {
    return { image, size: 'cover', position: 'center', repeat: 'no-repeat' }
  }
  const width = cssPercent(transform.m00 * 100)
  const height = cssPercent(transform.m11 * 100)
  const left = cssPercent(transform.m02 * 100)
  const top = cssPercent(transform.m12 * 100)
  return {
    image,
    size: `${width}%_${height}%`,
    position: `left_${left}%_top_${top}%`,
    repeat: 'no-repeat'
  }
}

function backgroundLayerClasses(layer: BackgroundLayer): string {
  return multiBackgroundClasses([layer])
}

function multiBackgroundClasses(layers: BackgroundLayer[]): string {
  return [
    arbitraryPropertyClass('background-image', layers.map((layer) => layer.image).join(',')),
    arbitraryPropertyClass('background-size', layers.map((layer) => layer.size).join(',')),
    arbitraryPropertyClass('background-position', layers.map((layer) => layer.position).join(',')),
    arbitraryPropertyClass('background-repeat', layers.map((layer) => layer.repeat).join(','))
  ].join(' ')
}

function arbitraryPropertyClass(property: string, value: string): string {
  return `[${property}:${value.replace(/ /g, '_')}]`
}

function stripSingleBackgroundClasses(className: string): string {
  return className
    .split(/\s+/)
    .filter((c) => c !== '' && !isSingleBackgroundClass(c))
    .join(' ')
}

function isSingleBackgroundClass(className: string): boolean {
  return (
    className.startsWith('bg-') ||
    className.startsWith('[background-image:') ||
    className.startsWith('[background-size:') ||
    className.startsWith('[background-position:') ||
    className.startsWith('[background-repeat:')
  )
}

export function registerImageFillAsset(
  fill: Fill,
  node: SceneNode,
  ctx: WalkCtx
): IRAsset | undefined {
  if (!fill.imageHash) {
    ctx.warnings.push({
      code: 'image-fill-missing-hash',
      message: `${node.type} ${node.id} has an IMAGE fill without imageHash; background image skipped`,
      nodeId: node.id
    })
    return undefined
  }
  const bytes = ctx.graph.images.get(fill.imageHash)
  if (!bytes) {
    ctx.warnings.push({
      code: 'image-fill-missing-asset',
      message: `${node.type} ${node.id} references IMAGE fill ${fill.imageHash}, but the graph has no matching bytes; background image skipped`,
      nodeId: node.id
    })
    return undefined
  }
  const path = imageAssetPath(fill.imageHash, bytes)
  let asset = ctx.assets.get(path)
  if (!asset) {
    asset = { path, bytes }
    ctx.assets.set(path, asset)
  }
  return asset
}

function imageFillClasses(fill: Fill, assetPath: string): string {
  const cssURL = assetCSSURL(assetPath)
  const classes = [`bg-[url(${cssURL})]`, 'bg-center']
  if (fill.imageScaleMode === 'FIT') {
    classes.push('bg-contain', 'bg-no-repeat')
  } else if (fill.imageScaleMode === 'TILE') {
    classes.push('bg-auto', 'bg-repeat')
  } else if (fill.imageScaleMode === 'CROP' && fill.imageTransform) {
    appendAll(classes, cropImageTransformClasses(fill.imageTransform))
  } else {
    classes.push('bg-cover', 'bg-no-repeat')
  }
  return classes.join(' ')
}

function assetCSSURL(assetPath: string): string {
  return `./assets/${assetPath.split('/').at(-1) ?? assetPath}`
}

function cropImageTransformClasses(transform: NonNullable<Fill['imageTransform']>): string[] {
  if (!isCSSRepresentableImageTransform(transform)) return ['bg-cover', 'bg-no-repeat']
  const width = cssPercent(transform.m00 * 100)
  const height = cssPercent(transform.m11 * 100)
  const left = cssPercent(transform.m02 * 100)
  const top = cssPercent(transform.m12 * 100)
  return [
    `[background-size:${width}%_${height}%]`,
    `[background-position:left_${left}%_top_${top}%]`,
    'bg-no-repeat'
  ]
}

function isCSSRepresentableImageTransform(transform: NonNullable<Fill['imageTransform']>): boolean {
  return (
    transform.m00 > 0 &&
    transform.m11 > 0 &&
    transform.m01 === 0 &&
    transform.m10 === 0 &&
    imageTransformValues(transform).every(Number.isFinite)
  )
}

function imageTransformValues(transform: NonNullable<Fill['imageTransform']>): number[] {
  return [transform.m00, transform.m01, transform.m02, transform.m10, transform.m11, transform.m12]
}

function cssPercent(value: number): string {
  return Number(value.toFixed(3)).toString()
}

function imageAssetPath(hash: string, bytes: Uint8Array): string {
  const normalized = hash.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
  const safeHash = normalized || `bytes-${bytes.length.toString(36)}`
  const suffix = normalized === hash ? '' : `-${stableAssetHashSuffix(hash)}`
  return `src/assets/openpencil-image-${safeHash}${suffix}.${imageExtension(bytes)}`
}

function stableAssetHashSuffix(value: string): string {
  let first = 0x811c9dc5
  let second = 0x9e3779b9
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    first = Math.imul(first ^ code, 0x01000193)
    second = Math.imul(second ^ code, 0x85ebca6b)
  }
  return `${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0)
    .toString(16)
    .padStart(8, '0')}`
}

function imageExtension(bytes: Uint8Array): string {
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'png'
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'jpg'
  if (startsWithBytes(bytes, [0x47, 0x49, 0x46])) return 'gif'
  if (
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWithBytes(bytes.slice(8), [0x57, 0x45, 0x42, 0x50])
  )
    return 'webp'
  const ascii = new TextDecoder().decode(bytes.slice(0, 128)).trimStart()
  if (ascii.startsWith('<svg') || ascii.startsWith('<?xml')) return 'svg'
  return 'bin'
}

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => bytes[index] === byte)
}
