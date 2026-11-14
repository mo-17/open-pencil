import * as v from 'valibot'

import { FLUTTER_PREVIEW_SNAPSHOT_LIMITS as LIMITS } from './limits'
import { flutterPreviewNodeSchema } from './nodes/schema'

const idSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(256))
const finiteSchema = v.pipe(v.number(), v.finite())
const colorSchema = v.strictObject({
  r: finiteSchema,
  g: finiteSchema,
  b: finiteSchema,
  a: finiteSchema
})
const variableSchema = v.looseObject({
  id: idSchema,
  name: v.string(),
  type: v.picklist(['COLOR', 'FLOAT', 'STRING', 'BOOLEAN']),
  collectionId: idSchema,
  valuesByMode: v.record(
    idSchema,
    v.union([
      colorSchema,
      finiteSchema,
      v.string(),
      v.boolean(),
      v.strictObject({ aliasId: idSchema })
    ])
  ),
  description: v.string(),
  hiddenFromPublishing: v.boolean()
})
const collectionSchema = v.strictObject({
  id: idSchema,
  name: v.string(),
  modes: v.pipe(
    v.array(v.strictObject({ modeId: idSchema, name: v.string() })),
    v.minLength(1),
    v.maxLength(256)
  ),
  defaultModeId: idSchema,
  variableIds: v.pipe(v.array(idSchema), v.maxLength(LIMITS.maxVariables))
})
const graphSchema = v.strictObject({
  rootId: idSchema,
  nodes: v.pipe(
    v.array(v.tuple([idSchema, flutterPreviewNodeSchema])),
    v.minLength(1),
    v.maxLength(LIMITS.maxNodes)
  ),
  images: v.pipe(v.array(v.tuple([idSchema, v.string()])), v.maxLength(LIMITS.maxImages)),
  variables: v.pipe(v.array(v.tuple([idSchema, variableSchema])), v.maxLength(LIMITS.maxVariables)),
  variableCollections: v.pipe(
    v.array(v.tuple([idSchema, collectionSchema])),
    v.maxLength(LIMITS.maxCollections)
  ),
  activeMode: v.optional(v.pipe(v.array(v.tuple([idSchema, idSchema])), v.maxLength(LIMITS.maxCollections))),
  documentColorSpace: v.picklist(['srgb', 'display-p3'])
})

export const flutterPreviewSnapshotSchema = v.strictObject({
  version: v.literal(1),
  pageIds: v.pipe(v.array(idSchema), v.minLength(1), v.maxLength(LIMITS.maxPages)),
  graph: graphSchema
})
