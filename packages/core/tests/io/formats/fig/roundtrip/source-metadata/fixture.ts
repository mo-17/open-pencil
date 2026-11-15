import { parseFigBuffer } from '@open-pencil/fig'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { uint8ArrayToArrayBuffer } from '@open-pencil/test-support/paths'

export function decodeExport(bytes: Uint8Array) {
  return parseFigBuffer(uint8ArrayToArrayBuffer(bytes))
}

function isMetadataRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function metadataRecord(value: unknown): Record<string, unknown> {
  if (!isMetadataRecord(value)) {
    throw new Error('Expected decoded raw metadata record')
  }
  return value
}

export function savedGuidOf(bytes: Uint8Array, name: string): string | undefined {
  const nodeChange = decodeExport(bytes).nodeChanges.find((change) => change.name === name)
  return nodeChange?.guid ? guidToString(nodeChange.guid) : undefined
}
