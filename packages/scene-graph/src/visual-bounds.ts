import type { Vector } from './primitives'

export interface VisualBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** The vertices of an axis-aligned box, clockwise from its top-left corner. */
export function visualBoundsCorners(bounds: VisualBounds): [Vector, Vector, Vector, Vector] {
  return [
    { x: bounds.minX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.maxY },
    { x: bounds.minX, y: bounds.maxY }
  ]
}
