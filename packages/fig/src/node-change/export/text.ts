import type { SceneNode } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'

import { applyTextRunReferences } from '../text/run-references'
import type { KiwiNodeChange, SceneNodeToKiwiContext } from './context'

/** A text's props, and what its ranges refer to, which needs the document's identities. */
export function serializeText(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  nc: KiwiNodeChange
): void {
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.textDirection,
    node.textDirection
  )
  context.serializeTextProps(
    node,
    nc,
    context.graph,
    context.fontDigestMap,
    context.blobs,
    context.glyphBlobMap
  )
  if (nc.textData) applyTextRunReferences(context, node, nc.textData)
}
