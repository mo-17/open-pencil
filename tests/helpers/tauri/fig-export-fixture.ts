import { unzipSync } from 'fflate'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'

import { installNativeFigArchives } from '@/app/document/io/native-fig'

import { mockTauriIPC } from './mocks'

const CANVAS = new Uint8Array([7, 8, 9])

let buildCalls = 0
await mockTauriIPC((cmd, body, options) => {
  buildCalls++
  if (cmd !== 'compress_fig_canvas') throw new Error(`Unexpected command: ${cmd}`)
  if (!(body instanceof Uint8Array)) throw new Error('the document data is not a raw body')
  const headers = new Headers(
    (options as { headers?: Record<string, string> } | undefined)?.headers
  )
  const schemaLength = Number(headers.get('x-fig-schema-length'))
  if (!(schemaLength > 0 && schemaLength < body.byteLength)) {
    throw new Error(
      `x-fig-schema-length ${schemaLength} does not split a ${body.byteLength} byte body`
    )
  }
  if (headers.get('x-fig-kind') !== 'design') throw new Error('a new document is a design')
  if (headers.get('x-fig-version') !== '77') throw new Error('Expected custom Kiwi version')
  return CANVAS.buffer
})

installNativeFigArchives()
const graph = new SceneGraph()
graph.figKiwiVersion = 77
graph.images.set('test-image', new Uint8Array([1, 2, 3, 4]))
for (let attempt = 0; attempt < 2; attempt++) {
  const entries = unzipSync(await exportFigFile(graph))
  if (entries['canvas.fig']?.join(',') !== CANVAS.join(',')) {
    throw new Error(
      `canvas.fig is not what the host compressed: ${entries['canvas.fig']?.join(',')}`
    )
  }
  if (!entries['thumbnail.png']?.length || !entries['meta.json']?.length) {
    throw new Error('the archive around the host-compressed document is incomplete')
  }

  const image = entries['images/12dada1fff4d4787ade3333147202c3b443e376f']
  if (image?.join(',') !== '1,2,3,4') throw new Error('The webview lost the original image bytes')
}
if (buildCalls !== 2) throw new Error(`Expected two native compressions, received ${buildCalls}`)
