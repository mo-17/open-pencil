import { toolNumber } from './number'
export { toolNumber } from './number'
/**
 * Tool definition schema.
 *
 * Native Valibot inputs and execution capabilities are owned by each tool.
 * Adapters consume these contracts rather than maintaining transport-specific schemas.
 */

import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import type { Editor } from '#core/editor'
import type { FigmaAPI, FigmaNodeProxy } from '#core/figma-api'
import type { MotionAnimationExportResult, MotionExportProgress } from '#core/io/motion-export'
import type { ModuleDefinition } from '#core/plugins'

import { legacyToolInput } from './legacy-schema'

export type ParamType = 'string' | 'number' | 'boolean' | 'color' | 'string[]' | 'object' | 'array'

export interface ParamDef {
  type: ParamType
  description: string
  required?: boolean
  default?: unknown
  enum?: string[]
  min?: number
  max?: number
  /** Nested fields for a structured object parameter. Omit for an arbitrary JSON object. */
  properties?: Record<string, ParamDef>
  /** Item schema for a structured array parameter. Omit for arbitrary JSON values. */
  items?: ParamDef
  /** Preserve unknown object keys in addition to declared properties. Defaults to false. */
  additionalProperties?: boolean
  minItems?: number
  maxItems?: number
}

/** Phase 3 §3.v2: optional editor context for tools that need to push
 *  undo entries. Only the 3 lowcode mutate tools opt in today; CLI / MCP
 *  / fixture call sites pass nothing and the tool falls back to the
 *  legacy `figma.graph.updateNode` path (no undo). */
export interface ToolCtx {
  /** AI SDK call identity for host lifecycle and preview ownership. */
  toolCallId?: string
  editor?: Editor
  /** Host-visible module definitions. Existing nodes keep using this registry even
   *  when installation policy prevents new instances from being created. */
  moduleRegistry?: {
    getModule: (pluginId: string, moduleType: string) => ModuleDefinition | undefined
    listModules: () => readonly ModuleDefinition[]
  }
  /** Optional host installation/enablement gate for discovery and creation only. */
  canCreateModule?: (pluginId: string, moduleType: string) => boolean
  /** Request-scoped cancellation propagated by AI and MCP adapters. */
  signal?: AbortSignal
  /** Host already owns the page-scoped post-tool layout pass. */
  deferLayout?: boolean
  /** Long-running tools report bounded, serializable progress through the active adapter. */
  onProgress?: (progress: MotionExportProgress) => void
  /** App hosts can commit an animation artifact through their native/browser save surface. */
  saveMotionExport?: (
    result: MotionAnimationExportResult,
    suggestedName: string,
    signal?: AbortSignal
  ) => Promise<boolean>
}

type ResolvedType<T extends ParamDef> = T['type'] extends 'string'
  ? string
  : T['type'] extends 'number'
    ? number
    : T['type'] extends 'boolean'
      ? boolean
      : T['type'] extends 'color'
        ? string
        : T['type'] extends 'string[]'
          ? string[]
          : T['type'] extends 'object'
            ? T extends { properties: infer P extends Record<string, ParamDef> }
              ? ResolvedParams<P> &
                  (T extends { additionalProperties: true } ? Record<string, unknown> : object)
              : Record<string, unknown>
            : T['type'] extends 'array'
              ? T extends { items: infer I extends ParamDef }
                ? ResolvedType<I>[]
                : unknown[]
              : never

type ResolvedParams<P extends Record<string, ParamDef>> = {
  [K in keyof P as P[K]['required'] extends true ? K : never]: ResolvedType<P[K]>
} & {
  [K in keyof P as P[K]['required'] extends true ? never : K]?: ResolvedType<P[K]>
}
import type { FigmaFontNameInput } from '#core/figma-api/fonts/names'

export type ToolCapability =
  | 'document:read'
  | 'document:write'
  | 'filesystem:read'
  | 'filesystem:write'
  | 'network:access'
  | 'code:execute'
  | 'settings:read'
  | 'settings:write'

export type ToolExecution =
  | { kind: 'sync'; mutation: 'none' | 'view' | 'properties' | 'document' }
  | { kind: 'async'; mutation: 'none' | 'view' | 'document' }

