import type { CanvasKit } from '@open-pencil/canvaskit'
import type {
  MotionScenePlanIssue,
  MotionVisualState,
  PreparedMotionSamplingPlan
} from '@open-pencil/motion'
import type {
  ColorProfile,
  DocumentKind,
  SceneGraph,
  SceneGraphEvents,
  SceneNode,
  VectorNetwork,
  VectorSegment,
  VectorVertex
} from '@open-pencil/scene-graph'
import type { CanvasGuide } from '@open-pencil/scene-graph/guides'
import type { MotionSpec, MotionTrigger } from '@open-pencil/scene-graph/motion'
import type { Color, Rect, Vector } from '@open-pencil/scene-graph/primitives'
import type { ShapeWithTextType } from '@open-pencil/scene-graph/shape-with-text'
import type { LayerFrame } from '@open-pencil/scene-graph/slides'
import type { SnapGuide } from '@open-pencil/scene-graph/snap'
import type { HistoryChange, UndoEntry, UndoManager } from '@open-pencil/scene-graph/undo'

import type { GuideOverlayState } from '#core/canvas/guides/types'
import type { DesignIssueOverlay } from '#core/canvas/issues/types'
import type { RulerTheme, SkiaRenderer } from '#core/canvas/renderer/skia'
import type { MeasurementMode, PresenceCursor, SelectionTheme } from '#core/canvas/renderer/types'
import type { InterfaceTheme } from '#core/constants'
import type { ConnectorTarget } from '#core/editor/connectors/attach'
import type { DecidedMove } from '#core/editor/move-policy'
import type { SnappingPreferences } from '#core/editor/preferences'
import type { ShaderRasterizer } from '#core/editor/shaders/types'
import type { PenPressEvent, PenReleaseEvent } from '#core/editor/shapes/pen/gesture'
import type { NodeEditState } from '#core/editor/vector/types'
import type { ViewportInsets } from '#core/editor/viewport/actions'
import type { CanvasView, EditorRestrictions } from '#core/editor/views/types'
import type { RotationPreview, ShapeHandleKind } from '#core/geometry'
import type { IconProvider } from '#core/icons/provider'
import type { MutationWithLayout } from '#core/layout/mutations'
import type { TextEditor } from '#core/text/editor'
import type { FontLoadOptions } from '#core/text/font/manager'
import type { FontResolutionEvent, FontResolutionSnapshot } from '#core/text/resolver'

export type Tool =
  | 'SELECT'
  | 'FRAME'
  | 'SECTION'
  | 'RECTANGLE'
  | 'ELLIPSE'
  | 'LINE'
  | 'POLYGON'
  | 'STAR'
  | 'TEXT'
  | 'STICKY'
  | 'SPEC'
  | 'SHAPE_WITH_TEXT'
  | 'CONNECTOR'
  | 'PEN'
  | 'PENCIL'
  | 'HAND'
  | 'INPUT'
  | 'BUTTON'
  | 'SELECT_FIELD'
  | 'CHECKBOX'
  | 'FORM'
  | 'LIST'
  | 'RADIO'
  | 'TEXTAREA'
  | 'DATEPICKER'
  | 'SWITCH'
  | 'MAP'
  | 'COMMENT'
  | 'EYEDROPPER'
  | 'SCALE'

export interface MotionPreviewTarget {
  readonly nodeId: string
  readonly spec: MotionSpec
  /** Prepared once when preview starts and reused for every frame. */
  readonly plan: PreparedMotionSamplingPlan
}

export interface MotionPreviewOptions {
  /** Restrict the preview to one authored track. */
  readonly trackId?: string
  /** Author infinite playback as one finite cycle without mutating the document. */
  readonly infiniteAsSingleCycle?: boolean
  /** Static authoring seeks keep the finite end value even when runtime fill does not. */
  readonly holdFinalFrame?: boolean
}

export type MotionPreviewSelection =
  | { readonly mode: 'all' }
  | { readonly mode: 'trigger'; readonly trigger: MotionTrigger }

export interface MotionPreviewSpecTarget {
  readonly nodeId: string
  /** Untrusted input is strictly parsed before it reaches the preview sampler. */
  readonly spec: unknown
}

export interface MotionPreviewSpecsOptions extends MotionPreviewOptions {
  /** Preview every track by default, or only tracks matching one authored trigger. */
  readonly selection?: MotionPreviewSelection
}

