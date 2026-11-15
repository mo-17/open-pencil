import type { SceneNode } from '@open-pencil/scene-graph'
import type { MotionFontAxisTarget, MotionVectorMorph } from '@open-pencil/scene-graph/motion'

import type { MotionAdvancedProjectionResult } from '../advanced-channels'
import type { MotionVisualState } from '../types'
import { itemAtNonNegativeIndex, inspectMotionAdvancedChannels } from './inspection'

function projectedFills(node: SceneNode, visual: MotionVisualState): SceneNode['fills'] {
  if (!visual.paints?.some((target) => target.kind === 'fill') && !visual.gradientStops?.length) {
    return node.fills
  }
  const fills = node.fills.map((fill) => ({
    ...fill,
    color: { ...fill.color },
    ...(fill.gradientStops
      ? { gradientStops: fill.gradientStops.map((stop) => ({ ...stop, color: { ...stop.color } })) }
      : {})
  }))
  for (const target of visual.paints ?? []) {
    if (target.kind !== 'fill') continue
    const fill = itemAtNonNegativeIndex(fills, target.index)
    if (!fill) continue
    if (target.color) fill.color = { ...target.color }
    if (target.opacity !== undefined) fill.opacity = target.opacity
  }
  for (const target of visual.gradientStops ?? []) {
    if (target.kind !== 'fill') continue
    const stops = itemAtNonNegativeIndex(fills, target.paintIndex)?.gradientStops
    const stop = stops ? itemAtNonNegativeIndex(stops, target.stopIndex) : undefined
    if (!stop) continue
    stop.position = target.position
    stop.color = { ...target.color }
  }
  return fills
}

function projectedStrokes(node: SceneNode, visual: MotionVisualState): SceneNode['strokes'] {
  if (!visual.paints?.some((target) => target.kind === 'stroke')) return node.strokes
  const strokes = node.strokes.map((stroke) => ({ ...stroke, color: { ...stroke.color } }))
  for (const target of visual.paints) {
    if (target.kind !== 'stroke') continue
    const stroke = itemAtNonNegativeIndex(strokes, target.index)
    if (!stroke) continue
    if (target.color) stroke.color = { ...target.color }
    if (target.opacity !== undefined) stroke.opacity = target.opacity
  }
  return strokes
}

function projectedEffects(node: SceneNode, visual: MotionVisualState): SceneNode['effects'] {
  if (!visual.effects) return node.effects
  const effects = node.effects.map((effect) => ({
    ...effect,
    color: { ...effect.color },
    offset: { ...effect.offset }
  }))
  for (const target of visual.effects) {
    const effect = itemAtNonNegativeIndex(effects, target.index)
    if (!effect) continue
    effect.visible = true
    if (target.kind === 'blur') {
      effect.radius = target.radius
    } else {
      effect.offset = { x: target.x, y: target.y }
      effect.radius = target.blur
      effect.spread = target.spread
      effect.color = { ...target.color }
    }
  }
  return effects
}

function projectedText(node: SceneNode, progress: number): Partial<SceneNode> {
  const characters = Array.from(node.text)
  const visibleText = characters.slice(0, Math.round(characters.length * progress)).join('')
  const textLength = visibleText.length
  return {
    text: visibleText,
    styleRuns: node.styleRuns.flatMap((run) => {
      if (run.start >= textLength) return []
      return [{ ...run, length: Math.min(run.length, textLength - run.start) }]
    }),
    textPicture: null,
    derivedTextGlyphs: null,
    textPathData: null,
    textPathBox: null
  }
}

function projectedFontAxes(
  authored: SceneNode['fontVariations'],
  targets: readonly MotionFontAxisTarget[]
): SceneNode['fontVariations'] {
  const values = new Map(authored.map((axis) => [axis.axis, axis.value]))
  for (const target of targets) values.set(target.tag, target.value)
  return [...values].map(([axis, value]) => ({ axis, value }))
}

function projectedVectorNetwork(
  node: SceneNode,
  morph: MotionVectorMorph
): SceneNode['vectorNetwork'] {
  const network = node.vectorNetwork
  if (!network) return null
  return {
    ...network,
    vertices: network.vertices.map((vertex, index) => ({ ...vertex, ...morph.points[index] })),
    segments: network.segments.map((segment) => ({
      ...segment,
      tangentStart: { ...segment.tangentStart },
      tangentEnd: { ...segment.tangentEnd }
    })),
    regions: network.regions.map((region) => ({
      ...region,
      loops: region.loops.map((loop) => [...loop])
    }))
  }
}

/**
 * Apply sampled v3 structured channels without mutating authored SceneGraph data.
 * Node-incompatible target sets fail closed as one unit and return diagnostics.
 */
export function projectMotionAdvancedChannels(
  node: SceneNode,
  visual: MotionVisualState
): MotionAdvancedProjectionResult {
  const issues = inspectMotionAdvancedChannels(node, visual)
  if (issues.length > 0) return { node, issues, applied: false }
  const hasValues =
    visual.paints !== undefined ||
    visual.gradientStops !== undefined ||
    visual.effects !== undefined ||
    visual.cornerRadii !== undefined ||
    visual.textReveal !== undefined ||
    visual.fontAxes !== undefined ||
    visual.vectorMorph !== undefined
  if (!hasValues) return { node, issues, applied: false }

  const corners = visual.cornerRadii
  const vectorMorph = visual.vectorMorph
  return {
    issues,
    applied: true,
    node: {
      ...node,
      fills: projectedFills(node, visual),
      strokes: projectedStrokes(node, visual),
      effects: projectedEffects(node, visual),
      ...(corners
        ? {
            independentCorners: true,
            cornerRadius: 0,
            topLeftRadius: corners.topLeft,
            topRightRadius: corners.topRight,
            bottomRightRadius: corners.bottomRight,
            bottomLeftRadius: corners.bottomLeft
          }
        : {}),
      ...(visual.textReveal === undefined ? {} : projectedText(node, visual.textReveal)),
      ...(visual.fontAxes
        ? { fontVariations: projectedFontAxes(node.fontVariations, visual.fontAxes) }
        : {}),
      ...(vectorMorph
        ? {
            vectorNetwork: projectedVectorNetwork(node, vectorMorph),
            // Imported outline caches describe the authored vertices. The projected
            // vector network is the canonical animated geometry for this frame.
            fillGeometry: [],
            strokeGeometry: []
          }
        : {})
    }
  }
}
