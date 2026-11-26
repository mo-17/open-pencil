import {
  bytesStream,
  figCheckpointRecords,
  readStreamBytes,
  renameFigArchive,
  streamFigArchive,
  type FigUnreadVariable
} from '@open-pencil/fig'
import {
  adaptPaintBindingsToSchema,
  createFigNodeExportCaches,
  type FigNodeChangeExportRuntime,
  type FigNodeExportCaches,
  nameImagesForFigma,
  placeSlotContent
} from '@open-pencil/fig/node-change'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { readComments } from '@open-pencil/scene-graph/comments'
import { orderKeyBetween, siblingOrderKeys } from '@open-pencil/scene-graph/order-keys'
import type { GUID } from '@open-pencil/scene-graph/primitives'
import { appendAll } from '@open-pencil/std/arrays'

import { figCompressionLevel } from '#core/io/formats/fig/compression'
import { projectLowcodeNodeForFigma } from '#core/io/formats/fig/lowcode-projection'
import { prepareFigmaProjectionFonts } from '#core/io/formats/fig/projection-fonts'
import { type FigWriteOptions, type IOContext } from '#core/io/types'
import {
  remapSerializedLowcodeMotionActionReferences,
  resolveSerializedGraphNodeReference
} from '#core/kiwi/fig/node-change/lowcode/node-references'
import {
  buildFontDigestMap,
  createCoreFigExportRuntime,
  sceneNodeToKiwi
} from '#core/kiwi/fig/node-change/serialize'
import { cloneSceneGraphForFigExport } from '#core/kiwi/fig/parse/transfer'
import { figArchive } from '#core/kiwi/fig/session/archive/access'
import {
  hasPendingReaderPages,
  populateFigInternalPages,
  populateReaderExport,
  readerCheckpoint
} from '#core/kiwi/fig/session/document-state'
import { originalFigArchive } from '#core/kiwi/fig/session/original-archive'

import { compressFigCanvas } from './compress'
import { figFileExtras, type FigFileExtrasOptions } from './extras'
import { remapExportedFigmaNodeReferences } from './metadata'
import { archiveImagesNamedForFigma, writePatchedFigFile } from './patch'
import { withFigExportRuntime } from './runtime'
import {
  exportSchema,
  figExportRecordOptions,
  type FigExportSetup,
  type KiwiNodeChange,
  prepareFigExport
} from './setup'
import { savedSlotContentFor } from './slot-content'
import { appendVariableNodeChanges, assignSharedStyleGuids } from './variables'

interface CompatibleFigProjection {
  runtime: FigNodeChangeExportRuntime
  nodes: SceneNode[]
}

function createCompatibleFigProjection(graph: SceneGraph): CompatibleFigProjection {
  const plansByNodeId = new Map<
    string,
    NonNullable<ReturnType<typeof projectLowcodeNodeForFigma>>
  >()
  const nodes: SceneNode[] = []

  for (const node of graph.getAllNodes()) {
    const plan = projectLowcodeNodeForFigma(node, graph.getChildren(node.id))
    if (!plan) continue
    appendAll(nodes, plan.allNodes)
    for (const projectedNode of plan.allNodes) plansByNodeId.set(projectedNode.id, plan)
  }

  return {
    nodes,
    runtime: createCoreFigExportRuntime({
      getExportNode(node) {
        const plan = plansByNodeId.get(node.id)
        return plan?.sourceNodeId === node.id ? plan.root : node
      },
      getExportChildren(node, runtimeGraph) {
        const plan = plansByNodeId.get(node.id)
        if (!plan) return runtimeGraph.getChildren(node.id)
        const authoredChildren =
          node.id === plan.sourceNodeId ? runtimeGraph.getChildren(plan.sourceNodeId) : []
        return plan.childrenFor(node, authoredChildren)
      }
    })
  }
}

type InternalResourceContext = FigExportSetup & {
  nodeChanges: KiwiNodeChange[]
  caches: FigNodeExportCaches
  unreadVariables: readonly FigUnreadVariable[]
}

