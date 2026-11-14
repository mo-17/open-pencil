import { readFigFile } from '@open-pencil/core/io/formats/fig'
import type { FigPageManifestEntry } from '@open-pencil/kiwi/fig'
import { SceneGraph } from '@open-pencil/scene-graph'

interface FigPageManifestTarget {
  replaceGraph(graph: SceneGraph): void
}

/** Show lightweight page shells while the FIG worker continues decoding the full document. */
export function showFigPageManifest(
  editor: FigPageManifestTarget,
  pages: readonly FigPageManifestEntry[]
): void {
  if (pages.length === 0) return

  const graph = new SceneGraph()
  for (const page of graph.getPages(true)) graph.deleteNode(page.id)
  for (const entry of pages) {
    const page = graph.addPage(entry.name)
    page.internalOnly = entry.internalOnly
    page.source.format = 'fig'
    page.source.id = entry.sourceId
    page.source.orderKey = entry.position
  }

  editor.replaceGraph(graph)
}
import { isUnsupportedVariableValue } from '@open-pencil/scene-graph/variables'

import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

/**
 * Reads a `.fig` with every page left to load: the page a document opens on, its first or the one
 * it was left on, loads as it is shown, so no other page costs memory or time first.
 */
export async function readFigDocument(file: File, signal?: AbortSignal) {
  const graph = await readFigFile(file, {
    populate: 'none',
    signal
  })
  warnUnsupportedVariableExpressions(graph)
  return graph
}

/** Names the variables whose expressions OpenPencil cannot evaluate, which draw as saved. */
function warnUnsupportedVariableExpressions(graph: SceneGraph) {
  const names = [...graph.variables.values()]
    .filter((variable) => Object.values(variable.valuesByMode).some(isUnsupportedVariableValue))
    .map((variable) => variable.name)
  if (names.length === 0) return
  toast.warning(
    notificationMessages.get().unsupportedVariableExpressions({ names: names.join(', ') })
  )
}
