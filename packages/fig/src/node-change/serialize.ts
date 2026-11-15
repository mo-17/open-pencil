import { type StyleReference, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString, stringToGuid } from '@open-pencil/kiwi/fig/guid'
import {
  type ComponentPropertyDefinition,
  type PluginDataEntry,
  type SceneGraph,
  type SceneNode
} from '@open-pencil/scene-graph'
import { DEFAULT_STROKE_WEIGHT } from '@open-pencil/scene-graph/constants'
import { normalizeFontFamily } from '@open-pencil/scene-graph/font-style'
import { fractionalPosition } from '@open-pencil/scene-graph/order-keys'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'
import { type GUID, type JSONObject } from '@open-pencil/scene-graph/primitives'

import { effectiveFigmaRawNodeFields } from '../source-metadata'
import { computeExportTransform, mapToFigmaType } from './basics'
import { isFigmaOpaqueNodeType } from './convert'
import { buildNodeDerivedTextData } from './derived-text/build'
import { buildLegacyDerivedTextData } from './derived-text/legacy-build'
import type { FigNodeExportCaches } from './export/context'
import {
  buildComponentPropIndex,
  type KiwiNodeChange,
  sceneNodeToKiwiWithContext
} from './export/node'
import { EMPTY_EXPORT_RUNTIME, type FigNodeChangeExportRuntime } from './export/runtime'
import { applyFontFeaturesToKiwi } from './font/features'
import { figmaStyleName, standardStyleNamer } from './font/style'
import { serializeLayoutProps } from './layout-export'
import { fillToKiwiPaint, safeColor } from './paint'
import { exportTextData, fontVariationToKiwi } from './text/data-export'
import { figmaLetterSpacing, figmaLineHeight } from './text/values'
import {
  exportedVariableConsumptionEntries,
  mergeVariableConsumptionMaps
} from './variable/bindings'
import { toKiwiWindingRule } from './vector/geometry'
import {
  buildStyleOverrideTable,
  encodeVectorNetworkBlob,
  type StyleOverride
} from './vector/network'

export {
  buildFigKiwi,
  decompressFigKiwiDataAsync,
  FIG_KIWI_DEFAULT_VERSION,
  parseFigKiwiChunks
} from '@open-pencil/kiwi/fig/container'

function serializeCornerRadii(node: SceneNode, nc: KiwiNodeChange): void {
  const anyIndividual =
    node.topLeftRadius > 0 ||
    node.topRightRadius > 0 ||
    node.bottomLeftRadius > 0 ||
    node.bottomRightRadius > 0
  if (node.cornerRadius > 0) nc.cornerRadius = node.cornerRadius
  // Always emit individual radii when present.  A node may have
  // independentCorners=false with non-zero individual values (e.g. imported
  // from Figma where the flag wasn't set but per-corner values exist).
  if (anyIndividual || node.independentCorners) {
    // For imported nodes, preserve the original independentCorners flag from
    // the raw Figma data. Figma may emit per-corner radii without setting the
    // independent flag (preserve rectangleCornerRadiiIndependent).
    const rawIndependent = node.source.id
      ? (effectiveFigmaRawNodeFields(node) as JSONObject | undefined)
          ?.rectangleCornerRadiiIndependent
      : undefined
    nc.rectangleCornerRadiiIndependent =
      typeof rawIndependent === 'boolean' ? rawIndependent : node.independentCorners
    nc.rectangleTopLeftCornerRadius = node.topLeftRadius
    nc.rectangleTopRightCornerRadius = node.topRightRadius
    nc.rectangleBottomLeftCornerRadius = node.bottomLeftRadius
    nc.rectangleBottomRightCornerRadius = node.bottomRightRadius
  }
  if (node.cornerSmoothing > 0 || 'cornerSmoothing' in effectiveFigmaRawNodeFields(node)) {
    nc.cornerSmoothing = node.cornerSmoothing
  }
}

/** Paragraph spacing and list layout, which `.fig` keeps beside the lines in `textData`. */
function serializeParagraphProps(node: SceneNode, nc: KiwiNodeChange): void {
  if (node.paragraphSpacing !== 0) nc.paragraphSpacing = node.paragraphSpacing
  if (node.paragraphIndent !== 0) nc.paragraphIndent = node.paragraphIndent
  if (node.listSpacing !== 0) nc.listSpacing = node.listSpacing
  if (node.hangingList) nc.hangingList = true
}