/**
 * Children already written under a canvas. Shared styles, variables and the canvas's own
 * layers all append to the internal canvas from separate passes, so each continues this
 * count rather than numbering from zero and handing siblings the same order key.
 */
function countCanvasChildren(changes: readonly NodeChange[], canvas: GUID): number {
  let count = 0
  for (const change of changes) {
    const parent = change.parentIndex?.guid
    if (parent?.sessionID === canvas.sessionID && parent.localID === canvas.localID) count++
  }
  return count
}

function appendInternalResources(context: InternalResourceContext): Map<string, string> {
  const { graph, internalCanvasGuid, nodeChanges } = context
  const orderKeys = new Map<string, string>()
  if (!internalCanvasGuid) return orderKeys
  const sharedStyleNodes = [...graph.nodes.values()].filter((node) => node.sharedStyleType !== null)
  const canvas = context.canvasEntries.find((entry) => entry.canvasGuid === internalCanvasGuid)
  const children = graph
    .getChildren(canvas?.page.id ?? '')
    .filter((child) => !child.internalOnly || child.sharedStyleType !== null)
  const childIds = new Set(children.map((node) => node.id))
  const siblings = [...children, ...sharedStyleNodes.filter((node) => !childIds.has(node.id))]
  const keys = siblingOrderKeys(
    siblings.map((node) =>
      node.parentId === canvas?.page.id && node.source.format === 'fig'
        ? node.source.orderKey
        : null
    )
  )
  siblings.forEach((node, index) => orderKeys.set(node.id, keys[index]))
  let last = keys.at(-1) ?? null
  const nextPosition = () => {
    last = orderKeyBetween(last, null)
    return last
  }
  assignSharedStyleGuids(
    sharedStyleNodes,
    context.localIdCounter,
    context.nodeIdToGuid,
    context.assignedGuidValues
  )
  for (let index = 0; index < sharedStyleNodes.length; index++) {
    appendAll(
      nodeChanges,
      sceneNodeToKiwi(
        sharedStyleNodes[index],
        internalCanvasGuid,
        index,
        context.localIdCounter,
        graph,
        context.blobs,
        {
          nodeIdToGuid: context.nodeIdToGuid,
          fontDigestMap: context.fontDigestMap,
          varIdToGuid: context.varIdToGuid,
          glyphBlobMap: context.glyphBlobMap,
          blobIndexByHex: context.blobIndexByHex,
          assignedGuidValues: context.assignedGuidValues,
          componentPropertyDefinitionsById: context.componentPropertyDefinitionsById,
          modeIdToGuid: context.modeIdToGuid,
          propertyIdToGuid: context.propertyIdToGuid,
          propertyCopyGuids: context.propertyCopyGuids,
          pluginDataOverrides: context.pluginDataOverrides,
          runtime: context.runtime,
          caches: context.caches,
          orderKeys
        }
      )
    )
  }
  if (graph.variableCollections.size > 0 || context.unreadVariables.length > 0) {
    appendVariableNodeChanges(
      graph,
      nodeChanges,
      internalCanvasGuid,
      context.varIdToGuid,
      context.modeIdToGuid,
      nextPosition,
      context.unreadVariables
    )
  }
  return orderKeys
}

function appendSlotRecords(
  nodeChanges: KiwiNodeChange[],
  slots: KiwiNodeChange[],
  canvas: GUID
): () => string {
  let last: string | null = null
  for (const change of nodeChanges) {
    const parent = change.parentIndex
    if (parent?.guid.sessionID !== canvas.sessionID || parent.guid.localID !== canvas.localID)
      continue
    if (last === null || parent.position > last) last = parent.position
  }
  const nextPosition = () => {
    last = orderKeyBetween(last, null)
    return last
  }
  placeSlotContent(slots, canvas, 0, nextPosition)
  appendAll(nodeChanges, slots)
  return nextPosition
}

export type ExportFigFileOptions = FigWriteOptions & IOContext

export async function exportFigFile(
  sourceGraph: SceneGraph,
  options: FigFileExtrasOptions = {}
): Promise<Uint8Array> {
  return readStreamBytes(await exportFigFileStream(sourceGraph, options))
}

