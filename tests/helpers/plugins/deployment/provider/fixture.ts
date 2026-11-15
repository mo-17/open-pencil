import { SceneGraph } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/active-store'
import {
  DeploymentPluginError,
  type DeploymentPluginHostAdapter,
  type DeploymentPluginReview,
  type DeploymentPluginRunner
} from '@/app/plugins/host/deployment/provider'
import type { CredentialResolver } from '@/app/settings/credentials'

export function editor(path = '/tmp/design.fig', graph = new SceneGraph()): EditorStore {
  return {
    graph,
    getDocumentPath: () => path,
    getSourceIdentity: () => ({ handle: null, path: path || null }),
    getStorageBinding: () => null
  } as EditorStore
}

export function mutableEditor(initialPath: string): Readonly<{
  store: EditorStore
  setPath: (path: string) => void
}> {
  let path = initialPath
  return {
    store: {
      graph: new SceneGraph(),
      getDocumentPath: () => path,
      getSourceIdentity: () => ({ handle: null, path: path || null }),
      getStorageBinding: () => null
    } as EditorStore,
    setPath(value) {
      path = value
    }
  }
}

export function expectedReview(
  adapter: DeploymentPluginHostAdapter,
  store: EditorStore,
  parameters: unknown = {}
): DeploymentPluginReview {
  return adapter.review(store, parameters)
}

export function resolver(value: string | null, calls: string[] = []): CredentialResolver {
  return {
    async resolve(reference) {
      calls.push(`${reference.integrationId}/${reference.profileId}/${reference.field}`)
      return value
    }
  }
}

export function successfulRunner(calls: unknown[][]): DeploymentPluginRunner {
  return async (...args) => {
    calls.push(args)
    return {
      provider: args[2],
      environment: args[3],
      url: `https://${args[2]}.example/deploy`,
      deployId: 'deploy_123',
      fileCount: 4
    }
  }
}

export async function errorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
    return undefined
  } catch (error) {
    return error instanceof DeploymentPluginError ? error.code : undefined
  }
}
