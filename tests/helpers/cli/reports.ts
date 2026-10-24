import * as v from 'valibot'

import { validateSourceMigrationLedger } from '@open-pencil/lowcode/backend'
import type { LibraryManifest } from '@open-pencil/scene-graph/libraries'
import { parseRemoteComponentLibraryDescriptor } from '@open-pencil/scene-graph/remote-library-manifest'

export function parseCLILibraryManifest(value: unknown): LibraryManifest {
  const envelope = v.parse(
    v.looseObject({
      source: v.optional(v.object({ kind: v.picklist(['file', 'url']), ref: v.string() }))
    }),
    value
  )
  return {
    ...parseRemoteComponentLibraryDescriptor(value, 'manifest', { allowExtraKeys: true }),
    ...(envelope.source ? { source: envelope.source } : {})
  }
}

export function parseCLISourceMigrationLedger(value: unknown) {
  const parsed = validateSourceMigrationLedger(value)
  if (!parsed.ok) throw new Error('Expected a valid CLI source migration ledger')
  return parsed.value
}
