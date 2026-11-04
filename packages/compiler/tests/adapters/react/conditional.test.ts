import { expect, test } from 'bun:test'
import { runInNewContext } from 'node:vm'

import { emitElement } from '#compiler/adapters/react/emit/element'
import type { IRConditional, IRNode } from '#compiler/ir/types'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

for (const list of [false, true])
  test(`${list ? 'list template' : 'page'} visibility treats unknown values as booleans`, () => {
    const conditional: IRConditional = {
      kind: 'conditional',
      ast: { kind: 'ident', name: 'value' },
      references: ['value'],
      consequent: {
        kind: 'element',
        sourceId: 'visible',
        tag: 'span',
        className: '',
        attrs: {},
        children: [{ kind: 'text', value: 'Visible' }]
      }
    }
    const node: IRNode = list
      ? {
          kind: 'list',
          arrayName: 'rows',
          itemName: 'item',
          indexName: 'index',
          template: conditional
        }
      : conditional
    const source = `globalThis.rendered = <div>${emitElement(node, 0)}</div>`
    const javascript = new Bun.Transpiler({
      loader: 'tsx',
      tsconfig: JSON.stringify({ compilerOptions: { jsx: 'react', jsxFactory: 'createElement' } })
    }).transformSync(source)
    for (const value of [0, '', false, null, undefined]) {
      const rendered = runInNewContext(javascript, { createElement, value, rows: [1] })
      expect(renderToStaticMarkup(rendered)).toBe('<div></div>')
    }
    for (const value of [1, 'signed in', true, {}]) {
      const rendered = runInNewContext(javascript, { createElement, value, rows: [1] })
      expect(renderToStaticMarkup(rendered)).toBe('<div><span>Visible</span></div>')
    }
  })
