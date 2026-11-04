import * as v from 'valibot'

import { validateLowcodeApplication, validateLowcodeApplicationPage } from '@open-pencil/lowcode'
import type { LowcodeApplicationV1, LowcodeApplicationPageV1 } from '@open-pencil/scene-graph'

import { FLUTTER_PREVIEW_SNAPSHOT_LIMITS as LIMITS } from '../limits'

const idSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(256))
const finiteSchema = v.pipe(v.number(), v.finite())
const recordSchema = v.record(v.string(), v.unknown())
const recordsSchema = v.array(recordSchema)
const nullableStringSchema = v.nullable(v.string())
const nullableNumberSchema = v.nullable(finiteSchema)
const textLengthSchema = v.strictObject({
  value: finiteSchema,
  unit: v.picklist(['PIXELS', 'PERCENT'])
})
const colorSchema = v.strictObject({
  r: finiteSchema,
  g: finiteSchema,
  b: finiteSchema,
  a: finiteSchema
})
const vectorSchema = v.strictObject({ x: finiteSchema, y: finiteSchema })
const fillSchema = v.looseObject({
  type: v.picklist([
    'SOLID',
    'GRADIENT_LINEAR',
    'GRADIENT_RADIAL',
    'GRADIENT_ANGULAR',
    'GRADIENT_DIAMOND',
    'IMAGE',
    'VIDEO',
    'PATTERN',
    'NOISE',
    'CUSTOM'
  ]),
  color: colorSchema,
  opacity: finiteSchema,
  visible: v.boolean(),
  gradientStops: v.optional(v.array(v.looseObject({ position: finiteSchema, color: colorSchema })))
})
const strokeSchema = v.looseObject({
  color: colorSchema,
  weight: finiteSchema,
  opacity: finiteSchema,
  visible: v.boolean(),
  align: v.picklist(['INSIDE', 'CENTER', 'OUTSIDE'])
})
const effectSchema = v.looseObject({
  type: v.picklist([
    'DROP_SHADOW',
    'INNER_SHADOW',
    'LAYER_BLUR',
    'BACKGROUND_BLUR',
    'FOREGROUND_BLUR'
  ]),
  color: colorSchema,
  offset: vectorSchema,
  radius: finiteSchema,
  spread: finiteSchema,
  visible: v.boolean()
})
const networkSchema = v.looseObject({
  vertices: v.array(v.looseObject({ x: finiteSchema, y: finiteSchema })),
  segments: v.array(
    v.looseObject({
      start: v.pipe(finiteSchema, v.integer(), v.minValue(0)),
      end: v.pipe(finiteSchema, v.integer(), v.minValue(0)),
      tangentStart: vectorSchema,
      tangentEnd: vectorSchema
    })
  ),
  regions: v.array(
    v.looseObject({
      windingRule: v.picklist(['NONZERO', 'EVENODD']),
      loops: v.array(v.array(v.pipe(finiteSchema, v.integer(), v.minValue(0))))
    })
  )
})

