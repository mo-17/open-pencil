import { variantSet } from '#fig/document/component/links'
import { effectiveFigmaRawNodeFields } from '#fig/source-metadata'
import { compact } from 'es-toolkit/array'

import {
  type ComponentPropertyDefinition,
  type ComponentPropertyReferenceField,
  type SceneGraph,
  type SceneNode,
  type VariantPropSpec
} from '@open-pencil/scene-graph'
import { variantOptions } from '@open-pencil/scene-graph/components'
import type { GUID } from '@open-pencil/scene-graph/primitives'

import {
  componentPropAssignment,
  componentPropertyValue,
  componentPropertyVariableValue
} from './assignments/values'
import {
  getOrCreatePropertyGuid,
  type KiwiNodeChange,
  parseGuidOrNull,
  type SceneNodeToKiwiContext
} from './context'
import { boundPropertyGuid, variantPropertyCopies, writtenSetProperties } from './property-copies'
import { hiddenSlotAssignments, slotDefinitionFields } from './slots'

function componentPropertyTypeForKiwi(type: string) {
  if (type === 'BOOLEAN') return 'BOOL'
  return type
}

function componentPropertyPreferredValues(
  definition: ComponentPropertyDefinition,
  context: SceneNodeToKiwiContext
) {
  if (
    (definition.type === 'INSTANCE_SWAP' || definition.type === 'SLOT') &&
    definition.preferredValues?.length
  ) {
    return {
      instanceSwapValues: definition.preferredValues.map((value) => {
        const target = context.graph.getNode(value)
        const key = target?.componentKey || target?.sourceLibraryKey || value
        return { type: 'COMPONENT', key }
      })
    }
  }
  if (definition.type === 'VARIANT' && definition.variantOptions?.length) {
    return { stringValues: [...definition.variantOptions] }
  }
  return undefined
}

function componentPropertyNodeField(field: ComponentPropertyReferenceField): string {
  if (field === 'TEXT') return 'TEXT_DATA'
  if (field === 'INSTANCE_SWAP') return 'OVERRIDDEN_SYMBOL_ID'
  if (field === 'SLOT_CONTENT') return 'SLOT_CONTENT_ID'
  return 'VISIBLE'
}

export function buildComponentPropIndex(
  graph: SceneGraph
): ReadonlyMap<string, ComponentPropertyDefinition> {
  const definitions = new Map<string, ComponentPropertyDefinition>()
  for (const candidate of graph.getAllNodes()) {
    for (const definition of candidate.componentPropertyDefinitions) {
      if (!definitions.has(definition.id)) definitions.set(definition.id, definition)
    }
  }
  return definitions
}

function shouldSerializeRawBackedField(
  node: SceneNode,
  rawField: string,
  hasValue: boolean,
  alreadySerialized = false
): boolean {
  return hasValue && !(rawField in effectiveFigmaRawNodeFields(node)) && !alreadySerialized
}

interface ExportedPropertyReference {
  defID: GUID
  componentPropNodeField: string
}
interface ExportedParameterEntry {
  variableField?: string
  variableData?: {
    value: { propRefValue: { defId: GUID } }
    dataType: string
    resolvedDataType: string
  }
}
export function mergeParameterBindings(nc: KiwiNodeChange): void {
  const parameters = nc.parameterConsumptionMap
  const entries = parameters?.entries ?? []
  const fields = new Set(entries.map((entry) => entry.variableField))
  const variables = nc.variableConsumptionMap?.entries ?? []
  if (!variables.length) return
  nc.parameterConsumptionMap = {
    entries: [...variables.filter((entry) => !fields.has(entry.variableField)), ...entries]
  }
}

/**
 * What makes Figma read a frame as a component set (desktop 126 reads one without the flag as a
 * plain frame of loose components), and the order it lists each variant property's values in,
 * which it takes from here rather than from the properties' preferred values.
 */
export function applyStateGroup(
  context: SceneNodeToKiwiContext,
  set: SceneNode,
  nc: KiwiNodeChange
) {
  nc.isStateGroup = true
  const orders = set.componentPropertyDefinitions.flatMap((definition) =>
    definition.type === 'VARIANT'
      ? [{ property: definition.name, values: variantOptions(context.graph, set, definition) }]
      : []
  )
  if (shouldSerializeRawBackedField(set, 'stateGroupPropertyValueOrders', orders.length > 0))
    nc.stateGroupPropertyValueOrders = orders
}

