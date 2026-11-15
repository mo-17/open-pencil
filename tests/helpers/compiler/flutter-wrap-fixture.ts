import type { SceneNode } from '@open-pencil/scene-graph'
import { colorToFill } from '@open-pencil/scene-graph/color'

export function flutterWrapChildProps(
  name: string,
  index: number,
  width: number,
  height: number
): Partial<SceneNode> {
  return {
    name,
    width,
    height,
    primaryAxisSizing: 'FIXED',
    counterAxisSizing: 'FIXED',
    cornerRadius: 6,
    fills: [colorToFill({ r: 0.1 + index * 0.12, g: 0.35 + index * 0.12, b: 0.9, a: 1 })]
  }
}