function buildRuntimeDerivedTextData(
  node: SceneNode,
  digestMap: Map<string, Uint8Array>,
  blobs: Uint8Array[],
  glyphBlobMap: Map<string, number> | undefined,
  runtime: FigNodeChangeExportRuntime,
  generateMissingGlyphs: boolean
): KiwiNodeChange['derivedTextData'] {
  const cache = glyphBlobMap ?? new Map<string, number>()
  if (!runtime.shapeText && runtime.getGlyphOutlineMetrics) {
    return buildLegacyDerivedTextData(node, digestMap, blobs, cache, runtime, generateMissingGlyphs)
  }
  return buildNodeDerivedTextData(node, {
    digestMap,
    blobs,
    glyphBlobMap: cache,
    shapeText: (textNode) => runtime.shapeText?.(textNode) ?? null,
    textDecorations: (textNode, glyphs) => runtime.textDecorations?.(textNode, glyphs) ?? [],
    fontStyleName: runtime.fontStyleName
  })
}

function serializeTextProps(
  node: SceneNode,
  nc: KiwiNodeChange,
  _graph: SceneGraph,
  fontDigestMap: Map<string, Uint8Array> | undefined,
  blobs: Uint8Array[],
  glyphBlobMap: Map<string, number> | undefined,
  runtime: FigNodeChangeExportRuntime,
  generateMissingGlyphs = true
): void {
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.textDirection,
    node.textDirection
  )
  nc.fontSize = node.fontSize
  nc.fontName = {
    family: normalizeFontFamily(node.fontFamily),
    style: figmaStyleName(node, {}, runtime.fontStyleName ?? standardStyleNamer),
    postscript: ''
  }
  nc.textData = exportTextData(node, fillToKiwiPaint, runtime.fontStyleName)
  if (node.fontVariations.length > 0) {
    nc.fontVariations = node.fontVariations.map(fontVariationToKiwi)
  }
  if (!node.opticalSizeFromFontSize) nc.detachOpticalSizeFromFontSize = true
  const autoResize = node.textAutoResize
  const rawNodeFields = effectiveFigmaRawNodeFields(node)
  if (!node.source.id || autoResize !== 'NONE' || 'textAutoResize' in rawNodeFields) {
    nc.textAutoResize = autoResize
  }
  nc.textAlignHorizontal = node.textAlignHorizontal
  nc.textAlignVertical = node.textAlignVertical
  nc.textUserLayoutVersion = 4
  nc.textExplicitLayoutVersion = 1
  nc.textBidiVersion = 1
  nc.textDecorationSkipInk = node.textDecorationSkipInk
  nc.fontVariantCommonLigatures = true
  nc.fontVariantContextualLigatures = true
  applyFontFeaturesToKiwi(nc, node.fontFeatures)
  nc.fontVersion = ''
  // FigJam text draws Noto emoji; a file's own set is replayed from its raw fields.
  if (!('emojiImageSet' in rawNodeFields)) nc.emojiImageSet = 'APPLE'
  if (node.textCase !== 'ORIGINAL') nc.textCase = node.textCase
  if (node.textTruncation === 'ENDING') nc.textTruncation = 'ENDING'
  if (node.maxLines != null) nc.maxLines = node.maxLines
  serializeParagraphProps(node, nc)
  if (fontDigestMap) {
    nc.derivedTextData = buildRuntimeDerivedTextData(
      node,
      fontDigestMap,
      blobs,
      glyphBlobMap,
      runtime,
      generateMissingGlyphs
    )
  }
  if (node.leadingTrim !== 'NONE') nc.leadingTrim = node.leadingTrim
  nc.lineHeight = figmaLineHeight(node.lineHeight)
  nc.letterSpacing = figmaLetterSpacing(node.letterSpacing)
  if (node.textDecoration !== 'NONE') {
    nc.textDecoration = node.textDecoration === 'UNDERLINE' ? 'UNDERLINE' : 'STRIKETHROUGH'
  }
  if (node.textDecorationStyle !== 'SOLID') nc.textDecorationStyle = node.textDecorationStyle
  if (node.textDecorationThickness != null) {
    nc.textDecorationThickness = {
      value: node.textDecorationThickness,
      units: 'PIXELS'
    }
  }
  if (node.textUnderlineOffset != null) {
    nc.textUnderlineOffset = {
      value: node.textUnderlineOffset,
      units: 'PIXELS'
    }
  }
  if (node.textDecorationFills.length > 0) {
    nc.textDecorationFillPaints = node.textDecorationFills.map(fillToKiwiPaint)
  }
}

