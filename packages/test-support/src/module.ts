import { type ModuleInstanceV1, validateModuleInstance } from '@open-pencil/scene-graph/module'

function isModuleInstance(value: unknown): value is ModuleInstanceV1 {
  return validateModuleInstance(value).ok
}

/** Validate a factory's live payload without copying it, so tampering exercises the actual node. */
export function expectModuleInstance(value: unknown): ModuleInstanceV1 {
  if (!isModuleInstance(value)) throw new Error('Expected a valid module instance')
  return value
}
