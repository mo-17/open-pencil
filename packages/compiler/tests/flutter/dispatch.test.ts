import { expect, test } from 'bun:test'

import { compile, withDefaults } from '@open-pencil/compiler'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

test('dispatches Flutter to its native source adapter', () => {
  const graph = makeSceneGraph('Flutter seam')
  const pageId = firstPageId(graph)

  const output = compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ target: 'flutter', router: 'none', devMode: false })
  })

  expect(output.files.has('pubspec.yaml')).toBe(true)
  expect(output.files.has('lib/main.dart')).toBe(true)
  expect(output.warnings.map((warning) => warning.code)).not.toContain('target-not-implemented')
})
