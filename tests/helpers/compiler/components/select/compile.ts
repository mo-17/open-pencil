import type { SceneGraph } from '@open-pencil/scene-graph'

import { compileFixturePage } from '#tests/helpers/compiler/compile-fixture'

export function compileSelectFixture(
  graph: SceneGraph,
  pageId: string,
  target: 'react' | 'vue',
  shadcn: boolean
) {
  const output = compileFixturePage(graph, pageId, target, shadcn ? { uiKit: 'shadcn' } : {})
  const unexpected = output.warnings.filter(({ code }) => code !== 'ui-kit-native-control-fallback')
  if (unexpected.length) throw new Error(JSON.stringify(unexpected))
  return { files: [...output.files], warnings: output.warnings }
}

export const SELECT_FIXTURE_LAYOUT = {
  width: 480,
  layoutMode: 'VERTICAL',
  primaryAxisSizing: 'FIXED',
  counterAxisSizing: 'FIXED',
  paddingTop: 20,
  paddingLeft: 20,
  paddingRight: 20,
  itemSpacing: 12
} as const
