import { effectiveFigmaRawNodeFields } from '#fig/source-metadata'

import type { Effect as KiwiEffect, NodeChange } from '@open-pencil/kiwi/fig/codec'
import { type LayoutGrid, type SceneNode } from '@open-pencil/scene-graph'
import {
  DEFAULT_STROKE_MITER_LIMIT,
  DEFAULT_STROKE_WEIGHT
} from '@open-pencil/scene-graph/constants'
import { isGeneratedFrame } from '@open-pencil/scene-graph/generated'
import {
  layoutGridAlignment,
  layoutGridColor,
  layoutGridCount,
  layoutGridPattern
} from '@open-pencil/scene-graph/layout'
import { siblingOrderKeys } from '@open-pencil/scene-graph/order-keys'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'
import type { GUID } from '@open-pencil/scene-graph/primitives'

import { exportCanvasGuides } from '../canvas-guides'
import { applyLayoutPreferences } from '../layout-preferences'
import { modeledEffectIndexes } from '../paint'
import {
  applyExportSettingsPluginData,
  applyLibrarySourcePluginData,
  applyTextPathBoxPluginData,
  mergePluginData,
  serializePluginRelaunchData
} from '../plugin-data'
import { serializeSlide } from '../slides'
import { serializeNodeStatus } from '../status'
import { exportNodeSize, exportNodeTransform, savedInFigmaBox } from './box'
import {
  createEffects,
  createFillPaints,
  createStrokePaints,
  exportedStyleReference,
  getOrCreateNodeGuid,
  type KiwiNodeChange,
  type SceneNodeToKiwiContext
} from './context'
import { generatedFrameRecord, writesGeneratedFrame } from './generated'
import { applyComponentMetadata, applyStateGroup, mergeParameterBindings } from './properties'
import {
  applyRawFigmaNodeFields,
  materializeFigmaPayload,
  suppressAbsentOpaqueStructuralFields
} from './raw-fields'
import { exportedNode } from './resolved-bindings'
import { applyInstancePayload } from './symbol-data'
import { serializeText } from './text'
import { applyVariableModes } from './variable-modes'

export { buildComponentPropIndex } from './properties'
export { materializeFigmaPayload } from './raw-fields'
export type { MaterializeFigmaPayloadOptions } from './raw-fields'

export type { KiwiNodeChange, SceneNodeToKiwiContext } from './context'

const siblingOrderKeyCache = new WeakMap<object, Map<string, { keyById: Map<string, string> }>>()

/**
 * A layer's `parentIndex.position`: its imported key where that still orders it after the
 * previous sibling, otherwise a key between its neighbours, so a round trip keeps the keys
 * Figma wrote instead of renumbering every sibling.
 *
 * Canvas layers and shared styles use the same sibling keys; resource-only records
 * are allocated after these keys by the document writer.
 */
function exportOrderKey(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  childIndex: number
): string {
  const decided = context.orderKeys?.get(node.id)
  if (decided) return decided
  const parentId = node.parentId
  if (!parentId) return context.fractionalPosition(childIndex)
  const parent = context.graph.getNode(parentId)
  if (!parent) return context.fractionalPosition(childIndex)
  let cache = context.siblingOrderKeys ?? siblingOrderKeyCache.get(context)
  if (!cache) {
    cache = new Map()
    siblingOrderKeyCache.set(context, cache)
  }
  let entry = cache.get(parentId)
  if (!entry) {
    const siblings = context.graph
      .getChildren(parentId)
      .filter((child) => !child.internalOnly || child.sharedStyleType !== null)
    const keys = siblingOrderKeys(
      siblings.map((sibling) => (sibling.source.format === 'fig' ? sibling.source.orderKey : null))
    )
    // Keyed by id: this runs once per child, so a scan per child would cost the parent O(n²).
    entry = {
      keyById: new Map(siblings.map((sibling, index) => [sibling.id, keys[index]]))
    }
    cache.set(parentId, entry)
  }
  return entry.keyById.get(node.id) ?? context.fractionalPosition(childIndex)
}

type KiwiBooleanOperation = NonNullable<NodeChange['booleanOperation']>

function toKiwiBooleanOperation(operation: SceneNode['booleanOperation']): KiwiBooleanOperation {
  return operation === 'EXCLUDE' ? 'XOR' : (operation ?? 'UNION')
}

function hasRawGeometryPayload(node: SceneNode): boolean {
  const rawNodeFields = effectiveFigmaRawNodeFields(node)
  return 'fillGeometry' in rawNodeFields || 'strokeGeometry' in rawNodeFields
}

function hasRawVectorPayload(node: SceneNode): boolean {
  return 'vectorData' in effectiveFigmaRawNodeFields(node)
}