function serializeGeometry(
  node: SceneNode,
  nc: KiwiNodeChange,
  blobs: Uint8Array[],
  styleReference: (id: string) => StyleReference
): void {
  if (node.isMask) {
    nc.mask = true
    // Figma's MaskType names a vector mask OUTLINE. ALPHA and LUMINANCE already match.
    nc.maskType = node.maskType === 'VECTOR' ? 'OUTLINE' : node.maskType
    if (node.maskIsOutline) nc.maskIsOutline = true
  }

  const network = node.type === 'VECTOR' ? node.vectorNetwork : null
  const {
    table: styleOverrides,
    styleToId,
    regionStyleIds
  } = network
    ? buildStyleOverrideTable(network, styleReference)
    : { table: [] as StyleOverride[], styleToId: undefined, regionStyleIds: [] }

  const vectorData: Record<string, unknown> = {}
  if (network) {
    const blobIdx = blobs.length
    blobs.push(encodeVectorNetworkBlob(network, styleToId, regionStyleIds))
    vectorData.vectorNetworkBlob = blobIdx
    vectorData.normalizedSize = { x: node.width, y: node.height }
  }

  if (node.fillGeometry.length > 0) {
    // Fill geometry is the regions' outlines, one entry each, and Figma names the same style on both.
    const regionGeometry = node.fillGeometry.length === regionStyleIds.length
    nc.fillGeometry = node.fillGeometry.map((geometry, index) => {
      const blobIdx = blobs.length
      blobs.push(geometry.commandsBlob)
      let styleID = regionGeometry ? regionStyleIds[index] : 0
      if (geometry.fills?.length) {
        styleID = styleOverrides.length + 1
        styleOverrides.push({ styleID, fillPaints: geometry.fills.map(fillToKiwiPaint) })
      }
      return {
        windingRule: toKiwiWindingRule(geometry.windingRule),
        commandsBlob: blobIdx,
        ...(styleID ? { styleID } : {})
      }
    })
  }

  if (styleOverrides.length > 0) vectorData.styleOverrideTable = styleOverrides
  if (Object.keys(vectorData).length > 0) nc.vectorData = vectorData

  if (node.strokeGeometry.length > 0) {
    nc.strokeGeometry = node.strokeGeometry.map((g) => {
      const blobIdx = blobs.length
      blobs.push(g.commandsBlob)
      return {
        windingRule: toKiwiWindingRule(g.windingRule),
        commandsBlob: blobIdx
      }
    })
  }
}

function serializeVariableBindings(
  node: SceneNode,
  nc: KiwiNodeChange,
  graph: SceneGraph,
  varIdToGuid?: Map<string, GUID>
): void {
  const entries = exportedVariableConsumptionEntries(node, graph, varIdToGuid)
  const roundtripBindings: Record<string, string> = {}
  for (const [field, varId] of Object.entries(node.boundVariables)) {
    const variable = graph.variables.get(varId)
    if (!variable) continue
    const varGuid = varIdToGuid?.get(varId) ?? stringToGuid(varId)
    roundtripBindings[field] = guidToString(varGuid)
  }
  // An entry the node was imported with is dropped rather than emptied: nothing reads an
  // empty map, and writing one leaves the record in every file the node is exported to.
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.boundVariables,
    Object.keys(roundtripBindings).length > 0 ? roundtripBindings : undefined
  )
  if (entries.length > 0) {
    nc.variableConsumptionMap = { entries }
    const bindings = mergeVariableConsumptionMaps(effectiveFigmaRawNodeFields(node), {
      parameterConsumptionMap: { entries }
    })
    // Component property references were written to the record before its bindings; a
    // record carries both in one map, so the bindings join them rather than replace them.
    const references = nc.parameterConsumptionMap
    Object.assign(
      nc,
      references
        ? mergeVariableConsumptionMaps(bindings, {
            parameterConsumptionMap: references
          })
        : bindings
    )
  }
}

/** Identity maps and caches one document shares across every node it serializes. */
export interface SceneNodeToKiwiOptions {
  caches?: FigNodeExportCaches
  nodeIdToGuid?: Map<string, GUID>
  fontDigestMap?: Map<string, Uint8Array>
  varIdToGuid?: Map<string, GUID>
  glyphBlobMap?: Map<string, number>
  blobIndexByHex?: Map<string, number>
  assignedGuidValues?: Set<string>
  runtime?: FigNodeChangeExportRuntime
  componentPropertyDefinitionsById?: ReadonlyMap<string, ComponentPropertyDefinition>
  modeIdToGuid?: Map<string, GUID>
  propertyIdToGuid?: Map<string, GUID>
  /** The GUID each variant's copy of a set property is written with, shared by every record. */
  propertyCopyGuids?: Map<string, GUID>
  slotContentRecords?: KiwiNodeChange[]
  /** Plugin data a node is written with instead of its own, by node ID. */
  pluginDataOverrides?: ReadonlyMap<string, PluginDataEntry[]>
  recordOwners?: ReadonlyMap<string, string>
  orderKeys?: ReadonlyMap<string, string>
  writeChildren?: boolean
}

