import {
  compile,
  withDefaults,
  type CompilerOptions,
  type CompilerTarget
} from '@open-pencil/compiler'
import type { SceneGraph } from '@open-pencil/scene-graph'

export function compileFixturePage(
  graph: SceneGraph,
  pageId: string,
  target: CompilerTarget,
  options: Partial<CompilerOptions> = {}
) {
  return compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ target, router: 'none', devMode: false, ...options })
  })
}

const applicationRouters = {
  react: 'react-router-v6',
  vue: 'vue-router-v4',
  flutter: 'flutter-router'
} as const

export function compileFixtureApplication(
  graph: SceneGraph,
  target: keyof typeof applicationRouters,
  options: Partial<CompilerOptions> = {}
) {
  return compile({
    graph,
    pageIds: graph.getPages().map((page) => page.id),
    options: withDefaults({ target, router: applicationRouters[target], ...options })
  })
}

export function compileFixtureVariant(
  graph: SceneGraph,
  pageId: string,
  target: CompilerTarget,
  variant: boolean,
  emitVariant: (files: Map<string, string | Uint8Array>, target: 'react' | 'vue') => void
) {
  const result = compileFixturePage(graph, pageId, target)
  if (variant && (target === 'react' || target === 'vue')) emitVariant(result.files, target)
  return result
}
