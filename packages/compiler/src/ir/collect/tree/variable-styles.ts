import type { IRAttrValue } from '#compiler/ir/types'
import { designTokenCSSVariableName } from '#compiler/theme-css'

import { gradientFillCSS } from '@open-pencil/core/io'
import { type Effect, type Fill, type SceneNode, type Stroke } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'

import type { WalkCtx } from './context'
import { isBackgroundFill, type BackgroundLayer, imageFillLayer } from './fills'

export function applyBoundVariableStyles(
  node: SceneNode,
  ctx: WalkCtx,
  attrs: Record<string, IRAttrValue>
): void {
  const declarations = boundVariableStyleDeclarations(node, ctx)
  if (!hasStyleDeclarations(declarations)) return
  attrs.style = mergeStyleAttr(attrs.style, declarations)
}

export function boundVariableStyleDeclarations(
  node: SceneNode,
  ctx: WalkCtx
): Record<string, string> {
  const declarations: Record<string, string> = {}
  applyBoundOpacityStyle(node, ctx, declarations)
  applyBoundFillStyle(node, ctx, declarations)
  applyBoundStrokeStyle(node, ctx, declarations)
  return declarations
}

export function hasStyleDeclarations(declarations: Record<string, string>): boolean {
  return Object.keys(declarations).length > 0
}

function applyBoundOpacityStyle(
  node: SceneNode,
  ctx: WalkCtx,
  declarations: Record<string, string>
): void {
  const cssVar = cssVarForBinding(node, ctx, 'opacity')
  if (cssVar) declarations.opacity = `var(${cssVar})`
}

function applyBoundFillStyle(
  node: SceneNode,
  ctx: WalkCtx,
  declarations: Record<string, string>
): void {
  if (node.type === 'TEXT') {
    const color = firstBoundTextColor(node, ctx)
    if (color) declarations.color = color
    return
  }

  const background = boundBackgroundDeclarations(node, ctx)
  Object.assign(declarations, background)
}

function firstBoundTextColor(node: SceneNode, ctx: WalkCtx): string | undefined {
  for (let index = 0; index < node.fills.length; index++) {
    const fill = node.fills[index]
    if (!isVisibleSolidPaint(fill)) continue
    const color = cssColorForPaintBinding(node, ctx, `fills/${index}/color`, fill)
    if (color) return color
  }
  return undefined
}

function boundBackgroundDeclarations(node: SceneNode, ctx: WalkCtx): Record<string, string> {
  if (!hasBoundBackgroundFill(node)) return {}
  const visibleBackgrounds = node.fills
    .map((fill, index) => ({ fill, index }))
    .filter(({ fill }) => fill.visible && fill.opacity > 0 && isBackgroundFill(fill))
  if (visibleBackgrounds.length === 0) return {}

  if (visibleBackgrounds.length === 1) {
    const { fill, index } = visibleBackgrounds[0]
    if (fill.type === 'SOLID') {
      const color = cssColorForPaintBinding(node, ctx, `fills/${index}/color`, fill)
      return color ? { backgroundColor: color } : {}
    }
    const layer = backgroundFillLayerWithTokens(fill, index, node, ctx)
    return layer ? backgroundDeclarations([layer]) : {}
  }

  const layers: BackgroundLayer[] = []
  for (const { fill, index } of visibleBackgrounds) {
    const layer = backgroundFillLayerWithTokens(fill, index, node, ctx)
    if (layer) layers.push(layer)
  }
  return layers.length > 0 ? backgroundDeclarations(layers.reverse()) : {}
}

function hasBoundBackgroundFill(node: SceneNode): boolean {
  return node.fills.some((fill, index) => {
    if (!fill.visible || fill.opacity <= 0 || !isBackgroundFill(fill)) return false
    if (node.boundVariables[`fills/${index}/color`]) return true
    return fill.gradientStops?.some((_, stopIndex) =>
      Boolean(node.boundVariables[`fills/${index}/gradientStops/${stopIndex}/color`])
    )
  })
}

function backgroundFillLayerWithTokens(
  fill: Fill,
  index: number,
  node: SceneNode,
  ctx: WalkCtx
): BackgroundLayer | undefined {
  if (fill.type === 'SOLID') return solidFillLayerWithColor(cssColorForFill(node, ctx, index, fill))
  if (fill.type === 'IMAGE') return imageFillLayer(fill, node, ctx)
  const css = gradientFillCSSWithTokens(fill, index, node, ctx)
  if (css === null) return undefined
  return { image: css, size: 'auto', position: '0%_0%', repeat: 'no-repeat' }
}

