import * as v from 'valibot'

export const RUNTIME_DEBUG_LIMIT = 200
const integerSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(Number.MAX_SAFE_INTEGER)
)
const runtimeDebugEntrySchema = v.strictObject({
  sequence: v.pipe(integerSchema, v.minValue(1)),
  trace: v.pipe(integerSchema, v.minValue(1)),
  nodeId: v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(512))),
  kind: v.picklist(['event', 'action', 'expression', 'request', 'state', 'error']),
  label: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  status: v.picklist(['start', 'success', 'error', 'changed']),
  durationMs: v.nullable(v.pipe(v.number(), v.minValue(0), v.maxValue(Number.MAX_SAFE_INTEGER)))
})
const runtimeDebugBatchSchema = v.strictObject({
  entries: v.pipe(v.array(runtimeDebugEntrySchema), v.maxLength(32)),
  dropped: integerSchema
})
export type RuntimeDebugEntry = v.InferOutput<typeof runtimeDebugEntrySchema>
export type RuntimeDebugBatch = v.InferOutput<typeof runtimeDebugBatchSchema>

export function parseRuntimeDebugBatch(value: unknown): RuntimeDebugBatch | null {
  const result = v.safeParse(runtimeDebugBatchSchema, value)
  if (!result.success) return null
  return result.output.entries.every(
    (entry, index, entries) => index === 0 || entry.sequence > entries[index - 1].sequence
  )
    ? result.output
    : null
}

export function appendRuntimeDebugEntries(
  previous: readonly RuntimeDebugEntry[],
  incoming: readonly RuntimeDebugEntry[]
): RuntimeDebugEntry[] {
  const last = previous.at(-1)?.sequence ?? -1
  return [...previous, ...incoming.filter((entry) => entry.sequence > last)].slice(
    -RUNTIME_DEBUG_LIMIT
  )
}

export interface RuntimeDebugPanelProps {
  entries: readonly RuntimeDebugEntry[]
  recording: boolean
  available: boolean
  dropped: number
}
