import { expect, mock, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, isFigPagePending } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { repoPath } from '@open-pencil/test-support/paths'

import { readFigDocument, showFigPageManifest } from '@/app/document/io/fig'

test('reads a .fig with every page left to load as it is shown', async () => {
  const bytes = await Bun.file(repoPath('tests/fixtures/slots.fig')).arrayBuffer()

  const graph = await readFigDocument(new File([bytes], 'slots.fig'))

  const pages = graph.getPages()
  expect(pages.length).toBeGreaterThan(0)
  expect(
    pages.filter((page) => !isFigPagePending(graph, page.id)).map((page) => page.name)
  ).toEqual([])
})

test('leaves a Cover page unread until it is shown, then shows its layers', async () => {
  await initCodec()
  const source = new SceneGraph()
  const cover = source.addPage('Cover')
  source.createNode('FRAME', cover.id, { name: 'Cover art', width: 1920, height: 960 })
  const bytes = await exportFigFile(source)

  const graph = await readFigDocument(new File([bytes.slice()], 'cover.fig'))
  const opened = graph.getPages().find((page) => page.name === 'Cover')
  if (!opened) throw new Error('Expected the Cover page')
  expect(isFigPagePending(graph, opened.id)).toBe(true)
  expect(graph.getChildren(opened.id)).toEqual([])

  const editor = createEditor({ graph })
  await editor.switchPage(opened.id)

  expect(isFigPagePending(graph, opened.id)).toBe(false)
  expect(graph.getChildren(opened.id).map((node) => node.name)).toEqual(['Cover art'])
  editor.dispose()
})

test('shows FIG page manifest shells with source identity and ordering', () => {
  const graphs: SceneGraph[] = []
  const target = {
    replaceGraph: mock((replacement: SceneGraph) => {
      graphs.push(replacement)
    }),
    state: { loading: false }
  }

  showFigPageManifest(target, [
    {
      sourceId: 'page-1',
      name: 'Cover',
      position: 'a',
      internalOnly: false
    },
    {
      sourceId: 'page-2',
      name: 'Components',
      position: 'b',
      internalOnly: true
    }
  ])

  expect(target.replaceGraph).toHaveBeenCalledTimes(1)
  expect(target.state.loading).toBe(false)
  expect(
    graphs[0]?.getPages(true).map((page) => ({
      name: page.name,
      sourceId: page.source.id,
      position: page.source.orderKey,
      internalOnly: page.internalOnly
    }))
  ).toEqual([
    { name: 'Cover', sourceId: 'page-1', position: 'a', internalOnly: false },
    { name: 'Components', sourceId: 'page-2', position: 'b', internalOnly: true }
  ])
})

test('ignores an empty FIG page manifest', () => {
  const target = {
    replaceGraph: mock((_replacement: SceneGraph) => undefined),
    state: { loading: false }
  }

  showFigPageManifest(target, [])

  expect(target.replaceGraph).not.toHaveBeenCalled()
  expect(target.state.loading).toBe(false)
})
