import type { SceneNode } from '@open-pencil/scene-graph'
import type { VisualBounds } from '@open-pencil/scene-graph/geometry'

import { DEFAULT_FONT_FAMILY } from '#core/constants'
import { shownCharacters, shownText } from '#core/text/case'
import { fontManager } from '#core/text/font/manager'
import { requiredNodeFontFaces } from '#core/text/requirements/collect'
import {
  fontCandidateCoverageText,
  fontCoverageDemand,
  fontFaceDemand,
  fontRemoteCoverageDemand,
  type FontResolutionDemand,
  fontResolver,
  missingGlyphOccurrences,
  missingGlyphsByScript
} from '#core/text/resolver'

import { drawTextLayout } from './decorations'
import { textInkBounds } from './ink'
import { buildParagraph } from './layout/build'
import { resolveParagraphLayoutWidth } from './paragraph'
import { withPreparedText } from './preparation'
import { type FontReadinessRenderer, type TextRenderer } from './renderer'

export { buildParagraph } from './layout/build'
export type { TextLayout } from './layout'
export type { ParagraphBuildOptions } from './paint'
export { textFontFeatures, textFontVariations } from './paragraph'
export { withTextParagraph } from './preparation'

function demandFace(
  r: FontReadinessRenderer,
  node: SceneNode,
  family: string,
  style: string
): boolean {
  if (fontManager.isStyleLoaded(family, style)) return true
  const demand = fontFaceDemand(family, style, node.text)
  r.trackFontDemand?.(node, demand.key)
  void fontResolver.demandForNode(demand, node.id, r.onFontResolutionSettled)
  return false
}

function languageForCharacter(node: SceneNode, sourceIndex: number): string | null {
  const run = node.styleRuns.find(
    (item) => sourceIndex >= item.start && sourceIndex < item.start + item.length
  )
  return run?.style.textLanguage !== undefined ? run.style.textLanguage : node.textLanguage
}

function transformedSourceOffsets(node: SceneNode): number[] {
  return shownCharacters(node).map((shown) => shown.sourceIndex)
}

export type NodeFontReadiness = 'ready' | 'substituted' | 'pending' | 'exhausted'

function requiredFacesReadiness(r: FontReadinessRenderer, node: SceneNode): NodeFontReadiness {
  let pending = false
  let exhausted = false
  for (const { family, style } of requiredNodeFontFaces(node)) {
    if (fontManager.isStyleLoaded(family, style)) continue
    // A face a load found nowhere draws in another face of the family, or the substitute.
    if (fontManager.isFaceMissing(family, style)) {
      if (!fontManager.isLoaded(family)) exhausted = true
      continue
    }
    const demand = fontFaceDemand(family, style, node.text)
    const state = fontResolver.state(demand).state
    demandFace(r, node, family, style)
    if (state === 'loaded' && fontManager.isLoaded(family)) continue
    if (state === 'failed' || state === 'exhausted') {
      // A missing face is drawn in another loaded face of the family, as Figma draws it, and
      // reported missing; the text stays visible when an exact face (Italic) is unavailable.
      if (fontManager.isLoaded(family)) continue
      exhausted = true
    } else {
      pending = true
    }
  }
  if (pending) return 'pending'
  if (exhausted && fontManager.isStyleLoaded(DEFAULT_FONT_FAMILY, 'Regular')) return 'substituted'
  return exhausted ? 'exhausted' : 'ready'
}

function demandRemoteCoverage(r: TextRenderer, node: SceneNode, characters: string[]): boolean {
  for (const { family, style } of requiredNodeFontFaces(node)) {
    if (!fontManager.remoteStyleNeedsCoverage(family, style, characters)) continue
    const demand = fontRemoteCoverageDemand(family, style, characters)
    const state = fontResolver.state(demand).state
    if (state === 'idle') {
      r.trackFontDemand?.(node, demand.key)
      void fontResolver.demandForNode(demand, node.id, r.onFontResolutionSettled)
      return true
    }
    if (state === 'loading') return true
    if (state === 'loaded') fontResolver.exhaust(demand)
  }
  return false
}

function missingCharactersByScript(r: TextRenderer, node: SceneNode) {
  if (
    r.fontProvider &&
    r.textPreparationCache?.hasGlyphCoverage(node, fontManager.generation(), r.fontProvider)
  ) {
    return { missingCount: 0, byScript: missingGlyphsByScript([], () => null) }
  }

  const missingOccurrences = withPreparedText(
    r,
    node,
    'coverage',
    () => buildParagraph(r, node),
    (prepared) => {
      if (!prepared.missingGlyphs) {
        prepared.paragraph.layout(resolveParagraphLayoutWidth(node))
        prepared.missingGlyphs = missingGlyphOccurrences(
          shownText(node),
          prepared.paragraph.getShapedLines(),
          transformedSourceOffsets(node)
        )
      }
      return prepared.missingGlyphs
    }
  )
  if (missingOccurrences.length === 0) {
    r.textPreparationCache?.recordGlyphCoverage(node)
  }
  const charactersByScript = missingGlyphsByScript(missingOccurrences, (offset) =>
    languageForCharacter(node, offset)
  )
  return {
    missingCount: missingOccurrences.length,
    byScript: charactersByScript
  }
}

