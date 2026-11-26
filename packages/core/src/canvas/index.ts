export { canMakeBooleanSourceNode, canMakeBooleanSourcePath, nodeHasVisibleStroke } from './boolean'
export {
  CANVAS_PERFORMANCE_MODES,
  CANVAS_PERFORMANCE_PROFILES,
  DEFAULT_CANVAS_PERFORMANCE_MODE,
  canvasPerformanceProfile,
  normalizeCanvasPerformanceMode,
  type CanvasPerformanceMode,
  type CanvasPerformanceProfile,
  type SmoothGeneratedEffectCadence
} from './performance'
export { flattenNodesToVectorProps, type VectorFlattenProps } from './flatten'
export {
  canOutlineStroke,
  layersToOutline,
  outlineStrokeLayer,
  type OutlinedLayer,
  type OutlinePiece
} from './outline-stroke'
export {
  distanceToGuideSegment,
  getGuideScreenSegment,
  type GuideScreenSegment,
  type GuideViewport
} from './guides/geometry'
export { computeGuideRedline } from './guides/redlines'
export { hitTestGuides, type GuideHit } from './guides/hit-test'
export type { GuideOverlayState, GuidePreview, GuideSelection } from './guides/types'
export { canvasLabelForeground } from './labels/color'
export type { ImagePreview, ImagePreviewDecoder } from './images/previews'
export {
  SkiaRenderer,
  type PresenceCursor,
  type RenderOverlays,
  type RulerTheme,
  type SelectionTheme
} from './renderer/skia'
export { createOffscreenRenderer, withOffscreenRenderer } from './renderer/offscreen'
export {
  hitTestIssueMarkers,
  issueMarkerLabel,
  issueSeverityRank,
  layoutIssueMarkers,
  type IssueMarkerLayoutOptions,
  type IssueMarkerView
} from './issues/layout'
export type {
  DesignIssueHighlight,
  DesignIssueMarker,
  DesignIssueOverlay,
  DesignIssueSeverity,
  PlacedIssueMarker
} from './issues/types'
export { groupMarks, marksOverlap, type MarkGroup, type ScreenMark } from './marks/group'
export { hitTestStatusLabels, type PlacedStatusLabel } from './labels/status'
export { LabelCache, type CachedComponent, type CachedSection } from './labels/cache'