function solidFillLayerWithColor(color: string): BackgroundLayer {
  return {
    image: `linear-gradient(${color}, ${color})`,
    size: 'auto',
    position: '0%_0%',
    repeat: 'no-repeat'
  }
}

function cssColorForFill(node: SceneNode, ctx: WalkCtx, index: number, fill: Fill): string {
  return (
    cssColorForPaintBinding(node, ctx, `fills/${index}/color`, fill) ??
    colorToHex8(fill.color, fill.opacity)
  )
}

function gradientFillCSSWithTokens(
  fill: Fill,
  index: number,
  node: SceneNode,
  ctx: WalkCtx
): string | null {
  let css = gradientFillCSS(fill, node.width, node.height)
  if (css === null) return null
  const fillCSSVar = cssVarForBinding(node, ctx, `fills/${index}/color`)
  if (!fill.gradientStops) return css
  for (let stopIndex = 0; stopIndex < fill.gradientStops.length; stopIndex++) {
    const stop = fill.gradientStops[stopIndex]
    const stopCSSVar = cssVarForBinding(
      node,
      ctx,
      `fills/${index}/gradientStops/${stopIndex}/color`
    )
    const cssVar = stopCSSVar ?? fillCSSVar
    if (cssVar) {
      css = replaceFirst(
        css,
        colorToHex8(stop.color, stop.color.a),
        tokenColor(cssVar, stop.color.a)
      )
    }
  }
  return css
}

function replaceFirst(value: string, search: string, replacement: string): string {
  const index = value.indexOf(search)
  if (index === -1) return value
  return `${value.slice(0, index)}${replacement}${value.slice(index + search.length)}`
}

function backgroundDeclarations(layers: BackgroundLayer[]): Record<string, string> {
  return {
    backgroundImage: layers.map((layer) => layer.image).join(', '),
    backgroundSize: layers.map((layer) => cssBackgroundListValue(layer.size)).join(', '),
    backgroundPosition: layers.map((layer) => cssBackgroundListValue(layer.position)).join(', '),
    backgroundRepeat: layers.map((layer) => layer.repeat).join(', ')
  }
}

function cssBackgroundListValue(value: string): string {
  return value.replace(/_/g, ' ')
}

function applyBoundStrokeStyle(
  node: SceneNode,
  ctx: WalkCtx,
  declarations: Record<string, string>
): void {
  const layers = boundStrokeLayers(node, ctx)
  if (layers.length === 0) return

  if (layers.length === 1) {
    const color = layers[0].boundColor
    if (!color) return
    declarations.borderColor = color
    return
  }

  if (hasIndependentStrokeWeights(node)) {
    applyUnsupportedStrokeGeometryFallback(node, ctx, declarations, layers, {
      reason: 'independent stroke weights',
      detail: 'side-specific layered shadows'
    })
    return
  }

  if (hasDashPattern(node)) {
    applyUnsupportedStrokeGeometryFallback(node, ctx, declarations, layers, {
      reason: 'dash pattern strokes',
      detail: 'dashed layered shadows'
    })
    return
  }

  declarations.boxShadow = [...layersToBoxShadow(layers), ...effectShadows(node.effects)].join(', ')
}

interface BoundStrokeLayer {
  stroke: Stroke
  color: string
  boundColor?: string
}

function boundStrokeLayers(node: SceneNode, ctx: WalkCtx): BoundStrokeLayer[] {
  const layers: BoundStrokeLayer[] = []
  let hasBoundLayer = false
  for (let index = 0; index < node.strokes.length; index++) {
    const stroke = node.strokes[index]
    if (!stroke.visible || stroke.opacity <= 0 || stroke.weight <= 0) continue
    const boundColor = cssColorForPaintBinding(node, ctx, `strokes/${index}/color`, stroke)
    if (boundColor) hasBoundLayer = true
    layers.push({
      stroke,
      color: boundColor ?? colorToHex8(stroke.color, stroke.opacity),
      ...(boundColor ? { boundColor } : {})
    })
  }
  return hasBoundLayer ? layers : []
}

function hasIndependentStrokeWeights(node: SceneNode): boolean {
  if (!node.independentStrokeWeights) return false
  const weights = [
    node.borderTopWeight,
    node.borderRightWeight,
    node.borderBottomWeight,
    node.borderLeftWeight
  ]
  return weights.some((weight) => weight !== weights[0])
}

