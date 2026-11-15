import { MOTION_LIMITS, type MotionKeyframe } from './types'

export const V1_KEYFRAME_CHANNELS = ['opacity', 'x', 'y', 'scaleX', 'scaleY', 'rotate'] as const

export const V2_KEYFRAME_CHANNELS = [
  'originX',
  'originY',
  'width',
  'height',
  'cornerRadius',
  'fillColor',
  'strokeColor',
  'strokeWidth',
  'blur',
  'shadowX',
  'shadowY',
  'shadowBlur',
  'shadowSpread',
  'shadowColor',
  'pathProgress',
  'trimStart',
  'trimEnd',
  'trimOffset',
  'gap',
  'rowGap',
  'columnGap',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft'
] as const

export const V3_ADVANCED_KEYFRAME_CHANNELS = [
  'paints',
  'gradientStops',
  'effects',
  'cornerRadii',
  'textReveal',
  'fontAxes',
  'vectorMorph'
] as const

export const MOTION_KEYFRAME_CHANNELS = [
  ...V1_KEYFRAME_CHANNELS,
  ...V2_KEYFRAME_CHANNELS,
  ...V3_ADVANCED_KEYFRAME_CHANNELS
] as const satisfies readonly (keyof MotionKeyframe)[]

export const BASE_BOUNDED_KEYFRAME_FIELDS = {
  opacity: MOTION_LIMITS.opacity,
  x: MOTION_LIMITS.translate,
  y: MOTION_LIMITS.translate,
  scaleX: MOTION_LIMITS.scale,
  scaleY: MOTION_LIMITS.scale,
  rotate: MOTION_LIMITS.rotate
} as const

export const V2_BOUNDED_KEYFRAME_FIELDS = {
  originX: MOTION_LIMITS.normalized,
  originY: MOTION_LIMITS.normalized,
  width: MOTION_LIMITS.dimension,
  height: MOTION_LIMITS.dimension,
  cornerRadius: MOTION_LIMITS.cornerRadius,
  strokeWidth: MOTION_LIMITS.strokeWidth,
  blur: MOTION_LIMITS.blur,
  shadowX: MOTION_LIMITS.shadowOffset,
  shadowY: MOTION_LIMITS.shadowOffset,
  shadowBlur: MOTION_LIMITS.blur,
  shadowSpread: MOTION_LIMITS.shadowSpread,
  pathProgress: MOTION_LIMITS.normalized,
  trimStart: MOTION_LIMITS.normalized,
  trimEnd: MOTION_LIMITS.normalized,
  trimOffset: MOTION_LIMITS.trimOffset,
  gap: MOTION_LIMITS.layout,
  rowGap: MOTION_LIMITS.layout,
  columnGap: MOTION_LIMITS.layout,
  paddingTop: MOTION_LIMITS.layout,
  paddingRight: MOTION_LIMITS.layout,
  paddingBottom: MOTION_LIMITS.layout,
  paddingLeft: MOTION_LIMITS.layout
} as const
