import type { SceneGraph } from '@open-pencil/scene-graph'

import { figArchive } from './archive/access'
import { archiveChanges } from './archive/changes'

function canReuseArchive(graph: SceneGraph): boolean {
  const changes = archiveChanges(graph)
  return (
    !!changes &&
    changes.touched.size === 0 &&
    changes.refreshedPaints.size === 0 &&
    changes.changedVariables.size === 0 &&
    !changes.collectionsChanged &&
    !changes.documentChanged
  )
}

export async function originalFigArchive(graph: SceneGraph): Promise<Uint8Array | null> {
  const archive = figArchive(graph)
  if (!archive || !canReuseArchive(graph)) return null
  const bytes = await archive.original()
  return canReuseArchive(graph) ? bytes : null
}