export async function exportFigFileWithOptions(
  sourceGraph: SceneGraph,
  options: ExportFigFileOptions = {}
): Promise<Uint8Array> {
  return exportFigFile(sourceGraph, {
    ck: options.canvasKit,
    renderer: options.renderer,
    pageId: options.thumbnailPageId,
    renderHeadlessThumbnail: options.renderThumbnail,
    profile: options.profile,
    documentName: options.documentName,
    withoutComments: options.withoutComments
  })
}

/** Streams the original, patched, or rebuilt archive without buffering its images. */
export async function exportFigFileStream(
  sourceGraph: SceneGraph,
  options: FigFileExtrasOptions = {}
): Promise<ReadableStream<Uint8Array>> {
  const profile = options.profile ?? 'roundtrip'
  const reuseArchive = profile === 'roundtrip' && (await archiveImagesNamedForFigma(sourceGraph))
  const dropsComments = !!options.withoutComments && readComments(sourceGraph).length > 0
  const repairedLoops = (readerCheckpoint(sourceGraph)?.droppedRecordIds?.length ?? 0) > 0
  const originalArchive =
    reuseArchive && !dropsComments && !repairedLoops ? await originalFigArchive(sourceGraph) : null
  const reused =
    originalArchive && options.documentName
      ? renameFigArchive(originalArchive, options.documentName)
      : originalArchive && bytesStream(originalArchive)
  if (reused) return reused
  populateFigInternalPages(sourceGraph)
  let shapeGraph = sourceGraph
  if (profile === 'figma-compatible') {
    const projection = createCompatibleFigProjection(sourceGraph)
    await prepareFigmaProjectionFonts(projection.nodes)
    shapeGraph = cloneSceneGraphForFigExport(sourceGraph)
    for (const node of projection.nodes) shapeGraph.nodes.set(node.id, node)
  }
  return withFigExportRuntime(shapeGraph, options.ck, async (shapeRuntime) => {
    const runtime = { ...createCoreFigExportRuntime(), ...shapeRuntime }
    return (
      (reuseArchive ? await writePatchedFigFile(sourceGraph, runtime, options) : null) ??
      writeFigFile(sourceGraph, runtime, options)
    )
  })
}

function writeCanvasLayers(
  setup: Awaited<ReturnType<typeof prepareFigExport>>,
  nodeChanges: KiwiNodeChange[],
  orderKeys: ReadonlyMap<string, string>,
  caches: ReturnType<typeof createFigNodeExportCaches>
): KiwiNodeChange[] {
  const { canvasEntries, graph, localIdCounter, blobs } = setup
  const orderedCanvasEntries = [
    ...canvasEntries.filter((entry) => entry.page.internalOnly),
    ...canvasEntries.filter((entry) => !entry.page.internalOnly)
  ]
  const slotContentRecords: KiwiNodeChange[] = []
  const recordOptions = {
    ...figExportRecordOptions(setup),
    orderKeys,
    slotContentRecords,
    caches
  }
  for (const { page, canvasGuid } of orderedCanvasEntries) {
    const children = graph
      .getChildren(page.id)
      .filter((child) => !child.internalOnly && child.sharedStyleType === null)
    const base = countCanvasChildren(nodeChanges, canvasGuid)
    for (let i = 0; i < children.length; i++) {
      appendAll(
        nodeChanges,
        sceneNodeToKiwi(
          children[i],
          canvasGuid,
          base + i,
          localIdCounter,
          graph,
          blobs,
          recordOptions
        )
      )
    }
  }
  return slotContentRecords
}

