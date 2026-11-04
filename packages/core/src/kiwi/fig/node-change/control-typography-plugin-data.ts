import * as v from 'valibot'

import { OPEN_PENCIL_PLUGIN_ID } from '@open-pencil/fig/node-change'
import type { PluginDataEntry, SceneNode } from '@open-pencil/scene-graph'
import { pixelLength } from '@open-pencil/scene-graph/text'

/** Controls use non-TEXT Figma nodes, which cannot carry native text typography. */
export const LOWCODE_CONTROL_TYPOGRAPHY_KEY = 'lowcode/controlTypography'

const TYPOGRAPHY_FIELDS = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'italic',
  'lineHeight',
  'letterSpacing',
  'textAlignHorizontal',
  'textAlignVertical'
] as const

export type ControlTypography = Pick<SceneNode, (typeof TYPOGRAPHY_FIELDS)[number]>

const finiteSchema = v.pipe(v.number(), v.finite())
const textLengthSchema = v.strictObject({
  value: finiteSchema,
  unit: v.picklist(['PIXELS', 'PERCENT'])
})
const controlTypographySchema = v.strictObject({
  version: v.literal(1),
  fontFamily: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)),
  fontSize: v.pipe(finiteSchema, v.minValue(0)),
  fontWeight: v.pipe(
    finiteSchema,
    v.check((value) => value > 0)
  ),
  italic: v.boolean(),
  lineHeight: v.nullable(
    v.union([
      v.pipe(finiteSchema, v.minValue(0)),
      v.pipe(
        textLengthSchema,
        v.check((value) => value.value >= 0)
      )
    ])
  ),
  letterSpacing: v.union([finiteSchema, textLengthSchema]),
  textAlignHorizontal: v.picklist(['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED']),
  textAlignVertical: v.picklist(['TOP', 'CENTER', 'BOTTOM'])
})

export function serializeControlTypography(node: SceneNode): PluginDataEntry[] {
  if (
    node.pluginData.some(
      (entry) =>
        entry.pluginId === OPEN_PENCIL_PLUGIN_ID &&
        entry.key === LOWCODE_CONTROL_TYPOGRAPHY_KEY &&
        !parseControlTypography(entry.value)
    )
  ) {
    return []
  }
  const fields = Object.fromEntries(TYPOGRAPHY_FIELDS.map((field) => [field, node[field]]))
  return [
    {
      pluginId: OPEN_PENCIL_PLUGIN_ID,
      key: LOWCODE_CONTROL_TYPOGRAPHY_KEY,
      value: JSON.stringify({ version: 1, ...fields })
    }
  ]
}

/** Unknown or malformed payloads stay inert; legacy numeric lengths are pixels. */
export function parseControlTypography(raw: string): ControlTypography | undefined {
  if (raw.length > 16384) return undefined
  const result = v.safeParse(v.pipe(v.string(), v.parseJson(), controlTypographySchema), raw)
  if (!result.success) return undefined
  const data = result.output
  return {
    fontFamily: data.fontFamily,
    fontSize: data.fontSize,
    fontWeight: data.fontWeight,
    italic: data.italic,
    lineHeight:
      typeof data.lineHeight === 'number' ? pixelLength(data.lineHeight) : data.lineHeight,
    letterSpacing:
      typeof data.letterSpacing === 'number' ? pixelLength(data.letterSpacing) : data.letterSpacing,
    textAlignHorizontal: data.textAlignHorizontal,
    textAlignVertical: data.textAlignVertical
  }
}
