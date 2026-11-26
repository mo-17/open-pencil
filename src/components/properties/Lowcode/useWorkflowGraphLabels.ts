import { compact } from 'es-toolkit/array'

import { useMessages } from '@open-pencil/vue/i18n'

import type {
  WorkflowGraphEdge,
  WorkflowGraphEntrypoint,
  WorkflowGraphIssue,
  WorkflowGraphNode
} from '@/app/lowcode/workflow-graph'

import { graphMapEdgeBranchKind, graphMapEdgeBranchLabel } from './workflow-graph-map-search'

export function useWorkflowGraphLabels(getNodes: () => readonly WorkflowGraphNode[]) {
  const panels = useMessages('panels')

  function entrypointLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowEntryCountOne({ count })
      : panels.value.lowcodeWorkflowEntryCountMany({ count })
  }

  function workflowCountLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowCountOne({ count })
      : panels.value.lowcodeWorkflowCountMany({ count })
  }

  function actionCountLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowActionCountOne({ count })
      : panels.value.lowcodeWorkflowActionCountMany({ count })
  }

  function callCountLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowCallCountOne({ count })
      : panels.value.lowcodeWorkflowCallCountMany({ count })
  }

  function graphNodeCountLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowGraphNodeCountOne({ count })
      : panels.value.lowcodeWorkflowGraphNodeCountMany({ count })
  }

  function graphEdgeCountLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowGraphEdgeCountOne({ count })
      : panels.value.lowcodeWorkflowGraphEdgeCountMany({ count })
  }

  function graphIssueCountLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowGraphIssueCountOne({ count })
      : panels.value.lowcodeWorkflowGraphIssueCountMany({ count })
  }

  function graphArgIssueCountLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowGraphArgIssueCountOne({ count })
      : panels.value.lowcodeWorkflowGraphArgIssueCountMany({ count })
  }

  function graphCycleCountLabel(count: number): string {
    return count === 1
      ? panels.value.lowcodeWorkflowGraphCycleCountOne({ count })
      : panels.value.lowcodeWorkflowGraphCycleCountMany({ count })
  }

  function workflowGraphNodeName(workflowId: string): string {
    return getNodes().find((node) => node.id === workflowId)?.name ?? workflowId
  }

  function graphMapNodeJumpLabel(nodeName: string): string {
    return panels.value.lowcodeWorkflowGraphNodeJump({ name: nodeName })
  }

  function graphMapEdgeJumpLabel(edge: WorkflowGraphEdge): string {
    return panels.value.lowcodeWorkflowGraphTargetJump({
      target: edge.toName ?? edge.toId,
      source: edge.fromName
    })
  }

  function graphMapMissingEdgeLabel(edge: WorkflowGraphEdge): string {
    return panels.value.lowcodeWorkflowGraphMissingCall({
      workflowId: edge.toId,
      source: edge.fromName
    })
  }

  function graphMapMissingEdgeSourceJumpLabel(edge: WorkflowGraphEdge): string {
    return panels.value.lowcodeWorkflowGraphMissingFixJump({
      source: edge.fromName,
      workflowId: edge.toId
    })
  }

  function graphMapEdgeSourceActionJumpLabel(edge: WorkflowGraphEdge): string {
    return panels.value.lowcodeWorkflowGraphEdgeActionJump({
      source: edge.fromName,
      actionId: edge.actionId,
      path: edge.actionPath
    })
  }

  function graphMapEdgeTargetLabel(edge: WorkflowGraphEdge): string {
    return edge.toName ?? edge.toId
  }

  function graphMapEdgePathLabel(edge: WorkflowGraphEdge): string {
    return panels.value.lowcodeWorkflowGraphEdgePath({
      source: edge.fromName,
      target: graphMapEdgeTargetLabel(edge),
      actionId: edge.actionId
    })
  }

  function graphMapEdgeActionLabel(edge: WorkflowGraphEdge): string {
    return panels.value.lowcodeWorkflowGraphAction({ actionId: edge.actionId })
  }

  function graphMapEdgeActionKindLabel(edge: WorkflowGraphEdge): string {
    return panels.value.lowcodeWorkflowGraphKind({ kind: edge.actionKind })
  }

  function graphMapEdgeBranchTitle(edge: WorkflowGraphEdge): string {
    return panels.value.lowcodeWorkflowGraphBranchAt({
      branch: localizedGraphMapEdgeBranchLabel(edge),
      path: edge.actionPath
    })
  }

  function localizedGraphMapEdgeBranchLabel(edge: WorkflowGraphEdge): string {
    switch (graphMapEdgeBranchKind(edge)) {
      case 'root':
        return panels.value.lowcodeWorkflowGraphBranchRoot
      case 'then':
        return panels.value.lowcodeWorkflowGraphBranchThen
      case 'else':
        return panels.value.lowcodeWorkflowGraphBranchElse
      case 'success':
        return panels.value.lowcodeWorkflowGraphBranchSuccess
      case 'error':
        return panels.value.lowcodeWorkflowGraphBranchError
      case 'nested':
        return panels.value.lowcodeWorkflowGraphBranchNested
      default:
        return graphMapEdgeBranchLabel(edge)
    }
  }

  function graphMapIssueTypeLabel(issue: WorkflowGraphIssue): string {
    if (issue.type === 'cycle') return panels.value.lowcodeWorkflowIssueTypeCycle
    return issue.type === 'call-args'
      ? panels.value.lowcodeWorkflowIssueTypeArgs
      : panels.value.lowcodeWorkflowIssueTypeMissing
  }

  function localizedWorkflowGraphIssue(issue: WorkflowGraphIssue): string {
    const copy = issue.i18n
    if (!copy) return issue.message
    switch (copy.code) {
      case 'missing-workflow-call':
        return panels.value.lowcodeWorkflowIssueMissingCall({
          source: copy.sourceName,
          workflowId: copy.workflowId
        })
      case 'missing-workflow-entrypoint':
        return panels.value.lowcodeWorkflowIssueMissingEntrypoint({
          node: copy.nodeName,
          event: copy.eventName,
          workflowId: copy.workflowId
        })
      case 'call-args': {
        const problems = copy.problems
          .map((problem) => {
            if (problem.kind === 'extra')
              return panels.value.lowcodeWorkflowIssueArgExtra({ param: problem.param })
            if (problem.kind === 'missing')
              return panels.value.lowcodeWorkflowIssueArgMissing({ param: problem.param })
            return panels.value.lowcodeWorkflowIssueArgInvalid({ param: problem.param })
          })
          .join(', ')
        return panels.value.lowcodeWorkflowIssueInvalidArgs({
          source: copy.sourceName,
          target: copy.targetName,
          problems
        })
      }
      case 'cycle':
        return panels.value.lowcodeWorkflowIssueCycle({ cycle: copy.names.join(' -> ') })
      default:
        return issue.message
    }
  }

  function graphMapIssueJumpLabel(issue: WorkflowGraphIssue): string {
    const target = issue.targetWorkflowId
      ? workflowGraphNodeName(issue.targetWorkflowId)
      : graphMapEdgeTargetLabelFallback()
    if (issue.actionId)
      return panels.value.lowcodeWorkflowIssueJumpAction({ target, actionId: issue.actionId })
    return panels.value.lowcodeWorkflowIssueJump({
      target,
      message: localizedWorkflowGraphIssue(issue)
    })
  }

  function graphMapEdgeTargetLabelFallback(): string {
    return panels.value.lowcodeWorkflowGraphTo
  }

  function entrypointSourceLabel(entrypoint: WorkflowGraphEntrypoint): string {
    return `${entrypoint.nodeName} ${entrypoint.eventName}`
  }

  function entrypointSourceJumpLabel(entrypoint: WorkflowGraphEntrypoint): string {
    return panels.value.lowcodeWorkflowGraphSourceJump({
      source: entrypointSourceLabel(entrypoint)
    })
  }
  function graphMapIssueTypeSummaryLabel(issues: readonly WorkflowGraphIssue[]): string {
    const missingCount = issues.filter((issue) => issue.type === 'missing-workflow').length
    const argCount = issues.filter((issue) => issue.type === 'call-args').length
    const cycleCount = issues.filter((issue) => issue.type === 'cycle').length
    return compact([
      missingCount > 0
        ? panels.value.lowcodeWorkflowGraphMissingCount({ count: missingCount })
        : '',
      argCount > 0 ? graphArgIssueCountLabel(argCount) : '',
      cycleCount > 0 ? graphCycleCountLabel(cycleCount) : ''
    ]).join(', ')
  }
  function graphMapNodeIssueTitle(nodeName: string, count: number): string {
    return panels.value.lowcodeWorkflowGraphNodeIssues({
      name: nodeName,
      count: graphIssueCountLabel(count)
    })
  }

  return {
    entrypointLabel,
    workflowCountLabel,
    actionCountLabel,
    callCountLabel,
    graphNodeCountLabel,
    graphEdgeCountLabel,
    graphIssueCountLabel,
    workflowGraphNodeName,
    graphMapNodeJumpLabel,
    graphMapEdgeJumpLabel,
    graphMapMissingEdgeLabel,
    graphMapMissingEdgeSourceJumpLabel,
    graphMapEdgeSourceActionJumpLabel,
    graphMapEdgeTargetLabel,
    graphMapEdgePathLabel,
    graphMapEdgeActionLabel,
    graphMapEdgeActionKindLabel,
    graphMapEdgeBranchTitle,
    localizedGraphMapEdgeBranchLabel,
    graphMapIssueTypeLabel,
    localizedWorkflowGraphIssue,
    graphMapIssueJumpLabel,
    entrypointSourceLabel,
    entrypointSourceJumpLabel,
    graphMapIssueTypeSummaryLabel,
    graphMapNodeIssueTitle
  }
}
