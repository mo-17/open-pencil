import { graphOf } from '#core/figma-api/graph'

import { uniq } from 'es-toolkit/array'
import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import { parseFontStyle, standardStyleName } from '@open-pencil/scene-graph/font-style'

import { DEFAULT_FONT_FAMILY } from '#core/constants'
import type { FigmaAPI } from '#core/figma-api'
import { OpenPencilAPI } from '#core/openpencil-api'
import { fontManager } from '#core/text/font/manager'
import { lowcodeTextProjection, type LowcodeTextContentKind } from '#core/text/lowcode'
import {
  requiredNodeFontFaceUsages,
  type NodeFontFace,
  type NodeFontScope
} from '#core/text/requirements/collect'
import {
  fontFaceDemand,
  fontResolver,
  type FontCandidateSource,
  type FontResolutionState
} from '#core/text/resolver'
import { defineTool, nodeNotFound } from '#core/tools/schema'

export type FontAssignment = 'match' | 'partial' | 'mismatch' | 'not_checked'
export type FontCheckStatus =
  | 'effective'
  | 'degraded'
  | 'pending'
  | 'failed'
  | 'exhausted'
  | 'unverifiable'
  | 'mismatch'
export type FontFaceMode =
  | 'exact'
  | 'synthesized'
  | 'substituted'
  | 'pending'
  | 'unavailable'
  | 'unverified'
export type NodeFontReadiness = 'ready' | 'substituted' | 'pending' | 'exhausted' | 'unavailable'

export interface FontFaceCheck extends NodeFontFace {
  scopes: NodeFontScope[]
  exactLoaded: boolean
  familyLoaded: boolean
  mode: FontFaceMode
  resolution: {
    state: FontResolutionState
    source?: FontCandidateSource
    candidate?: { family: string; style: string; source: FontCandidateSource }
    error?: string
  }
}

export interface FontRenderingCheckResult {
  id: string
  name: string
  nodeType: 'TEXT' | 'BUTTON' | 'INPUT' | 'TEXTAREA'
  contentKind: 'text' | LowcodeTextContentKind
  textPreview: string
  authored: { family: string; style: string }
  expected: { family?: string; style?: string } | null
  assignment: FontAssignment
  status: FontCheckStatus
  renderStatus: Exclude<FontCheckStatus, 'mismatch'>
  readiness: NodeFontReadiness
  effective: boolean | null
  exactFacesLoaded: boolean
  faces: FontFaceCheck[]
  caveats: string[]
}

function fontRenderingNodeType(node: SceneNode): FontRenderingCheckResult['nodeType'] {
  if (node.type === 'BUTTON' || node.type === 'INPUT' || node.type === 'TEXTAREA') return node.type
  return 'TEXT'
}

function sameFamily(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase()
}

function canonicalStyle(style: string): string {
  const parsed = parseFontStyle(style)
  return standardStyleName(parsed.weight, parsed.italic)
}

