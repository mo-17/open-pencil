import { describe, expect, test } from 'bun:test'

import { compile, withDefaults } from '@open-pencil/compiler'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

/**
 * Phase 3 §15 — code UI-kit adapter (shadcn/ui). When `uiKit: 'shadcn'` is set,
 * interactive design nodes (BUTTON / text INPUT / TEXTAREA / LABEL) are emitted
 * as the kit's React components with the design classes passed through via
 * `className`; the kit's component sources, deps and Tailwind v4 theme are
 * inlined. Default (unset) → byte-identical to the self-contained Tailwind emit.
 */

function compileWith(graph: SceneGraph, pageId: string, uiKit?: 'shadcn') {
  return compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ packageName: 'kit-app', ...(uiKit ? { uiKit } : {}) })
  })
}

describe('compile — shadcn UI kit (Phase 3 §15)', () => {
  test('BUTTON emits <Button> + import + inlined component sources + deps + theme', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('BUTTON', pageId, {
      interactiveProps: { text: 'Save', textColor: '#F7F4EE' }
    })

    const out = compileWith(graph, pageId, 'shadcn')
    const app = out.files.get('src/App.tsx') as string

    expect(app).toContain(`import { Button } from '@/components/ui/button'`)
    expect(app).toContain('<Button')
    expect(app).not.toContain('<button')
    // text passes through as the child
    expect(app).toContain('Save')
    const buttonLine = app.split('\n').find((line) => line.includes('<Button ')) ?? ''
    expect(buttonLine).toContain('text-[#F7F4EE]')

    // inlined kit sources
    expect(out.files.has('src/components/ui/button.tsx')).toBe(true)
    expect(out.files.has('src/lib/utils.ts')).toBe(true)
    expect(out.files.has('components.json')).toBe(true)

    // deps: base + button's radix/cva
    const pkg = JSON.parse(out.files.get('package.json') as string)
    expect(pkg.dependencies).toHaveProperty('clsx')
    expect(pkg.dependencies).toHaveProperty('tailwind-merge')
    expect(pkg.dependencies).toHaveProperty('class-variance-authority')
    expect(pkg.dependencies).toHaveProperty('@radix-ui/react-slot')

    // theme tokens + @/ alias wiring
    const css = out.files.get('src/index.css') as string
    expect(css).toContain('@theme inline')
    expect(css).toContain('--color-primary')
    const tsconfig = JSON.parse(out.files.get('tsconfig.json') as string)
    expect(tsconfig.compilerOptions.paths).toEqual({ '@/*': ['./src/*'] })
    const vite = out.files.get('vite.config.ts') as string
    expect(vite).toContain(`'@': fileURLToPath(new URL('./src', import.meta.url))`)
  })

  test('text INPUT maps to <Input> (only base deps, no radix-slot/cva)', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('INPUT', pageId, { interactiveProps: { placeholder: 'Email' } })

    const out = compileWith(graph, pageId, 'shadcn')
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain(`import { Input } from '@/components/ui/input'`)
    expect(app).toContain('<Input')
    expect(out.files.has('src/components/ui/input.tsx')).toBe(true)
    // Input pulls no cva / radix-slot — only the always-present cn deps.
    const pkg = JSON.parse(out.files.get('package.json') as string)
    expect(pkg.dependencies).toHaveProperty('clsx')
    expect(pkg.dependencies).not.toHaveProperty('class-variance-authority')
    expect(pkg.dependencies).not.toHaveProperty('@radix-ui/react-slot')
  })

  test('single CHECKBOX maps to <Checkbox> (Phase B), not the text <Input>', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('CHECKBOX', pageId, { interactiveProps: { label: 'Agree' } })

    const out = compileWith(graph, pageId, 'shadcn')
    const app = out.files.get('src/App.tsx') as string
    // Phase B: a single checkbox is now the Radix Checkbox, never the text Input.
    expect(app).toContain('<Checkbox')
    expect(app).not.toContain('<Input')
    expect(app).not.toContain('<input')
    expect(out.files.has('src/components/ui/checkbox.tsx')).toBe(true)
    expect(out.files.has('src/components/ui/input.tsx')).toBe(false)
  })

  test('TEXTAREA maps to <Textarea>', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('TEXTAREA', pageId, { interactiveProps: { placeholder: 'Notes' } })

    const out = compileWith(graph, pageId, 'shadcn')
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain(`import { Textarea } from '@/components/ui/textarea'`)
    expect(app).toContain('<Textarea')
    expect(out.files.has('src/components/ui/textarea.tsx')).toBe(true)
  })

  test('plain and shadcn inputs keep text colors and typography classes', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('INPUT', pageId, {
      fontFamily: 'IBM Plex Sans',
      fontSize: 17,
      fontWeight: 600,
      interactiveProps: {
        placeholder: 'Email',
        textColor: '#F7F4EE',
        placeholderColor: '#8B8B93'
      }
    })
    graph.createNode('TEXTAREA', pageId, {
      fontFamily: 'Noto Sans',
      fontSize: 15,
      fontWeight: 700,
      interactiveProps: {
        placeholder: 'Notes',
        textColor: '#112233',
        placeholderColor: '#AABBCC'
      }
    })

    const plain = compileWith(graph, pageId).files.get('src/App.tsx') as string
    const shadcn = compileWith(graph, pageId, 'shadcn').files.get('src/App.tsx') as string
    const plainInput = plain.split('\n').find((line) => line.includes('<input ')) ?? ''
    const plainTextarea = plain.split('\n').find((line) => line.includes('<textarea ')) ?? ''
    const kitInput = shadcn.split('\n').find((line) => line.includes('<Input ')) ?? ''
    const kitTextarea = shadcn.split('\n').find((line) => line.includes('<Textarea ')) ?? ''

    for (const line of [plainInput, kitInput]) {
      expect(line).toContain('text-[#F7F4EE]')
      expect(line).toContain('placeholder:text-[#8B8B93]')
      expect(line).toContain('font-[IBM_Plex_Sans]')
      expect(line).toContain('text-[17px]')
      expect(line).toContain('font-semibold')
    }
    for (const line of [plainTextarea, kitTextarea]) {
      expect(line).toContain('text-[#112233]')
      expect(line).toContain('placeholder:text-[#AABBCC]')
      expect(line).toContain('font-[Noto_Sans]')
      expect(line).toContain('text-[15px]')
      expect(line).toContain('font-bold')
    }

    expect(plainInput).toContain('<input ')
    expect(plainTextarea).toContain('<textarea ')
    expect(kitInput).toContain('<Input ')
    expect(kitTextarea).toContain('<Textarea ')
  })

  test('only the used components are inlined (BUTTON-only doc has no input/textarea)', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('BUTTON', pageId, { interactiveProps: { text: 'Go' } })

    const out = compileWith(graph, pageId, 'shadcn')
    expect(out.files.has('src/components/ui/button.tsx')).toBe(true)
    expect(out.files.has('src/components/ui/input.tsx')).toBe(false)
    expect(out.files.has('src/components/ui/textarea.tsx')).toBe(false)
    const pkg = JSON.parse(out.files.get('package.json') as string)
    expect(pkg.dependencies).not.toHaveProperty('@radix-ui/react-label')
    const css = out.files.get('src/index.css') as string
    expect(css).toContain('disabled:pointer-events-none')
    expect(css).not.toContain('min-w-[8rem]')
    expect(css).not.toContain('--background: Canvas;')
  })

  test('no uiKit → byte-identical to the plain Tailwind emit', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('BUTTON', pageId, { interactiveProps: { text: 'Save' } })

    const off = compileWith(graph, pageId)
    const app = off.files.get('src/App.tsx') as string
    expect(app).toContain('<button')
    expect(app).not.toContain('@/components/ui')
    expect(off.files.has('src/components/ui/button.tsx')).toBe(false)
    expect(off.files.has('src/lib/utils.ts')).toBe(false)
    expect(off.files.has('components.json')).toBe(false)
    const css = off.files.get('src/index.css') as string
    expect(css).not.toContain('@theme inline')
    const pkg = JSON.parse(off.files.get('package.json') as string)
    expect(pkg.dependencies).not.toHaveProperty('clsx')
    expect(pkg.dependencies).not.toHaveProperty('class-variance-authority')
    // tsconfig/vite stay alias-free
    const tsconfig = JSON.parse(off.files.get('tsconfig.json') as string)
    expect(tsconfig.compilerOptions).not.toHaveProperty('paths')
    const vite = off.files.get('vite.config.ts') as string
    expect(vite).not.toContain('resolve:')
  })

  test('--ui-kit on a doc with no interactive node stays byte-identical (nothing emitted)', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.createNode('FRAME', pageId, { name: 'Box', width: 100, height: 100 })

    const on = compileWith(graph, pageId, 'shadcn')
    const off = compileWith(graph, pageId)
    expect(on.files.has('src/lib/utils.ts')).toBe(false)
    expect(on.files.has('components.json')).toBe(false)
    expect(on.files.get('src/index.css')).toEqual(off.files.get('src/index.css'))
    expect(on.files.get('tsconfig.json')).toEqual(off.files.get('tsconfig.json'))
    expect(on.files.get('package.json')).toEqual(off.files.get('package.json'))
  })
})
