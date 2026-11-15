import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { flutterAdapter } from '#compiler/adapters/flutter'

import { compile } from '@open-pencil/compiler'
import { SceneGraph } from '@open-pencil/scene-graph'

import { minimalIr, element, flutterOptions, pageFile, textFile } from './fixture'

const DART = process.env.OPENPENCIL_DART_BIN ?? Bun.which('dart')

const temporaryDirectories: string[] = []

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function expectDartFormats(files: ReadonlyMap<string, string | Uint8Array>): void {
  if (!DART || !existsSync(DART)) return
  const directory = mkdtempSync(join(tmpdir(), 'openpencil-flutter-format-'))
  temporaryDirectories.push(directory)
  const dartFiles: string[] = []
  for (const [path, value] of files) {
    if (typeof value !== 'string' || !path.endsWith('.dart')) continue
    const destination = join(directory, path)
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, value)
    dartFiles.push(destination)
  }
  const process = Bun.spawnSync({
    cmd: [DART, 'format', '--output=none', ...dartFiles],
    stdout: 'pipe',
    stderr: 'pipe'
  })
  const diagnostics = `${process.stdout.toString()}${process.stderr.toString()}`
  expect(process.exitCode, diagnostics).toBe(0)
}

describe('Flutter compiler adapter navigation', () => {
  for (const devMode of [false, true]) {
    test(`positions ARIA semantics below parent-data wrappers without changing node keys (devMode=${devMode})`, () => {
      const ir = minimalIr({
        children: [
          element({
            sourceId: 'absolute-button',
            tag: 'button',
            className: 'absolute left-6 top-10 w-48 h-12 opacity-80',
            attrs: { 'aria-label': 'Increment count' },
            children: [{ kind: 'text', value: 'Increment' }]
          }),
          element({
            sourceId: 'flow-button',
            tag: 'button',
            className: 'w-48 h-12 opacity-80',
            attrs: { 'aria-label': 'In flow' },
            children: [{ kind: 'text', value: 'Flow' }]
          })
        ]
      })
      const output = flutterAdapter.emit([ir], { ...flutterOptions(), devMode })
      const page = pageFile(output.files)
      expect(page).toContain('child: Stack(')
      expect(page).toContain(
        'Positioned(left: 24, top: 40, child: Semantics(label: "Increment count", child: Opacity('
      )
      expect(page).toContain('Semantics(label: "In flow", child: Opacity(')
      if (devMode) {
        expect(page).toContain(
          'KeyedSubtree(key: ValueKey("openpencil-node-absolute-button"), child: Positioned('
        )
        expect(page.match(/ValueKey\("openpencil-node-absolute-button"\)/g)).toHaveLength(1)
      } else expect(page).not.toContain('KeyedSubtree(')
      expectDartFormats(output.files)
    })
  }

  test('formats fractional and anchorless absolute positioning', () => {
    const ir = minimalIr({
      children: [
        element({
          sourceId: 'fractional',
          className: 'absolute top-[12.5px] h-[10.25px]'
        }),
        element({ sourceId: 'anchorless', className: 'absolute' }),
        element({
          sourceId: 'negative-style',
          className:
            'text-[-5px] leading-[-4px] border-[-1px] rounded-[-2px] bg-[#12345] placeholder:text-[#12345]'
        })
      ]
    })
    const output = flutterAdapter.emit([ir], flutterOptions())
    const page = pageFile(output.files)

    expect(page).toContain('height: 22.75')
    expect(page).toContain('Positioned(child:')
    expect(page).not.toContain('22.75.0')
    expect(page).not.toContain('Positioned(,')
    expect(page).not.toContain('undefined')
    expect(output.warnings.map((warning) => warning.code)).toContain(
      'flutter-style-negative-constraint-clamped'
    )
    expectDartFormats(output.files)
  })

  test('emits centralized MaterialPageRoute navigation and protects dynamic route segments', () => {
    const graph = new SceneGraph()
    const home = graph.getPages()[0]
    home.name = 'Home'
    const product = graph.addPage('Product')
    const unsafe = graph.addPage('Unsafe')
    graph.updateNode(product.id, { lowcodeRoutePattern: '/product/:id' })
    graph.updateNode(unsafe.id, { lowcodeRoutePattern: '/:__proto__' })
    graph.updateNode(home.id, {
      state: [{ id: 'product-id', name: 'productId', type: 'string', defaultValue: '42' }]
    })
    graph.createNode('BUTTON', home.id, {
      interactiveProps: { text: 'Product' },
      events: {
        onClick: [
          {
            id: 'navigate-product',
            kind: 'navigate',
            to: '/product/:id',
            params: { id: 'productId' }
          }
        ]
      }
    })
    graph.createNode('TEXT', product.id, {
      text: 'Product',
      bindings: { text: { kind: 'expr', expr: '$params.id' } }
    })

    const output = compile({
      graph,
      pageIds: [home.id, product.id, unsafe.id],
      options: flutterOptions('flutter-router')
    })
    const main = textFile(output.files, 'lib/main.dart')
    const homePage = pageFile(output.files, 'Navigator.of(context)')
    const productPage = pageFile(output.files, 'widget.routeParams')

    expect(main).toContain('onGenerateRoute: _openPencilRouteFactory')
    expect(main).toContain('MaterialPageRoute<void>')
    expect(main).toContain('"/product/:id"')
    expect(homePage).toContain('Navigator.of(context).pushNamed')
    expect(homePage).toContain('OpenPencilRuntime.route')
    expect(productPage).toContain('widget.routeParams')
    expect(output.warnings.map((warning) => warning.code)).toContain(
      'flutter-route-pattern-unsupported'
    )
    expectDartFormats(output.files)
  })

  test('matches route parameters by segment and preserves the first duplicate authored route', () => {
    const first = minimalIr({
      pageId: 'first',
      pageName: 'First',
      routePattern: '/foo',
      children: [
        element({
          sourceId: 'first-link',
          tag: 'button',
          events: { onClick: [{ kind: 'navigate', to: '/foo' }] }
        })
      ]
    })
    const duplicate = minimalIr({
      pageId: 'duplicate',
      pageName: 'Second',
      routePattern: '/foo'
    })
    const dynamic = minimalIr({
      pageId: 'dynamic',
      pageName: 'Dynamic',
      routePattern: '/product/:id/:id2'
    })
    const reserved = minimalIr({
      pageId: 'reserved',
      pageName: 'constructor',
      routePattern: '/constructor'
    })
    const output = flutterAdapter.emit(
      [first, duplicate, dynamic, reserved],
      flutterOptions('flutter-router')
    )
    const main = textFile(output.files, 'lib/main.dart')
    const runtime = textFile(output.files, 'lib/openpencil_runtime.dart')
    const firstPage = pageFile(output.files, 'Navigator.of(context)')

    expect([...main.matchAll(/_matchOpenPencilRoute\("\/foo", path\)/g)]).toHaveLength(1)
    expect(main).toContain('"/product/:id/:id2"')
    expect(main).toContain('"/openpencil-constructor"')
    expect(main).not.toContain('"/constructor"')
    expect(firstPage).toContain('pushNamed("/foo")')
    expect(runtime).toContain('for (final segment in uri.pathSegments)')
    expect(runtime).toContain(
      "if (!params.containsKey(name)) return '/__openpencil_invalid_route__';"
    )
    expect(runtime).not.toContain('replaceAll')
    expect(output.warnings.map((warning) => warning.code)).toContain('flutter-route-collision')
    expect(output.warnings.map((warning) => warning.code)).toContain(
      'flutter-route-pattern-unsupported'
    )
    expectDartFormats(output.files)
  })

  test('emits a visible landing fallback when every route is dynamic', () => {
    const output = flutterAdapter.emit(
      [
        minimalIr({ pageId: 'one', pageName: 'One', routePattern: '/one/:id' }),
        minimalIr({ pageId: 'two', pageName: 'Two', routePattern: '/two/:slug' })
      ],
      flutterOptions('flutter-router')
    )
    const main = textFile(output.files, 'lib/main.dart')

    expect(main).toContain('Open a concrete application route')
    expect(output.warnings.map((warning) => warning.code)).toContain(
      'flutter-dynamic-initial-route-unavailable'
    )
    expectDartFormats(output.files)
  })
})