function expectedFont(family?: string, style?: string): FontRenderingCheckResult['expected'] {
  if (!family && !style) return null
  return {
    ...(family ? { family } : {}),
    ...(style ? { style: canonicalStyle(style) } : {})
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function faceMode(
  readiness: NodeFontReadiness,
  exactLoaded: boolean,
  familyLoaded: boolean
): FontFaceMode {
  if (exactLoaded) return 'exact'
  if (readiness === 'unavailable') return 'unverified'
  if (readiness === 'pending') return 'pending'
  if (readiness === 'substituted') return 'substituted'
  if (readiness === 'ready' && familyLoaded) return 'synthesized'
  return 'unavailable'
}

function assignmentFor(
  faces: NodeFontFace[],
  expectedFamily?: string,
  expectedStyle?: string
): FontAssignment {
  if (!expectedFamily && !expectedStyle) return 'not_checked'
  const normalizedStyle = expectedStyle ? canonicalStyle(expectedStyle) : undefined
  const matches = faces.map(
    (face) =>
      (!expectedFamily || sameFamily(face.family, expectedFamily)) &&
      (!normalizedStyle || face.style === normalizedStyle)
  )
  if (matches.every(Boolean)) return 'match'
  return matches.some(Boolean) ? 'partial' : 'mismatch'
}

function renderStatus(
  readiness: NodeFontReadiness,
  faces: FontFaceCheck[]
): Exclude<FontCheckStatus, 'mismatch'> {
  if (readiness === 'unavailable') return 'unverifiable'
  if (readiness === 'pending') return 'pending'
  if (readiness === 'substituted') return 'degraded'
  if (readiness === 'exhausted') {
    return faces.some((face) => face.resolution.state === 'failed') ? 'failed' : 'exhausted'
  }
  return faces.every((face) => face.exactLoaded) ? 'effective' : 'degraded'
}

function checkCaveats(
  assignment: FontAssignment,
  status: FontCheckStatus,
  readiness: NodeFontReadiness
): string[] {
  const caveats: string[] = []
  if (assignment === 'partial' || assignment === 'mismatch') {
    caveats.push(
      'The expected font is not assigned to every base/style-run scope in this text projection.'
    )
  }
  if (readiness === 'unavailable') {
    caveats.push(
      'No live CanvasKit renderer is attached; run this through a connected OpenPencil app.'
    )
  } else if (readiness === 'pending') {
    caveats.push(
      'Font resolution is still pending; call check_font again after the renderer settles.'
    )
  } else if (readiness === 'substituted') {
    caveats.push(
      'The requested font family is unavailable; CanvasKit is rendering with the default fallback font.'
    )
  } else if (status === 'degraded') {
    caveats.push(
      'At least one exact style is unavailable; CanvasKit is synthesizing weight or slant from another loaded face in the same family.'
    )
  } else if (readiness === 'exhausted') {
    caveats.push('The renderer could not resolve every requested face or required glyph.')
  }
  if (readiness === 'ready') {
    caveats.push(
      'Glyph coverage is resolved, but CanvasKit does not expose which fallback family shaped each glyph.'
    )
  }
  return caveats
}

/** Shared single-node inspection used by `check_font` and the bounded
 * document audit. Lowcode control text is projected through the same text model
 * the CanvasKit renderer uses, while every other non-TEXT node is rejected. */
export function inspectNodeFontRendering(
  figma: FigmaAPI,
  id: string,
  expectedFamily?: string,
  expectedStyle?: string
): FontRenderingCheckResult | { error: string } {
  const rawNode = graphOf(figma).getNode(id)
  if (!rawNode) return nodeNotFound(id)
  const projection = lowcodeTextProjection(rawNode)
  const node = projection?.node ?? rawNode
  if (node.type !== 'TEXT') {
    return {
      error: `Node "${id}" is not a text node or text-capable lowcode control`
    }
  }

  const readiness = figma.getNodeFontReadiness(rawNode.id)
  const requiredFaceUsages = requiredNodeFontFaceUsages(node)
  const requiredFaces = requiredFaceUsages.map(({ family, style }) => ({
    family,
    style
  }))
  const faces: FontFaceCheck[] = requiredFaceUsages.map((face) => {
    const exactLoaded = fontManager.isStyleLoaded(face.family, face.style)
    const familyLoaded = fontManager.isLoaded(face.family)
    const snapshot = fontResolver.state(fontFaceDemand(face.family, face.style, node.text))
    let source = snapshot.source
    if (exactLoaded && snapshot.state !== 'loaded') source = 'registered'
    else if (exactLoaded) source ??= 'registered'
    return {
      ...face,
      scopes: face.scopes,
      exactLoaded,
      familyLoaded,
      mode: faceMode(readiness, exactLoaded, familyLoaded),
      resolution: {
        state: exactLoaded ? 'loaded' : snapshot.state,
        ...(source ? { source } : {}),
        ...(snapshot.candidate
          ? {
              candidate: {
                family: snapshot.candidate.family,
                style: snapshot.candidate.style,
                source: snapshot.candidate.source
              }
            }
          : {}),
        ...(snapshot.error === undefined ? {} : { error: errorMessage(snapshot.error) })
      }
    }
  })
  const assignment = assignmentFor(requiredFaces, expectedFamily, expectedStyle)
  const rendererStatus = renderStatus(readiness, faces)
  const status: FontCheckStatus =
    assignment === 'partial' || assignment === 'mismatch' ? 'mismatch' : rendererStatus
  let effective: boolean | null = true
  if (status === 'mismatch' || status === 'failed' || status === 'exhausted') {
    effective = false
  } else if (status === 'pending' || status === 'unverifiable') {
    effective = null
  }
  const expected = expectedFont(expectedFamily, expectedStyle)
  return {
    id: rawNode.id,
    name: rawNode.name,
    nodeType: fontRenderingNodeType(rawNode),
    contentKind: projection?.contentKind ?? 'text',
    textPreview: node.text.length > 80 ? `${node.text.slice(0, 77)}...` : node.text,
    authored: {
      family: node.fontFamily || DEFAULT_FONT_FAMILY,
      style: standardStyleName(node.fontWeight || 400, node.italic)
    },
    expected,
    assignment,
    status,
    renderStatus: rendererStatus,
    readiness,
    effective,
    exactFacesLoaded: faces.every((face) => face.exactLoaded),
    faces,
    caveats: checkCaveats(assignment, status, readiness)
  }
}

export const checkFont = defineTool({
  name: 'check_font',
  description:
    'Verify whether a text node or visible lowcode BUTTON/INPUT/TEXTAREA font is actually effective in the live CanvasKit renderer. ' +
    'Reports base and style-run assignments, exact face loading, resolver source, synthesized-style ' +
    'degradation, pending/exhausted glyph coverage, and optional expected family/style matching. ' +
    'A pending or renderer-unavailable result is never reported as success; call again when pending.',
  params: {
    id: {
      type: 'string',
      description: 'TEXT or text-capable lowcode BUTTON/INPUT/TEXTAREA node ID',
      required: true
    },
    expected_family: {
      type: 'string',
      description: 'Optional font family expected across the node and all styled ranges'
    },
    expected_style: {
      type: 'string',
      description: 'Optional font style expected across the node and all styled ranges'
    }
  },
  execute: (figma, args) =>
    inspectNodeFontRendering(figma, args.id, args.expected_family, args.expected_style)
})

export const getFontStatus = defineTool({
  name: 'get_font_status',
  description:
    'Report whether fonts used on the current page are faithfully available. Returns requested ' +
    'faces, their loaded source, active substitutions, why an installed face could not be ' +
    'loaded, and affected nodes.',
  execution: { kind: 'sync', mutation: 'none' },
  exposure: { webmcp: false },
  input: v.strictObject({
    family: v.optional(v.pipe(v.string(), v.description('Filter by family name (substring)')))
  }),
  execute: (figma, { family }) => {
    const status = new OpenPencilAPI(figma).getFontStatus()
    if (!family) return status
    const query = family.toLowerCase()
    const matches = (face: { family: string }) => face.family.toLowerCase().includes(query)
    const issues = status.issues.filter(matches)
    return { faithful: issues.length === 0, faces: status.faces.filter(matches), issues }
  }
})

export const listFonts = defineTool({
  name: 'list_fonts',
  description:
    'List fonts used by TEXT and visible lowcode BUTTON/INPUT/TEXTAREA content in the current page.',
  execution: { kind: 'sync', mutation: 'none' },
  exposure: { webmcp: false },
  input: v.strictObject({
    family: v.optional(v.pipe(v.string(), v.description('Filter by family name (substring)')))
  }),
  execute: (figma, args) => {
    const fonts = new Map<string, Set<number>>()
    const page = figma.currentPage
    page.findAll((node) => {
      const raw = graphOf(figma).getNode(node.id)
      if (!raw) return false
      const textNode = lowcodeTextProjection(raw)?.node ?? raw
      if (textNode.type === 'TEXT') {
        const key = textNode.fontFamily
        if (!fonts.has(key)) fonts.set(key, new Set())
        fonts.get(key)?.add(textNode.fontWeight)
      }
      return false
    })
    let result = [...fonts.entries()].map(([family, weights]) => ({
      family,
      weights: [...weights].sort((a, b) => a - b)
    }))
    if (args.family) {
      const q = args.family.toLowerCase()
      result = result.filter((font) => font.family.toLowerCase().includes(q))
    }
    return { count: result.length, fonts: result }
  }
})

export const listAvailableFonts = defineTool({
  name: 'list_available_fonts',
  description:
    'List font families the host can render: installed, bundled, and online families. ' +
    'Use this to discover what fonts are available to set on a text node — distinct from ' +
    'get_font_status, which reports the faces used on the page.',
  execution: { kind: 'async', mutation: 'none' },
  exposure: { webmcp: false },
  input: v.strictObject({
    family: v.optional(
      v.pipe(v.string(), v.description('Filter by family name (substring, case-insensitive)'))
    )
  }),
  execute: async (figma, args) => {
    const fonts = await figma.listAvailableFontsAsync()
    let families = uniq(fonts.map((font) => font.fontName.family))
    if (args.family) {
      const q = args.family.toLowerCase()
      families = families.filter((family) => family.toLowerCase().includes(q))
    }
    families.sort((a, b) => a.localeCompare(b))
    return { count: families.length, fonts: families }
  }
})
