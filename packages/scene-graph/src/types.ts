/* eslint-disable max-lines -- scene node contracts are kept together as the public graph type surface */
import type {
  ActionPayloadEntry,
  BackendAuthAction,
  BackendCommandAction,
  BackendCommandRecoveryAction,
  BackendRequestAction
} from './backend-client'
import type { ExportFormatId } from './export-format'
import type { CanvasGuide } from './guides'
import type { InstanceOverrideState } from './instances/overrides'
import type {
  GeneratedEffectSpecV1,
  MotionDriverSpecV1,
  MotionSceneSpec,
  MotionSpec,
  MotionTransitionKey,
  PrototypeSpecV1
} from './motion'
import type { Color, Matrix, Rect, Vector } from './primitives'
import type { ShapeWithTextType } from './shape-with-text/kinds'
import type { LayerAnimation, SlideSettings } from './slides/types'

export type NodeMutationOrigin =
  | 'derived-component-sync'
  | 'derived-layout'
  | 'derived-variable-paint'
  | 'source-hydration'

export interface SceneGraphEvents {
  'node:created': (node: SceneNode, origin?: NodeMutationOrigin) => void
  'node:updated': (id: string, changes: Partial<SceneNode>, origin?: NodeMutationOrigin) => void
  'node:previewUpdated': (
    id: string,
    changes: Partial<SceneNode>,
    origin?: NodeMutationOrigin
  ) => void
  'node:deleted': (id: string, parentId: string | null, origin?: NodeMutationOrigin) => void
  'node:reparented': (
    nodeId: string,
    oldParentId: string | null,
    newParentId: string,
    origin?: NodeMutationOrigin
  ) => void
  'node:reordered': (
    nodeId: string,
    parentId: string,
    index: number,
    previousParentId: string | null,
    origin?: NodeMutationOrigin
  ) => void
}

export type SceneGraphEventHandlers = Partial<{
  created: (node: SceneNode, origin?: NodeMutationOrigin) => void
  updated: (id: string, changes: Partial<SceneNode>, origin?: NodeMutationOrigin) => void
  previewUpdated: (id: string, changes: Partial<SceneNode>, origin?: NodeMutationOrigin) => void
  deleted: (id: string, parentId: string | null, origin?: NodeMutationOrigin) => void
  reparented: (
    nodeId: string,
    oldParentId: string | null,
    newParentId: string,
    origin?: NodeMutationOrigin
  ) => void
  reordered: (
    nodeId: string,
    parentId: string,
    index: number,
    previousParentId: string | null,
    origin?: NodeMutationOrigin
  ) => void
}>

/** The document's records besides its nodes, which edits report changing as they do nodes. */
export type DocumentRecordKind = 'variable' | 'collection'

/** Hears about nodes as an edit adds and changes them, synchronously and before each change. */
export interface NodeChangeObserver {
  /** A node is about to change and is still as it was. */
  before: (node: SceneNode) => void
  /** A node was just added. */
  created: (node: SceneNode) => void
  /** A node is about to take a preview's changes, which no history keeps. */
  previewed?: (node: SceneNode) => void
  /**
   * A variable or collection is about to change, be added, or be removed, and is still as it
   * was: absent, for one about to be added.
   */
  beforeRecord?: (kind: DocumentRecordKind, id: string) => void
  /**
   * The edit being observed waits on something outside it (`SceneGraph.waitOutsideEdit`): until
   * `resume`, nodes change for someone else's edit, not this one.
   */
  pause?: () => void
  resume?: () => void
}

/**
 * A color profile: the one a document's colors are stored in, or the one they are shown or
 * exported in. Figma files are sRGB or Display P3.
 */
export type ColorProfile = 'srgb' | 'display-p3'

export type LibrarySource =
  | {
      kind: 'file'
      ref: string
    }
  | {
      kind: 'url'
      ref: string
    }

export interface LibraryImportedComponent {
  key: string
  version: string
}

export interface LibraryRef {
  libraryId: string
  name: string
  source: LibrarySource
  /** Location of the manifest when it is distinct from the document artifact. */
  manifestSource?: LibrarySource
  importedComponents: LibraryImportedComponent[]
}

export type FigmaRawStructuralField =
  | 'name'
  | 'visible'
  | 'opacity'
  | 'size'
  | 'transform'
  | 'frameMaskDisabled'