export interface MotionScenePreviewResult {
  readonly started: boolean
  /** Opaque preview ownership token. It can be used to stop only the preview this call started. */
  readonly previewId?: number
  readonly durationMs: number
  readonly issues: readonly MotionScenePlanIssue[]
}

export interface MotionPreviewState {
  /** Monotonic editor-local token identifying the surface that most recently replaced the preview. */
  readonly id: number
  readonly targets: readonly MotionPreviewTarget[]
  /** Legacy trigger label. `all` is used by previewMotionSpecs() when every track participates. */
  readonly trigger: MotionTrigger | 'all'
  readonly prefersReducedMotion: boolean
  /** True only while the render loop should advance the preview clock. */
  readonly playing: boolean
  readonly startedAtMs: number | null
  /** Last sampled timeline position, independent of the RAF timestamp origin. */
  readonly elapsedMs: number
  readonly visuals: ReadonlyMap<string, MotionVisualState>
  readonly finished: boolean
}

/** The gradient whose handles the canvas shows while its paint picker is open. */
export interface GradientEdit {
  nodeId: string
  paint: 'fills' | 'strokes'
  index: number
  /** The selected stop, shared by the canvas handles and the picker. */
  stop: number
}

/**
 * The mesh gradient whose points the canvas shows while its paint picker is open. Like a
 * selected stop, the selected point is shared by the canvas and the picker.
 */
export interface MeshEdit {
  nodeId: string
  paint: 'fills' | 'strokes'
  index: number
  /** The selected point, whose handles the canvas shows and whose colour the picker edits. */
  point: number | null
  /** Whether dragging a handle turns the handle across the point with it. */
  mirror: boolean
}

/** The progressive blur whose start and end handles the canvas shows while its settings are open. */
export interface BlurRampEdit {
  nodeId: string
  /** The blur's place in the layer's effects. */
  index: number
}

/** The selected shape's radius, point count, and ratio handles, shown while the pointer is over it. */
export interface ShapeHandleHover {
  nodeId: string
  /** Whether a drag changes only the corner it holds; each handle then shows a dot. */
  single: boolean
  /** The handle under the pointer or being dragged, whose value the label shows. */
  handle: ShapeHandleKind | null
  /** The handle's name in the label, in the interface language. */
  label: string
  /** The pointer in screen coordinates, which the label follows. */
  pointer: Vector
}

/** A slide's build playing on the canvas: the slide, and where its animating layers are now. */
export interface BuildPreview {
  slideId: string
  layers: ReadonlyMap<string, LayerFrame>
  /** The layer whose animation is under way, as the Animate tab marks its step. */
  animatingId: string | null
}

/** Where a presentation is, for what shows around it: the presenter's view, the slide count. */
export interface PresentationStatus {
  /** Names this presentation, as a presenter's window looks for it. */
  id: string
  /** The slides presented, in order, skipped ones left out. */
  slideIds: readonly string[]
  /** The slide on show, by its place among them. */
  index: number
  /** How many steps of its build have played, of how many. */
  played: number
  steps: number
  /** Whether a transition or a step is moving, as live islands wait for it to end. */
  moving: boolean
  /** When it started, in milliseconds since the epoch, for the presenter's timer. */
  startedAt: number
}