const SUPPORTED_NORMALIZED_EFFECT_TYPES = new Set([
  'DROP_SHADOW',
  'INNER_SHADOW',
  'LAYER_BLUR',
  'BACKGROUND_BLUR',
  'FOREGROUND_BLUR',
  'GLASS',
  'NOISE',
  'GRAIN'
])

function hasRawUnsupportedEffects(node: SceneNode): boolean {
  const effects = effectiveFigmaRawNodeFields(node).effects
  return (
    Array.isArray(effects) &&
    effects.some(
      (effect) =>
        effect &&
        typeof effect === 'object' &&
        'type' in effect &&
        !SUPPORTED_NORMALIZED_EFFECT_TYPES.has(String(effect.type))
    )
  )
}

/**
 * `effects` with the record's own effects the scene graph does not model, such as a repeat, put
 * back where they sat among the modeled ones. Editing a layer's effects makes its raw list stale,
 * but those entries were never part of the edit.
 */
function withUnmodeledRawEffects(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  effects: KiwiEffect[]
): KiwiEffect[] {
  const raw = node.source.fig.rawNodeFields.effects
  if (!Array.isArray(raw)) return effects
  const recorded = (
    materializeFigmaPayload({ effects: raw }, context.blobs, {
      blobIndexByHex: context.blobIndexByHex,
      includePaintVariables: true
    }) as Partial<KiwiNodeChange>
  ).effects
  if (!recorded) return effects
  const indexes = modeledEffectIndexes(recorded)
  if (!indexes.includes(null)) return effects
  const merged: KiwiEffect[] = []
  let next = 0
  recorded.forEach((effect, index) => {
    if (indexes[index] === null) merged.push(effect)
    else if (next < effects.length) merged.push(effects[next++])
  })
  return merged.concat(effects.slice(next))
}

function nodeForGeometryExport(node: SceneNode): SceneNode {
  if (!hasRawGeometryPayload(node) && !hasRawVectorPayload(node)) return node
  return {
    ...node,
    fillGeometry: hasRawGeometryPayload(node) ? [] : node.fillGeometry,
    strokeGeometry: hasRawGeometryPayload(node) ? [] : node.strokeGeometry,
    vectorNetwork: hasRawVectorPayload(node) ? null : node.vectorNetwork
  }
}

/**
 * A layout guide as the archive stores it: stripes along an axis or a grid, whichever shape it was
 * given in, Figma's plugin names (`COLUMNS`, `count`, `alignment`) or the archive's own.
 */
function kiwiLayoutGrid(grid: LayoutGrid): LayoutGrid {
  const pattern = layoutGridPattern(grid)
  return {
    type: layoutGridAlignment(grid),
    axis: pattern === 'ROWS' ? 'Y' : 'X',
    visible: grid.visible ?? true,
    numSections: layoutGridCount(grid),
    offset: grid.offset ?? 0,
    // Figma's new grid is 10 px, the size the plugin API reports for one without a size.
    sectionSize: grid.sectionSize ?? (grid.pattern === 'GRID' ? 10 : 0),
    gutterSize: grid.gutterSize ?? 0,
    color: layoutGridColor(grid),
    pattern: pattern === 'GRID' ? 'GRID' : 'STRIPES'
  }
}

function applySharedStyleProps(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: KiwiNodeChange
): void {
  const reference = (id: string) => exportedStyleReference(context, id)
  if (node.fillStyleId) nc.styleIdForFill = reference(node.fillStyleId)
  if (node.strokeStyleId) nc.styleIdForStrokeFill = reference(node.strokeStyleId)
  if (node.textStyleId) nc.styleIdForText = reference(node.textStyleId)
  if (node.effectStyleId) nc.styleIdForEffect = reference(node.effectStyleId)
  if (node.gridStyleId) nc.styleIdForGrid = reference(node.gridStyleId)
  if (node.layoutGrids.length > 0) nc.layoutGrids = node.layoutGrids.map(kiwiLayoutGrid)
  if (node.guides.length > 0) nc.guides = exportCanvasGuides(node.guides)
}

/**
 * The dash a record writes: a layer's strokes draw with their own pattern, as they do with their
 * weight and alignment, and a layer without strokes keeps its pattern for the next stroke.
 */
function nodeDashPattern(node: SceneNode): number[] {
  if (node.strokes.length === 0) return node.dashPattern
  return node.strokes[0].dashPattern ?? []
}

