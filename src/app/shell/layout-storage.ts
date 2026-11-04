import { clamp } from 'es-toolkit'
import * as v from 'valibot'

import { IS_BROWSER } from '@open-pencil/core/constants'

import { remToPx } from './root-font-size'

const EDITOR_LAYOUT_KEY = 'open-pencil:editor-layout'
const PREVIEW_PANEL_DEFAULT = 20
/**
 * The left panel's share of the window, in percent, when the editor first opens at the default
 * interface size; a larger interface widens it by the same factor.
 */
const DEFAULT_LEFT_PANEL = 18
/** The root font size the left panel's share is set for. */
const DEFAULT_REM_PX = 16
/**
 * How wide the right panel opens, in rem, whatever the window's width: wide enough for its fields
 * and the AI chat at the interface size, without growing on a large screen as a share would.
 */
const DEFAULT_RIGHT_PANEL_REM = 16
/** The window width a layout is made for before there is a window, as in tests. */
const NOMINAL_WINDOW_WIDTH = 1280

/** Left panel, canvas, and right panel, in percent of the window, as the splitter takes them. */
function defaultEditorLayout(): number[] {
  const width = IS_BROWSER && window.innerWidth > 0 ? window.innerWidth : NOMINAL_WINDOW_WIDTH
  // Within the panels' own limits in EditorWorkspace.vue.
  const left = clamp((DEFAULT_LEFT_PANEL * remToPx(1)) / DEFAULT_REM_PX, 10, 30)
  const right = clamp((remToPx(DEFAULT_RIGHT_PANEL_REM) / width) * 100, 10, 30)
  return [left, 100 - left - right, right]
}

const editorLayoutSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.union([
    v.strictTuple([v.number(), v.number(), v.number()]),
    v.strictTuple([v.number(), v.number(), v.number(), v.number()])
  ])
)

export function loadEditorLayout(): number[] {
  if (!IS_BROWSER) return defaultEditorLayout()
  try {
    const parsed = v.safeParse(editorLayoutSchema, window.localStorage.getItem(EDITOR_LAYOUT_KEY))
    return parsed.success ? parsed.output : defaultEditorLayout()
  } catch {
    return defaultEditorLayout()
  }
}

/** Default size for the lowcode preview panel when first shown. */
export function previewPanelDefaultSize(saved: number[]): number {
  const value = saved.length === 4 ? saved[3] : PREVIEW_PANEL_DEFAULT
  return typeof value === 'number' && value >= 2 && value <= 50 ? value : PREVIEW_PANEL_DEFAULT
}

/**
 * Scale the three editor panels into the space left by the optional preview.
 * Legacy three-panel layouts sum to 100; passing them unchanged alongside a
 * new 20% preview makes Reka normalize a 120% layout and logs a warning.
 */
export function editorPanelDefaultSizes(
  saved: number[],
  includePreview: boolean
): [number, number, number] {
  const defaults = defaultEditorLayout()
  const base = [saved[0] ?? defaults[0], saved[1] ?? defaults[1], saved[2] ?? defaults[2]] as [
    number,
    number,
    number
  ]
  const total = base.reduce((sum, size) => sum + size, 0)
  const available = includePreview ? 100 - previewPanelDefaultSize(saved) : 100
  if (Math.abs(total - available) < 0.001) return base
  if (total <= 0)
    return defaultEditorLayout().map((size) => (size / 100) * available) as [number, number, number]
  return base.map((size) => (size / total) * available) as [number, number, number]
}

export function saveEditorLayout(layout: number[]): void {
  if (!IS_BROWSER) return
  window.localStorage.setItem(EDITOR_LAYOUT_KEY, JSON.stringify(layout))
}