export interface EditorSharedState {
  activeTool: Tool
  /** The kind the shape-with-text tool places: the one picked last, as in FigJam. */
  shapeWithTextKind: ShapeWithTextType
  /**
   * What the host takes away from every canvas, such as editing for a viewer or an earlier version;
   * read through `resolveEditorProfile`, set with `setReadOnly`.
   */
  /** What the open document is for, as its graph records it; set with `setDocumentKind`. */
  documentKind: DocumentKind
  hostRestrictions: EditorRestrictions
  snappingPreferences: SnappingPreferences
  /** Draw the pixel grid once zoomed in far enough, as Figma's View › Pixel grid; shown unless false. */
  showPixelGrid?: boolean
  /** Draw the selection's width × height under it, as Figma does; shown unless false. */
  showSizeLabels?: boolean
  /** The gradient being edited, whose handles the canvas draws and drags. */
  gradientEdit?: GradientEdit | null
  /** The progressive blur being edited, whose start and end the canvas draws and drags. */
  blurRampEdit?: BlurRampEdit | null
  /** The mesh gradient being edited, whose points and handles the canvas draws and drags. */
  meshEdit?: MeshEdit | null
  presenceCursors: PresenceCursor[]
  documentName: string
  /** Design check markers and highlight, shared by every canvas pane. */
  designIssues: DesignIssueOverlay | null
  /** The layer of the code element around the cursor in a code editor, shown in every pane. */
  codeFocusNodeId: string | null
  /** The deck being presented, or null when none is. */
  presentation: PresentationStatus | null
  /**
   * A slide's build playing on the canvas, as the Animate tab's Play shows it: where each of its
   * animating layers is drawn at this moment. Null when none plays.
   */
  buildPreview: BuildPreview | null
  rulerTheme?: RulerTheme
  /** Selection chrome on the canvas, following the interface accent; the default blue when unset. */
  selectionTheme?: SelectionTheme
  /** The interface theme new sections take their fill from; light when unset. */
  theme?: InterfaceTheme
  /** Bumped by every document change; views, saving, and recovery follow it. */
  sceneVersion: number
  loading: boolean
  /** One editor-owned ephemeral preview shared by every canvas pane. */
  motionPreview: MotionPreviewState | null
  canvasVersion: number
}

/**
 * The path a pen continues, in page coordinates, and where the pen's chain sits in it. The pen
 * walks one chain out of the network; committing writes the chain back and keeps the rest.
 */
export interface ResumedPath {
  network: VectorNetwork
  /** Each chain vertex's index in `network`. */
  vertices: number[]
  /** Each chain segment's index in `network`, and whether the chain runs it from end to start. */
  segments: Array<{ index: number; reversed: boolean }>
}

export interface PencilState {
  points: Vector[]
  /** The point Shift was pressed at; the stroke runs straight from it while Shift is held. */
  straightFrom: number | null
  /** How the stroke shows while it is drawn. */
  preview: { color: Color; weight: number }
}

export interface EditorViewState {
  /** View-only Tabs choice; never persisted in the SceneGraph. */
  tabsPreview: { nodeId: string; tabId: string } | null
  /** Ephemeral isolated editing of an existing Modal content subtree. */
  contentEdit: {
    rootId: string
    hostId: string
    previousViewport: { panX: number; panY: number; zoom: number }
  } | null
  currentPageId: string
  selectedIds: Set<string>
  marquee: Rect | null
  snapGuides: SnapGuide[]
  /**
   * Points the host adds to what the pen and vector edit mode snap to, on the current page
   * (`setSnapTargets`), such as where a traced shape starts and ends.
   */
  snapTargets: { points: Vector[] }
  guides: GuideOverlayState
  rotationPreview: RotationPreview | null
  dropTargetId: string | null
  layoutInsertIndicator: {
    parentId: string
    index: number
    x: number
    y: number
    length: number
    direction: 'HORIZONTAL' | 'VERTICAL'
  } | null
  hoveredNodeId: string | null
  /**
   * The point of the selection's box the Scale tool keeps in place, as fractions of its width and
   * height: the center when the tool is picked, then where a drag or the panel's anchor puts it.
   */
  scaleAnchor: Vector
  /** A pointer move, resize, or rotation is in progress. */
  transforming: boolean
  measurementMode: MeasurementMode
  editingTextId: string | null
  /** The layer whose name a field over the canvas renames; the canvas leaves its title to the field. */
  renamingLabelId: string | null
  penState: {
    vertices: VectorVertex[]
    segments: VectorSegment[]
    dragTangent: Vector | null
    oppositeDragTangent: Vector | null
    pendingClose?: boolean
    /**
     * The last point's outgoing handle while the pen closes the path: the closing segment starts
     * with it, and `dragTangent` holds the drag at the first point.
     */
    closeTangent?: Vector | null
    closingToFirst: boolean
    /** The frame or page a new path goes into: the one under its first point. */
    parentId?: string
    resumingNodeId?: string
    resumedPath?: ResumedPath
    resumedFills?: SceneNode['fills']
    resumedStrokes?: SceneNode['strokes']
  } | null
  penCursorX: number | null
  penCursorY: number | null
  /** The freehand stroke being drawn with the pencil, in canvas coordinates. */
  pencilState: PencilState | null
  autoLayoutHover: {
    nodeId: string
    kind: 'frame' | 'children' | 'spacing' | 'spacing-value' | 'padding' | 'padding-value'
    index?: number
    side?: 'top' | 'right' | 'bottom' | 'left'
  } | null
  shapeHandleHover: ShapeHandleHover | null
  /** The layer a connector end being drawn or dragged would attach to, and by which magnet. */
  connectorTarget: ConnectorTarget | null
  panX: number
  pageColor: Color
  panY: number
  zoom: number
  navigation: NavigationState
  renderVersion: number
  /** Bumped when the caret or selection of the text being edited moves, which changes nothing else. */
  textSelectionVersion: number
  enteredContainerId: string | null
  /** The vector path being edited point by point, or null outside vector edit mode. */
  nodeEditState: NodeEditState | null
  cursorCanvasX?: number | null
  cursorCanvasY?: number | null
  /** The slide on the stage in a deck's Slide view, or null while the whole deck shows. */
  focusedSlideId: string | null
  /** What this canvas shows: the design being edited, or running as a preview. */
  canvasView: CanvasView
}