function applyNodeVisualProps(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: KiwiNodeChange
): void {
  if (node.independentStrokeWeights) {
    nc.borderStrokeWeightsIndependent = true
    nc.borderTopWeight = node.borderTopWeight
    nc.borderRightWeight = node.borderRightWeight
    nc.borderBottomWeight = node.borderBottomWeight
    nc.borderLeftWeight = node.borderLeftWeight
  }

  if (node.fills.length > 0) nc.fillPaints = createFillPaints(context, node)

  context.serializeCornerRadii(node, nc)
  // Figma draws a polygon or star from its count and inner scale; its clipboard has no geometry.
  if (node.type === 'POLYGON' || node.type === 'STAR') nc.count = node.pointCount
  if (node.type === 'STAR') nc.starInnerScale = node.starInnerRadius

  if (!hasRawUnsupportedEffects(node)) {
    const effects = withUnmodeledRawEffects(
      context,
      node,
      node.effects.length > 0 ? createEffects(context, node) : []
    )
    if (effects.length > 0) nc.effects = effects
  }

  if (node.type === 'TEXT') serializeText(context, node, nc)

  if (node.type !== 'VECTOR') nc.frameMaskDisabled = !node.clipsContent
  applySharedStyleProps(context, node, nc)
  if (node.horizontalConstraint !== 'MIN') nc.horizontalConstraint = node.horizontalConstraint
  if (node.verticalConstraint !== 'MIN') nc.verticalConstraint = node.verticalConstraint
  if (node.strokeCap !== 'NONE') nc.strokeCap = node.strokeCap
  const rawNodeFields = effectiveFigmaRawNodeFields(node)
  // Figma writes the join on every layer, MITER too: a vector's points without a join of their own
  // take it, and without it they have none, which Figma's own network writes reject.
  nc.strokeJoin = node.strokeJoin
  if (node.strokeMiterLimit !== DEFAULT_STROKE_MITER_LIMIT || 'miterLimit' in rawNodeFields) {
    nc.miterLimit = node.strokeMiterLimit
  }
  const dashPattern = nodeDashPattern(node)
  if (dashPattern.length > 0 || 'dashPattern' in rawNodeFields) nc.dashPattern = dashPattern
  if (node.arcData) {
    nc.arcData = {
      startingAngle: node.arcData.startingAngle,
      endingAngle: node.arcData.endingAngle,
      innerRadius: node.arcData.innerRadius
    }
  }
  if (!node.autoRename) nc.autoRename = false
}

/**
 * Import maps TEXT_PATH → TEXT. Re-emit Kiwi type 41 only while path fidelity
 * remains (materialized path data + baked glyphs). After an edit that cannot
 * reflow glyphs, invalidation clears the path data so export falls back to TEXT.
 */
function exportKiwiNodeType(node: SceneNode, context: SceneNodeToKiwiContext): string {
  const isPathText =
    node.textPathData !== null && node.type === 'TEXT' && (node.derivedTextGlyphs?.length ?? 0) > 0
  if (isPathText) return 'TEXT_PATH'
  // A generated frame that lost its template's layers is kept as a frame; see `writesGeneratedFrame`.
  if (isGeneratedFrame(node) && !writesGeneratedFrame(context, node)) return 'FRAME'
  return context.mapToFigmaType(node)
}

/**
 * The node a record is written from. Serializing writes plugin data onto the node it is given,
 * and the export reads the live document, so each record gets a copy that lives only while it is
 * written, carrying any plugin data the export renamed.
 */
function nodeToSerialize(context: SceneNodeToKiwiContext, source: SceneNode): SceneNode {
  const resolved = exportedNode(context, context.getExportNode(source))
  return {
    ...resolved,
    pluginData: context.pluginDataOverrides?.get(source.id) ?? resolved.pluginData
  }
}

/**
 * An instance writes its contents on its own record, as a generated frame writes its sublayers;
 * a caller may write a record alone.
 */
function exportedChildren(node: SceneNode, context: SceneNodeToKiwiContext): SceneNode[] {
  if (
    node.type === 'INSTANCE' ||
    writesGeneratedFrame(context, node) ||
    context.writeChildren === false
  ) {
    return []
  }
  return [...context.getExportChildren(node)].filter(
    (child) => !child.internalOnly && child.sharedStyleType === null
  )
}

/** Stroke geometry and lock state, which a layer's record and its instance claims both write. */
function applyNodeStateProps(node: SceneNode, nc: KiwiNodeChange): void {
  // With strokes, their geometry is the node's. Without, the node keeps its own weight and
  // alignment, written when set or when the source file carried them.
  if (node.strokes.length > 0) {
    nc.strokeWeight = node.strokes[0].weight
    nc.strokeAlign = node.strokes[0].align
  } else {
    const rawNodeFields = effectiveFigmaRawNodeFields(node)
    if (node.strokeWeight !== DEFAULT_STROKE_WEIGHT || 'strokeWeight' in rawNodeFields) {
      nc.strokeWeight = node.strokeWeight
    }
    // Kiwi reads a missing alignment as centered.
    if (node.strokeAlign !== 'CENTER' || 'strokeAlign' in rawNodeFields) {
      nc.strokeAlign = node.strokeAlign
    }
  }
  if (node.locked) nc.locked = true
}

