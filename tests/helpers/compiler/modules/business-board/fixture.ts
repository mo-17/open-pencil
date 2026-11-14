import { compile, withDefaults } from '@open-pencil/compiler'
import {
  createBusinessBoardModuleFrameOverrides,
  createMarketplaceBusinessBoardModuleFrameOverrides
} from '@open-pencil/core/plugins'

import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

export function businessBoardFixture(target: 'react' | 'vue', marketplace = false) {
  const graph = makeSceneGraph('Business workspace')
  const pageId = firstPageId(graph)
  graph.updateNode(pageId, {
    state: [{ id: 'opened', name: 'opened', type: 'boolean', defaultValue: false }]
  })
  const createFrame = marketplace
    ? createMarketplaceBusinessBoardModuleFrameOverrides
    : createBusinessBoardModuleFrameOverrides
  const overrides = createFrame({ label: '项目与明细', view: 'table' })
  const board = graph.createNode('FRAME', pageId, {
    ...overrides,
    interactiveProps: { ...overrides.interactiveProps, lang: 'zh-CN' },
    textLanguage: 'zh-CN',
    x: 0,
    y: 0,
    width: 1080,
    height: 760
  })
  graph.createNode('BUTTON', board.id, {
    name: 'Native entry',
    x: 800,
    y: 12,
    width: 220,
    height: 48,
    cornerRadius: 24,
    fontSize: 20,
    interactiveProps: { text: 'Native entry' },
    events: {
      onClick: [
        { id: 'native-open', kind: 'setState', targetStateId: 'opened', valueExpr: '!opened' }
      ]
    }
  })
  graph.createNode('TEXT', pageId, {
    x: 20,
    y: 680,
    width: 300,
    height: 30,
    bindings: {
      text: { kind: 'expr', expr: 'opened ? "Native action ran" : "Native action waiting"' }
    }
  })
  return compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ target, router: 'none', devMode: false })
  })
}
