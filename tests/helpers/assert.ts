import * as v from 'valibot'

export {
  childIdAt,
  expectDefined,
  expectFills,
  expectString,
  getNodeOrThrow
} from '@open-pencil/test-support/assert'

export function expectRecord(value: unknown, label = 'record'): Record<string, unknown> {
  const parsed = v.safeParse(v.record(v.string(), v.unknown()), value)
  if (!parsed.success) throw new Error(`${label} was expected to be a record`)
  return parsed.output
}

export { expectModuleInstance } from '@open-pencil/test-support/module'