/**
 * The style fields of a layer as its own record writes them, for the instance override claims
 * that carry them. Text is written without derived glyphs: a claim never carries them.
 */
export function overridableNodeFields(
  context: SceneNodeToKiwiContext,
  source: SceneNode
): KiwiNodeChange {
  const node = nodeToSerialize(context, source)
  const nc: KiwiNodeChange = {}
  if (node.blendMode !== 'PASS_THROUGH') nc.blendMode = node.blendMode
  applyNodeStateProps(node, nc)
  applyNodeVisualProps({ ...context, fontDigestMap: undefined }, node, nc)
  context.serializeLayoutProps(node, nc)
  applyVariableModes(context, node, nc)
  return nc
}

export function sceneNodeToKiwiWithContext(
  source: SceneNode,
  parentGuid: GUID,
  childIndex: number,
  localIdCounter: { value: number },
  context: SceneNodeToKiwiContext
): KiwiNodeChange[] {
  const node = nodeToSerialize(context, source)
  const guid = getOrCreateNodeGuid(context, node.id, localIdCounter) ?? {
    sessionID: 1,
    localID: localIdCounter.value++
  }

  const strokePaints = createStrokePaints(context, node)

  const exportType = exportKiwiNodeType(node, context)

  const nc: KiwiNodeChange = {
    guid,
    parentIndex: {
      guid: parentGuid,
      position: exportOrderKey(context, node, childIndex)
    },
    type: exportType,
    name: node.name,
    visible: node.visible,
    opacity: node.opacity,
    phase: 'CREATED',
    size: exportNodeSize(node),
    transform: exportNodeTransform(context, node)
  }
  if (node.sharedStyleType) nc.styleType = node.sharedStyleType
  // Readers take a missing blend mode as pass-through, the layer default.
  if (node.blendMode !== 'PASS_THROUGH') nc.blendMode = node.blendMode
  if (node.type === 'GROUP') {
    nc.resizeToFit = true
  }
  applyNodeStateProps(node, nc)
  applyNodeVisualProps(context, node, nc)
  applyInstancePayload(context, node, nc, localIdCounter, (target) =>
    overridableNodeFields(context, target)
  )
  applyComponentMetadata(context, node, nc, localIdCounter)
  if (node.type === 'COMPONENT_SET') {
    node.pluginData = withPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.nodeType, node.type)
    applyStateGroup(context, node, nc)
  }
  if (node.type === 'SPEC')
    node.pluginData = withPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.nodeType, node.type)
  if (nc.type === 'CANVAS') nc.pageType = 'DESIGN'
  if (node.type === 'BOOLEAN_OPERATION')
    nc.booleanOperation = toKiwiBooleanOperation(node.booleanOperation)
  if (strokePaints.length > 0) nc.strokePaints = strokePaints

  context.serializeLayoutProps(node, nc)
  context.serializeGeometry(nodeForGeometryExport(node), nc, context.blobs, (id) =>
    exportedStyleReference(context, id)
  )
  context.serializeVariableBindings(node, nc, context.graph, context.varIdToGuid)
  mergeParameterBindings(nc)
  applyRawFigmaNodeFields(context, node, nc)
  applyVariableModes(context, node, nc)

  applyExportSettingsPluginData(node)
  applyLibrarySourcePluginData(node)
  applyLayoutPreferences(node)
  serializeNodeStatus(node, nc)
  serializeSlide(context, node, nc, localIdCounter)
  applyTextPathBoxPluginData(node, savedInFigmaBox(node))
  const additionalPluginData = context.getAdditionalPluginData(node, context.graph)
  const pluginData = mergePluginData(
    additionalPluginData.length === 0
      ? node.pluginData
      : [...node.pluginData, ...additionalPluginData]
  )
  if (pluginData.length > 0) nc.pluginData = pluginData
  if (node.pluginRelaunchData.length > 0) {
    nc.pluginRelaunchData = serializePluginRelaunchData(node.pluginRelaunchData)
  }
  suppressAbsentOpaqueStructuralFields(node, nc)

  const result: KiwiNodeChange[] = [generatedFrameRecord(context, node, nc) ?? nc]
  const children = exportedChildren(node, context)
  for (let i = 0; i < children.length; i++) {
    // A child's subtree can hold more records than an engine takes arguments.
    for (const record of context.sceneNodeToKiwi(children[i], guid, i, localIdCounter, context))
      result.push(record)
  }
  return result
}
