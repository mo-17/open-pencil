import * as v from 'valibot'

import { EFFECT_PICK_COLLECTION_VERSIONS } from './catalog'
export const EFFECT_PICK_LIMITS = Object.freeze({ text: 160, minSpeed: 0.1, maxSpeed: 4 })

const colorSchema = v.pipe(v.string(), v.regex(/^#[\da-fA-F]{6}(?:[\da-fA-F]{2})?$/))

export const effectPickConfigSchema = v.strictObject({
  effectId: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
  collectionVersion: v.picklist(EFFECT_PICK_COLLECTION_VERSIONS),
  artifactDigest: v.pipe(v.string(), v.regex(/^[\da-f]{64}$/)),
  text: v.pipe(v.string(), v.maxLength(EFFECT_PICK_LIMITS.text)),
  color: colorSchema,
  secondaryColor: colorSchema,
  speed: v.pipe(
    v.number(),
    v.finite(),
    v.minValue(EFFECT_PICK_LIMITS.minSpeed),
    v.maxValue(EFFECT_PICK_LIMITS.maxSpeed)
  )
})

export { effectPickConfigSchema as EFFECT_PICK_CONFIG_SCHEMA }
