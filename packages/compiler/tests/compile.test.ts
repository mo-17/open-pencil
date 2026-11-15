import { describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import { compile, withDefaults } from '@open-pencil/compiler'

import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

describe('compile (public API, end-to-end)', () => {
  test('emits a runnable Vite + React + TS project', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ packageName: 'demo-app' })
    })

    const paths = [...out.files.keys()].sort()
    expect(paths).toEqual(
      [
        '.gitignore',
        'index.html',
        'package.json',
        'src/App.tsx',
        'src/__motion-runtime.ts',
        'src/__preview-bridge.ts',
        'src/index.css',
        'src/main.tsx',
        'tsconfig.json',
        'vite.config.ts'
      ].sort()
    )

    const pkg = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({
          name: v.string(),
          dependencies: v.record(v.string(), v.string()),
          devDependencies: v.record(v.string(), v.string())
        })
      ),
      out.files.get('package.json') as string
    )
    expect(pkg.name).toBe('demo-app')
    expect(pkg.dependencies.react).toBeDefined()
    expect(pkg.dependencies['react-dom']).toBeDefined()
    expect(pkg.devDependencies['@tailwindcss/vite']).toBeDefined()

    const indexHTML = out.files.get('index.html') as string
    expect(indexHTML).toContain('<title>demo-app</title>')
    expect(indexHTML).toContain('/src/main.tsx')

    const mainTsx = out.files.get('src/main.tsx') as string
    expect(mainTsx).toContain("import App from './App'")
    expect(mainTsx).toContain("import './index.css'")
    expect(mainTsx).toContain('createRoot')

    const indexCSS = out.files.get('src/index.css') as string
    expect(indexCSS).toContain('@import "tailwindcss"')

    const appTsx = out.files.get('src/App.tsx') as string
    expect(appTsx).toContain('export default function App')

    const viteConfig = out.files.get('vite.config.ts') as string
    expect(viteConfig).toContain('@tailwindcss/vite')
  })

  test('translates a BUTTON + TEXT page into JSX', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('BUTTON', pageId)
    graph.createNode('TEXT', pageId, { text: 'Hello world' })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults()
    })

    const appTsx = out.files.get('src/App.tsx') as string
    expect(appTsx).toContain('<button')
    expect(appTsx).toContain('>Button</button>')
    expect(appTsx).toContain('<p')
    expect(appTsx).toContain('>Hello world</p>')
  })

  test('warns when path text is flattened to straight React text', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const pathDataText = graph.createNode('TEXT', pageId, {
      text: 'Path data label',
      textPathData: {
        network: {
          vertices: [
            { x: 0, y: 20 },
            { x: 120, y: 20 }
          ],
          segments: [
            { start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }
          ],
          regions: []
        },
        normalizedSize: { x: 120, y: 40 },
        tValue: 0,
        forward: true
      }
    })
    const pathBoxText = graph.createNode('TEXT', pageId, {
      text: 'Path box label',
      textPathBox: { x: 0, y: 0, width: 120, height: 40 }
    })
    graph.createNode('TEXT', pageId, {
      text: 'Derived glyph label',
      derivedTextGlyphs: [
        { commandsBlob: new Uint8Array([1, 0, 0, 0, 0]), x: 0, y: 0, fontSize: 16 }
      ]
    })

    const out = compile({ graph, pageIds: [pageId], options: withDefaults() })
    const pathWarnings = out.warnings.filter((warning) => warning.code === 'text-path-unsupported')
    const appTsx = out.files.get('src/App.tsx') as string

    expect(pathWarnings.map((warning) => warning.nodeId)).toEqual([pathDataText.id, pathBoxText.id])
    expect(appTsx).toContain('>Path data label</p>')
    expect(appTsx).toContain('>Path box label</p>')
    expect(appTsx).toContain('>Derived glyph label</p>')
    expect(appTsx).not.toContain('<path')
  })

  test('drops malicious document-state identifiers before React source emission', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const malicious = 'value);globalThis.__openPencilInjected=true;('
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'malicious-state', name: malicious, type: 'string', defaultValue: '' }
      ]
    })
    graph.createNode('INPUT', pageId, {
      bindings: { value: { kind: 'docState', docStateName: malicious } }
    })

    const output = compile({ graph, pageIds: [pageId], options: withDefaults() })
    const appTsx = output.files.get('src/App.tsx') as string
    const codes = output.warnings.map((warning) => warning.code)

    expect(codes).toContain('docstate-invalid')
    expect(codes).toContain('binding-value-docstate-unknown-name')
    expect(appTsx).not.toContain(malicious)
    expect(() => new Bun.Transpiler({ loader: 'tsx' }).transformSync(appTsx)).not.toThrow()
  })

  test('preserves every authored LIST row when no dynamic datasource is configured', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const list = graph.createNode('LIST', pageId, {
      name: 'PackingChecklist',
      layoutMode: 'VERTICAL',
      width: 358,
      height: 88
    })
    const foodRow = graph.createNode('FRAME', list.id, {
      name: 'FoodRow',
      layoutMode: 'HORIZONTAL',
      width: 358,
      height: 44
    })
    graph.createNode('CHECKBOX', foodRow.id, { name: 'FoodCheckbox' })
    graph.createNode('TEXT', foodRow.id, { name: 'FoodLabel', text: '梅子饭团便当' })
    graph.createNode('TEXT', foodRow.id, { name: 'FoodMeta', text: '补充体力' })
    const charmRow = graph.createNode('FRAME', list.id, {
      name: 'CharmRow',
      layoutMode: 'HORIZONTAL',
      width: 358,
      height: 44
    })
    graph.createNode('CHECKBOX', charmRow.id, { name: 'CharmCheckbox' })
    graph.createNode('TEXT', charmRow.id, { name: 'CharmLabel', text: '晴天护身符' })
    graph.createNode('TEXT', charmRow.id, { name: 'CharmMeta', text: '尚未选择' })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults()
    })

    const appTsx = out.files.get('src/App.tsx') as string
    expect(appTsx).toContain('梅子饭团便当')
    expect(appTsx).toContain('补充体力')
    expect(appTsx).toContain('晴天护身符')
    expect(appTsx).toContain('尚未选择')
    expect(appTsx.match(/<input/g)).toHaveLength(2)
    expect(appTsx).not.toContain('.map((')
    expect(out.warnings.some((warning) => warning.code === 'list-no-datasource')).toBe(false)
  })

  test('preserves 20px corner radius with a valid Tailwind arbitrary class', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('RECTANGLE', pageId, { width: 100, height: 100, cornerRadius: 20 })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults()
    })

    const appTsx = out.files.get('src/App.tsx') as string
    expect(appTsx).toContain('rounded-[20px]')
    expect(appTsx).not.toContain('rounded-5')
  })

  test('preserves 20px stroke width with a valid Tailwind arbitrary class', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('RECTANGLE', pageId, {
      width: 100,
      height: 100,
      strokes: [
        {
          color: { r: 1, g: 0, b: 0, a: 1 },
          weight: 20,
          opacity: 1,
          visible: true,
          align: 'INSIDE'
        }
      ]
    })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults()
    })

    const appTsx = out.files.get('src/App.tsx') as string
    expect(appTsx).toContain('border-[20px]')
    expect(appTsx).not.toContain('border-5')
  })

  test("target='vue' emits the Vue v1 project contract", () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ target: 'vue', router: 'vue-router-v4' })
    })

    expect(out.files.has('package.json')).toBe(true)
    expect(out.files.has('vite.config.ts')).toBe(true)
    expect(out.files.has('index.html')).toBe(true)
    expect(out.files.has('src/main.ts')).toBe(true)
    expect(out.files.has('src/App.vue')).toBe(true)
    expect(out.files.has('src/pages/index.vue')).toBe(true)
    expect(out.files.has('src/index.css')).toBe(true)
    expect(out.warnings.map((w) => w.code)).not.toContain('target-not-implemented')
  })

  test('returns no-pages warning when pageIds is empty', () => {
    const graph = makeSceneGraph()
    const out = compile({
      graph,
      pageIds: [],
      options: withDefaults()
    })
    expect(out.files.size).toBe(0)
    expect(out.warnings).toHaveLength(1)
    expect(out.warnings[0].code).toBe('no-pages')
  })

  test('html-escapes packageName in the title', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ packageName: 'a&b<c>' })
    })
    const indexHTML = out.files.get('index.html') as string
    expect(indexHTML).toContain('<title>a&amp;b&lt;c&gt;</title>')
  })

  test('devMode=true emits the preview bridge and data-node-id', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const btn = graph.createNode('BUTTON', pageId, { interactiveProps: { text: 'Go' } })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults() // default devMode is true
    })

    expect(out.files.has('src/__preview-bridge.ts')).toBe(true)
    const bridge = out.files.get('src/__preview-bridge.ts') as string
    expect(bridge).toContain('op-lowcode-editor')
    expect(bridge).toContain('op-lowcode-preview')
    expect(bridge).toContain('data-node-id')

    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain("import './__preview-bridge'")
    expect(app).toContain(`data-node-id="${btn.id}"`)
  })

  test('devMode=false omits the bridge file and data-node-id attributes', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('BUTTON', pageId, { interactiveProps: { text: 'Go' } })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false })
    })

    expect(out.files.has('src/__preview-bridge.ts')).toBe(false)
    const app = out.files.get('src/App.tsx') as string
    expect(app).not.toContain('__preview-bridge')
    expect(app).not.toContain('data-node-id')
  })
})