function observedGlyphReadiness(r: TextRenderer, node: SceneNode): NodeFontReadiness {
  const missing = missingCharactersByScript(r, node)
  if (missing.byScript.size === 0) return missing.missingCount > 0 ? 'substituted' : 'ready'

  let pending = false
  let exhausted = false
  for (const [script, characters] of missing.byScript) {
    if (demandRemoteCoverage(r, node, characters)) {
      pending = true
      continue
    }

    const demand = fontCoverageDemand(script, characters)
    const state = fontResolver.state(demand).state
    if (state === 'loaded') {
      fontResolver.exhaust(demand)
      exhausted = true
      continue
    }
    if (state === 'exhausted' || state === 'failed') {
      exhausted = true
      continue
    }
    pending = true
    if (state === 'idle') {
      r.trackFontDemand?.(node, demand.key)
      void fontResolver.demandForNode(demand, node.id, r.onFontResolutionSettled)
    }
  }
  if (pending) return 'pending'
  // Once no fallback is left for a character, the text draws with the fonts it has, the font's
  // missing-glyph box standing in for that character, rather than not at all.
  return exhausted ? 'substituted' : 'ready'
}

export function canObserveFontReadiness(r: FontReadinessRenderer): r is TextRenderer {
  return r.ck !== undefined && r.fontProvider != null && r.fontsLoaded === true
}

function restartFontDemand(
  r: FontReadinessRenderer,
  node: SceneNode,
  demand: FontResolutionDemand,
  clearFailure?: () => void
): string {
  if (fontResolver.state(demand).state !== 'loading') {
    clearFailure?.()
    fontResolver.reset(demand)
  }
  r.trackFontDemand?.(node, demand.key)
  void fontResolver.demandForNode(demand, node.id, r.onFontResolutionSettled)
  return demand.key
}

function clearFaceDemandFailures(demand: FontResolutionDemand): void {
  for (const candidate of demand.candidates) {
    if (candidate.source !== 'remote') continue
    fontManager.clearFontLoadFailure(
      candidate.family,
      candidate.style,
      fontCandidateCoverageText(demand, candidate)
    )
  }
}

export interface NodeFontRetryRequest {
  requested: boolean
  demandKeys: string[]
}

/**
 * Restart every unresolved face and glyph-coverage demand observable from the
 * live paragraph shaper. Fallback families stay encapsulated in FontManager;
 * callers receive demand keys only and never guess which family CanvasKit may
 * eventually use for an individual glyph.
 */
export function retryNodeFontReadiness(
  r: FontReadinessRenderer,
  node: SceneNode
): NodeFontRetryRequest {
  if (node.type !== 'TEXT') return { requested: false, demandKeys: [] }
  const demands = new Map<string, { demand: FontResolutionDemand; clearFailure?: () => void }>()

  for (const { family, style } of requiredNodeFontFaces(node)) {
    if (fontManager.isStyleLoaded(family, style)) continue
    const demand = fontFaceDemand(family, style, node.text)
    demands.set(demand.key, {
      demand,
      clearFailure: () => clearFaceDemandFailures(demand)
    })
  }

  if (node.text && canObserveFontReadiness(r)) {
    for (const [script, characters] of missingCharactersByScript(r, node).byScript) {
      const coverageText = characters.join('')
      for (const { family, style } of requiredNodeFontFaces(node)) {
        if (!fontManager.remoteStyleNeedsCoverage(family, style, characters)) continue
        const demand = fontRemoteCoverageDemand(family, style, characters)
        demands.set(demand.key, {
          demand,
          clearFailure: () => fontManager.clearFontLoadFailure(family, style, coverageText)
        })
      }
      const demand = fontCoverageDemand(script, characters)
      demands.set(demand.key, {
        demand,
        clearFailure: () => fontManager.clearFallbackLoadFailures(script, coverageText)
      })
    }
  }

  const demandKeys = [...demands.values()].map(({ demand, clearFailure }) =>
    restartFontDemand(r, node, demand, clearFailure)
  )
  return { requested: demandKeys.length > 0, demandKeys }
}

