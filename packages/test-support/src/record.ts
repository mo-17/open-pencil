import * as v from 'valibot'

export function expectRecord(value: unknown, label = 'record'): Record<string, unknown> {
  const parsed = v.safeParse(v.record(v.string(), v.unknown()), value)
  if (!parsed.success) throw new Error(`${label} was expected to be a record`)
  return parsed.output
}
