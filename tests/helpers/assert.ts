import * as v from 'valibot'

import { type ModuleInstanceV1, validateModuleInstance } from '@open-pencil/scene-graph/module'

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

function isModuleInstance(value: unknown): value is ModuleInstanceV1 {
  return validateModuleInstance(value).ok
}

/** Validate a factory's live payload without copying it, so tampering exercises the actual node. */
export function expectModuleInstance(value: unknown): ModuleInstanceV1 {
  if (!isModuleInstance(value)) throw new Error('Expected a valid module instance')
  return value
}