export function sceneNodeToKiwi(
  node: SceneNode,
  parentGuid: GUID,
  childIndex: number,
  localIdCounter: { value: number },
  graph: SceneGraph,
  blobs: Uint8Array[],
  options: SceneNodeToKiwiOptions = {}
): KiwiNodeChange[] {
  const {
    caches,
    nodeIdToGuid,
    fontDigestMap,
    varIdToGuid,
    glyphBlobMap = new Map<string, number>(),
    blobIndexByHex,
    assignedGuidValues,
    runtime = EMPTY_EXPORT_RUNTIME,
    componentPropertyDefinitionsById = buildComponentPropIndex(graph),
    modeIdToGuid,
    propertyIdToGuid = new Map<string, GUID>(),
    propertyCopyGuids = new Map<string, GUID>(),
    slotContentRecords,
    pluginDataOverrides,
    recordOwners,
    orderKeys,
    writeChildren
  } = options
  return sceneNodeToKiwiWithContext(node, parentGuid, childIndex, localIdCounter, {
    graph,
    styleReferences: caches?.styleReferences,
    styleNodeIds: caches?.styleNodeIds,
    siblingOrderKeys: caches?.siblingOrderKeys,
    blobs,
    blobIndexByHex,
    nodeIdToGuid,
    assignedGuidValues,
    fontDigestMap,
    glyphBlobMap,
    varIdToGuid,
    modeIdToGuid,
    componentPropertyDefinitionsById,
    propertyIdToGuid,
    propertyCopyGuids,
    slotContentRecords,
    pluginDataOverrides,
    recordOwners,
    orderKeys,
    writeChildren,
    fractionalPosition,
    getExportNode: (exportNode) => runtime.getExportNode?.(exportNode, graph) ?? exportNode,
    mapToFigmaType: (exportNode) => {
      const rawNodeType = exportNode.source.fig.rawNodeType
      const defaultType =
        exportNode.source.format === 'fig' &&
        exportNode.type === 'RECTANGLE' &&
        isFigmaOpaqueNodeType(rawNodeType)
          ? rawNodeType
          : mapToFigmaType(exportNode.type)
      return runtime.getExportNodeType?.(exportNode, defaultType, graph) ?? defaultType
    },
    getExportChildren: (exportNode) =>
      runtime.getExportChildren?.(exportNode, graph) ?? graph.getChildren(exportNode.id),
    fillToKiwiPaint,
    safeColor,
    computeExportTransform,
    serializeCornerRadii,
    serializeTextProps: (
      textNode,
      nc,
      textGraph,
      digests,
      textBlobs,
      glyphs,
      generateMissingGlyphs
    ) =>
      serializeTextProps(
        textNode,
        nc,
        textGraph,
        digests,
        textBlobs,
        glyphs,
        runtime,
        generateMissingGlyphs
      ),
    serializeLayoutProps: (layoutNode, nc) => serializeLayoutProps(layoutNode, nc, graph),
    serializeGeometry,
    serializeVariableBindings,
    getAdditionalPluginData: (pluginNode, pluginGraph) =>
      runtime.getAdditionalPluginData?.(pluginNode, pluginGraph) ?? [],
    sceneNodeToKiwi: sceneNodeToKiwiWithContext
  })
}

const IDENTITY_TRANSFORM = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }

export function makeDocumentNodeChange(
  guid: GUID,
  documentColorSpace: 'srgb' | 'display-p3' = 'display-p3'
): NodeChange & Record<string, unknown> {
  return {
    guid,
    type: 'DOCUMENT',
    name: 'Document',
    visible: true,
    opacity: 1,
    phase: 'CREATED',
    transform: { ...IDENTITY_TRANSFORM },
    strokeWeight: DEFAULT_STROKE_WEIGHT,
    strokeAlign: 'CENTER',
    strokeJoin: 'MITER',
    documentColorProfile: documentColorSpace === 'display-p3' ? 'DISPLAY_P3' : 'SRGB'
  }
}

export function makeCanvasNodeChange(
  guid: GUID,
  parentGuid: GUID,
  position: string,
  name: string,
  extra?: Record<string, unknown>
): NodeChange & Record<string, unknown> {
  return {
    guid,
    parentIndex: { guid: parentGuid, position },
    type: 'CANVAS',
    name,
    visible: true,
    opacity: 1,
    phase: 'CREATED',
    transform: { ...IDENTITY_TRANSFORM },
    strokeWeight: DEFAULT_STROKE_WEIGHT,
    strokeAlign: 'CENTER',
    strokeJoin: 'MITER',
    pageType: 'DESIGN',
    ...extra
  }
}
