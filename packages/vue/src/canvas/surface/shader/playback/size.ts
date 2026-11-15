import { maxOf } from '@open-pencil/scene-graph/arrays'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import type { PlaybackSource } from './sources'

/** The longest side a playing shader is drawn at, however large it is on screen. */
const MAX_PLAY_EDGE = 1024

/** How many pixels a shader painted over `bounds` covers on screen, at most. */
export function shaderScreenSize(
  bounds: Rect[],
  scale: number,
  input?: PlaybackSource['input']
): { width: number; height: number } {
  const width = (input?.width ?? maxOf(bounds.map((rect) => rect.width))) * scale
  const height = (input?.height ?? maxOf(bounds.map((rect) => rect.height))) * scale
  const fit = Math.min(1, MAX_PLAY_EDGE / Math.max(width, height, 1))
  return {
    width: Math.max(1, Math.round(width * fit)),
    height: Math.max(1, Math.round(height * fit))
  }
}
