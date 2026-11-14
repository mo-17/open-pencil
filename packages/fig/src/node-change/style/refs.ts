import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange, StyleReference } from '@open-pencil/kiwi/fig/codec'
import { guidToString, isUnsetGuid } from '@open-pencil/kiwi/fig/guid'

import { referencedStyle, textStyleValues, type StyleChangeMap } from './lookup'

type StyleRefFields = NodeChange

export function applyFillStyleRef(
  changeMap: StyleChangeMap,
  fields: StyleRefFields,
  assetRefs?: ReadonlyMap<string, string>,
  preserveDirectPaints = false
): void {
  const fillStyle = referencedStyle(changeMap, fields.styleIdForFill, assetRefs)
  if (
    (!preserveDirectPaints || fields.fillPaints === undefined) &&
    fillStyle?.styleType === 'FILL' &&
    fillStyle.fillPaints
  ) {
    fields.fillPaints = fillStyle.fillPaints
  }
}

function applyStrokeStyleRef(
  changeMap: StyleChangeMap,
  fields: StyleRefFields,
  assetRefs?: ReadonlyMap<string, string>,
  preserveDirectPaints = false
): void {
  const strokeStyle = referencedStyle(changeMap, fields.styleIdForStrokeFill, assetRefs)
  if (
    (!preserveDirectPaints || fields.strokePaints === undefined) &&
    strokeStyle?.styleType === 'FILL' &&
    strokeStyle.fillPaints
  ) {
    fields.strokePaints = strokeStyle.fillPaints
  }
}

function applyEffectAndGridStyleRefs(
  changeMap: StyleChangeMap,
  fields: StyleRefFields,
  assetRefs?: ReadonlyMap<string, string>
): void {
  const effectStyle = referencedStyle(changeMap, fields.styleIdForEffect, assetRefs)
  if (effectStyle?.styleType === 'EFFECT' && effectStyle.effects)
    fields.effects = effectStyle.effects
  const gridStyle = referencedStyle(changeMap, fields.styleIdForGrid, assetRefs)
  if (gridStyle?.styleType === 'GRID' && gridStyle.layoutGrids) {
    fields.layoutGrids = gridStyle.layoutGrids
  }
}

function applyTextStyleRef(
  changeMap: StyleChangeMap,
  fields: StyleRefFields,
  assetRefs?: ReadonlyMap<string, string>
): void {
  const style = referencedStyle(changeMap, fields.styleIdForText, assetRefs)
  if (style?.type !== 'TEXT' || style.styleType !== 'TEXT') return
  Object.assign(fields, textStyleValues(style))
}

export function applyStyleRefsToFields(
  changeMap: StyleChangeMap,
  fields: StyleRefFields,
  assetRefs?: ReadonlyMap<string, string>,
  preserveDirectPaints = false
): void {
  applyFillStyleRef(changeMap, fields, assetRefs, preserveDirectPaints)
  applyStrokeStyleRef(changeMap, fields, assetRefs, preserveDirectPaints)
  applyEffectAndGridStyleRefs(changeMap, fields, assetRefs)
  applyTextStyleRef(changeMap, fields, assetRefs)
}

/** A style reference's ID, or `null` for none and for the unset GUID, which clears one. */
export function styleRefId(
  value: unknown,
  resolve?: (reference: StyleReference) => string | null
): string | null {
  if (value && typeof value === 'object' && 'assetRef' in value && resolve)
    return resolve(value as StyleReference)
  if (!value || typeof value !== 'object' || !('guid' in value)) return null
  const guid = value.guid
  if (!guid || typeof guid !== 'object') return null
  if (isUnsetGuid(guid as GUID)) return null
  return guidToString(guid as GUID)
}