function hasDashPattern(node: SceneNode): boolean {
  return node.dashPattern.some((value) => value > 0)
}

function applyUnsupportedStrokeGeometryFallback(
  node: SceneNode,
  ctx: WalkCtx,
  declarations: Record<string, string>,
  layers: BoundStrokeLayer[],
  { reason, detail }: { reason: string; detail: string }
): void {
  const color = layers.find((layer) => layer.boundColor)?.boundColor
  if (!color) return
  ctx.warnings.push({
    code: 'design-token-stroke-geometry-unsupported',
    message: `${node.type} ${node.id} uses ${reason}; multi-stroke token fallback is reduced to borderColor because ${detail} are not supported yet`,
    nodeId: node.id
  })
  declarations.borderColor = color
}

function layersToBoxShadow(layers: BoundStrokeLayer[]): string[] {
  let insetWidth = 0
  let outsetWidth = 0
  const shadows: string[] = []
  for (const layer of layers) {
    const placement = strokeShadowPlacement(layer.stroke)
    if (placement === 'outset') {
      outsetWidth += layer.stroke.weight
      shadows.push(`0 0 0 ${cssPx(outsetWidth)} ${layer.color}`)
    } else {
      insetWidth += layer.stroke.weight
      shadows.push(`inset 0 0 0 ${cssPx(insetWidth)} ${layer.color}`)
    }
  }
  return shadows
}

function strokeShadowPlacement(stroke: Stroke): 'inset' | 'outset' {
  return stroke.align === 'OUTSIDE' ? 'outset' : 'inset'
}

function cssPx(value: number): string {
  return `${Number(value.toFixed(3))}px`
}

function effectShadows(effects: Effect[]): string[] {
  return effects.flatMap((effect) => {
    if (!effect.visible || (effect.type !== 'DROP_SHADOW' && effect.type !== 'INNER_SHADOW')) {
      return []
    }
    const inset = effect.type === 'INNER_SHADOW' ? 'inset ' : ''
    const spread = effect.spread !== 0 ? ` ${cssPx(effect.spread)}` : ''
    return `${inset}${cssPx(effect.offset.x)} ${cssPx(effect.offset.y)} ${cssPx(effect.radius)}${spread} ${colorToHex8(effect.color, effect.color.a)}`
  })
}

function cssColorForPaintBinding(
  node: SceneNode,
  ctx: WalkCtx,
  path: string,
  paint: { opacity: number }
): string | undefined {
  const cssVar = cssVarForBinding(node, ctx, path)
  return cssVar ? tokenColor(cssVar, paint.opacity) : undefined
}

function cssVarForBinding(node: SceneNode, ctx: WalkCtx, path: string): string | undefined {
  const variableId = node.boundVariables[path]
  if (!variableId) return undefined
  const variable = ctx.graph.variables.get(variableId)
  if (variable?.hiddenFromPublishing) {
    ctx.warnings.push({
      code: 'design-token-binding-hidden',
      message: `${node.type} ${node.id} binding ${path} references hidden design token ${variableId}; static style fallback used`,
      nodeId: node.id
    })
    return undefined
  }
  const cssVar = designTokenCSSVariableName(ctx.graph, variableId)
  if (cssVar) return cssVar
  ctx.warnings.push({
    code: 'design-token-binding-missing',
    message: `${node.type} ${node.id} binding ${path} references missing design token ${variableId}; style variable skipped`,
    nodeId: node.id
  })
  return undefined
}

function tokenColor(cssVar: string, opacity: number): string {
  if (opacity >= 1) return `var(${cssVar})`
  const percent = Number(Math.max(0, opacity * 100).toFixed(3))
  return `color-mix(in srgb, var(${cssVar}) ${percent}%, transparent)`
}

function isVisibleSolidPaint(
  paint: { type?: string; visible: boolean; opacity: number } | undefined
): paint is { type: 'SOLID'; visible: true; opacity: number } {
  return !!paint && paint.type === 'SOLID' && paint.visible && paint.opacity > 0
}

function mergeStyleAttr(
  value: IRAttrValue | undefined,
  declarations: Record<string, string>
): IRAttrValue {
  if (typeof value === 'object' && value.kind === 'styleAttr') {
    return { kind: 'styleAttr', declarations: { ...value.declarations, ...declarations } }
  }
  return { kind: 'styleAttr', declarations }
}
