import { uniqBy } from 'es-toolkit/array'

import type { CharacterStyleOverride, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { faceStyleKey } from '@open-pencil/scene-graph/font-style'
import { rangeFontStyle } from '@open-pencil/scene-graph/shared-styles'
import { textLanguageAt, textListItems } from '@open-pencil/scene-graph/text'

import { checkboxTextNode } from '#core/canvas/checkbox/state'
import { textInputDesignContent } from '#core/canvas/control-state'
import { accordionTextNode } from '#core/canvas/modules/accordion/text'
import { alertTextNode } from '#core/canvas/modules/alert/text'
import { avatarTextNode } from '#core/canvas/modules/avatar/text'
import { badgeTextNode } from '#core/canvas/modules/badge/text'
import { breadcrumbTextNode } from '#core/canvas/modules/breadcrumb/text'
import { carouselTextNode } from '#core/canvas/modules/carousel/text'
import { cascaderTextNode } from '#core/canvas/modules/cascader/text'
import { chartTextNode } from '#core/canvas/modules/chart/text'
import { chipTextNode } from '#core/canvas/modules/chip/text'
import { codeBlockTextNode } from '#core/canvas/modules/code-block/text'
import { dataGridTextNode } from '#core/canvas/modules/data-grid/text'
import { dateRangeTextNode } from '#core/canvas/modules/date-range/text'
import { descriptionsTextNode } from '#core/canvas/modules/descriptions/text'
import { effectPickTextNode } from '#core/canvas/modules/effect-pick/text'
import { emptyStateTextNode } from '#core/canvas/modules/empty-state/text'
import { markdownTextNode } from '#core/canvas/modules/markdown'
import { modalTriggerTextNode } from '#core/canvas/modules/modal/text'
import { orgChartTextNode } from '#core/canvas/modules/org-chart/text'
import { paginationTextNode } from '#core/canvas/modules/pagination/text'
import { popoverTriggerTextNode } from '#core/canvas/modules/popover/text'
import { progressTextNode } from '#core/canvas/modules/progress/text'
import { ratingTextNode } from '#core/canvas/modules/rating/text'
import { richTextTextNode } from '#core/canvas/modules/rich-text/text'
import { skeletonTextNode } from '#core/canvas/modules/skeleton/text'
import { sliderTextNode } from '#core/canvas/modules/slider/text'
import { stepperTextNode } from '#core/canvas/modules/stepper/text'
import { tableTextNode } from '#core/canvas/modules/table/text'
import { tabsTextNode } from '#core/canvas/modules/tabs/text'
import { timelineTextNode } from '#core/canvas/modules/timeline/text'
import { tooltipTextNode } from '#core/canvas/modules/tooltip/text'
import { treeTextNode } from '#core/canvas/modules/tree/text'
import { triggerTextNode } from '#core/canvas/modules/trigger/text'
import { walktourTextNode } from '#core/canvas/modules/walktour/text'
import { selectDesignContent } from '#core/canvas/select/state'
import { DEFAULT_FONT_FAMILY } from '#core/constants'
import { shownCharacters } from '#core/text/case'
import { ELLIPSIS } from '#core/text/ellipsis'
import { fontFallbackScriptForCharacter, type FontFallbackScript } from '#core/text/fallbacks'
import type { FontFaceRef } from '#core/text/font/faces'
import { lowcodeTextNode, selectTextProjection, textInputProjection } from '#core/text/lowcode'

/**
 * The face a text draws in, or the face a style run over it draws in, keyed as it loads: by its
 * weight, or by its own name where the weight cannot pick it.
 */
export function textFontFace(
  node: Pick<SceneNode, 'fontFamily' | 'fontWeight' | 'italic' | 'fontStyle'>,
  style: CharacterStyleOverride = {}
): FontFaceRef {
  const weight = style.fontWeight ?? (node.fontWeight || 400)
  const italic = style.italic ?? node.italic
  return {
    family: style.fontFamily ?? (node.fontFamily || DEFAULT_FONT_FAMILY),
    style: faceStyleKey({ fontWeight: weight, italic, fontStyle: rangeFontStyle(node, style) }),
    weight,
    italic
  }
}

export type NodeFontFace = Pick<FontFaceRef, 'family' | 'style'>

export type NodeFontScope = { kind: 'base' } | { kind: 'style_run'; start: number; end: number }

export interface NodeFontFaceUsage extends NodeFontFace {
  scopes: NodeFontScope[]
}

export function requiredNodeFontFaceUsages(node: SceneNode): NodeFontFaceUsage[] {
  if (node.type !== 'TEXT') return []
  const baseFamily = node.fontFamily || DEFAULT_FONT_FAMILY
  const faces = new Map<string, NodeFontFaceUsage>()
  const add = (family: string, style: string, scope: NodeFontScope) => {
    const key = `${family}\0${style}`
    const existing = faces.get(key)
    if (existing) {
      existing.scopes.push(scope)
    } else {
      faces.set(key, { family, style, scopes: [scope] })
    }
  }

  add(baseFamily, textFontFace(node).style, {
    kind: 'base'
  })
  for (const run of node.styleRuns) {
    const family = run.style.fontFamily ?? baseFamily
    add(family, textFontFace(node, run.style).style, {
      kind: 'style_run',
      start: run.start,
      end: run.start + run.length
    })
  }
  return [...faces.values()]
}

export function requiredNodeFontFaces(node: SceneNode): NodeFontFace[] {
  return requiredNodeFontFaceUsages(node).map(({ family, style }) => ({
    family,
    style
  }))
}

/** The faces a text and its style runs draw in, each once, with the weight and slant they ask. */
export function collectNodeFontFaceRefs(node: SceneNode): FontFaceRef[] {
  if (node.type !== 'TEXT') return []
  const faces = [textFontFace(node), ...node.styleRuns.map((run) => textFontFace(node, run.style))]
  return uniqBy(faces, (face) => `${face.family}\0${face.style}`)
}

export { requiredNodeFontFaces as collectNodeFontFaces }

function graphTextNode(graph: SceneGraph, node: SceneNode): SceneNode {
  if (node.type === 'INPUT' || node.type === 'TEXTAREA')
    return textInputProjection(node, textInputDesignContent(graph, node))?.node ?? node
  if (node.type === 'CHECKBOX') return checkboxTextNode(graph, node) ?? node
  if (node.type === 'SELECT')
    return selectTextProjection(node, selectDesignContent(graph, node))?.node ?? node
  return lowcodeTextNode(node) ?? moduleTextNode(node, graph)
}

function moduleTextNode(node: SceneNode, graph: SceneGraph): SceneNode {
  return (
    descriptionsTextNode(node) ??
    paginationTextNode(node) ??
    orgChartTextNode(node) ??
    walktourTextNode(node) ??
    cascaderTextNode(node) ??
    codeBlockTextNode(node) ??
    markdownTextNode(node) ??
    feedbackTextNode(node, graph) ??
    sliderTextNode(node) ??
    ratingTextNode(node) ??
    stepperTextNode(node) ??
    breadcrumbTextNode(node) ??
    accordionTextNode(node) ??
    carouselTextNode(node) ??
    dataGridTextNode(node, graph) ??
    modalTriggerTextNode(node) ??
    tabsTextNode(node) ??
    tableTextNode(node) ??
    triggerTextNode(node) ??
    node
  )
}

export function collectGraphFontKeys(
  graph: SceneGraph,
  nodeIds: readonly string[]
): Array<[string, string]> {
  const fontKeys = new Set<string>()
  const collect = (nodeId: string) => {
    const node = graph.getNode(nodeId)
    if (!node) return
    const textNode = graphTextNode(graph, node)
    for (const { family, style } of requiredNodeFontFaces(textNode)) {
      fontKeys.add(`${family}\0${style}`)
    }
    for (const childId of node.childIds) collect(childId)
  }
  for (const nodeId of nodeIds) collect(nodeId)
  return Array.from(fontKeys, (key) => key.split('\0') as [string, string])
}

export interface GraphFontRequirements {
  characters: string
  nodes: SceneNode[]
  scripts: FontFallbackScript[]
}

/** The characters a layout adds to a text's own: its list markers and the ellipsis that truncates it. */
function addedCharacters(node: SceneNode): string {
  const markers = textListItems(node.text, node.textParagraphs).map((item) => item.marker)
  return markers.join('') + (node.textTruncation === 'ENDING' ? ELLIPSIS : '')
}

/** What the text of `nodes` needs to measure and draw: its characters and the scripts among them. */
export function collectFontRequirements(nodes: readonly SceneNode[]): GraphFontRequirements {
  const characters = new Set<string>()
  const scripts = new Set<FontFallbackScript>()
  for (const node of nodes) {
    if (node.type !== 'TEXT') continue
    for (const { character, sourceIndex } of shownCharacters(node)) {
      characters.add(character)
      const script = fontFallbackScriptForCharacter(character, textLanguageAt(node, sourceIndex))
      if (script) scripts.add(script)
    }
    for (const character of addedCharacters(node)) characters.add(character)
  }
  return {
    characters: Array.from(characters).join(''),
    nodes: [...nodes],
    scripts: Array.from(scripts)
  }
}

/** What the text of `nodeIds` and the layers inside them needs. */
export function collectGraphFontRequirements(
  graph: SceneGraph,
  nodeIds: readonly string[]
): GraphFontRequirements {
  const nodes: SceneNode[] = []
  const collect = (nodeId: string) => {
    const node = graph.getNode(nodeId)
    if (!node) return
    nodes.push(graphTextNode(graph, node))
    for (const childId of node.childIds) collect(childId)
  }
  for (const nodeId of nodeIds) collect(nodeId)
  return collectFontRequirements(nodes)
}

function displayTextNode(node: SceneNode, graph: SceneGraph): SceneNode | null {
  return (
    effectPickTextNode(node) ??
    richTextTextNode(node) ??
    dateRangeTextNode(node) ??
    treeTextNode(node) ??
    popoverTriggerTextNode(node) ??
    avatarTextNode(node) ??
    badgeTextNode(node) ??
    timelineTextNode(node) ??
    tooltipTextNode(node) ??
    skeletonTextNode(node) ??
    emptyStateTextNode(node) ??
    chartTextNode(node, graph)
  )
}

function feedbackTextNode(node: SceneNode, graph: SceneGraph): SceneNode | null {
  return (
    alertTextNode(node) ??
    progressTextNode(node) ??
    chipTextNode(node) ??
    displayTextNode(node, graph)
  )
}