// Every required SceneNode field has a shape guard; optional behavior stays bounded data
// and is accepted or rejected by the compiler's existing target-specific validators.
const nodeTypes = [
  'CANVAS',
  'FRAME',
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE',
  'TEXT',
  'LINE',
  'STAR',
  'POLYGON',
  'VECTOR',
  'BOOLEAN_OPERATION',
  'GROUP',
  'SECTION',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
  'CONNECTOR',
  'SHAPE_WITH_TEXT',
  'INPUT',
  'BUTTON',
  'SELECT',
  'CHECKBOX',
  'FORM',
  'LIST',
  'RADIO',
  'TEXTAREA',
  'DATEPICKER',
  'SWITCH'
] as const
const blobSchema = v.pipe(
  v.array(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(255))),
  v.maxLength(LIMITS.maxBinaryBytes)
)
const geometrySchema = v.array(
  v.looseObject({
    windingRule: v.picklist(['NONZERO', 'EVENODD']),
    commandsBlob: blobSchema,
    fills: v.optional(v.array(fillSchema))
  })
)
const overrideValueSchema = v.variant('defined', [
  v.strictObject({ defined: v.literal(false) }),
  v.strictObject({ defined: v.literal(true), value: v.nonOptional(v.unknown()) })
])
const overrideEntriesSchema = v.array(v.tuple([idSchema, overrideValueSchema]))
export const flutterPreviewNodeSchema = v.looseObject({
  id: idSchema,
  type: v.picklist(nodeTypes),
  name: v.string(),
  parentId: v.nullable(idSchema),
  childIds: v.array(idSchema),
  x: finiteSchema,
  y: finiteSchema,
  width: finiteSchema,
  height: finiteSchema,
  rotation: finiteSchema,
  visible: v.boolean(),
  locked: v.boolean(),
  opacity: finiteSchema,
  fills: v.array(fillSchema),
  strokes: v.array(strokeSchema),
  effects: v.array(effectSchema),
  text: v.string(),
  fontSize: finiteSchema,
  fontFamily: v.string(),
  fontWeight: finiteSchema,
  styleRuns: v.array(
    v.looseObject({
      start: v.pipe(finiteSchema, v.integer(), v.minValue(0)),
      length: v.pipe(finiteSchema, v.integer(), v.minValue(0)),
      style: recordSchema
    })
  ),
  fillGeometry: geometrySchema,
  strokeGeometry: geometrySchema,
  textPicture: v.nullable(blobSchema),
  componentId: v.nullable(idSchema),
  boundVariables: v.record(v.string(), idSchema),
  variableModes: v.record(v.string(), idSchema),
  source: v.looseObject({
    format: v.nullable(v.literal('fig')),
    id: v.nullable(v.string()),
    orderKey: v.nullable(v.string()),
    editedFields: v.array(v.string()),
    fig: v.looseObject({
      rawNodeType: nullableStringSchema,
      rawStructuralFieldPresence: v.nullable(
        v.strictObject({
          name: v.boolean(),
          visible: v.boolean(),
          opacity: v.boolean(),
          size: v.boolean(),
          transform: v.boolean(),
          frameMaskDisabled: v.boolean()
        })
      ),
      rawSize: v.nullable(v.strictObject({ x: finiteSchema, y: finiteSchema })),
      rawTransform: v.nullable(
        v.strictObject({
          m00: finiteSchema,
          m01: finiteSchema,
          m02: finiteSchema,
          m10: finiteSchema,
          m11: finiteSchema,
          m12: finiteSchema
        })
      ),
      rawNodeFields: recordSchema,
      layout: v.nullable(recordSchema),
      symbolOverrides: v.array(v.unknown()),
      componentPropAssignments: v.array(v.unknown()),
      derivedSymbolData: v.array(v.unknown()),
      derivedSymbolDataLayoutVersion: nullableNumberSchema,
      uniformScaleFactor: nullableNumberSchema
    })
  }),
  derivedLayout: v.nullable(recordSchema),
  layoutGrids: recordsSchema,
  guides: recordsSchema,
  fillStyleId: nullableStringSchema,
  strokeStyleId: nullableStringSchema,
  textStyleId: nullableStringSchema,
  effectStyleId: nullableStringSchema,
  gridStyleId: nullableStringSchema,
  sharedStyleType: nullableStringSchema,
  cornerRadius: finiteSchema,
  topLeftRadius: finiteSchema,
  topRightRadius: finiteSchema,
  bottomRightRadius: finiteSchema,
  bottomLeftRadius: finiteSchema,
  independentCorners: v.boolean(),
  cornerSmoothing: finiteSchema,
  clipsContent: v.boolean(),
  blendMode: v.string(),
  italic: v.boolean(),
  textAlignHorizontal: v.picklist(['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED']),
  textDirection: v.picklist(['AUTO', 'LTR', 'RTL']),
  textLanguage: nullableStringSchema,
  textAlignVertical: v.string(),
  textAutoResize: v.string(),
  textCase: v.string(),
  textDecoration: v.string(),
  textDecorationStyle: v.string(),
  textDecorationThickness: nullableNumberSchema,
  textDecorationFills: v.array(fillSchema),
  textDecorationSkipInk: v.boolean(),
  textUnderlineOffset: nullableNumberSchema,
  leadingTrim: v.string(),
  lineHeight: v.nullable(textLengthSchema),
  letterSpacing: textLengthSchema,
  maxLines: nullableNumberSchema,
  fontVariations: recordsSchema,
  fontFeatures: recordsSchema,
  horizontalConstraint: v.string(),
  verticalConstraint: v.string(),
  layoutMode: v.picklist(['NONE', 'HORIZONTAL', 'VERTICAL', 'GRID', 'FREE']),
  layoutDirection: v.picklist(['AUTO', 'LTR', 'RTL']),
  layoutWrap: v.string(),
  primaryAxisAlign: v.string(),
  counterAxisAlign: v.string(),
  primaryAxisSizing: v.string(),
  counterAxisSizing: v.string(),
  itemSpacing: finiteSchema,
  counterAxisSpacing: finiteSchema,
  paddingTop: finiteSchema,
  paddingRight: finiteSchema,
  paddingBottom: finiteSchema,
  paddingLeft: finiteSchema,
  layoutPositioning: v.picklist(['AUTO', 'ABSOLUTE']),
  layoutGrow: finiteSchema,
  layoutAlignSelf: v.string(),
  vectorNetwork: v.nullable(networkSchema),
  handleMirroring: v.string(),
  arcData: v.nullable(
    v.strictObject({
      startingAngle: finiteSchema,
      endingAngle: finiteSchema,
      innerRadius: finiteSchema
    })
  ),
  strokeCap: v.string(),
  strokeJoin: v.string(),
  dashPattern: v.array(finiteSchema),
  borderTopWeight: finiteSchema,
  borderRightWeight: finiteSchema,
  borderBottomWeight: finiteSchema,
  borderLeftWeight: finiteSchema,
  independentStrokeWeights: v.boolean(),
  strokeMiterLimit: finiteSchema,
  minWidth: nullableNumberSchema,
  maxWidth: nullableNumberSchema,
  minHeight: nullableNumberSchema,
  maxHeight: nullableNumberSchema,
  isMask: v.boolean(),
  maskType: v.string(),
  maskIsOutline: v.boolean(),
  gridTemplateColumns: recordsSchema,
  gridTemplateRows: recordsSchema,
  gridColumnGap: finiteSchema,
  gridRowGap: finiteSchema,
  gridPosition: v.nullable(
    v.strictObject({
      column: finiteSchema,
      row: finiteSchema,
      columnSpan: finiteSchema,
      rowSpan: finiteSchema
    })
  ),
  counterAxisAlignContent: v.string(),
  itemReverseZIndex: v.boolean(),
  strokesIncludedInLayout: v.boolean(),
  expanded: v.boolean(),
  textTruncation: v.string(),
  autoRename: v.boolean(),
  pointCount: finiteSchema,
  starInnerRadius: finiteSchema,
  overrides: recordSchema,
  componentPropertyDefinitions: recordsSchema,
  componentPropertyReferences: recordsSchema,
  componentPropertyAssignments: v.record(v.string(), v.string()),
  componentPropertyValues: v.record(v.string(), v.string()),
  componentKey: nullableStringSchema,
  sourceLibraryKey: nullableStringSchema,
  publishId: nullableStringSchema,
  overrideKey: nullableStringSchema,
  sharedSymbolVersion: nullableStringSchema,
  publishedVersion: nullableStringSchema,
  librarySource: v.nullable(recordSchema),
  isPublishable: v.boolean(),
  isSymbolPublishable: v.boolean(),
  symbolDescription: v.string(),
  symbolLinks: recordsSchema,
  variantPropSpecs: recordsSchema,
  exportSettings: recordsSchema,
  pluginData: v.array(v.looseObject({ pluginId: v.string(), key: v.string(), value: v.string() })),
  lowcodeApplication: v.optional(
    v.custom<LowcodeApplicationV1>((value) => validateLowcodeApplication(value).ok)
  ),
  lowcodeApplicationPage: v.optional(
    v.custom<LowcodeApplicationPageV1>((value) => validateLowcodeApplicationPage(value).ok)
  ),
  pluginRelaunchData: v.array(
    v.looseObject({
      pluginId: v.string(),
      command: v.string(),
      message: v.string(),
      isDeleted: v.boolean()
    })
  ),
  internalOnly: v.boolean(),
  flipX: v.boolean(),
  flipY: v.boolean(),
  derivedTextGlyphs: v.nullable(
    v.array(
      v.looseObject({
        commandsBlob: blobSchema,
        x: finiteSchema,
        y: finiteSchema,
        fontSize: finiteSchema,
        rotation: v.optional(finiteSchema),
        scaleX: v.optional(finiteSchema),
        scaleY: v.optional(finiteSchema)
      })
    )
  ),
  textPathData: v.nullable(
    v.looseObject({
      network: networkSchema,
      normalizedSize: vectorSchema,
      tValue: finiteSchema,
      forward: v.boolean()
    })
  ),
  textPathBox: v.nullable(
    v.strictObject({ x: finiteSchema, y: finiteSchema, width: finiteSchema, height: finiteSchema })
  ),
  instanceOverrides: v.strictObject({
    self: overrideEntriesSchema,
    descendants: v.array(v.tuple([idSchema, overrideEntriesSchema]))
  })
})