async function prepareFullWrite(
  sourceGraph: SceneGraph,
  runtime: FigNodeChangeExportRuntime,
  options: FigFileExtrasOptions
) {
  // The export reads the document itself and writes nothing to it. Only pages still in the
  // archive need a copy, which they load into instead of the document.
  let graph = sourceGraph
  let checkpoint = readerCheckpoint(sourceGraph)
  if (hasPendingReaderPages(sourceGraph)) {
    graph = cloneSceneGraphForFigExport(sourceGraph)
    checkpoint = populateReaderExport(sourceGraph, graph) ?? checkpoint
  }
  const compatibleProjection =
    options.profile === 'figma-compatible' ? createCompatibleFigProjection(graph) : null
  if (compatibleProjection) await prepareFigmaProjectionFonts(compatibleProjection.nodes)
  const exportRuntime = compatibleProjection
    ? {
        ...runtime,
        ...compatibleProjection.runtime,
        shapeText: runtime.shapeText?.bind(runtime),
        textDecorations: runtime.textDecorations?.bind(runtime)
      }
    : runtime
  const archived = await figArchive(sourceGraph)?.info()
  const setup = await prepareFigExport(graph, exportRuntime, {
    withoutComments: options.withoutComments,
    recordOwners: checkpoint && figCheckpointRecords(checkpoint),
    archiveRecordIds: archived?.recordIds,
    nextLocalId: archived?.nextLocalId,
    unreadVariables: archived?.unreadVariables
  })
  if (compatibleProjection) {
    const additionalDigests = await buildFontDigestMap(graph, compatibleProjection.nodes)
    for (const [key, digest] of additionalDigests) setup.fontDigestMap.set(key, digest)
  }
  return { graph, archived, setup }
}

async function writeFigFile(
  sourceGraph: SceneGraph,
  runtime: FigNodeChangeExportRuntime,
  options: FigFileExtrasOptions
): Promise<ReadableStream<Uint8Array>> {
  await initCodec()
  const { graph, archived, setup } = await prepareFullWrite(sourceGraph, runtime, options)
  const caches = createFigNodeExportCaches(graph)
  const { compiled, schemaDeflated, schema } = exportSchema(graph)
  const { canvasEntries, internalCanvasGuid, blobs } = setup
  const nodeChanges: KiwiNodeChange[] = [setup.documentNc]
  for (const entry of canvasEntries) nodeChanges.push(entry.canvasNc)

  const orderKeys = appendInternalResources({
    ...setup,
    nodeChanges,
    caches,
    unreadVariables: archived?.unreadVariables ?? []
  })

  const slotContentRecords = writeCanvasLayers(setup, nodeChanges, orderKeys, caches)
  if (internalCanvasGuid) {
    const nextPosition = appendSlotRecords(nodeChanges, slotContentRecords, internalCanvasGuid)
    const saved = savedSlotContentFor(
      nodeChanges,
      archived?.slotContent ?? { records: [], blobs: [] },
      internalCanvasGuid,
      nextPosition,
      blobs
    )
    appendAll(nodeChanges, saved)
  }

  remapSerializedLowcodeMotionActionReferences(nodeChanges, (nodeId) =>
    resolveSerializedGraphNodeReference(graph, setup.nodeIdToGuid, nodeId)
  )
  const messageObjectAnimations = remapExportedFigmaNodeReferences(
    graph,
    nodeChanges,
    setup.nodeIdToGuid,
    setup.docGuid,
    schema
  )
  adaptPaintBindingsToSchema(nodeChanges, schema)

  const msg: Record<string, unknown> = {
    type: 'NODE_CHANGES',
    sessionID: 0,
    ackID: 0,
    nodeChanges
  }

  if (blobs.length > 0) {
    msg.blobs = blobs.map((bytes) => ({ bytes }))
  }

  if (messageObjectAnimations !== null) msg.objectAnimations = messageObjectAnimations
  const imageNames = nameImagesForFigma(nodeChanges, graph.images)
  const kiwiData = compiled.encodeMessage(msg)
  const extras = await figFileExtras(graph, imageNames, options)

  const canvasFig = await compressFigCanvas({
    schemaDeflated,
    kiwiData,
    figKiwiVersion: graph.figKiwiVersion ?? undefined,
    compressionLevel: figCompressionLevel(sourceGraph),
    kind: graph.documentKind
  })
  return streamFigArchive({
    canvasFig,
    thumbnailPNG: extras.thumbnailPNG,
    metaJSON: extras.metaJSON,
    images: extras.images
  })
}

export type { FigFileExtrasOptions }
