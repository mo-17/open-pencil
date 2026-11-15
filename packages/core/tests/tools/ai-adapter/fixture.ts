import { tool } from 'ai'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { ALL_TOOLS, toolsToAI } from '@open-pencil/core/tools'
import { SceneGraph } from '@open-pencil/scene-graph'

type AdapterTool = {
  description: string
  execute(
    args: Record<string, unknown>,
    execution?: { abortSignal?: AbortSignal; toolCallId?: string }
  ): Promise<unknown>
}

type SDKTool = {
  execute(
    args: Record<string, unknown>,
    call: { toolCallId: string; abortSignal?: AbortSignal }
  ): Promise<unknown>
  description: string
}

export interface PageTreeToolResult {
  page: unknown
  children: unknown[]
}

/** Calls a tool as the AI SDK does, with the call's options. */
export function adapterTool(tools: Record<string, unknown>, name: string): AdapterTool {
  const sdkTool = tools[name] as SDKTool
  return {
    description: sdkTool.description,
    execute: (args, execution) =>
      sdkTool.execute(args, {
        ...execution,
        toolCallId: execution?.toolCallId ?? `${name}-call`
      })
  }
}

export function setup() {
  const graph = new SceneGraph()
  const figma = new FigmaAPI(graph)

  const tools = toolsToAI(
    ALL_TOOLS,
    {
      getFigma: () => figma,
      onAfterExecute: () => undefined
    },
    { tool }
  )

  return { graph, figma, tools }
}
