import type { IRDocStateDecl, IRStateDecl, IRServerWorkflow, IRWarning } from '#compiler/ir/types'

import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import type { EventName, SceneGraph, SceneNode, WorkflowDef } from '@open-pencil/scene-graph'

export const EMPTY_SCOPE: ReadonlySet<string> = new Set()

export const EMPTY_DOCSTATES: ReadonlyMap<string, IRDocStateDecl> = new Map()

export const EMPTY_WORKFLOWS: ReadonlyMap<string, WorkflowDef> = new Map()

export const EMPTY_SERVER_WORKFLOWS: ReadonlyMap<string, IRServerWorkflow> = new Map()

export interface ResolveCtx {
  backendApplication?: BackendApplicationSpecV1
  node: SceneNode
  eventName: EventName
  states: Map<string, IRStateDecl>
  warnings: IRWarning[]
  docStates: ReadonlyMap<string, IRDocStateDecl>
  docStateWrites: Set<string> | undefined
  inScope: ReadonlySet<string>
  docStateReads: Set<string> | undefined
  /** Phase 3 §10 v4: document-level named workflows, for `callWorkflow`. */
  workflows: ReadonlyMap<string, WorkflowDef>
  /** Validated server workflows keyed by id for client invocation checks. */
  serverWorkflows: ReadonlyMap<string, IRServerWorkflow>
  /** Optional graph access lets target-bearing actions diagnose stale node and
   *  track references without coupling the emitter to SceneGraph. */
  graph?: Pick<SceneGraph, 'getNode'>
  /** Phase 3 §10 v4: ids of workflows currently being expanded (cycle guard). */
  workflowStack: string[]
}

export type PayloadExpressionScope = Pick<
  ResolveCtx,
  'node' | 'eventName' | 'states' | 'inScope' | 'docStates' | 'docStateReads' | 'warnings'
>
