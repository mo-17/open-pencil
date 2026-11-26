import type { DerivedSymbolOverride } from '#fig/instance-overrides/types'
import { staleFigmaRawFields } from '#fig/source-metadata'

import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { type SceneNode } from '@open-pencil/scene-graph'
import type { GUID } from '@open-pencil/scene-graph/primitives'
import { appendAll } from '@open-pencil/std/arrays'

import { instanceExportAddress, snapshotInstanceGeometry } from '../instance/geometry'
import { exportNodeSize, exportNodeTransform } from './box'
import {
  exportedStyleReference,
  getOrCreateNodeGuid,
  instanceGuidResolver,
  type KiwiNodeChange,
  type KiwiSymbolOverridePayload,
  resolveInstanceComponentId,
  type SceneNodeToKiwiContext
} from './context'
import { writeOwnInstanceName } from './instance-name'
import { mergeOverrides, serializeRuntimePropertyOverrides } from './override-claims'
import { materializeFigmaPayload } from './raw-fields'

/** Known archive layers removed from the graph no longer have an instance address. */
function retainsLiveArchiveAddress(
  context: SceneNodeToKiwiContext,
  entry: { guidPath?: { guids?: GUID[] } }
): boolean {
  return !(entry.guidPath?.guids ?? []).some((guid) => {
    const nodeId = context.recordOwners?.get(guidToString(guid))
    return nodeId !== undefined && !context.graph.getNode(nodeId)
  })
}

export function applyInstancePayload(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: KiwiNodeChange,
  localIdCounter: { value: number },
  fieldsFor: (target: SceneNode) => KiwiNodeChange
): void {
  if (node.type !== 'INSTANCE' || !node.componentId) return
  const symbolID = getOrCreateNodeGuid(
    context,
    resolveInstanceComponentId(context, node.componentId),
    localIdCounter
  )
  const liveAddresses = new Set<string>()
  const addressKey = (guids: readonly GUID[]) => guids.map(guidToString).join('/')
  const resolveGuid = instanceGuidResolver(context, localIdCounter)
  const collectAddresses = (target: SceneNode): void => {
    const path = instanceExportAddress(context.graph, node, target, resolveGuid)
    if (path) liveAddresses.add(addressKey(path))
    for (const child of context.graph.getChildren(target.id)) collectAddresses(child)
  }
  collectAddresses(node)
  const retainAddress = (entry: { guidPath?: { guids?: GUID[] } }): boolean => {
    if (!retainsLiveArchiveAddress(context, entry)) return false
    const path = entry.guidPath?.guids
    if (!path?.length || liveAddresses.has(addressKey(path))) return true
    // Unknown addresses can carry opaque data. A wholly known path absent from this
    // instance's current expansion belongs to a layer a component swap removed.
    return !path.every((guid) => context.recordOwners?.has(guidToString(guid)))
  }
  if (symbolID) {
    const symbolData: NonNullable<KiwiNodeChange['symbolData']> = { symbolID }
    const symbolOverrides: KiwiSymbolOverridePayload[] = []
    if (node.source.fig.symbolOverrides.length > 0) {
      appendAll(
        symbolOverrides,
        (
          materializeFigmaPayload(node.source.fig.symbolOverrides, context.blobs, {
            blobIndexByHex: context.blobIndexByHex,
            includePaintVariables: true,
            includeVariableMaps: true
          }) as KiwiSymbolOverridePayload[]
        ).filter(retainAddress)
      )
    }
    const authored = serializeRuntimePropertyOverrides(context, node, localIdCounter, fieldsFor)
    mergeOverrides(symbolOverrides, authored)
    const ownPath = instanceExportAddress(
      context.graph,
      node,
      node,
      instanceGuidResolver(context, localIdCounter)
    )
    if (ownPath) writeOwnInstanceName(context.graph, node, ownPath, symbolOverrides)
    if (symbolOverrides.length > 0) symbolData.symbolOverrides = symbolOverrides
    if (!Number.isFinite(node.componentScale) || node.componentScale <= 0)
      throw new Error('Invalid instance uniform scale')
    if (node.componentScale !== 1 || node.source.fig.uniformScaleFactor != null) {
      symbolData.uniformScaleFactor = node.componentScale
    }
    nc.symbolData = symbolData
  }
  if (
    node.source.fig.componentPropAssignments.length > 0 &&
    !node.source.editedFields.includes('componentPropertyAssignments')
  ) {
    nc.componentPropAssignments = materializeFigmaPayload(
      node.source.fig.componentPropAssignments,
      context.blobs,
      {
        blobIndexByHex: context.blobIndexByHex,
        includePaintVariables: true,
        includeVariableMaps: true
      }
    )
  }
  const retainedGeometry = materializeFigmaPayload(
    node.source.fig.derivedSymbolData,
    context.blobs,
    {
      blobIndexByHex: context.blobIndexByHex,
      includePaintVariables: true,
      includeVariableMaps: true
    }
  ) as DerivedSymbolOverride[]
  const liveGeometry = retainedGeometry.filter(retainAddress)
  nc.derivedSymbolData = snapshotInstanceGeometry(
    context.graph,
    node,
    instanceGuidResolver(context, localIdCounter),
    liveGeometry,
    (target) => {
      const payload: KiwiNodeChange = {}
      context.serializeGeometry(target, payload, context.blobs, (id) =>
        exportedStyleReference(context, id)
      )
      if (target.type === 'TEXT')
        context.serializeTextProps(
          target,
          payload,
          context.graph,
          context.fontDigestMap,
          context.blobs,
          context.glyphBlobMap,
          (node.source.format !== 'fig' &&
            context.graph.getNode(node.componentId ?? '')?.source.format !== 'fig') ||
            staleFigmaRawFields(target.source.editedFields).has('derivedTextData')
        )
      const authoredTextSize = target.source.editedFields.some(
        (field) => field === 'width' || field === 'height'
      )
      const savesTextSize = target.derivedLayout !== null || authoredTextSize
      if (payload.derivedTextData && !savesTextSize) delete payload.derivedTextData.layoutSize
      return {
        size: target.type !== 'TEXT' || savesTextSize ? exportNodeSize(target) : undefined,
        transform: exportNodeTransform(context, target),
        ...(payload.fillGeometry ? { fillGeometry: payload.fillGeometry } : {}),
        ...(payload.strokeGeometry ? { strokeGeometry: payload.strokeGeometry } : {}),
        ...(payload.vectorData ? { vectorData: payload.vectorData } : {}),
        derivedTextData: payload.derivedTextData
      }
    }
  )
  if (node.source.fig.derivedSymbolDataLayoutVersion != null) {
    nc.derivedSymbolDataLayoutVersion = node.source.fig.derivedSymbolDataLayoutVersion
  }
}