export type ToolInterface = 'mcp' | 'ai' | 'webmcp'
export type ToolExposure = Partial<Record<ToolInterface, boolean>>

interface ToolMetadata {
  name: string
  description: string
  execution: ToolExecution
  /** Interface inclusion defaults to true; execution support and user permissions remain separate. */
  exposure: ToolExposure
  capabilities: readonly ToolCapability[]
  availability: 'default' | 'eval'
}

export interface ToolDef extends ToolMetadata {
  input:
    | v.ObjectSchema<v.ObjectEntries, undefined>
    | v.StrictObjectSchema<v.ObjectEntries, undefined>
  /** Retained fork declarations are normalized once into the native input contract. */
  params: Record<string, ParamDef>
  readonly changesDocument: boolean
  /** Derived from execution metadata, never declared independently by a tool. */
  readonly mutates: boolean
  /**
   * Loads the fonts the call's text edits need, as a Figma plugin loads them before it edits
   * text; rejects when one cannot load. Every executor awaits it before `execute`, so a
   * synchronous tool still edits in one step.
   */
  loadFonts: (figma: FigmaAPI, args: Record<string, unknown>) => Promise<void>
  execute: (figma: FigmaAPI, args: Record<string, unknown>, ctx?: ToolCtx) => unknown
}

type ToolDefinitionMetadata = Omit<ToolMetadata, 'exposure' | 'capabilities' | 'availability'> &
  Partial<Pick<ToolMetadata, 'exposure' | 'capabilities' | 'availability'>>

type NativeToolDefinition<P extends v.ObjectEntries, R> = ToolDefinitionMetadata & {
  input: v.ObjectSchema<P, undefined> | v.StrictObjectSchema<P, undefined>
  fonts?: (
    figma: FigmaAPI,
    args: v.InferOutput<v.ObjectSchema<P, undefined> | v.StrictObjectSchema<P, undefined>>
  ) => FigmaFontNameInput[]
  execution: ToolExecution & (R extends PromiseLike<unknown> ? { kind: 'async' } : unknown)
  execute: (
    figma: FigmaAPI,
    args: v.InferOutput<v.ObjectSchema<P, undefined> | v.StrictObjectSchema<P, undefined>>,
    ctx?: ToolCtx
  ) => R
}
type LegacyToolDefinition<P extends Record<string, ParamDef>> = {
  fonts?: (figma: FigmaAPI, args: ResolvedParams<P>) => FigmaFontNameInput[]
  name: string
  description: string
  params: P
  mutates?: boolean
  changesDocument?: boolean
  execution?: ToolExecution
  exposure?: ToolExposure
  capabilities?: readonly ToolCapability[]
  availability?: ToolMetadata['availability']
  execute: (figma: FigmaAPI, args: ResolvedParams<P>, ctx?: ToolCtx) => unknown
}

export function defineTool<P extends v.ObjectEntries, R>(def: NativeToolDefinition<P, R>): ToolDef
export function defineTool<P extends Record<string, ParamDef>>(
  def: LegacyToolDefinition<P>
): ToolDef
export function defineTool(
  def:
    | NativeToolDefinition<v.ObjectEntries, unknown>
    | LegacyToolDefinition<Record<string, ParamDef>>
): ToolDef {
  const fonts = def.fonts as
    | ((figma: FigmaAPI, args: Record<string, unknown>) => FigmaFontNameInput[])
    | undefined
  const legacy = 'params' in def
  const input = legacy ? legacyToolInput(def.params) : def.input
  let mutation: ToolExecution['mutation'] = 'none'
  if (legacy) {
    if (def.mutates) mutation = 'view'
    if (def.changesDocument ?? def.mutates === true) mutation = 'document'
  }
  const execution: ToolExecution = def.execution ?? { kind: 'async', mutation }
  const changesDocument = toolChangesDocument({ execution })
  return {
    ...def,
    input,
    params: legacy ? def.params : {},
    execution,
    // Legacy extensions have not been reviewed for the browser-native interface.
    exposure: legacy ? { ...def.exposure, webmcp: false } : (def.exposure ?? {}),
    capabilities: def.capabilities ?? [changesDocument ? 'document:write' : 'document:read'],
    availability: def.availability ?? 'default',
    changesDocument,
    get mutates() {
      return execution.mutation !== 'none'
    },
    async loadFonts(figma, args) {
      if (!fonts) return
      // Wrong arguments are for `execute` to report.
      const parsed = v.safeParse(input, args)
      if (!parsed.success) return
      for (const font of fonts(figma, parsed.output)) await figma.loadFontAsync(font)
    },
    execute: (figma, args, ctx) =>
      (def.execute as ToolDef['execute'])(figma, parseToolArgs(def.name, input, args), ctx)
  }
}

