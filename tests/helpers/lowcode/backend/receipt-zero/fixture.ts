import { readFileSync } from 'node:fs'

import * as v from 'valibot'

import { repoPath } from '@open-pencil/test-support/paths'

type JSONPrimitive = boolean | null | number | string

export type JSONValue = JSONObject | JSONPrimitive | readonly JSONValue[]

export interface JSONObject {
  readonly [key: string]: JSONValue
}

export type InitializerMaterialV1 = JSONObject & {
  readonly source: JSONObject
  readonly installed: JSONObject
  readonly inspection: JSONObject
  readonly capture: JSONObject
  readonly transaction: JSONObject & { readonly parameters: JSONObject }
}

const JSONValueSchema: v.GenericSchema<JSONValue> = v.lazy(() =>
  v.union([
    v.null(),
    v.boolean(),
    v.number(),
    v.string(),
    v.array(JSONValueSchema),
    v.record(v.string(), JSONValueSchema)
  ])
)

export const JSONObjectSchema = v.record(v.string(), JSONValueSchema)

const InitializerMaterialSchema = v.intersect([
  JSONObjectSchema,
  v.object({
    source: JSONObjectSchema,
    installed: JSONObjectSchema,
    inspection: JSONObjectSchema,
    capture: JSONObjectSchema,
    transaction: v.intersect([JSONObjectSchema, v.object({ parameters: JSONObjectSchema })])
  })
])

const InitializerCanonicalFixtureSchema = v.strictObject({
  fixtureFormat: v.string(),
  fixtureVersion: v.number(),
  initializerFormat: v.string(),
  initializerVersion: v.number(),
  planDomain: v.string(),
  singleFlightDomain: v.string(),
  scopeDomain: v.string(),
  captureConsumed: v.boolean(),
  material: InitializerMaterialSchema,
  planDigest: v.string(),
  singleFlightKey: v.string(),
  dispatchScopeKey: v.string()
})

export const fixture = v.parse(
  v.pipe(v.string(), v.parseJson(), InitializerCanonicalFixtureSchema),
  readFileSync(
    repoPath('tests/fixtures/backend/supabase/receipt-zero-initializer-canonical-v1.json'),
    'utf8'
  )
)