export type FigmaRawStructuralFieldPresence = Record<FigmaRawStructuralField, boolean>
/** What a document is for, as Figma keeps design files, FigJam boards and Slides decks apart. */
export const DOCUMENT_KINDS = ['design', 'board', 'slides'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

export interface FigmaSourcePayload {
  /** Original Kiwi node type when OpenPencil projects an unsupported Figma node as a rectangle. */
  rawNodeType: string | null
  /** Presence map used to avoid inventing rectangle fields on projected opaque Figma nodes. */
  rawStructuralFieldPresence: FigmaRawStructuralFieldPresence | null
  rawSize: Vector | null
  rawTransform: Matrix | null
  rawNodeFields: Record<string, unknown>
  layout: FigmaLayoutMetadata | null
  symbolOverrides: unknown[]
  componentPropAssignments: unknown[]
  /**
   * An instance's saved assignments of slot content that no layer shows, as when its variant
   * has no frame for the slot. Figma keeps them, and the content, for a variant that does.
   */
  hiddenSlotAssignments: unknown[]
  derivedSymbolData: unknown[]
  derivedSymbolDataLayoutVersion: number | null
  uniformScaleFactor: number | null
}

export interface SourceMetadata {
  format: 'fig' | null
  id: string | null
  orderKey: string | null
  editedFields: string[]
  fig: FigmaSourcePayload
}

export interface SeoMetadata {
  title?: string
  description?: string
  image?: string
  canonicalUrl?: string
}

export type LowcodeHeadMetaKind = 'name' | 'property' | 'httpEquiv'
export type LowcodeHeadLinkCrossOrigin = 'anonymous' | 'use-credentials'

export interface LowcodeHeadMeta {
  kind: LowcodeHeadMetaKind
  key: string
  content: string
}

export interface LowcodeHeadLink {
  rel: string
  href: string
  as?: string
  type?: string
  media?: string
  crossorigin?: LowcodeHeadLinkCrossOrigin
}

export interface LowcodeHeadMetadata {
  meta?: LowcodeHeadMeta[]
  link?: LowcodeHeadLink[]
  styles?: string[]
}

export type LowcodePageViewportMode = 'responsive' | 'fit-width' | 'fixed'

/** Explicit generated-page sizing policy. Absence preserves legacy fixed-size output. */
export interface LowcodePageViewportV1 {
  version: 1
  mode: LowcodePageViewportMode
}

/** Optional document-root application policy. Absence or disabled preserves design exports. */
/** Optional shared layout and its empty flow content region. Source design stays editable. */
export interface LowcodeApplicationShellV1 {
  frameNodeId: string
  slotNodeId: string
}

export interface LowcodeApplicationV1 {
  version: 1
  enabled: boolean
  startPageId?: string
  shell?: LowcodeApplicationShellV1
}

export type LowcodeApplicationPageRole = 'application' | 'reference' | 'components'
export type LowcodeApplicationStateRetention = 'reset' | 'preserve'

/** Side-effect-free destination condition; only a strict true permits entry. */
export interface LowcodeApplicationEnterGuardV1 {
  conditionExpr: string
  fallback: string
}

/** Author-defined dirty state. Leaving confirmation never performs a business save. */
export interface LowcodeApplicationLeaveConfirmV1 {
  dirtyExpr: string
  message: string
}

/** Optional CANVAS page classification; application pages select one direct FRAME entry. */
export interface LowcodeApplicationPageV1 {
  version: 1
  role: LowcodeApplicationPageRole
  entryNodeId?: string
  /** Session-only route state. Absence preserves legacy routing behavior and exports. */
  stateRetention?: LowcodeApplicationStateRetention
  enterGuard?: LowcodeApplicationEnterGuardV1
  leaveConfirm?: LowcodeApplicationLeaveConfirmV1
}

export type AnalyticsProvider = 'ga4' | 'plausible' | 'posthog'
export type AnalyticsConsentRegionPreset = 'eea'

export interface AnalyticsConsentCopy {
  /** Short banner body copy. Rendered as plain text in the generated app. */
  bannerText?: string
  /** Optional override for the Analytics category description. */
  analyticsDescription?: string
  /** Optional privacy/cookie policy URL. Rendered as an href, not raw HTML. */
  privacyPolicyUrl?: string
  /** Optional link label for `privacyPolicyUrl`. */
  privacyPolicyLabel?: string
}

export interface AnalyticsConfig {
  enabled?: boolean
  provider: AnalyticsProvider
  /** GA4 measurement id, Plausible domain, or PostHog project API key. */
  id: string
  /** Optional provider host/script endpoint. Defaults are provider-specific. */
  endpoint?: string
  /** Auto-send page_view on app load and route changes. Defaults to true. */
  pageViews?: boolean
  /** Honor browser/user Do Not Track signals. Defaults to false for backward compatibility. */
  respectDoNotTrack?: boolean
  /**
   * Require generated-app code to call `__opGrantAnalyticsConsent()` before loading
   * provider scripts or sending events. Defaults to false.
   */
  consentRequired?: boolean
  /**
   * Starter preset for generated consent defaults. This is not legal advice; it
   * only pre-fills runtime behavior that authors can override explicitly.
   */
  consentRegionPreset?: AnalyticsConsentRegionPreset
  /** Initial checked state for the optional Analytics category. Defaults to true. */
  consentAnalyticsDefault?: boolean
  /** Plain-text copy overrides for the generated consent preference banner. */
  consentCopy?: AnalyticsConsentCopy
}

export type HandleMirroring = 'NONE' | 'ANGLE' | 'ANGLE_AND_LENGTH'
export type WindingRule = 'NONZERO' | 'EVENODD'

export interface VectorVertex {
  x: number
  y: number
  strokeCap?: string
  strokeJoin?: string
  cornerRadius?: number
  handleMirroring?: HandleMirroring
}

export interface VectorSegment {
  start: number
  end: number
  tangentStart: Vector
  tangentEnd: Vector
}

export interface VectorRegion {
  windingRule: WindingRule
  loops: number[][]
  /** The region's own paints. Without them it draws the layer's fills, as in Figma. */
  fills?: Fill[]
  /** The shared fill style the region's paints come from. */
  fillStyleId?: string
}

export interface VectorNetwork {
  vertices: VectorVertex[]
  segments: VectorSegment[]
  regions: VectorRegion[]
}

export interface GeometryPath {
  windingRule: WindingRule
  commandsBlob: Uint8Array
  /** Resolved paints for geometry using a format-specific style override. */
  fills?: Fill[]
  /** Shared fill style attached to this geometry region, when available. */
  fillStyleId?: string
}

export type NodeType =
  | 'CANVAS'
  | 'FRAME'
  | 'RECTANGLE'
  | 'ROUNDED_RECTANGLE'
  | 'ELLIPSE'
  | 'TEXT'
  | 'LINE'
  | 'STAR'
  | 'POLYGON'
  | 'VECTOR'
  | 'BOOLEAN_OPERATION'
  | 'GROUP'
  | 'SECTION'
  | 'COMPONENT'
  | 'COMPONENT_SET'
  | 'INSTANCE'
  | 'CONNECTOR'
  | 'SHAPE_WITH_TEXT'
  | 'INPUT'
  | 'BUTTON'
  | 'SELECT'
  | 'CHECKBOX'
  | 'FORM'
  | 'LIST'
  | 'RADIO'
  | 'TEXTAREA'
  | 'DATEPICKER'
  | 'SWITCH'
  | 'STICKY'
  | 'SLIDE'
  | 'SLIDE_ROW'
  | 'SLIDE_GRID'
  /**
   * A Markdown document on the canvas, drawn as generated sublayers, one per block, each keeping
   * the Markdown it was written as in its `specBlock` plugin data (`generated/spec.ts`).
   */
  | 'SPEC'
  /**
   * A Figma shader's definition on the internal page, which a shader paint names: its library key,
   * version and property definitions. OpenPencil keeps it for Figma and never draws it.
   */
  | 'CODE_COMPONENT'

export type FillType =
  | 'SOLID'
  | 'GRADIENT_LINEAR'
  | 'GRADIENT_RADIAL'
  | 'GRADIENT_ANGULAR'
  | 'GRADIENT_DIAMOND'
  | 'IMAGE'
  | 'VIDEO'
  | 'PATTERN'
  | 'NOISE'
  | 'CUSTOM'
export type BlendMode =
  | 'NORMAL'
  | 'DARKEN'
  | 'MULTIPLY'
  | 'LINEAR_BURN'
  | 'COLOR_BURN'
  | 'LIGHTEN'
  | 'SCREEN'
  | 'LINEAR_DODGE'
  | 'COLOR_DODGE'
  | 'OVERLAY'
  | 'SOFT_LIGHT'
  | 'HARD_LIGHT'
  | 'DIFFERENCE'
  | 'EXCLUSION'
  | 'HUE'
  | 'SATURATION'
  | 'COLOR'
  | 'LUMINOSITY'
  | 'PASS_THROUGH'
export type ImageScaleMode = 'FILL' | 'FIT' | 'CROP' | 'TILE'
export type NoiseType = 'MULTITONE' | 'MONOTONE' | 'DUOTONE'
export type PatternTileType = 'RECTANGULAR' | 'HORIZONTAL_HEXAGONAL' | 'VERTICAL_HEXAGONAL'
export type PatternAlignment = 'START' | 'CENTER' | 'END'

export interface GradientStop {
  color: Color
  position: number
}

export type GradientTransform = Matrix

export interface LibraryAssetRef {
  key: string
  version?: string
}

/** Figma's adjustments of an image paint, each from -1 to 1; 0 leaves the image as it is. */
export interface ImageFilters {
  exposure?: number
  contrast?: number
  saturation?: number
  temperature?: number
  tint?: number
  highlights?: number
  shadows?: number
}

export interface Fill {
  type: FillType
  color: Color
  opacity: number
  visible: boolean
  blendMode?: BlendMode
  gradientStops?: GradientStop[]
  gradientTransform?: GradientTransform
  /** The image an IMAGE paint draws, or the poster frame a VIDEO paint draws in its clip's place. */
  imageHash?: string
  /** A VIDEO paint's clip, which `imageHash`'s poster frame stands in for when drawn. */
  videoHash?: string
  imageScaleMode?: ImageScaleMode
  /** A crop's image-space window; Fill, Fit and Tile ignore it. */
  imageTransform?: GradientTransform
  /** Clockwise turn of a Fill, Fit or Tile image, in multiples of 90°; a crop holds its own. */
  imageRotation?: number
  /** An image's adjustments, in Figma's plugin API units. */
  filters?: ImageFilters
  sourceNodeId?: string
  scale?: number
  spacing?: number
  patternSpacing?: Vector
  patternTileType?: PatternTileType
  verticalAlignment?: PatternAlignment
  horizontalAlignment?: PatternAlignment
  noiseType?: NoiseType
  density?: number
  noiseSize?: Vector
  customEffectId?: string
  customEffectAssetRef?: LibraryAssetRef
  componentPropAssignments?: unknown[]
}

export type StrokeCap =
  | 'NONE'
  | 'ROUND'
  | 'SQUARE'
  | 'ARROW_LINES'
  | 'ARROW_EQUILATERAL'
  | 'TRIANGLE_FILLED'
  | 'DIAMOND_FILLED'
  | 'CIRCLE_FILLED'
export type StrokeJoin = 'MITER' | 'BEVEL' | 'ROUND'
export type SharedStyleType = 'FILL' | 'TEXT' | 'EFFECT' | 'GRID'
export type SharedStyleKind = 'fill' | 'stroke' | 'text' | 'effect' | 'grid'
export type MaskType = 'ALPHA' | 'VECTOR' | 'LUMINANCE'

export interface LayoutGrid {
  visible?: boolean
  color?: Color
  /** `STRIPES` is the archive's name for columns or rows, along `axis`. */
  pattern?: 'COLUMNS' | 'ROWS' | 'GRID' | 'STRIPES'
  axis?: 'X' | 'Y'
  type?: 'MIN' | 'CENTER' | 'MAX' | 'STRETCH'
  alignment?: 'MIN' | 'CENTER' | 'MAX' | 'STRETCH'
  numSections?: number
  /** Figma's plugin API reports an Auto count as `null` and accepts `Infinity` for it. */
  count?: number | null
  offset?: number
  sectionSize?: number
  gutterSize?: number
}

export interface SharedStyle {
  id: string
  nodeId: string
  name: string
  type: SharedStyleType
}

/** A stroke is a paint with the geometry that decides where it is drawn. */
export interface Stroke extends Omit<Fill, 'type'> {
  /** Legacy solid strokes omitted their paint discriminant. */
  type?: Fill['type']
  weight: number
  align: 'INSIDE' | 'CENTER' | 'OUTSIDE'
  cap?: StrokeCap
  join?: StrokeJoin
  dashPattern?: number[]
}

/**
 * A Glass effect's lens, in Figma's plugin terms: how far in from the edge it bends what is
 * behind the layer (`depth`, 1 to 100 px) and how strongly (`refraction`, 0 to 1), the light it
 * catches (`lightAngle` in degrees, 0 lighting the top edge, and `lightIntensity`, 0 to 1), and how
 * far the colours split (`dispersion`, 0 to 1). The effect's `radius` frosts the glass.
 */
export interface GlassEffectParams {
  refraction: number
  depth: number
  lightAngle: number
  lightIntensity: number
  dispersion: number
}

/**
 * A progressive blur's ramp, in Figma's plugin terms: the blur grows from `startRadius` at
 * `startOffset` to the effect's `radius` at `endOffset`, both points fractions of the layer's
 * size, and holds each end's radius beyond it.
 */
export interface ProgressiveBlur {
  startRadius: number
  startOffset: Vector
  endOffset: Vector
}

/**
 * A Noise effect's grain, in Figma's plugin terms: `MONOTONE` grains in the effect's colour,
 * `DUOTONE` in it and `secondaryColor`, `MULTITONE` in many colours at `opacity`. `noiseSize` is a
 * grain's size in px, which Figma keeps within 0 to 100, and `density` how much of the layer the
 * grains cover, 0 to 1. `seed` picks the pattern; Figma's plugin API neither shows nor sets it.
 */
export interface NoiseEffectParams {
  noiseType: NoiseType
  noiseSize: Vector
  density: number
  secondaryColor?: Color
  opacity?: number
  seed?: number
}

/**
 * A Texture effect's grain, which roughens the layer's edges: `noiseSize` is the grain's size in
 * px, within 0 to 100 as Figma keeps it, and `clipToShape` keeps the roughened layer inside its
 * own outline. The effect's `radius` is how far the grain moves the edges. `.fig` files name the
 * effect `GRAIN`.
 */
export interface TextureEffectParams {
  noiseSize: Vector
  clipToShape: boolean
  seed?: number
}

export interface Effect {
  type:
    | 'DROP_SHADOW'
    | 'INNER_SHADOW'
    | 'LAYER_BLUR'
    | 'BACKGROUND_BLUR'
    | 'FOREGROUND_BLUR'
    | 'GLASS'
    | 'NOISE'
    | 'TEXTURE'
  color: Color
  offset: Vector
  radius: number
  spread: number
  visible: boolean
  blendMode?: BlendMode
  showShadowBehindNode?: boolean
  /** Set on a `GLASS` effect, and only there. */
  glass?: GlassEffectParams
  /** Set on a layer or background blur that is progressive, and only there. */
  progressive?: ProgressiveBlur
  /** Set on a `NOISE` effect, and only there. */
  noise?: NoiseEffectParams
  /** Set on a `TEXTURE` effect, and only there. */
  texture?: TextureEffectParams
}

export type ConstraintType = 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'SCALE'
export type TextAutoResize = 'NONE' | 'HEIGHT' | 'WIDTH_AND_HEIGHT'

/** Where a connector end attaches to a layer: a side, the side Figma picks, or a fixed point. */
export type ConnectorMagnet =
  | 'NONE'
  | 'AUTO'
  | 'AUTO_HORIZONTAL'
  | 'TOP'
  | 'RIGHT'
  | 'BOTTOM'
  | 'LEFT'
  | 'CENTER'
  | 'EDGE'
  | 'ABSOLUTE'

/**
 * One end of a connector. Bound to a layer, it follows the layer by `magnet`, or by `position`
 * in the layer's own axes when the magnet is `NONE`. Free, `nodeId` is null and `position` is in
 * the connector's parent's axes.
 */
export interface ConnectorEndpoint {
  nodeId: string | null
  magnet: ConnectorMagnet
  position: Vector
}

export type ConnectorLineType = 'ELBOWED' | 'STRAIGHT' | 'CURVED'

/**
 * A segment of an elbow connector that was dragged into place: the line it runs along, through
 * `position`, in the connector's own axes. `position` lies midway along the segment as last drawn.
 */
export interface ConnectorControlPoint {
  position: Vector
  direction: 'HORIZONTAL' | 'VERTICAL'
}

/**
 * Where a connector's label was dragged along its line: `offset` of the way from the middle of
 * the line towards one end, by length, on the line or to one side of it. `ABOVE` is the side to
 * the left of the line's direction.
 */
export interface ConnectorLabelPosition {
  section: 'MIDDLE_TO_START' | 'MIDDLE_TO_END'
  offset: number
  offAxis: 'NONE' | 'ABOVE' | 'BELOW'
}
export type TextAlignVertical = 'TOP' | 'CENTER' | 'BOTTOM'
/**
 * How a text's letters are cased: as typed, re-cased, or drawn as small caps, which take the
 * font's own small capitals for lower-case letters and, forced, for capitals too.
 */
export type TextCase = 'ORIGINAL' | 'UPPER' | 'LOWER' | 'TITLE' | 'SMALL_CAPS' | 'SMALL_CAPS_FORCED'
export type TextDecoration = 'NONE' | 'UNDERLINE' | 'STRIKETHROUGH'
export type TextDecorationStyle = 'SOLID' | 'DOTTED' | 'WAVY'
export type LeadingTrim = 'NONE' | 'CAP_HEIGHT'
export type TextDirection = 'AUTO' | 'LTR' | 'RTL'
export type LayoutDirection = 'AUTO' | 'LTR' | 'RTL'
/** Whether a paragraph is an item of a numbered list, a bulleted list, or no list. */
export type TextListType = 'NONE' | 'ORDERED' | 'UNORDERED'

/** How one paragraph of a text node (a line ending at a newline) sits in a list. */
/** Spacing a text sets for all its paragraphs and a paragraph can set for itself. */
export type TextParagraphSpacingField = 'listSpacing' | 'paragraphSpacing' | 'paragraphIndent'

export interface TextParagraphStyle {
  listType: TextListType
  /** Nesting level: 1–5 for list items; kept but not drawn for plain paragraphs. */
  indentation: number
  /** This paragraph's own spacing, in place of the text's; absent ones follow the text. */
  listSpacing?: number
  paragraphSpacing?: number
  paragraphIndent?: number
}

export interface FontVariation {
  axis: string
  value: number
}

export interface FontFeature {
  tag: string
  enabled: boolean
}

/** Where a stretch of text links to, as Figma's `HyperlinkTarget`: a URL, or a node by its ID. */
export interface HyperlinkTarget {
  type: 'URL' | 'NODE'
  value: string
}

/** The text fields a range of characters can bind to a variable, as Figma lists them. */
export const TEXT_BINDABLE_FIELDS = [
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
  'paragraphSpacing',
  'paragraphIndent'
] as const

export type TextBindableField = (typeof TEXT_BINDABLE_FIELDS)[number]

/**
 * Variable IDs a range binds, by field: a `TextBindableField`, or the colour of one of the range's
 * own fills, as `fills/0/color`, the way a layer names its paints' bindings.
 */
export type TextBoundVariables = Record<string, string>

/**
 * A line height or letter spacing as Figma keeps it: pixels, or a percent of the font size that
 * follows the size when it changes.
 */
export interface TextLength {
  value: number
  unit: 'PIXELS' | 'PERCENT'
}

export interface CharacterStyleOverride {
  fontWeight?: number
  italic?: boolean
  /** The characters' face by its font's own name for it; `null` is the face their weight picks. */
  fontStyle?: string | null
  textDecoration?: TextDecoration
  textDecorationStyle?: TextDecorationStyle
  textDecorationThickness?: number | null
  textDecorationFills?: Fill[]
  textDecorationSkipInk?: boolean
  textUnderlineOffset?: number | null
  fontSize?: number
  fontFamily?: string
  letterSpacing?: TextLength
  /** `null` is automatic, from the font. */
  lineHeight?: TextLength | null
  fills?: Fill[]
  fontVariations?: FontVariation[]
  /** Whether the characters' optical size follows their font size, in place of the text's own. */
  opticalSizeFromFontSize?: boolean
  fontFeatures?: FontFeature[]
  textLanguage?: string | null
  textCase?: TextCase
  /** A link over the characters; `null`, like leaving it out, links nowhere. */
  hyperlink?: HyperlinkTarget | null
  /** The text style the characters use in place of the text's own; `null` uses none. */
  textStyleId?: string | null
  /** The fill style the characters use in place of the text's own; `null` uses none. */
  fillStyleId?: string | null
  /** The characters' text field bindings, in place of the text's own. */
  boundVariables?: TextBoundVariables
}

export interface StyleRun {
  start: number
  length: number
  style: CharacterStyleOverride
}

export interface ArcData {
  startingAngle: number
  endingAngle: number
  innerRadius: number
}

export type LayoutMode = 'NONE' | 'HORIZONTAL' | 'VERTICAL' | 'GRID' | 'FREE'
/** A node's sizing along one axis; fill is stored on the child, hug on its own layout. */
export type LayoutSizing = 'FIXED' | 'HUG' | 'FILL'
/** Whether an auto-layout frame keeps its size or hugs its children along one of its axes. */
export type AxisSizingMode = 'FIXED' | 'HUG'

/**
 * True when the layout mode runs an auto-layout (flex / grid) engine over
 * the node's children. `'NONE'` and `'FREE'` both opt out of auto-layout
 * (NONE = legacy/editor default; `'FREE'` = the explicit lowcode authoring
 * marker). Canvas and generated-code rendering preserve child x/y for both;
 * FREE remains distinct for authoring UI and persistence. Use this helper
 * wherever a callsite wants the "is auto-layout?" semantic — direct equality
 * with `'NONE'` would silently exclude `'FREE'`.
 *
 * Phase 2 §6 — introduced alongside the `'FREE'` variant; swept across
 * every existing `layoutMode === 'NONE'` / `!== 'NONE'` callsite in the
 * codebase as part of step 1 (经验 A: scalar equality survives a union
 * widening with no tsgo error).
 */
export function isAutoLayoutMode(mode: LayoutMode): mode is 'HORIZONTAL' | 'VERTICAL' | 'GRID' {
  return mode === 'HORIZONTAL' || mode === 'VERTICAL' || mode === 'GRID'
}

export type GridTrackSizing = 'FIXED' | 'FR' | 'AUTO'

export interface GridTrack {
  sizing: GridTrackSizing
  value: number
}

export interface GridPosition {
  column: number
  row: number
  columnSpan: number
  rowSpan: number
}
export type LayoutAlign = 'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN'
export type LayoutCounterAlign = 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'BASELINE'
export type LayoutAlignSelf = 'AUTO' | 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'BASELINE'
export type LayoutWrap = 'NO_WRAP' | 'WRAP'

export interface PluginDataEntry {
  pluginId: string
  key: string
  value: string
}

/** A fixed width or height in pixels an export is scaled to, instead of a multiplier. */
export interface ExportSize {
  type: 'WIDTH' | 'HEIGHT'
  value: number
}

/** The colour profile an export is written in; the document's own unless set. */
export type ExportColorProfile = 'DOCUMENT' | 'SRGB' | 'DISPLAY_P3_V4'

/**
 * One export a layer keeps. The options past `scale` and `format` are Figma's and read as Figma's
 * defaults when left out.
 */
export interface ExportSetting {
  scale: number
  format: ExportFormatId
  /** Appended to the file name. */
  suffix?: string
  /** A size that replaces `scale`. */
  size?: ExportSize
  /** Only the layer, without what overlaps it (default true). */
  contentsOnly?: boolean
  /** The layer's box rather than everything it draws, for text (default false). */
  useAbsoluteBounds?: boolean
  colorProfile?: ExportColorProfile
  /** SVG: text as outlines rather than `<text>` (default true). */
  svgOutlineText?: boolean
  /** SVG: every layer's name as its element's `id` (default false). */
  svgIdAttribute?: boolean
  /** SVG: strokes as strokes where possible rather than masked outlines (default true). */
  svgSimplifyStroke?: boolean
}

export interface PluginRelaunchDataEntry {
  pluginId: string
  command: string
  message: string
  isDeleted: boolean
}

/**
 * One derived glyph outline for display (path text / missing-font fidelity).
 * Figma import is one producer; OpenPencil editing and reflow can regenerate it.
 * commandsBlob is in font units; paint multiplies by fontSize (and scaleX/Y).
 */
export interface TextPathData {
  network: VectorNetwork
  normalizedSize: Vector
  /** Where on the start segment the text starts, from 0 at its start to 1 at its end. */
  tValue: number
  forward: boolean
  /** The segment the text starts on, which Figma marks in the network blob; 0 when unmarked. */
  startSegment?: number
}

export interface DerivedTextGlyph {
  /** UTF-16 source-text cluster start, when supplied by the shaping source. */
  firstCharacter?: number
  commandsBlob: Uint8Array
  x: number
  y: number
  fontSize: number
  /** Figma Glyph.rotation — radians, not degrees. Zero for axis-aligned text. */
  rotation?: number
  /**
   * Horizontal advance in pixels at `fontSize`, before `scaleX`, when the shaping source gave
   * one; where the glyph ends, so decorations stop at the text rather than the layer's edge.
   */
  advance?: number
  /**
   * Accumulated non-uniform resize scale (default 1). Paint order is
   * translate → scale(scaleX,Y) → rotate → scale(fontSize,-fontSize) so
   * anisotropic stretch matches scaleGeometryPaths(strokeGeometry).
   * Do not fold this into fontSize or rotated letters desync from outlines.
   */
  scaleX?: number
  scaleY?: number
  /**
   * The code points of the emoji this glyph stands for, sequence and all. Its outline is only a
   * placeholder square a 1 em wide; the emoji's image is drawn there instead, as Figma does.
   */
  emojiCodePoints?: number[]
  /** The image set Figma draws the emoji from, when the file names one other than Apple's. */
  emojiImageSet?: 'NOTO'
}

export interface SymbolLink {
  uri: string
  displayName?: string
  displayText?: string
}

export interface VariantPropSpec {
  propDefId: string
  value: string
}

export type FigmaLayoutMetadata = Partial<
  Record<
    | 'stackMode'
    | 'stackCounterAlign'
    | 'stackJustify'
    | 'stackCounterAlignItems'
    | 'stackPrimaryAlignItems'
    | 'stackPrimarySizing'
    | 'stackCounterSizing'
    | 'stackWrap'
    | 'stackPositioning'
    | 'stackChildAlignSelf',
    string
  > &
    Record<
      | 'stackSpacing'
      | 'stackPadding'
      | 'stackPaddingRight'
      | 'stackPaddingBottom'
      | 'stackVerticalPadding'
      | 'stackHorizontalPadding'
      | 'stackChildPrimaryGrow'
      | 'stackCounterSpacing',
      number
    > &
    Record<'bordersTakeSpace' | 'stackReverseZIndex', boolean>
>

export interface LibraryAssetIdentity {
  libraryId: string
  assetKey: string
  revisionId: string
}

export interface LibraryAssetSource {
  identity: LibraryAssetIdentity
  sourceNodeId: string | null
  readOnly: boolean
}

export interface EnabledLibraryBinding {
  libraryId: string
  revisionId: string
  enabled: boolean
}

/** The library a document publishes as. */
export interface SourceLibraryPublication {
  libraryId: string
  revisionId: string
  name: string
  catalogSource?: string
}

/** A reply in a canvas comment thread. */
export interface CommentReply {
  id: string
  author: string
  /** The author's collaboration color when they wrote it, for their avatar. */
  authorColor?: Color
  /** The agent that wrote it, for `author` or as itself. */
  agent?: string
  /** Markdown: bold, italic, strikethrough, links and lists. */
  text: string
  createdAt: string
  deleted?: boolean
}

/** A canvas comment thread, kept in the document's root plugin data. */
export interface CommentThread {
  id: string
  pageId: string
  /** Page name when the pin was placed, for readers of the raw data. */
  pageName?: string
  /** Top-level layer under the pin; the pin follows it when it moves. */
  nodeId?: string | null
  nodeName?: string | null
  /** Offset from the layer's top-left corner, in canvas units. */
  offsetX?: number
  offsetY?: number
  /** Canvas position when the pin was last saved; used when the layer is gone. */
  x: number
  y: number
  author: string
  /** The author's collaboration color when they wrote it, for their avatar. */
  authorColor?: Color
  /** The agent that wrote it, for `author` or as itself. */
  agent?: string
  /** Markdown: bold, italic, strikethrough, links and lists. */
  text: string
  createdAt: string
  /** Bumped on every change. */
  updatedAt: string
  resolved: boolean
  resolvedAt?: string | null
  /** Deleted threads stay as tombstones so a stale copy cannot bring them back. */
  deleted?: boolean
  replies: CommentReply[]
}

export interface SceneNode {
  id: string
  type: NodeType
  name: string
  parentId: string | null
  childIds: string[]

  x: number
  y: number
  width: number
  height: number
  rotation: number
  source: SourceMetadata
  /** Materialized layout hint imported or generated outside the live layout pass. */
  derivedLayout: Partial<Rect> | null

  fills: Fill[]
  strokes: Stroke[]
  effects: Effect[]
  layoutGrids: LayoutGrid[]
  guides: CanvasGuide[]
  fillStyleId: string | null
  strokeStyleId: string | null
  textStyleId: string | null
  effectStyleId: string | null
  gridStyleId: string | null
  sharedStyleType: SharedStyleType | null
  opacity: number
  /** Declarative, bounded node-local MotionSpec. Absent nodes retain static behavior. */
  motion?: MotionSpec
  /** Optional page/frame choreography referencing descendant node-local Motion tracks. */
  motionScene?: MotionSceneSpec
  /** Optional page/frame continuous inputs referencing node-local Motion tracks. */
  motionDrivers?: MotionDriverSpecV1
  /** Optional source-node prototype connections, independent from lowcode events. */
  prototype?: PrototypeSpecV1
  /** Explicit stable identity used only by OpenPencil Smart Match. */
  transitionKey?: MotionTransitionKey
  /** Strict allowlisted generated visual layer. Never contains shader/program source. */
  generatedEffect?: GeneratedEffectSpecV1

  cornerRadius: number
  topLeftRadius: number
  topRightRadius: number
  bottomRightRadius: number
  bottomLeftRadius: number
  independentCorners: boolean
  cornerSmoothing: number

  visible: boolean
  locked: boolean
  clipsContent: boolean

  blendMode: BlendMode

  text: string
  fontSize: number
  fontFamily: string
  fontWeight: number
  italic: boolean
  /**
   * The face by the name its font gives it ("Semi Bold", "Book", "Condensed Bold"), which Figma
   * finds a font's face by; `null` is the face the weight and slant pick in the family.
   */
  fontStyle: string | null
  textAlignHorizontal: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED'
  textDirection: TextDirection
  textLanguage: string | null
  textAlignVertical: TextAlignVertical
  textAutoResize: TextAutoResize
  textCase: TextCase
  textDecoration: TextDecoration
  textDecorationStyle: TextDecorationStyle
  textDecorationThickness: number | null
  textDecorationFills: Fill[]
  textDecorationSkipInk: boolean
  textUnderlineOffset: number | null
  leadingTrim: LeadingTrim
  /** `null` is automatic, from the font. */
  lineHeight: TextLength | null
  letterSpacing: TextLength
  maxLines: number | null
  /**
   * One entry per paragraph of `text`, in order. Missing entries are plain paragraphs, so text
   * without lists keeps this empty.
   */
  textParagraphs: TextParagraphStyle[]
  /** Space after a list item followed by another; a paragraph's own value comes first. */
  listSpacing: number
  /** Space after a paragraph other than between two list items. */
  paragraphSpacing: number
  /** Indent of the first line of each plain paragraph. */
  paragraphIndent: number
  /** Whether list markers hang outside the text box instead of indenting the items. */
  hangingList: boolean

  styleRuns: StyleRun[]
  fontVariations: FontVariation[]
  /**
   * Whether a variable font's optical size follows the font size, as Figma's "Set optical size
   * automatically" does by default; when it does not, the `opsz` in `fontVariations` applies.
   */
  opticalSizeFromFontSize: boolean
  fontFeatures: FontFeature[]

  horizontalConstraint: ConstraintType
  verticalConstraint: ConstraintType

  layoutMode: LayoutMode
  layoutDirection: LayoutDirection
  layoutWrap: LayoutWrap
  primaryAxisAlign: LayoutAlign
  counterAxisAlign: LayoutCounterAlign
  primaryAxisSizing: LayoutSizing
  counterAxisSizing: LayoutSizing
  itemSpacing: number
  /** Space between wrapped lines; null follows `itemSpacing`. Read it with `counterAxisSpacingOf`. */
  counterAxisSpacing: number | null
  paddingTop: number
  paddingRight: number
  paddingBottom: number
  paddingLeft: number

  layoutPositioning: 'AUTO' | 'ABSOLUTE'
  layoutGrow: number
  layoutAlignSelf: LayoutAlignSelf

  vectorNetwork: VectorNetwork | null
  handleMirroring: HandleMirroring
  booleanOperation: 'UNION' | 'SUBTRACT' | 'INTERSECT' | 'EXCLUDE' | undefined
  fillGeometry: GeometryPath[]
  strokeGeometry: GeometryPath[]

  arcData: ArcData | null

  strokeCap: StrokeCap
  strokeJoin: StrokeJoin
  dashPattern: number[]

  borderTopWeight: number
  borderRightWeight: number
  borderBottomWeight: number
  borderLeftWeight: number
  independentStrokeWeights: boolean

  /**
   * The weight and alignment a node keeps for its strokes, as Figma keeps them on the node: they
   * last while it has no strokes, and a stroke added to it takes them. Each stroke still carries
   * its own `weight` and `align`, which win while the node has strokes.
   */
  strokeWeight: number
  strokeAlign: Stroke['align']

  strokeMiterLimit: number

  minWidth: number | null
  maxWidth: number | null
  minHeight: number | null
  maxHeight: number | null
  /**
   * The size whose proportions the layer keeps, as Figma stores it: the width and height it had
   * when the ratio was locked, not a reduced ratio. Null leaves the proportions free.
   */
  targetAspectRatio: Vector | null

  /** A connector's ends and the line between them; null on other layers. */
  connectorStart: ConnectorEndpoint | null
  connectorEnd: ConnectorEndpoint | null
  connectorLineType: ConnectorLineType
  connectorStartCap: StrokeCap
  connectorEndCap: StrokeCap
  /**
   * An elbow connector's segments between its first and last, in order, once one was dragged;
   * empty while it routes itself. Kept, unused, while the line is straight or curved.
   */
  connectorControlPoints: ConnectorControlPoint[]
  /**
   * A curved connector's two cubic control points, in the connector's own axes, once its curve
   * was dragged; null while it curves by itself. Kept, unused, while the line is not curved.
   */
  connectorCurveHandles: [Vector, Vector] | null
  /** Where a connector's label was dragged to; null while it sits midway along the line. */
  connectorLabelPosition: ConnectorLabelPosition | null

  isMask: boolean
  maskType: MaskType
  maskIsOutline: boolean

  gridTemplateColumns: GridTrack[]
  gridTemplateRows: GridTrack[]
  gridColumnGap: number
  gridRowGap: number
  gridPosition: GridPosition | null

  counterAxisAlignContent: 'AUTO' | 'SPACE_BETWEEN'
  itemReverseZIndex: boolean
  strokesIncludedInLayout: boolean

  expanded: boolean
  textTruncation: 'DISABLED' | 'ENDING'
  autoRename: boolean

  pointCount: number
  starInnerRadius: number
  /** The FigJam kind a SHAPE_WITH_TEXT draws; its label is the node's own text. */
  shapeWithTextType: ShapeWithTextType
  /** What a slide keeps besides its layers; null on other layers. */
  slide: SlideSettings | null
  /** How the layer comes onto or leaves the slide it is on while presenting; null for none. */
  animation: LayerAnimation | null
  /** The height a shape with text was given; it grows past it to fit its label. 0 is unset. */
  shapeUserHeight: number
  /**
   * Whether a shape with text keeps its height and cuts its label off with "…" instead of growing,
   * as FigJam does once the shape's height was set.
   */
  shapeTruncates: boolean

  componentId: string | null
  /** Legacy OpenPencil Motion/lowcode override carrier retained for pluginData round-trips. */
  overrides: Record<string, unknown>
  /** Phase 3 §8 v11: load-time-only carrier for instance overrides restored from
   *  `lowcode/overrides` pluginData. Keyed by the STABLE master-child id
   *  (`<masterChildId>:<prop>` → snapshot value) because instance child ids are
   *  reassigned when `populateInstances` re-clones the subtree on load.
   *  `reapplyInstanceOverrides` (run after populate) remaps these onto the freshly
   *  cloned children — setting each child's value and rebuilding `overrides` keyed
   *  by the new child id — then clears this field. Never serialized. */
  pendingInstanceOverrides?: Record<string, unknown>
  /** Structured Figma/component-property overrides used by instance synchronization. */
  instanceOverrides: InstanceOverrideState
  componentPropertyDefinitions: ComponentPropertyDefinition[]
  componentPropertyReferences: ComponentPropertyReference[]
  componentPropertyAssignments: Record<string, string>
  componentPropertyValues: Record<string, string>
  componentKey: string | null
  /** Phase 4 §14: cross-file library identity for cached local COMPONENT
   *  masters. `componentKey` remains the generic Figma-compatible global key;
   *  this field makes lowcode team-library metadata explicit for publish/import
   *  tooling and `.fig` pluginData round-trip. */
  libraryComponentKey?: string
  libraryId?: string
  libraryVersion?: string
  libraryReadonly?: boolean
  sourceLibraryKey: string | null
  publishId: string | null
  overrideKey: string | null
  sharedSymbolVersion: string | null
  publishedVersion: string | null
  librarySource: LibraryAssetSource | null
  /**
   * The layer of a library's source document that a library definition's layer copies, which pairs
   * it with the same layer in the library's next revision whatever that layer is called by then.
   */
  libraryLayerId: string | null
  isPublishable: boolean
  isSymbolPublishable: boolean
  /**
   * On an instance inside a component: its properties show on instances of that component,
   * as Figma's `isExposedInstance`.
   */
  isExposedInstance: boolean
  symbolDescription: string
  symbolLinks: SymbolLink[]
  variantPropSpecs: VariantPropSpec[]

  boundVariables: Record<string, string>
  /** Multipliers from bound numeric values to this occurrence's scene units. */
  variableBindingScales: Partial<Record<string, number>>
  /** Numeric units for new declarations owned by this node's occurrence scope. */
  variableAssignmentScales: Partial<Record<string, number>>
  /** Explicit coordinate scale relative to the containing component definition. */
  componentScale: number
  variableModes: VariableModeMap
  exportSettings: ExportSetting[]
  /**
   * The id of the status a team gave the layer, a state of the document's workflow such as Ready
   * for dev. It stays while the layer sits where it cannot show one; `effectiveStatus` tells
   * whether it shows.
   */
  status: string | null

  pluginData: PluginDataEntry[]
  pluginRelaunchData: PluginRelaunchDataEntry[]

  internalOnly: boolean
  /** Marks the hidden CANVAS used to retain imported library component masters. */
  lowcodeLibraryCache?: boolean

  flipX: boolean
  flipY: boolean

  textPicture: Uint8Array | null
  derivedTextGlyphs: DerivedTextGlyph[] | null
  /**
   * How tall a text's lines are, from the top of the first to the bottom of the last: measured at
   * its width when its text or width changes, or read from the lines a file saved, and never saved
   * itself. A fixed-size box does not clip them, as in Figma, so its visual bounds reach past the
   * box on the side away from its vertical alignment (`textLinesReach`). Null when not known.
   */
  derivedTextHeight: number | null
  /** Format-neutral layout path for text-on-path nodes. */
  textPathData: TextPathData | null
  /** Node-local box that maps textPathData into the node coordinate space. */
  textPathBox: Rect | null

  // ── Lowcode (Phase 0) ──
  // All fields optional so existing .pen / .fig files round-trip unchanged.
  state?: StateDef[]
  bindings?: Record<string, BindingExpr>
  events?: Partial<Record<EventName, ActionDef[]>>
  interactiveProps?: Record<string, unknown>
  // ── Lowcode (Phase 2 §9) ──
  // Optional render-condition expression (sub-language matches §7.3 valueExpr).
  // Compiler wraps the emitted node in `{(<expr>) && (...)}`. Empty string or
  // undefined → unconditional render (decision §9.2 #8). Persisted via §12
  // pluginData under `lowcode/renderCondition`.
  renderCondition?: string
  // ── Lowcode (Phase 2 §2) ──
  // Document-level "Document State" variable declarations. Bubble-style
  // runtime K-V, distinct from Figma-style Variable / VariableCollection
  // (which are design tokens with multi-mode). Only the root node
  // (`graph.rootId`) populates this; on other nodes the field stays
  // undefined. Persisted via §12 pluginData under `lowcode/documentState`.
  lowcodeDocumentState?: DocumentStateDef[]
  // ── Lowcode (Phase 3 §2) ──
  // Supabase connection config. Like `lowcodeDocumentState`, only the root
  // node carries this in practice. Presence unlocks the Supabase runtime
  // emit + `$currentUser` auto-registration. Persisted via §12 pluginData
  // under `lowcode/supabaseConfig`.
  lowcodeSupabaseConfig?: SupabaseConfig
  // ── Lowcode (Phase 5 §3) ──
  // Static HTML metadata authored for generated lowcode output. The root node
  // carries document defaults; page CANVAS nodes may carry a single-page
  // override. Persisted via §12 pluginData under `lowcode/seoMetadata`.
  lowcodeSeoMetadata?: SeoMetadata
  // ── Lowcode (Phase 5 §10) ──
  // Document-level analytics config for generated lowcode output. Root-only,
  // public identifiers only (GA measurement id / Plausible domain / PostHog
  // project API key), never a secret. Persisted via §12 pluginData under
  // `lowcode/analyticsConfig`.
  lowcodeAnalyticsConfig?: AnalyticsConfig
  // ── Lowcode (Phase 5 §11) ──
  // Controlled custom-code escape hatch for generated lowcode output. Root-only.
  // `lowcodeHeadMetadata` is deliberately structured instead of raw HTML, so the
  // compiler can emit only whitelisted <meta>, <link>, and <style> tags. Custom
  // CSS is appended to `src/index.css`; arbitrary JS/raw scripts stay out of scope.
  lowcodeHeadMetadata?: LowcodeHeadMetadata
  lowcodeCustomCss?: string
  // ── Lowcode (Phase 3 §7) ──
  // Per-breakpoint layout overrides. Bubble-style responsive design via
  // Tailwind viewport prefixes (`md:` / `lg:` …). Only the layout-affecting
  // props that differ at a breakpoint are stored; the compiler re-derives
  // Tailwind classes from the overridden node and emits just the prefixed
  // diff against the base. Absent ≡ single (base) layout. Persisted via §12
  // pluginData under `lowcode/responsiveOverrides`.
  responsiveOverrides?: ResponsiveOverrides
  // ── Lowcode (Phase 4 §20) — interaction-state styling ──
  // Per-state appearance overrides for the four core CSS interaction states
  // (hover/focus/active/disabled). Like `responsiveOverrides`, but the
  // re-derived CSS diff is prefixed with the state (`hover:bg-…`) instead of a
  // breakpoint, and only appearance props (fills/strokes/cornerRadius/opacity/
  // effects) may change — interaction feedback is visual, not a reflow. Absent
  // ≡ no state styling. Persisted via §12 pluginData under `lowcode/stateOverrides`.
  stateOverrides?: StateOverrides
  // ── Lowcode (Phase 3 §9 v7) ──
  // Document-level translation catalog. Like `lowcodeDocumentState`, only the
  // root node carries this in practice. Keyed by locale code → source message
  // string → translated string. The compiler pre-fills each target
  // `locales/<code>.json` from this (missing entries fall back to the source
  // string). Authored via the `set_translations` tool (GUI panel deferred).
  // Persisted via §12 pluginData under `lowcode/translations`.
  lowcodeTranslations?: LowcodeTranslations
  // ── Lowcode (Phase 3 §10 v4) ──
  // Document-level named, reusable workflows. Like `lowcodeDocumentState`, only
  // the root node carries this in practice. Each `WorkflowDef` is a labelled
  // ActionDef chain that any node's event handler (or another workflow) invokes
  // by id via a `CallWorkflowAction`; the compiler expands the chain inline at
  // each call site. Persisted via §12 pluginData under `lowcode/workflows`.
  lowcodeWorkflows?: WorkflowDef[]
  // ── Lowcode — server workflows ──
  // Document-level server-only workflows. These deliberately do not reuse
  // client ActionDef: their HTTP trigger, Supabase-user authentication, env
  // references, and server-side action vocabulary have a stricter trust
  // boundary. Persisted via pluginData under `lowcode/serverWorkflows`.
  lowcodeServerWorkflows?: ServerWorkflowDef[]
  // ── Lowcode (Phase 4 §16.1) — dynamic routing ──
  // Page-level (CANVAS node) route pattern, e.g. `/product/:id`. Like per-page
  // `state`, only a page node carries this in practice. When set, the multi-page
  // router emits `<Route path="<pattern>">` instead of the slug-derived path, and
  // any page expression may read `$params.<name>` (compiled to `useParams()`).
  // Absent ≡ slug-derived route (`/` first page, `/<slug>` others). Persisted
  // via §12 pluginData under `lowcode/routePattern`.
  lowcodeRoutePattern?: string
  /** Page CANVAS only. Persisted under `lowcode/pageViewport`; absent keeps legacy output. */
  lowcodePageViewport?: LowcodePageViewportV1
  /** Document-root only; never inferred from existing design nodes. */
  lowcodeApplication?: LowcodeApplicationV1
  /** Direct CANVAS page only; absence keeps the page in legacy design mode. */
  lowcodeApplicationPage?: LowcodeApplicationPageV1
  // ── Lowcode (Phase 4 §16.3) — auth guard ──
  // Page-level (CANVAS node) flag: when true the multi-page compile emits a
  // redirect-if-unauthenticated guard (`if (!$currentUser.signedIn) return
  // <Navigate to=… replace />`) at the top of the page module. Requires Supabase
  // (the `$currentUser` doc-state) — otherwise the compiler warns + skips.
  // Absent ≡ public page. Persisted via §12 pluginData under `lowcode/requiresAuth`.
  lowcodeRequiresAuth?: boolean
  // Document-level (root node) login route the auth guard redirects to, e.g.
  // `/login`. Shared by every `lowcodeRequiresAuth` page (mirrors the root-only
  // `lowcodeSupabaseConfig`). Absent ≡ the `/login` default. Persisted via §12
  // pluginData under `lowcode/authRedirect`.
  lowcodeAuthRedirect?: string
  // ── Lowcode (Phase 4 §14) — team-library manifest refs ──
  // Root-level list of local/remote library sources imported into this document,
  // plus the component keys/versions cached locally. Cached masters remain normal
  // COMPONENT/COMPONENT_SET nodes so the compiler needs no special handling.
  // Persisted via §12 pluginData under `lowcode/libraries`.
  lowcodeLibraries?: LibraryRef[]
}

// ── Lowcode (Phase 3 §9 v7) ──
// Document-level translation catalog: locale code → (source message string →
// translated string). Keyed by the *source* string (what the builder sees on
// the canvas / the ICU canonical message), NOT the compiler's content-hash
// messageId — so the data model is decoupled from the hashing implementation
// and editor-authorable. Only the root node populates this in practice.
export type LowcodeTranslations = Record<string, Record<string, string>>

// ── Lowcode (Phase 3 §7) — responsive breakpoints ──────────────────
// compact uses Tailwind max-xl (<1280px) while preserving authored desktop
// geometry. sm → xl retain cumulative min-width semantics. Unprefixed classes
// always describe the original canvas, regardless of the responsive mode.
export const RESPONSIVE_BREAKPOINTS = ['compact', 'sm', 'md', 'lg', 'xl'] as const
export type ResponsiveBreakpoint = (typeof RESPONSIVE_BREAKPOINTS)[number]

// The subset of SceneNode layout props that may be overridden per breakpoint.
// `Pick` keeps this in lockstep with SceneNode's own field types — every key
// here is also read by `collectTailwindClasses`, so the compiler can re-derive
// the breakpoint's classes by shallow-merging the override onto the node.
export type ResponsiveOverride = Partial<
  Pick<
    SceneNode,
    | 'layoutMode'
    | 'layoutWrap'
    | 'primaryAxisAlign'
    | 'counterAxisAlign'
    | 'primaryAxisSizing'
    | 'counterAxisSizing'
    | 'itemSpacing'
    | 'counterAxisSpacing'
    | 'paddingTop'
    | 'paddingRight'
    | 'paddingBottom'
    | 'paddingLeft'
    | 'width'
    | 'height'
    | 'x'
    | 'y'
    | 'layoutPositioning'
    | 'gridTemplateColumns'
    | 'gridTemplateRows'
    | 'gridColumnGap'
    | 'gridRowGap'
    | 'fontSize'
    | 'lineHeight'
    | 'minWidth'
    | 'maxWidth'
    | 'minHeight'
    | 'maxHeight'
    | 'clipsContent'
    | 'cornerRadius'
    | 'strokes'
    | 'layoutGrow'
    | 'visible'
  >
>

/** compact preserves a desktop base and applies below Tailwind xl (1280 CSS pixels). */
export type ResponsiveOverrides = Partial<Record<ResponsiveBreakpoint, ResponsiveOverride>>

// ── Lowcode (Phase 4 §20) — interaction-state styling ──────────────
// The four core CSS interaction pseudo-states, used as Tailwind class prefixes
// (`hover:` / `focus:` / `active:` / `disabled:`). Ordered as authored; the
// base (un-prefixed) style is the resting state. `disabled:` only matches form
// controls (input/button/select/textarea); on other nodes the utility is inert.
export type InteractionState = 'hover' | 'focus' | 'active' | 'disabled'

// The subset of SceneNode appearance props that may be overridden per state.
// Appearance-only (no layout) — an interaction state gives visual feedback
// (background / border / shadow / opacity / radius), not a reflow. Every key
// here is also read by `collectTailwindClasses`, so the compiler re-derives the
// state's classes by shallow-merging the override onto the node — the same
// style-level diff as `ResponsiveOverride`.
export type StateOverride = Partial<
  Pick<SceneNode, 'fills' | 'strokes' | 'cornerRadius' | 'opacity' | 'effects'>
>

export type StateOverrides = Partial<Record<InteractionState, StateOverride>>

export type ComponentPropertyType = 'VARIANT' | 'TEXT' | 'BOOLEAN' | 'INSTANCE_SWAP' | 'SLOT'

/** `SLOT_CONTENT` marks a frame whose children are the slot's content. */
export type ComponentPropertyReferenceField = 'VISIBLE' | 'TEXT' | 'INSTANCE_SWAP' | 'SLOT_CONTENT'

export interface ComponentPropertyReference {
  propertyId: string
  field: ComponentPropertyReferenceField
}

/** Guidance for a slot property; Figma reports a breach but still accepts the content. */
export interface SlotSettings {
  minChildren?: number
  maxChildren?: number
  allowPreferredValuesOnly: boolean
  displayEmptyByDefault: boolean
  /** Content added to the slot fills its counter axis. */
  stretchChildOnInsert: boolean
}

/**
 * For a `SLOT` property, an instance assignment (whatever its value) means the instance owns
 * that slot's content: the slot frame's children in the instance, which component sync keeps.
 */
export interface ComponentPropertyDefinition {
  id: string
  name: string
  type: ComponentPropertyType
  defaultValue: string
  variantOptions?: string[]
  preferredValues?: string[]
  description?: string
  slotSettings?: SlotSettings
}

/** A TIMING variable holds a duration in seconds; an EASING one, an `Easing`. */
export const VARIABLE_TYPES = ['COLOR', 'FLOAT', 'STRING', 'BOOLEAN', 'EASING', 'TIMING'] as const
export type VariableType = (typeof VARIABLE_TYPES)[number]

/**
 * The curves and springs an easing can be, by the names `.fig` files give them. `CUSTOM_CUBIC`
 * and `CUSTOM_SPRING` hold the curve or spring they were given; the rest are presets, and
 * `HOLD` jumps to the end without easing.
 */
export const EASING_CURVES = [
  'IN_CUBIC',
  'OUT_CUBIC',
  'INOUT_CUBIC',
  'LINEAR',
  'IN_BACK_CUBIC',
  'OUT_BACK_CUBIC',
  'INOUT_BACK_CUBIC',
  'CUSTOM_CUBIC',
  'SPRING',
  'GENTLE_SPRING',
  'CUSTOM_SPRING',
  'SPRING_PRESET_ONE',
  'SPRING_PRESET_TWO',
  'SPRING_PRESET_THREE',
  'HOLD',
  'EASE_IN'
] as const
export type EasingCurve = (typeof EASING_CURVES)[number]

/** A CSS `cubic-bezier()`: the two control points between (0, 0) and (1, 1). */
export interface CubicBezier {
  x1: number
  y1: number
  x2: number
  y2: number
}

/**
 * A spring as its physics. `type` says how it is edited: by its bounce (`NORMALIZED`, the
 * default) or by these three numbers (`PHYSICAL`), whose meaning `platform` sets.
 */
export interface Spring {
  stiffness: number
  damping: number
  mass: number
  type?: 'NORMALIZED' | 'PHYSICAL'
  platform?: 'IOS_WEB' | 'ANDROID'
}

/** An EASING variable's value: a curve or spring, and the numbers it holds as a file saves them. */
export interface Easing {
  easing: EasingCurve
  bezier?: CubicBezier
  spring?: Spring
}

export interface VariableAlias {
  aliasId: string
}

/** Figma's two-argument color expression; opacity is a percentage, not an alpha multiplier. */
export interface VariableColorExpression {
  expression: 'COMPOSE_COLOR'
  color: Color | VariableAlias
  opacity: number | VariableAlias
}

export type VariableLiteral = Color | number | string | boolean | Easing
/** The types a formula computes with and gives; easings and timings are not among them. */
export type VariableFormulaType = 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN'
export type VariableFormulaLiteral = Color | number | string | boolean
/** The arithmetic, comparison, logic and conversions a formula combines values with. */
export const VARIABLE_FORMULA_OPERATORS = [
  'add',
  'subtract',
  'multiply',
  'divide',
  'negate',
  'equal',
  'notEqual',
  'less',
  'lessOrEqual',
  'greater',
  'greaterOrEqual',
  'and',
  'or',
  'not',
  'text',
  'truthy',
  'if'
] as const
export type VariableFormulaOperator = (typeof VARIABLE_FORMULA_OPERATORS)[number]
export interface VariableFormulaOperation {
  operator: VariableFormulaOperator
  operands: VariableFormulaNode[]
}
export type VariableFormulaNode = VariableFormulaLiteral | VariableAlias | VariableFormulaOperation
export interface VariableFormula {
  expression: 'FORMULA'
  type: VariableFormulaType
  value: VariableFormulaNode
}
/**
 * An imported expression OpenPencil cannot evaluate, kept as the file wrote it so saving writes it
 * back. `references` holds one entry per alias in `value`, in the order the format walks them, and
 * `null` where the alias names a variable this document does not have. `modes` holds the mode id of
 * each mode key in `value`, in the same walk order.
 */
export interface VariableUnsupportedExpression {
  expression: 'UNSUPPORTED'
  /** The function name the file gives, such as `VAR_MODE_LOOKUP`. */
  function: string
  value: Record<string, unknown>
  references: (string | null)[]
  modes: string[]
}
export type VariableValue =
  | VariableLiteral
  | VariableAlias
  | VariableColorExpression
  | VariableFormula
  | VariableUnsupportedExpression
export type VariableModeMap = Record<string, string>

/** Property pickers a variable is offered in, as Figma names them. */
export const VARIABLE_SCOPES = [
  'ALL_SCOPES',
  'TEXT_CONTENT',
  'CORNER_RADIUS',
  'WIDTH_HEIGHT',
  'GAP',
  'ALL_FILLS',
  'FRAME_FILL',
  'SHAPE_FILL',
  'TEXT_FILL',
  'STROKE',
  'STROKE_FLOAT',
  'EFFECT_FLOAT',
  'EFFECT_COLOR',
  'OPACITY',
  'FONT_STYLE',
  'FONT_FAMILY',
  'FONT_SIZE',
  'LINE_HEIGHT',
  'LETTER_SPACING',
  'PARAGRAPH_SPACING',
  'PARAGRAPH_INDENT',
  'FONT_VARIATIONS',
  'TRANSFORM'
] as const
export type VariableScope = (typeof VARIABLE_SCOPES)[number]

export const CODE_SYNTAX_PLATFORMS = ['WEB', 'ANDROID', 'iOS'] as const
export type CodeSyntaxPlatform = (typeof CODE_SYNTAX_PLATFORMS)[number]

/**
 * The CSS unit a numeric token is written in. Lengths (`px`, `rem`) stay in canvas pixels in
 * the document and convert only when written as CSS; the other units store the number as written.
 */
export const TOKEN_UNITS = ['none', 'px', 'rem', '%', 'ms', 's', 'deg'] as const
export type TokenUnit = (typeof TOKEN_UNITS)[number]

/**
 * CSS written in place of a number mode's value, such as `clamp(1rem, 4vw, 1.5rem)`. While the
 * mode holds a plain number, `resolved` records it, so a number later edited elsewhere, Figma
 * included, shows the CSS no longer describes it.
 */
export interface TokenExpression {
  css: string
  resolved?: number
}

export interface Variable {
  id: string
  name: string
  type: VariableType
  collectionId: string
  valuesByMode: Record<string, VariableValue>
  description: string
  hiddenFromPublishing: boolean
  /** Absent means every scope. */
  scopes?: VariableScope[]
  /**
   * Per-platform code snippets, as Figma's Dev Mode shows them. A `WEB` snippet of `--x` or
   * `var(--x)` names the token's CSS custom property; otherwise the name is derived.
   */
  codeSyntax?: Partial<Record<CodeSyntaxPlatform, string>>
  /** FLOAT only. Absent means inferred when written as CSS. */
  unit?: TokenUnit
  /** Raw CSS by mode id, for values a number cannot express (`clamp()`, `calc()`). */
  expressions?: Record<string, TokenExpression>
  pluginData?: PluginDataEntry[]
  /** Published library key (from NodeChange.key). Used for assetRef resolution in colorVar. */
  key?: string
  /** Published library version (from NodeChange.version). Used for assetRef resolution in colorVar. */
  version?: string
  /**
   * Deleted as Figma deletes a variable: gone from its collection's `variableIds` and from every
   * list of variables, while layers bound to it still resolve it and the file keeps it.
   */
  deleted?: true
}

/** Scalar numeric node fields accepted by numeric property controls; some may also be null. */
export type NumericNodeProperty = {
  [K in keyof SceneNode]-?: SceneNode[K] extends number | null
    ? number extends SceneNode[K]
      ? K
      : never
    : never
}[keyof SceneNode]

export interface VariableCollectionMode {
  modeId: string
  name: string
  /**
   * The library mode this one came from, for a mode of a collection copied from a library. A
   * library that renames its mode renames this one with it, so the layers and the document set
   * to it keep following the library.
   */
  libraryModeId?: string
  /**
   * Where the mode applies in CSS: a selector (`[data-theme="dark"]`, `.compact`) or an
   * at-rule prelude (`@media (max-width: 640px)`). Absent means the default for its axis.
   */
  condition?: string
  /** Where Figma lists the mode, as the file saved it; Figma orders a collection's modes by it. */
  sortPosition?: string
}

export interface VariableCollection {
  id: string
  name: string
  /** The default mode comes first, as in Figma. */
  modes: VariableCollectionMode[]
  defaultModeId: string
  variableIds: string[]
  /**
   * The attribute that switches a mode with no condition of its own, `data-theme` for
   * `[data-theme="dark"]`. Absent means one named after the collection.
   */
  modeAttribute?: string
  pluginData?: PluginDataEntry[]
  /**
   * Published library key, for a collection the file copies from a library. Such a collection
   * belongs to the library: Figma lists it with the library's, not the file's own.
   */
  key?: string
  /** Published library version, which references by key carry with it. */
  version?: string
  /**
   * Deleted as Figma deletes a collection: gone from every list of collections, with its variables
   * deleted too, while layers bound to them still resolve them and the file keeps them.
   */
  deleted?: true
}

/** Whether a collection is a library's copy, which takes no variables or modes of the file's. */
export function isLibraryCollection(collection: Pick<VariableCollection, 'key'>): boolean {
  return !!collection.key
}

export function isLibraryVariable(variable: Pick<Variable, 'key'>): boolean {
  return !!variable.key
}

/** Figma saves library copies as unpublishable, so only a file's own variables can be hidden. */
export function isHiddenFromPublishing(
  variable: Pick<Variable, 'key' | 'hiddenFromPublishing'>
): boolean {
  return !isLibraryVariable(variable) && variable.hiddenFromPublishing
}

/** An HTML attribute name a stylesheet can select on unescaped: `data-theme`, `theme`. */
export const MODE_ATTRIBUTE_PATTERN = /^[A-Za-z_][\w-]*$/

export function isModeAttributeName(name: string): boolean {
  return name.length <= 100 && MODE_ATTRIBUTE_PATTERN.test(name)
}

// ── Lowcode (Phase 0) ──────────────────────────────────────────────
// Page- / component-scoped state declarations. Compiler emits one
// `useState(defaultValue)` per StateDef when generating React output.

export type StateValueType = 'string' | 'number' | 'boolean' | 'object' | 'array'

export interface StateDef {
  id: string
  name: string
  type: StateValueType
  defaultValue: unknown
  description?: string
  // Phase 4 §27.2: page-scoped read-only derived state. Compiler validates the
  // expression against page state, document state, and route/query built-ins.
  // Document state rejects this field at the lowcode tool boundary for now.
  computedExpr?: string
  // Phase 4 §27.1: document-state persistence metadata. The fields live on the
  // shared StateDef shape for storage/tooling simplicity, but only root
  // lowcodeDocumentState entries consume them; page-scoped state rejects them
  // at the lowcode tool boundary and the compiler ignores them there.
  persist?: boolean
  storageKey?: string
  storageVersion?: string
}

// Phase 2 §2: document-level "Document State" variable declarations.
// Same shape as page-scoped StateDef; the distinction is *where* it is
// attached (root node's `lowcodeDocumentState`) and *how* the compiler
// emits it (a zustand-backed runtime store via `_lowcode_state.ts` rather
// than per-page `useState`). Strictly different from Figma `Variable`
// (which is a multi-mode design token, see types.ts:408).
export type DocumentStateDef = StateDef

// Binding describes how a node property pulls its value at runtime.
// kind=literal → use literalValue directly.
// kind=ref → resolve to the StateDef with id === stateId.
// kind=expr (Phase 2 §9) → evaluate `expr` (§7.3 sub-language) at IR-collect
//   time; identifiers in `expr` resolve against either declared states or the
//   in-scope item/index identifiers when inside a LIST template subtree.
// kind=docState (Phase 2 §2) → resolve to a DocumentStateDef by name on the
//   root node's `lowcodeDocumentState`. Independent from `stateId` so doc-state
//   and page-state can coexist without ID collisions.
export interface BindingExpr {
  kind: 'literal' | 'ref' | 'expr' | 'docState'
  stateId?: string
  literalValue?: unknown
  expr?: string
  docStateName?: string
}

export type EventName = 'onClick' | 'onChange' | 'onSubmit' | 'onFocus' | 'onBlur'

/** Update a page-scoped state variable. The compiler emits the matching
 *  `setStateName(<expr>)` call from the `useState` pair. */
export interface SetStateAction {
  id: string
  kind: 'setState'
  targetStateId?: string
  /** Restricted expression: identifier | number | string | `expr + 1` |
   *  `expr - 1` | `!expr`. Validated at edit-time; emitted verbatim. */
  valueExpr?: string
}

/** Navigate to another route. Implemented for multi-page compiles via
 *  `react-router-dom`'s `useNavigate`; single-page compiles drop the
 *  handler with a `action-navigate-no-router` warning. */
export interface NavigateAction {
  id: string
  kind: 'navigate'
  /** Target path, e.g. `/about`, or a dynamic route pattern `/product/:id`
   *  (Phase 4 §16.1). A literal string — the path itself is not an expression. */
  to?: string
  /** Phase 4 §16.2: values for a dynamic target's route params, keyed by param
   *  name (the `:id` segment → `id`). Each value is an expression string in the
   *  same sub-language as `setState.valueExpr` (resolves against page state /
   *  docState / `$params` / in-scope). Emitted as
   *  `navigate(generatePath(to, { id: <expr> }))`; absent / empty → `navigate(to)`. */
  params?: Record<string, string>
  /** Omission keeps the existing push navigation behavior. */
  history?: 'push' | 'replace'
}

/** Return to a previous application route, or replace with a concrete internal fallback. */
export interface BackAction {
  id: string
  kind: 'back'
  fallback: string
}

/** Reserved stub for runtime variable writes. The compiler currently emits
 *  an `action-setvariable-not-implemented` warning and drops the handler —
 *  the discriminated-union slot is in place so future work can wire it to
 *  a real runtime store (localStorage / context / scene-graph variables). */
export interface SetVariableAction {
  id: string
  kind: 'setVariable'
  /** Variable name (target store key). */
  targetName?: string
  /** Same restricted expression sub-language as `SetStateAction.valueExpr`. */
  valueExpr?: string
}

/** Phase 2 §3: fire an HTTP request on an event and write the parsed JSON
 *  response into a Document State (§2). GET + POST only. Phase 2 §4: the URL
 *  may carry `${ … }` interpolation — the compiler parses it as a template. */
export interface APICallAction {
  id: string
  kind: 'apiCall'
  method: 'GET' | 'POST'
  /** Request URL. A raw string that may contain `${ … }` interpolation
   *  (Phase 2 §4); parsed as a template at compile time. */
  url: string
  /** POST request body — a JSON literal string, parsed + validated like a
   *  StatePanel array/object default. Undefined / ignored for GET. */
  bodyJson?: string
  /** Name of the DocumentStateDef the parsed JSON response is written into. */
  targetName: string
  /** Phase 3 §10 v9 — DocumentStateDef the caught error is written into (parity
   *  with the Supabase actions); undefined → error not captured. */
  errorTarget?: string
  /** Phase 3 §10 v9 — result-branch sub-workflows: `onSuccess` runs after the
   *  response is stored, `onError` on a network / non-2xx / parse failure. They
   *  nest recursively (like {@link ConditionalAction} consequent/alternate) and
   *  the compiler emits them where `data` / the error are fresh locals — closing
   *  the "call API → branch on result → toast" loop without docState snapshot
   *  staleness. */
  onSuccess?: ActionDef[]
  onError?: ActionDef[]
}

/** Phase 3 §2: a where-clause filter on a Supabase query or mutation.
 *  `valueExpr` uses the same restricted expression sub-language as
 *  `SetStateAction.valueExpr` so a filter value can reference page state,
 *  docState, or a literal. Resolved at compile time. */
export interface SupabaseFilter {
  column: string
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'in'
  valueExpr: string
}

/** Phase 3 §2: typed read against a Supabase table. The compiler emits
 *  `supabase.from(table).select(columns).<filter chain>.<single?>` and
 *  writes the result into `resultTarget` (a DocumentStateDef name).
 *  Error path writes to `errorTarget` when set; otherwise dropped silently.
 *  Static table / column names only — schema-aware autocomplete is §2.v2. */
export interface SupabaseQueryAction {
  id: string
  kind: 'supabaseQuery'
  table: string
  /** Comma-separated column list; defaults to `'*'` when undefined. */
  columns?: string
  filters?: SupabaseFilter[]
  /** When true, emits `.single()` and writes a single row; otherwise array. */
  single?: boolean
  /** Name of the DocumentStateDef the result rows / row are written into. */
  resultTarget: string
  /** Name of the DocumentStateDef the error is written into, if any. */
  errorTarget?: string
  /** Phase 3 §10 v9 — result-branch sub-workflows; see {@link APICallAction}.
   *  `onSuccess` runs in the no-error branch, `onError` on a returned error. */
  onSuccess?: ActionDef[]
  onError?: ActionDef[]
}

/** Phase 3 §3.v2: a single payload field built from a value expression
 *  rather than a JSON literal. `valueExpr` uses the same restricted
 *  expression sub-language as `SupabaseFilter.valueExpr` /
 *  `SetStateAction.valueExpr` (page state, doc state, `$prev`, literals),
 *  so a mutation can write the value of an INPUT or any other reactive
 *  source into a row. `key` must be a JS identifier (column name). */
export type SupabasePayloadEntry = ActionPayloadEntry

/** Phase 3 §2: typed write against a Supabase table. Payload comes from
 *  one of two channels:
 *   - `payloadEntries` — Phase 3 §3.v2 expression-based, one entry per
 *     column, supports docState / page-state references. Preferred when
 *     present.
 *   - `payloadJson` — Phase 3 §2 JSON literal string parsed + validated
 *     like `APICallAction.bodyJson`. Static values only.
 *  When both are set, IR collect emits a `payload-source-conflict`
 *  warning and prefers `payloadEntries` (decision §3.v2.2 #e).
 *  `filters` is required for update/delete (where clause). Result and
 *  error targets are optional — mutations are usually fire-and-forget at
 *  the UI level. */
export interface SupabaseMutationAction {
  id: string
  kind: 'supabaseMutation'
  operation: 'insert' | 'update' | 'delete' | 'upsert'
  table: string
  payloadJson?: string
  payloadEntries?: SupabasePayloadEntry[]
  filters?: SupabaseFilter[]
  resultTarget?: string
  errorTarget?: string
  /** Phase 3 §10 v9 — result-branch sub-workflows; see {@link APICallAction}.
   *  `onSuccess` runs in the no-error branch, `onError` on a returned error. */
  onSuccess?: ActionDef[]
  onError?: ActionDef[]
}

/** Phase 3 §2.v2: sign a user in / out against the Supabase project's auth.
 *  Phase 3 §2.v3 adds `signUp` (registration). Phase 3 §2.v4 adds
 *  `resetPassword` (send a reset email) + `updatePassword` (set a new password).
 *  The compiler emits the matching `getSupabaseClient().auth.*` call inline:
 *  signInWithPassword / signUp / signOut / resetPasswordForEmail(email,
 *  { redirectTo: window.location.origin }) / updateUser({ password }).
 *  Per-operation credential gating (decision §2.v4.2 b): signIn + signUp use
 *  both `emailExpr` + `passwordExpr`; `resetPassword` uses `emailExpr` only;
 *  `updatePassword` uses `passwordExpr` only (the new password); `signOut`
 *  uses neither. The exprs use the same restricted expression sub-language as
 *  `SupabaseFilter.valueExpr`, so credentials can come from controlled INPUT
 *  docState. There is no `resultTarget`: the emitted runtime keeps
 *  `$currentUser` in sync via `onAuthStateChange` (decision §2.v2.2 e). With
 *  email confirmation enabled (Supabase default), `signUp` returns no session
 *  until the user confirms, so `$currentUser.signedIn` stays false until then
 *  (decision §2.v3.2 e). `errorTarget` optionally captures the auth error. */
export interface SupabaseAuthAction {
  id: string
  kind: 'supabaseAuth'
  operation: 'signIn' | 'signOut' | 'signUp' | 'resetPassword' | 'updatePassword'
  emailExpr?: string
  passwordExpr?: string
  errorTarget?: string
}

/** Phase 3 §10: branch a workflow on a runtime condition. `condExpr` uses the
 *  same restricted expression sub-language as `SetStateAction.valueExpr` (full
 *  boolean / comparison / ternary / member access), evaluated for truthiness;
 *  `then` runs when truthy, `else` (optional) when falsy. Branches are nested
 *  ActionDef chains — the compiler emits
 *  `if (<cond>) { <consequent> } else { <alternate> }` and lowers each branch
 *  through the same pipeline as the top-level chain, so conditions nest
 *  arbitrarily. `consequent` / `alternate` mirror the ternary `ExprAst` vocab.
 *  `$prev` is rejected (not a setState context). */
export interface ConditionalAction {
  id: string
  kind: 'condition'
  condExpr?: string
  consequent: ActionDef[]
  alternate?: ActionDef[]
}

/** Phase 3 §10: pause the workflow for `ms` milliseconds. The compiler emits
 *  `await new Promise((resolve) => setTimeout(resolve, ms))`, which forces the
 *  enclosing handler to be `async`. `ms` must be a finite non-negative number;
 *  collect drops the handler with a warning otherwise. */
export interface DelayAction {
  id: string
  kind: 'delay'
  ms?: number
}

/** Phase 3 §10: stop the workflow early. The compiler emits `return`, so any
 *  later steps in the same chain (or enclosing branch) do not run. Carries no
 *  payload. */
export interface StopAction {
  id: string
  kind: 'stop'
}

/** Phase 3 §10 v2: show a transient toast notification. `messageExpr` uses the
 *  same restricted expression sub-language as `SetStateAction.valueExpr`, so the
 *  message can interpolate state / docState / `$currentUser` (a static message is
 *  a quoted-string expression). `variant` selects the toast's severity styling
 *  (default `info`). The compiler emits `__opToast(<message>, <variant?>)` against
 *  an auto-mounted `<ToastHost/>` runtime; an empty / unparseable `messageExpr`
 *  drops the action with a warning at collect time. */
export interface ToastAction {
  id: string
  kind: 'toast'
  messageExpr?: string
  variant?: 'info' | 'success' | 'error'
  // Phase 3 §10 v5: screen corner the toast renders in (default 'bottom-right',
  // = the v2 fixed position). Per-toast, so different actions can target
  // different corners.
  position?: ToastPosition
  // Phase 3 §10 v5: auto-dismiss delay in milliseconds (default 3000). A finite
  // non-negative number; collect falls back to the default on an invalid value.
  durationMs?: number
}

/** Phase 3 §10 v5: the six screen corners a toast can render in. */
export type ToastPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'

/** Phase 3 §10 v3: ask the user to confirm before running the consequent chain.
 *  `messageExpr` uses the same restricted expression sub-language as
 *  `SetStateAction.valueExpr` (the prompt can interpolate state / docState /
 *  `$currentUser`). The compiler emits
 *  `if (await __opConfirm(<message>)) { <consequent> } else { <alternate> }`
 *  against an auto-mounted `<ConfirmHost/>` runtime — so confirm is a
 *  `condition` whose predicate is a runtime user choice. `consequent` /
 *  `alternate` are nested action chains lowered through the same pipeline, so
 *  confirms nest. An empty / unparseable `messageExpr` drops the action with a
 *  warning at collect time. */
export interface ConfirmAction {
  id: string
  kind: 'confirm'
  messageExpr?: string
  consequent: ActionDef[]
  alternate?: ActionDef[]
  // Phase 3 §10 v5: custom button labels (static strings, default 'OK' /
  // 'Cancel'). Static — not the expression sub-language — since button labels
  // are rarely dynamic; the prompt message stays an expression.
  confirmLabel?: string
  cancelLabel?: string
}

/** Phase 3 §10 v3: copy a value to the clipboard. `valueExpr` uses the same
 *  restricted expression sub-language as `SetStateAction.valueExpr`, so the
 *  copied text can interpolate state / docState / `$currentUser`. The compiler
 *  emits `navigator.clipboard.writeText(<value>)` (fire-and-forget, not
 *  awaited); an empty / unparseable `valueExpr` drops the action with a warning
 *  at collect time. No runtime surface — pair with a `toast` for feedback. */
export interface ClipboardAction {
  id: string
  kind: 'clipboard'
  valueExpr?: string
}

/** Phase 5 §10: send an analytics event through the generated
 * `_lowcode_analytics` runtime. `eventNameExpr` uses the same restricted
 * expression sub-language as toast/clipboard values; optional property
 * values are also expressions in the current event scope. The document-level
 * `lowcodeAnalyticsConfig` chooses the provider and public id. */
export interface TrackEventAction {
  id: string
  kind: 'trackEvent'
  eventNameExpr?: string
  properties?: Record<string, string>
}

/** Phase 5 §12: start a Stripe Checkout flow through the app author's own
 * server endpoint. The generated SPA never receives a Stripe secret key; it
 * POSTs optional expression-valued payload fields to `endpoint` and redirects
 * to the returned `{ url }` / `{ checkoutUrl }`. When `includeAuthToken` is
 * true, generated apps attach the current Supabase session bearer token if one
 * exists so server templates can map the authenticated user to a Stripe
 * customer. */
export interface StripeCheckoutAction {
  id: string
  kind: 'stripeCheckout'
  endpoint?: string
  payloadEntries?: SupabasePayloadEntry[]
  includeAuthToken?: boolean
  errorTarget?: string
}

/** Phase 5 §12: open a Stripe Customer Portal session through the app author's
 * own server endpoint. Mirrors `StripeCheckoutAction` but expects a returned
 * `{ url }` / `{ portalUrl }` that sends the current customer to billing
 * management. `includeAuthToken` mirrors checkout and is usually enabled for
 * portal endpoints, because customer lookup must stay server-side. Secret keys
 * and customer lookup stay server-side. */
export interface StripeCustomerPortalAction {
  id: string
  kind: 'stripeCustomerPortal'
  endpoint?: string
  payloadEntries?: SupabasePayloadEntry[]
  includeAuthToken?: boolean
  errorTarget?: string
}

/** Phase 3 §10 v4: invoke a named, reusable workflow (`WorkflowDef`) by id. The
 *  referenced workflow's action chain is expanded **inline** at the call site by
 *  the IR collect pass (`resolveBranch` with the caller's context), so a workflow
 *  that does `setState` / `navigate` resolves against the calling component's
 *  page-local hooks naturally — there is no emitted function, no runtime surface.
 *  Workflows may call other workflows; a cycle (A → B → A) is detected at collect
 *  and dropped with a warning. An unknown / empty `workflowId` is likewise dropped
 *  with a warning. NOTE: a `stop` inside a called workflow terminates the entire
 *  enclosing handler (an inline-expansion consequence, documented as intended). */
export interface CallWorkflowAction {
  id: string
  kind: 'callWorkflow'
  workflowId?: string
  /** Phase 3 §10 v6: argument expressions, keyed by the referenced workflow's
   *  formal parameter name (`WorkflowDef.params`). Each value is an expression
   *  string in the **caller's** scope (parsed + validated at collect time);
   *  the IR collect pass substitutes the parsed argument AST for every
   *  occurrence of the parameter identifier in the inlined workflow body. A
   *  parameter with no matching arg (or an unparseable / invalid arg) drops the
   *  whole `callWorkflow` with a warning. */
  args?: Record<string, string>
}

/** Invoke one validated document-level server workflow through the generated
 *  authenticated runtime endpoint. Arguments are expression strings evaluated
 *  in the caller's scope. `resultName`, when present, introduces a local value
 *  that is available to the success branch only. */
export interface InvokeServerWorkflowAction {
  id: string
  kind: 'invokeServerWorkflow'
  workflowId: string
  args?: Record<string, string>
  resultName?: string
  onSuccess?: ActionDef[]
  onError?: ActionDef[]
}

/** Play one valid MotionSpec authored on another design node. Omitting
 *  `trackId` applies the action to every track on the target node. Runtime
 *  playback is intentionally handled by the compiler / preview adapters; the
 *  scene graph only owns this declarative low-code action reference. */
export interface PlayMotionAction {
  id: string
  kind: 'playMotion'
  targetNodeId: string
  trackId?: string
}

/** Stop MotionSpec playback for a target node. Omitting `trackId` stops every
 *  track on that node. */
export interface StopMotionAction {
  id: string
  kind: 'stopMotion'
  targetNodeId: string
  trackId?: string
}

/** Toggle programmatic Motion playback for a target node. If a matching
 * controlled track is active it is stopped; otherwise it is started. */
export interface ToggleMotionAction {
  id: string
  kind: 'toggleMotion'
  targetNodeId: string
  trackId?: string
}

/** Pause a low-code workflow until matching programmatic Motion completes,
 * is stopped, or reaches the optional timeout. `stopOnTimeout` cancels the
 * matching tracks before the workflow continues. */
export interface AwaitMotionAction {
  id: string
  kind: 'awaitMotion'
  targetNodeId: string
  trackId?: string
  timeoutMs?: number
  stopOnTimeout?: boolean
}

/** Phase 1 §7.4: discriminated union so the compiler can exhaustively
 *  dispatch on `kind` and the editor UI can render per-kind inputs.
 *  Phase 2 §3 adds `APICallAction`; Phase 3 §2 adds Supabase {Query,Mutation};
 *  Phase 3 §2.v2 adds `SupabaseAuthAction` (overturns §2 decision #5's
 *  6-kind lock). Phase 3 §10 adds workflow-orchestration kinds
 *  `ConditionalAction` / `DelayAction` / `StopAction`; §10 v2 adds
 *  `ToastAction`; §10 v3 adds `ConfirmAction` / `ClipboardAction`; §10 v4 adds
 *  `CallWorkflowAction`. */
export type ActionDef =
  | SetStateAction
  | NavigateAction
  | BackAction
  | SetVariableAction
  | APICallAction
  | SupabaseQueryAction
  | BackendAuthAction
  | BackendRequestAction
  | BackendCommandAction
  | BackendCommandRecoveryAction
  | SupabaseMutationAction
  | SupabaseAuthAction
  | ConditionalAction
  | DelayAction
  | StopAction
  | ToastAction
  | ConfirmAction
  | ClipboardAction
  | TrackEventAction
  | StripeCheckoutAction
  | StripeCustomerPortalAction
  | CallWorkflowAction
  | InvokeServerWorkflowAction
  | PlayMotionAction
  | StopMotionAction
  | ToggleMotionAction
  | AwaitMotionAction

export type ActionKind = ActionDef['kind']

/** Phase 3 §10 v4: a named, reusable workflow — a labelled `ActionDef` chain
 *  that any node's event handler (or another workflow) can invoke by id via a
 *  `CallWorkflowAction`. Stored document-level on the root node
 *  (`SceneNode.lowcodeWorkflows`), like `lowcodeDocumentState`. `name` is a
 *  human label for the editor / debugging; the compiler inlines the chain at
 *  each call site, so `name` never reaches the emitted code. */
export interface WorkflowDef {
  id: string
  name: string
  /** Phase 4 §10 follow-up: optional authoring scope for page-local state.
   *  When set, editor/tooling can validate the workflow body against that page's
   *  `state[]` instead of the currently selected page approximation. Runtime
   *  expansion still inlines at the call site; cross-page local state writes
   *  should be modeled as document state. */
  pageId?: string
  /** Phase 3 §10 v6: formal parameter names. Each is a plain identifier the
   *  workflow's action expressions may reference; at a `CallWorkflowAction`
   *  call site the matching `args` expression (caller scope) is substituted in.
   *  Absent / empty = a parameterless workflow (§10 v4 behaviour). */
  params?: string[]
  /** Phase 3 §10 v7: default argument expressions, keyed by formal parameter
   *  name (a subset of `params`). When a `CallWorkflowAction` omits the `arg`
   *  for a parameter that has a default, the default expression is used instead
   *  of dropping the call — parsed + validated in the **caller's** scope, the
   *  same path an explicit `arg` takes (workflows expand inline, so the body's
   *  state references already resolve against the caller). A parameter with
   *  neither an arg nor a default still drops the `callWorkflow` with a warning
   *  (§10 v6 behaviour). Absent = every parameter is required. */
  paramDefaults?: Record<string, string>
  /** Phase 3 §10 v8: parameter names (a subset of `params`) that may be omitted
   *  at a `CallWorkflowAction` even without a `paramDefaults` entry. When such a
   *  parameter has neither an explicit `arg` nor a default, it resolves to the
   *  literal `undefined` in the inlined body (rather than dropping the whole
   *  `callWorkflow` as §10 v6 does for a required parameter). A parameter with a
   *  `paramDefaults` entry never reaches this case (the default wins). Absent =
   *  every parameter without a default is required. */
  optionalParams?: string[]
  actions: ActionDef[]
}

/** A server runtime value sourced from the deployment environment. The value
 * itself is never stored in the design document. */
export interface ServerEnvironmentValue {
  kind: 'env'
  name: string
}

/** A server runtime value expressed in the bounded low-code expression
 * language. Literal strings are written as quoted expressions. */
export interface ServerExpressionValue {
  kind: 'expr'
  expr: string
}

export type ServerValueSource = ServerEnvironmentValue | ServerExpressionValue

/** First server-workflow trigger. Public/anonymous and non-POST endpoints are
 * intentionally outside the initial trust boundary. */
export interface ServerHttpTrigger {
  kind: 'http'
  method: 'POST'
  auth: 'supabase-user'
}

export interface ServerHttpHeader {
  name: string
  value: ServerValueSource
}

export interface ServerHttpRequestAction {
  id: string
  kind: 'httpRequest'
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  url: ServerValueSource
  headers?: ServerHttpHeader[]
  body?: ServerValueSource
  resultName?: string
}

export interface ServerSupabaseQueryAction {
  id: string
  kind: 'supabaseQuery'
  table: string
  columns?: string
  filters?: SupabaseFilter[]
  single?: boolean
  resultName: string
}

export interface ServerSupabaseMutationAction {
  id: string
  kind: 'supabaseMutation'
  operation: 'insert' | 'update' | 'delete' | 'upsert'
  table: string
  payloadEntries?: SupabasePayloadEntry[]
  filters?: SupabaseFilter[]
  resultName?: string
}

export interface ServerConditionAction {
  id: string
  kind: 'condition'
  condExpr: string
  consequent: ServerActionDef[]
  alternate?: ServerActionDef[]
}

export interface ServerReturnAction {
  id: string
  kind: 'return'
  valueExpr?: string
  status?: number
}

export interface ServerCallWorkflowAction {
  id: string
  kind: 'callServerWorkflow'
  workflowId: string
  args?: Record<string, string>
}

export type ServerActionDef =
  | ServerHttpRequestAction
  | ServerSupabaseQueryAction
  | ServerSupabaseMutationAction
  | ServerConditionAction
  | ServerReturnAction
  | ServerCallWorkflowAction

/** A document-level server endpoint definition. Server workflows remain
 * separate from inline-expanded client workflows and are always authenticated
 * HTTP POST handlers in the initial contract. */
export interface ServerWorkflowDef {
  id: string
  name: string
  trigger: ServerHttpTrigger
  params?: string[]
  actions: ServerActionDef[]
}

/** Phase 3 §2: connection settings for a Supabase project. Persisted on the
 *  root node via `lowcode/supabaseConfig` pluginData. `anonKey` is the
 *  serialized compatibility field for a current publishable key or legacy
 *  anon JWT. Both are public; authorization comes from Auth policies and RLS.
 *  NEVER store `sb_secret_*` or service_role keys here. */
export interface SupabaseConfig {
  url: string
  anonKey: string
  schema?: string
}
