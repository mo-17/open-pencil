import type { ActionDef, SceneNode, ServerActionDef, WorkflowDef } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import type { LegacyBackendGraph } from '../legacy-supabase'
import { propertyBag } from './diagnostics'

export interface LegacyUsage {
  actions: ActionDef[]
  listQueries: { table: string }[]
  storageUploads: { bucket: string }[]
}

export function collectLegacyUsage(graph: LegacyBackendGraph): LegacyUsage {
  const actions: ActionDef[] = []
  const listQueries: { table: string }[] = []
  const storageUploads: { bucket: string }[] = []
  for (const node of graph.getAllNodes()) {
    for (const chain of Object.values(node.events ?? {})) appendAll(actions, chain)
    if (node.type === 'LIST') {
      const props = propertyBag(node.interactiveProps)
      const source = propertyBag(props?.dataSourceRef)
      const query = propertyBag(source?.query)
      if (source?.kind === 'supabaseQuery' && typeof query?.table === 'string') {
        listQueries.push({ table: query.table })
      }
    }
    if (node.type === 'INPUT') {
      const props = propertyBag(node.interactiveProps)
      const upload = propertyBag(props?.upload)
      if (typeof upload?.bucket === 'string') storageUploads.push({ bucket: upload.bucket })
    }
  }
  return { actions, listQueries, storageUploads }
}

function walkClientActions(
  actions: readonly ActionDef[],
  workflows: ReadonlyMap<string, WorkflowDef>,
  active: Set<string>,
  visit: (action: ActionDef) => void
): void {
  for (const action of actions) {
    visit(action)
    if (action.kind === 'condition' || action.kind === 'confirm') {
      walkClientActions(action.consequent, workflows, active, visit)
      walkClientActions(action.alternate ?? [], workflows, active, visit)
    } else if (action.kind === 'callWorkflow' && action.workflowId) {
      const workflow = workflows.get(action.workflowId)
      if (workflow && !active.has(workflow.id)) {
        active.add(workflow.id)
        walkClientActions(workflow.actions, workflows, active, visit)
        active.delete(workflow.id)
      }
    } else if (
      action.kind === 'apiCall' ||
      action.kind === 'backendRequest' ||
      action.kind === 'backendCommand' ||
      action.kind === 'backendCommandRecovery' ||
      action.kind === 'supabaseQuery' ||
      action.kind === 'supabaseMutation' ||
      action.kind === 'invokeServerWorkflow'
    ) {
      walkClientActions(action.onSuccess ?? [], workflows, active, visit)
      walkClientActions(action.onError ?? [], workflows, active, visit)
    }
  }
}

export function walkServerActions(
  actions: readonly ServerActionDef[],
  visit: (action: ServerActionDef) => void
): void {
  for (const action of actions) {
    visit(action)
    if (action.kind === 'condition') {
      walkServerActions(action.consequent, visit)
      walkServerActions(action.alternate ?? [], visit)
    }
  }
}

export function inspectClientRequirements(
  root: SceneNode | undefined,
  usage: LegacyUsage,
  configured: boolean
): { usesAuth: boolean; invokesServer: boolean; workflows: ReadonlyMap<string, WorkflowDef> } {
  const workflows = new Map((root?.lowcodeWorkflows ?? []).map((entry) => [entry.id, entry]))
  let usesAuth = configured
  let invokesServer = false
  walkClientActions(usage.actions, workflows, new Set(), (action) => {
    if (action.kind === 'supabaseAuth') usesAuth = true
    if (action.kind === 'invokeServerWorkflow') invokesServer = true
  })
  return { usesAuth, invokesServer, workflows }
}
