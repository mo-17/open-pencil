import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { MAP_PLUGIN_ID } from '@open-pencil/core/plugins'

import { createAITools } from '@/app/ai/tools'
import {
  BUILTIN_PLUGIN_AI_TOOL_NAMES,
  createBuiltinPluginAITools,
  type BuiltinPluginAIBridge,
  type BuiltinPluginAISearchResult
} from '@/app/ai/tools/builtin'
import { createEditorStore } from '@/app/editor/session'

import {
  catalogItem,
  descriptor,
  snapshot,
  installedPlugin,
  toolCatalog,
  executable,
  execute,
  pluginUseInput
} from '#tests/helpers/ai/builtin-plugins/fixture'

let previousWindow: typeof globalThis.window | undefined

beforeEach(() => {
  previousWindow = globalThis.window
  Object.assign(globalThis, { window: { innerWidth: 1200, innerHeight: 800 } })
})

afterEach(() => {
  if (previousWindow) Object.assign(globalThis, { window: previousWindow })
  else Reflect.deleteProperty(globalThis, 'window')
})

describe('built-in plugin AI tool execution', () => {
  test('forwards the original approved execution context to the hidden module executor', async () => {
    const map = catalogItem(MAP_PLUGIN_ID)
    const mapTool = descriptor(MAP_PLUGIN_ID, 'map')
    const currentSnapshot = snapshot([map], [installedPlugin(map, true)])
    let receivedArgs: Record<string, unknown> | undefined
    let receivedExecution: unknown
    const bridge: BuiltinPluginAIBridge = {
      ready: () => Promise.resolve(),
      snapshot: () => currentSnapshot,
      listTools: () => Promise.resolve(toolCatalog([mapTool], 'revision-ready')),
      callTool: (_store, request, _signal, _beforeDispatch, executeModule) => {
        if (!executeModule) throw new Error('Missing approved module executor')
        return executeModule({
          ...request.args,
          plugin_id: request.pluginId,
          module_type: mapTool.contributionId
        })
      }
    }
    const tools = createBuiltinPluginAITools(createEditorStore(), {
      bridge,
      executeModule: async (args, execution) => {
        receivedArgs = args
        receivedExecution = execution
        return { ok: true, created: true }
      }
    })
    const search = executable(tools, BUILTIN_PLUGIN_AI_TOOL_NAMES.search)
    const use = executable(tools, BUILTIN_PLUGIN_AI_TOOL_NAMES.use)
    await execute(search, { query: 'map' })
    const execution = {
      context: { source: 'direct-ai' },
      messages: [{ role: 'user', content: 'add a map' }],
      toolCallId: 'approved-plugin-module'
    }
    let getterCalls = 0
    const forgedArgs = {}
    Object.defineProperty(forgedArgs, 'secret', {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'must not be read'
      }
    })
    await expect(
      use.execute({ ...pluginUseInput(mapTool, 'revision-ready'), args: forgedArgs }, execution)
    ).rejects.toThrow('getters or setters')
    expect(getterCalls).toBe(0)
    expect(receivedArgs).toBeUndefined()

    await expect(
      use.execute(pluginUseInput(mapTool, 'revision-ready', { x: 24 }), execution)
    ).resolves.toEqual({ ok: true, created: true })
    expect(receivedArgs).toEqual({
      x: 24,
      plugin_id: MAP_PLUGIN_ID,
      module_type: 'map'
    })
    expect(receivedExecution).toBe(execution)
  })

  test('registers both plugin facade tools through createAITools', () => {
    const tools = createAITools(createEditorStore())
    const search = executable(tools, BUILTIN_PLUGIN_AI_TOOL_NAMES.search)
    const use = executable(tools, BUILTIN_PLUGIN_AI_TOOL_NAMES.use)

    expect(search.title).toBe('Search OpenPencil plugins')
    expect(search.needsApproval).toBeUndefined()
    expect(use.title).toBe('Use OpenPencil plugin')
    expect(use.needsApproval).toBe(true)
    expect(tools.create_module).toBeUndefined()
  })

  test('creates a ready module end-to-end only through the approved facade', async () => {
    const store = createEditorStore()
    const tools = createAITools(store)
    const search = executable(tools, BUILTIN_PLUGIN_AI_TOOL_NAMES.search)
    const use = executable(tools, BUILTIN_PLUGIN_AI_TOOL_NAMES.use)
    const result = (await execute(search, {
      query: 'OpenStreetMap',
      kind: 'module'
    })) as BuiltinPluginAISearchResult
    const match = result.matches.find(
      (candidate) => candidate.pluginId === MAP_PLUGIN_ID && candidate.availability === 'ready'
    )
    if (!match?.toolName) throw new Error('Expected the default-enabled Map capability')

    expect(tools.create_module).toBeUndefined()
    await expect(
      execute(use, {
        pluginId: match.pluginId,
        toolName: match.toolName,
        revision: result.revision,
        kind: match.kind,
        contributionId: match.contributionId,
        title: match.title,
        trustSource: match.trustSource,
        packageDigest: match.packageDigest,
        pluginVersion: match.pluginVersion,
        publisherId: match.publisherId,
        publisherKeyId: match.publisherKeyId,
        adapterId: match.adapterId,
        args: { x: 50, y: 60 }
      })
    ).resolves.toMatchObject({
      ok: true,
      data: {
        module: {
          pluginId: MAP_PLUGIN_ID,
          moduleType: 'map'
        }
      }
    })
    expect(store.graph.getNode(store.state.currentPageId)?.childIds).toHaveLength(1)
    expect(store.undo.undoLabel).toBe('AI: create_module')
    store.undo.undo()
    expect(store.graph.getNode(store.state.currentPageId)?.childIds).toEqual([])
  })
})
