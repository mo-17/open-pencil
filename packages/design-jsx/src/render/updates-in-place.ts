import type { NodeType } from '@open-pencil/scene-graph'

/**
 * Types rebuilt as a whole: instance overrides are keyed by the ids of their sublayers, and icon
 * and SVG artwork is drawn again from its paths.
 */
const REPLACED_TYPES = new Set<NodeType>(['INSTANCE', 'VECTOR', 'BOOLEAN_OPERATION'])

/** Whether a rendered layer of type `rendered` updates an existing `existing` one in place. */
export function updatesInPlaceAs(existing: NodeType, rendered: NodeType | undefined): boolean {
  return existing === rendered && !REPLACED_TYPES.has(existing)
}
