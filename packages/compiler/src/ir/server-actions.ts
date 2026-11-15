/**
 * Framework-neutral IR. Modules under `ir/` MUST NOT import from
 * `adapters/**`; the data flow is one-way (SceneGraph → IR → adapter).
 */
import type { ExprAst } from '@open-pencil/lowcode'

export type IRServerValueSource =
  | { kind: 'env'; name: string }
  | { kind: 'expr'; ast: ExprAst; references: string[] }

export interface IRServerHeader {
  name: string
  value: IRServerValueSource
}

export interface IRServerSupabaseFilter {
  column: string
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'in'
  value: IRServerValueSource
}

export interface IRServerPayloadEntry {
  key: string
  value: IRServerValueSource
}

export interface IRServerHttpRequestAction {
  kind: 'httpRequest'
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  url: IRServerValueSource
  headers?: IRServerHeader[]
  body?: IRServerValueSource
  resultName?: string
}

export interface IRServerSupabaseQueryAction {
  kind: 'supabaseQuery'
  table: string
  columns: string
  filters: IRServerSupabaseFilter[]
  single: boolean
  resultName: string
}

export interface IRServerSupabaseMutationAction {
  kind: 'supabaseMutation'
  operation: 'insert' | 'update' | 'delete' | 'upsert'
  table: string
  payloadEntries?: IRServerPayloadEntry[]
  filters: IRServerSupabaseFilter[]
  resultName?: string
}

export interface IRServerConditionAction {
  kind: 'condition'
  condAst: ExprAst
  references: string[]
  consequent: IRServerAction[]
  alternate?: IRServerAction[]
}

export interface IRServerReturnAction {
  kind: 'return'
  valueAst?: ExprAst
  references: string[]
  status: number
}

export interface IRServerCallWorkflowAction {
  kind: 'callServerWorkflow'
  workflowId: string
  args: IRServerPayloadEntry[]
}

export type IRServerAction =
  | IRServerHttpRequestAction
  | IRServerSupabaseQueryAction
  | IRServerSupabaseMutationAction
  | IRServerConditionAction
  | IRServerReturnAction
  | IRServerCallWorkflowAction

export interface IRServerWorkflow {
  id: string
  name: string
  params: string[]
  actions: IRServerAction[]
}
