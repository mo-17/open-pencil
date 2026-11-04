import type { Transform } from '@figma/plugin-typings/plugin-api-standalone'

import type { MotionVisualState } from '@open-pencil/motion'

import {
  type RasterExportFormat,
  type RasterRenderBounds,
  type RasterRenderOptions
} from '#core/io/formats/raster'

/** Figma's `Transform`: a 2×3 affine matrix as two rows. */
export type FigmaTransform = Transform

/** Raster export request; `pageId` names the page holding the nodes (default: the current page). */
export interface ExportImageOptions extends Pick<
  RasterRenderOptions,
  'generatedEffectTimeMs' | 'generatedEffectMode'
> {
  bounds?: RasterRenderBounds
  motionVisualStates?: ReadonlyMap<string, MotionVisualState>
  scale?: number
  format?: RasterExportFormat
  quality?: number
  pageId?: string
  /** Crop to the layers' boxes rather than to everything they draw. */
  useAbsoluteBounds?: boolean
}
