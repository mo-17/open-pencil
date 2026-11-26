import type { Canvas } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'

export interface ModuleCanvasAdapter {
  pluginId: string
  moduleType: string
  render: (renderer: SkiaRenderer, canvas: Canvas, node: SceneNode, graph?: SceneGraph) => boolean
}