export function nodeFontReadiness(r: FontReadinessRenderer, node: SceneNode): NodeFontReadiness {
  if (node.type !== 'TEXT') return 'ready'
  const faces = requiredFacesReadiness(r, node)
  if (faces === 'pending' || faces === 'exhausted') return faces
  if (!node.text || !canObserveFontReadiness(r)) return faces
  const glyphs = observedGlyphReadiness(r, node)
  // Substituted text still needs script fallbacks (for example CJK) for glyphs the substitute
  // lacks, but stays visible when none can be found.
  if (faces === 'substituted') return glyphs === 'pending' ? 'pending' : 'substituted'
  return glyphs
}

export function isNodeFontLoaded(r: FontReadinessRenderer, node: SceneNode): boolean {
  const readiness = nodeFontReadiness(r, node)
  return readiness === 'ready' || readiness === 'substituted'
}

export function measureTextNode(
  r: TextRenderer,
  node: SceneNode,
  maxWidth?: number
): { width: number; height: number } | null {
  if (!r.fontsLoaded || !r.fontProvider || !isNodeFontLoaded(r, node)) return null
  return measureTextAsDrawn(r, node, maxWidth)
}

/**
 * `node`'s size in the fonts the canvas draws it with now, ready or not: what a text being typed
 * shows, which its edit draws from the same fonts.
 */
export function measureTextAsDrawn(
  r: TextRenderer,
  node: SceneNode,
  maxWidth?: number
): { width: number; height: number } | null {
  if (!r.fontsLoaded || !r.fontProvider) return null
  if (node.type !== 'TEXT' || !node.text) return null

  const layoutWidth = resolveParagraphLayoutWidth(node, maxWidth)
  const measure = () => {
    const paragraph = buildParagraph(r, node)
    paragraph.layout(layoutWidth)
    const width = paragraph.getLongestLine()
    const height = paragraph.getHeight()
    paragraph.delete()
    return { width: Math.ceil(width), height: Math.ceil(height) }
  }
  // Layout asks for the same text at the same width many times per pass.
  return r.textPreparationCache
    ? r.textPreparationCache.measure(
        node,
        layoutWidth,
        fontManager.generation(),
        r.fontProvider,
        measure
      )
    : measure()
}

export function buildTextPicture(r: TextRenderer, node: SceneNode): Uint8Array | null {
  if (!r.fontsLoaded || !r.fontProvider || !isNodeFontLoaded(r, node)) return null
  if (node.type !== 'TEXT' || !node.text) return null

  const ck = r.ck
  const recorder = new ck.PictureRecorder()
  const bounds = ck.LTRBRect(0, 0, node.width || 1e6, node.height || 1e6)
  const recCanvas = recorder.beginRecording(bounds)

  const layout = buildParagraph(r, node)
  const paint = new ck.Paint()
  try {
    drawTextLayout(ck, recCanvas, node, { paragraph: layout }, 0, paint)
  } finally {
    paint.delete()
    layout.delete()
  }

  const picture = recorder.finishRecordingAsPicture()
  recorder.delete()

  const bytes = picture.serialize()
  picture.delete()
  return bytes ?? null
}

/**
 * Where `node`'s glyphs draw ink in its box (`textInkBounds`), measured once per shaping, box,
 * and alignment; `undefined` while its fonts are not ready or for text set on a path.
 */
export function measureTextInkAsDrawn(
  r: TextRenderer,
  node: SceneNode
): VisualBounds | null | undefined {
  if (!r.fontsLoaded || !r.fontProvider) return undefined
  if (node.type !== 'TEXT' || node.textPathData) return undefined
  // Text in faces other than its own draws its saved glyphs, whose ink its layout does not show.
  const readiness = nodeFontReadiness(r, node)
  if (readiness === 'pending' || readiness === 'exhausted') return undefined
  if (readiness !== 'ready' && (node.derivedTextGlyphs?.length ?? 0) > 0) return undefined
  if (!node.text) return null
  const compute = () => {
    const layout = buildParagraph(r, node, undefined, { halfLeading: true })
    try {
      return textInkBounds(node, layout, textVerticalOffset(node, layout.getHeight()))
    } finally {
      layout.delete()
    }
  }
  const key = `${node.width}:${node.height}:${node.textAlignVertical}`
  return r.textPreparationCache
    ? r.textPreparationCache.ink(node, key, fontManager.generation(), r.fontProvider, compute)
    : compute()
}

/** Offset that places laid-out text of `contentHeight` in the node box by vertical alignment. */
export function textVerticalOffset(node: SceneNode, contentHeight: number): number {
  const available = Math.max(0, node.height - contentHeight)
  if (node.textAlignVertical === 'CENTER') return available / 2
  if (node.textAlignVertical === 'BOTTOM') return available
  return 0
}