export type NavigationPhase = 'idle' | 'pan' | 'zoom' | 'momentum' | 'settling'

export interface NavigationState {
  phase: NavigationPhase
  generation: number
  lastInputAt: number
}

export interface EditorState extends EditorSharedState, EditorViewState {}

export interface ClipboardImageResolution {
  total: number
  missing: number
  fetchAttempted: boolean
}

export interface FontLoadProgress {
  /** Monotonic editor-local identifier for one page font-loading operation. */
  readonly operationId: number
  readonly pageId: string
  readonly completed: number
  readonly total: number
  readonly failed: number
  readonly status: 'loading' | 'completed' | 'cancelled'
}

export type FigmaClipboardImageResolver = (
  fileKey: string,
  hashes: string[]
) => Promise<ReadonlyMap<string, Uint8Array>>

/**
 * What a frame draws: `sceneVersion` counts the document's content, `renderVersion` everything
 * on screen, the viewport included.
 */
export interface RenderVersions {
  reason?: 'page-navigation'
  renderVersion: number
  sceneVersion: number
}

export interface EditorEvents extends SceneGraphEvents {
  'shader:status-changed': (nodeId: string | null) => void
  'shader:retry-requested': (nodeIds: readonly string[]) => void
  'render:requested': (versions: RenderVersions) => void
  'repaint:requested': (versions: RenderVersions) => void
  /**
   * A canvas drawing the editor's own state showed a frame of these versions with the whole
   * visible scene on screen, nothing left to fill in. Overlay-only canvases and split panes
   * showing another view do not report.
   */
  'render:presented': (versions: RenderVersions) => void
  'overlay:requested': (versions: RenderVersions) => void
  /**
   * Such a canvas drew more of a frame of these versions without finishing it: tiles of the
   * visible scene are still to come. A wait for the frame tells a slow draw from a stuck one by it.
   */
  'render:progressed': (versions: RenderVersions) => void
  'graph:replaced': (graph: SceneGraph) => void
  'document:color-space-changed': (colorSpace: ColorProfile) => void
  'document:libraries-changed': () => void
  'document:read-only-changed': (readOnly: boolean) => void
  /** The host's restrictions changed (`setHostRestrictions`); read them from the profile. */
  'document:restrictions-changed': () => void
  'document:kind-changed': (kind: DocumentKind) => void
  /**
   * Committed history changed: a new step was recorded, with the step; a change joined it
   * (`'join'`); or undo, redo, or clearing ran. A host that responds to the person's edits
   * responds to `'record'`, joining its response to the step (`recordEdit`'s `joinStep`); undo and
   * redo bring back a document that was already responded to.
   */
  'history:changed': (change: HistoryChange, step?: UndoEntry) => void
  /**
   * An edit or batch ended without a step, rolled back or changing nothing, so what it changed
   * meanwhile is undone. The history is unchanged.
   */
  'edit:discarded': () => void
  /** A press of the pen, before it acts; `cancelGesture` refuses it. */
  'pen:pressed': (event: PenPressEvent) => void
  /** The release ending a press of the pen, before it commits; `cancelGesture` takes it back. */
  'pen:released': (event: PenReleaseEvent) => void
  /** The gesture in progress was taken back (`cancelGesture`); the canvas drops what it holds. */
  'gesture:cancelled': () => void
  'selection:changed': (selectedIds: string[], previousIds: string[]) => void
  'rotation:preview-changed': (preview: RotationPreview | null) => void
  'tool:changed': (tool: Tool, previousTool: Tool) => void
  'page:changed': (pageId: string, previousPageId: string) => void
  'font:load-progress': (progress: FontLoadProgress) => void
  /** A page switch finished, its layers loaded, including one to the page already current. */
  'page:shown': (pageId: string) => void
  'guides:changed': (ownerId: string, guides: readonly CanvasGuide[]) => void
  'clipboard:images-missing': (resolution: ClipboardImageResolution) => void
  'font:resolution-changed': (event: FontResolutionEvent, snapshot: FontResolutionSnapshot) => void
  /** A font face finished loading, however it was asked for. */
  'font:loaded': (family: string, style: string) => void
  'viewport:changed': (
    viewport: { panX: number; panY: number; zoom: number },
    previous: { panX: number; panY: number; zoom: number }
  ) => void
  'navigation:changed': (navigation: NavigationState, previous: NavigationState) => void
}