/**
 * Every tool run goes through here, so a wrong call from AI chat, the CLI, or WebMCP names the
 * tool and lists each problem with its argument, as `v.summarize` formats them. MCP clients get
 * the MCP SDK's own report, which validates the same schema before the handler runs. Inputs are
 * strict objects, so a misspelled or mis-nested argument fails here instead of being dropped.
 */
export function parseToolArgs<S extends v.GenericSchema>(
  name: string,
  schema: S,
  args: unknown
): v.InferOutput<S> {
  const result = v.safeParse(schema, args)
  if (result.success) return result.output
  throw new Error(`Invalid arguments for ${name}:\n${v.summarize(result.issues)}`)
}

export function toolChangesDocument(def: Pick<ToolDef, 'execution'>): boolean {
  return def.execution.mutation === 'properties' || def.execution.mutation === 'document'
}

export function isToolExposed(def: Pick<ToolDef, 'exposure'>, target: ToolInterface): boolean {
  return def.exposure[target] !== false
}

export function isAtomicTool(def: ToolDef): boolean {
  return def.execution.kind === 'sync' && def.execution.mutation === 'properties'
}

export class NodeNotFoundError extends Error {
  constructor(id: string) {
    super(`Node not found: ${id}`)
    this.name = 'NodeNotFoundError'
  }
}

export function requireNode(figma: FigmaAPI, id: string): ReturnType<FigmaAPI['getNodeById']> {
  const node = figma.getNodeById(id)
  if (!node) throw new NodeNotFoundError(id)
  return node
}

export function requireNodes(figma: FigmaAPI, ids: ReadonlyArray<string>): FigmaNodeProxy[] | null {
  const nodes: FigmaNodeProxy[] = []
  for (const id of ids) {
    const node = figma.getNodeById(id)
    if (!node) return null
    nodes.push(node)
  }
  return nodes
}

/** A tool's answer when the operation it wraps throws: the error's message for the caller. */
export function toolFailure(error: unknown): { error: string } {
  return { error: error instanceof Error ? error.message : String(error) }
}

export function nodeNotFound(id: string): { error: string } {
  return { error: `Node "${id}" not found` }
}

export function getRawNodeOrError(
  figma: FigmaAPI,
  id: string
): { node: SceneNode } | { error: string } {
  const node = figma.graph.getNode(id)
  return node ? { node } : nodeNotFound(id)
}

export function nodeToResult(node: FigmaNodeProxy, maxDepth?: number): Record<string, unknown> {
  return node.toJSON(maxDepth)
}

export function nodeSummary(node: FigmaNodeProxy): {
  id: string
  name: string
  type: string
} {
  return { id: node.id, name: node.name, type: node.type }
}

export const nodeIdInputSchema = v.pipe(v.string(), v.description('Node ID'))
export const nodeInputSchema = v.strictObject({ id: nodeIdInputSchema })
export const nodeComparisonInputSchema = v.strictObject({
  from: v.pipe(v.string(), v.description('Source node ID')),
  to: v.pipe(v.string(), v.description('Target node ID'))
})

export function nodeTraversalInput(depthDescription: string) {
  return v.strictObject({
    id: nodeIdInputSchema,
    depth: v.optional(toolNumber(v.pipe(v.number(), v.description(depthDescription))))
  })
}
export const positionInputs = {
  x: toolNumber(v.pipe(v.number(), v.description('X position in the parent, or on the page'))),
  y: toolNumber(v.pipe(v.number(), v.description('Y position in the parent, or on the page')))
}

export const optionalPositionInputs = {
  x: v.optional(toolNumber(v.pipe(v.number(), v.description('X position')))),
  y: v.optional(toolNumber(v.pipe(v.number(), v.description('Y position'))))
}