/**
 * A variant's values as Figma saves them, by its set's variant properties: the values the
 * variant has now, which renaming it or its set's properties changes. Specs it was read with
 * that still say the same are kept in their order, as Figma saved them.
 */
function variantSpecs(context: SceneNodeToKiwiContext, node: SceneNode): VariantPropSpec[] {
  const set = node.parentId ? context.graph.getNode(node.parentId) : undefined
  if (node.type !== 'COMPONENT' || set?.type !== 'COMPONENT_SET') return node.variantPropSpecs
  const current = set.componentPropertyDefinitions.flatMap((definition) =>
    definition.type === 'VARIANT' && Object.hasOwn(node.componentPropertyValues, definition.name)
      ? [{ propDefId: definition.id, value: node.componentPropertyValues[definition.name] }]
      : []
  )
  const stored = node.variantPropSpecs
  const unchanged =
    stored.length === current.length &&
    current.every((spec) =>
      stored.some((saved) => saved.propDefId === spec.propDefId && saved.value === spec.value)
    )
  return unchanged ? stored : current
}

function applyParameterReferences(nc: KiwiNodeChange, refs: ExportedPropertyReference[]): void {
  if (!refs.length) return
  const existing = nc.parameterConsumptionMap as { entries?: ExportedParameterEntry[] } | undefined
  const fields = new Set(refs.map((ref) => ref.componentPropNodeField))
  const entries = (existing?.entries ?? []).filter(
    (entry) => !fields.has(entry.variableField ?? '')
  )
  const types: Record<string, string> = {
    VISIBLE: 'BOOLEAN',
    TEXT_DATA: 'STRING',
    OVERRIDDEN_SYMBOL_ID: 'SYMBOL_ID',
    SLOT_CONTENT_ID: 'SLOT_CONTENT_ID'
  }
  for (const ref of refs)
    entries.push({
      variableField: ref.componentPropNodeField,
      variableData: {
        value: { propRefValue: { defId: ref.defID } },
        dataType: 'PROP_REF',
        resolvedDataType: types[ref.componentPropNodeField]
      }
    })
  nc.parameterConsumptionMap = { entries }
}

/**
 * A component's or set's own property definitions, and a variant's copies of its set's, which
 * it writes from them whatever the file saved.
 */
function applyPropertyDefinitions(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: KiwiNodeChange,
  localIdCounter: { value: number }
): void {
  const copies = variantPropertyCopies(context, node, localIdCounter)
  const set = copies && variantSet(context.graph, node)
  if (copies && set && writtenInSet(context, set, nc)) {
    if (copies.length > 0) nc.componentPropDefs = copies
    return
  }
  if (copies && set) {
    // A variant written outside its set, as a copied variant is, defines its set's properties
    // itself under its copies' GUIDs, which its layers name, as Figma copies one (desktop 126).
    const copied = writtenSetProperties(context, set).filter((def) => def.type !== 'VARIANT')
    nc.componentPropDefs = copied.map((def, index) =>
      propertyDefinitionRecord(context, def, copies[index]?.id, localIdCounter)
    )
    return
  }
  // A set also writes the properties its variants define themselves; see `writtenSetProperties`.
  const definitions =
    node.type === 'COMPONENT_SET'
      ? writtenSetProperties(context, node)
      : node.componentPropertyDefinitions
  const componentPropDefs = definitions.map((def) =>
    propertyDefinitionRecord(context, def, undefined, localIdCounter)
  )
  // The saved definitions lack the ones a set's variants added since, which their copies link
  // to, so the set writes them all.
  const variantsAdded = definitions.length > node.componentPropertyDefinitions.length
  if (
    variantsAdded ||
    shouldSerializeRawBackedField(node, 'componentPropDefs', componentPropDefs.length > 0)
  )
    nc.componentPropDefs = componentPropDefs
}

/** Whether a variant's record goes beneath its set's, which defines what its copies link to. */
function writtenInSet(context: SceneNodeToKiwiContext, set: SceneNode, nc: KiwiNodeChange) {
  const setGuid = context.nodeIdToGuid?.get(set.id)
  const parent = nc.parentIndex?.guid
  return (
    !!setGuid &&
    !!parent &&
    setGuid.sessionID === parent.sessionID &&
    setGuid.localID === parent.localID
  )
}