export type EditorEventName = keyof EditorEvents

export interface EditorOptions {
  graph?: SceneGraph
  state?: EditorState
  loadFont?: (
    family: string,
    style: string,
    characters?: string,
    options?: FontLoadOptions | AbortSignal
  ) => Promise<ArrayBuffer | null>
  resolveFigmaClipboardImages?: FigmaClipboardImageResolver
  /**
   * The canvas's size in screen pixels. Without it the editor uses the size the canvas last gave
   * `setViewportSize`, and the window's before that.
   */
  getViewportSize?: () => { width: number; height: number }
  prefersReducedMotion?: () => boolean
  /** The name of whoever is editing, which a sticky note they place is signed with. */
  getUserName?: () => string
  /** Where icons are searched and fetched; defaults to Iconify. */
  icons?: IconProvider
  /** What draws shader frames, which needs a GPU; without one, saved frames stay. */
  shaderRasterizer?: ShaderRasterizer | null
  skipInitialGraphSetup?: boolean
}

export interface EditorContext {
  get graph(): SceneGraph
  set graph(g: SceneGraph)
  undo: UndoManager
  state: EditorState
  loadFont: (
    family: string,
    style: string,
    characters?: string,
    options?: FontLoadOptions | AbortSignal
  ) => Promise<ArrayBuffer | null>
  resolveFigmaClipboardImages: FigmaClipboardImageResolver | null
  getViewportSize: () => { width: number; height: number }
  prefersReducedMotion: () => boolean
  /** Screen pixels of floating UI over each canvas edge, which fitted layers keep clear of. */
  getViewportChrome: () => ViewportInsets
  getUserName: () => string
  icons: IconProvider
  getCk: () => CanvasKit | null
  getRenderer: () => SkiaRenderer | null
  getRenderers: () => ReadonlySet<SkiaRenderer>
  getTextEditor: () => TextEditor | null
  requestRender: (reason?: 'page-navigation') => void
  /** A change to a layer with its position as the host's move policy decides it (`setMovePolicy`). */
  constrainMove: <T extends Partial<SceneNode>>(
    node: SceneNode,
    changes: T,
    preview?: boolean
  ) => DecidedMove<T>
  /** A document change the canvas does not draw: views and saving follow, nothing is redrawn. */
  requestRefresh: () => void
  requestRepaint: () => void
  requestOverlayRepaint: () => void
  beginLoading: (options?: { releaseDocumentCaches?: boolean }) => () => void
  beginInteractiveEdit: () => () => void
  onEditorEvent: <K extends EditorEventName>(event: K, handler: EditorEvents[K]) => () => void
  emitEditorEvent: <K extends EditorEventName>(
    event: K,
    ...args: Parameters<EditorEvents[K]>
  ) => void
  setSelectedIds: (ids: Set<string>) => void
  setActiveTool: (tool: Tool) => void
  setNavigationPhase: (phase: NavigationPhase, inputAt?: number) => void
  runLayoutForNode: (id: string) => void
  runLayoutForParents: (parentIds: Iterable<string>) => void
  runMutationWithLayout: <T>(
    operation: () => T | Promise<T>,
    fallbackId?: string
  ) => Promise<MutationWithLayout<T>>
  subscribeToGraph: () => void
}

/** A previewing canvas, derived from the editor's canonical view input. */
export type PlayState = Omit<Extract<CanvasView, { id: 'play' }>, 'id'>