function propertyDefinitionRecord(
  context: SceneNodeToKiwiContext,
  def: ComponentPropertyDefinition,
  id: GUID | undefined,
  localIdCounter: { value: number }
): Record<string, unknown> {
  const record: Record<string, unknown> = {
    id: id ?? getOrCreatePropertyGuid(context, def.id, localIdCounter),
    name: def.name,
    type: componentPropertyTypeForKiwi(def.type),
    preferredValues: componentPropertyPreferredValues(def, context)
  }
  if (def.type === 'SLOT') Object.assign(record, slotDefinitionFields(def))
  else {
    record.initialValue = componentPropertyValue(
      def.type,
      def.defaultValue,
      context,
      localIdCounter
    )
    record.varValue = componentPropertyVariableValue(
      def.type,
      def.defaultValue,
      context,
      localIdCounter
    )
  }
  if (def.description) record.description = def.description
  return record
}

function authoredSourceLibraryKey(node: SceneNode): string | null {
  if (
    !node.source.id ||
    'sourceLibraryKey' in effectiveFigmaRawNodeFields(node) ||
    node.source.editedFields.includes('sourceLibraryKey')
  )
    return node.sourceLibraryKey
  return null
}

function hasSlotAssignment(context: SceneNodeToKiwiContext, node: SceneNode): boolean {
  return Object.keys(node.componentPropertyAssignments).some(
    (id) => context.componentPropertyDefinitionsById.get(id)?.type === 'SLOT'
  )
}

function applyPublishedComponentMetadata(node: SceneNode, nc: KiwiNodeChange): void {
  if (node.componentKey) nc.componentKey = node.componentKey
  const sourceLibraryKey = authoredSourceLibraryKey(node)
  if (sourceLibraryKey) nc.sourceLibraryKey = sourceLibraryKey
  const publishId = node.publishId ? parseGuidOrNull(node.publishId) : null
  const overrideKey = node.overrideKey ? parseGuidOrNull(node.overrideKey) : null
  if (publishId) nc.publishID = publishId
  if (overrideKey) nc.overrideKey = overrideKey
  if (node.sharedSymbolVersion) nc.sharedSymbolVersion = node.sharedSymbolVersion
  if (node.publishedVersion) nc.publishedVersion = node.publishedVersion
  if (node.type === 'COMPONENT_SET' || node.isPublishable) nc.isPublishable = node.isPublishable
  if (node.type === 'COMPONENT' || node.isSymbolPublishable) {
    nc.isSymbolPublishable = node.isSymbolPublishable
  }
  if (node.isExposedInstance) nc.propsAreBubbled = true
  if (node.symbolDescription) nc.symbolDescription = node.symbolDescription
  if (node.symbolLinks.length > 0) nc.symbolLinks = structuredClone(node.symbolLinks)
}

export function applyComponentMetadata(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: KiwiNodeChange,
  localIdCounter: { value: number }
): void {
  applyPublishedComponentMetadata(node, nc)
  applyPropertyDefinitions(context, node, nc, localIdCounter)

  const parameterRefs = node.componentPropertyReferences.map((ref) => ({
    defID: boundPropertyGuid(context, node, ref.propertyId, localIdCounter),
    componentPropNodeField: componentPropertyNodeField(ref.field)
  }))
  // Figma binds a slot frame only through its parameter map, never a legacy property ref.
  const componentPropRefs = parameterRefs.filter(
    (ref) => ref.componentPropNodeField !== 'SLOT_CONTENT_ID'
  )
  if (shouldSerializeRawBackedField(node, 'componentPropRefs', componentPropRefs.length > 0)) {
    nc.componentPropRefs = componentPropRefs
  }

  applyParameterReferences(nc, parameterRefs)
  const shownAssignments = compact(
    Object.entries(node.componentPropertyAssignments).map(([propertyId, value]) =>
      componentPropAssignment(context, node, propertyId, value, localIdCounter)
    )
  )
  const componentPropAssignments = [
    ...shownAssignments,
    ...hiddenSlotAssignments(node, shownAssignments)
  ]
  if (
    hasSlotAssignment(context, node) ||
    shouldSerializeRawBackedField(
      node,
      'componentPropAssignments',
      componentPropAssignments.length > 0,
      Boolean(nc.componentPropAssignments)
    )
  ) {
    nc.componentPropAssignments = componentPropAssignments
  }

  const variantPropSpecs = variantSpecs(context, node).map((spec) => ({
    propDefId: getOrCreatePropertyGuid(context, spec.propDefId, localIdCounter),
    value: spec.value
  }))
  if (
    node.type !== 'INSTANCE' &&
    shouldSerializeRawBackedField(node, 'variantPropSpecs', variantPropSpecs.length > 0)
  ) {
    nc.variantPropSpecs = variantPropSpecs
  }
}
