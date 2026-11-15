import { describe, expect, test } from 'bun:test'

import { compile, withDefaults } from '@open-pencil/compiler'
import type { StateDef } from '@open-pencil/scene-graph'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

/**
 * Phase 4 §24.1/§24.3 — a node carrying `interactiveProps.image` renders as a
 * void `<img>` (src = a literal URL or a bound expression, e.g. a §18 upload
 * result doc-state; + alt + object-fit). `interactiveProps.aspectRatio` adds an
 * `aspect-[w/h]` utility to any node. Pure compiler-emit, zero scene-graph/codec.
 */
describe('compile — images & aspect-ratio (Phase 4 §24.1/§24.3)', () => {
  function compileNode(
    interactiveProps: Record<string, unknown>,
    opts: { type?: 'RECTANGLE' | 'FRAME'; docStates?: StateDef[] } = {}
  ): { app: string; warnings: { code: string }[]; files: Map<string, string | Uint8Array> } {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    if (opts.docStates) graph.updateNode(graph.rootId, { lowcodeDocumentState: opts.docStates })
    graph.createNode(opts.type ?? 'RECTANGLE', pageId, {
      name: 'N',
      width: 320,
      height: 180,
      interactiveProps
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'img' })
    })
    return { app: out.files.get('src/App.tsx') as string, warnings: out.warnings, files: out.files }
  }

  test('literal-URL image → void <img src alt> + object-fit', () => {
    const { app } = compileNode({
      image: { src: 'https://x.com/a.png', alt: 'Hero', objectFit: 'cover' }
    })
    expect(app).toContain('<img')
    expect(app).toContain('src="https://x.com/a.png"')
    expect(app).toContain('alt="Hero"')
    expect(app).toContain('object-cover')
    expect(app).toContain('/>') // void self-close
  })

  test('bound src (srcExpr) → src={expr} + useDocState (chains §18 upload result)', () => {
    const { app } = compileNode(
      { image: { srcExpr: 'avatarUrl', alt: '', objectFit: 'contain' } },
      { docStates: [{ id: 'd1', name: 'avatarUrl', type: 'string', defaultValue: '' }] }
    )
    expect(app).toContain('const avatarUrl = useDocState("avatarUrl")')
    expect(app).toContain('src={avatarUrl}')
    expect(app).toContain('alt=""')
    expect(app).toContain('object-contain')
  })

  test('aspectRatio adds aspect-[w/h] (on an image node)', () => {
    const { app } = compileNode({
      image: { src: 'https://x/a.png', alt: 'a' },
      aspectRatio: '16/9'
    })
    expect(app).toContain('aspect-[16/9]')
  })

  test('aspectRatio applies to a non-image node too', () => {
    const { app } = compileNode({ aspectRatio: '4/3' }, { type: 'FRAME' })
    expect(app).toContain('aspect-[4/3]')
    expect(app).not.toContain('<img')
  })

  test('object-fit variants map to their utility', () => {
    for (const [fit, cls] of [
      ['fill', 'object-fill'],
      ['none', 'object-none'],
      ['scale-down', 'object-scale-down']
    ] as const) {
      const { app } = compileNode({ image: { src: 'https://x/a.png', alt: '', objectFit: fit } })
      expect(app).toContain(cls)
    }
  })

  test('image loading accepts lazy/eager and drops invalid values', () => {
    const lazy = compileNode({ image: { src: 'https://x/a.png', alt: '', loading: 'lazy' } })
    expect(lazy.app).toContain('loading="lazy"')

    const eager = compileNode({ image: { src: 'https://x/a.png', alt: '', loading: 'eager' } })
    expect(eager.app).toContain('loading="eager"')

    const invalid = compileNode({ image: { src: 'https://x/a.png', alt: '', loading: 'soon' } })
    expect(invalid.app).not.toContain('loading=')
  })

  test('responsive image sources emit a picture wrapper with literal srcSet values', () => {
    const { app } = compileNode({
      image: {
        src: 'https://x/desktop.jpg',
        alt: 'Hero',
        objectFit: 'cover',
        sources: [
          {
            srcSet: 'https://x/mobile.jpg 640w, https://x/mobile@2x.jpg 1280w',
            media: '(max-width: 640px)',
            type: 'image/jpeg',
            sizes: '100vw'
          }
        ]
      }
    })

    expect(app).toContain('<picture>')
    expect(app).toContain(
      '<source srcSet="https://x/mobile.jpg 640w, https://x/mobile@2x.jpg 1280w" media="(max-width: 640px)" type="image/jpeg" sizes="100vw" />'
    )
    expect(app).toContain('src="https://x/desktop.jpg"')
    expect(app).toContain('alt="Hero"')
    expect(app).toContain('object-cover')
    expect(app).toContain('</picture>')
  })

  test('responsive image source attributes escape quotes and ampersands', () => {
    const { app } = compileNode({
      image: {
        src: 'https://x/fallback.jpg',
        alt: '',
        sources: [
          {
            srcSet: 'https://x/mobile.jpg?name="hero"&w=640 640w',
            media: '(max-width: 640px) and (min-resolution: "2dppx")',
            type: 'image/svg+xml; charset="utf-8"',
            sizes: 'calc(100vw - "gap") & 100vw'
          }
        ]
      }
    })

    expect(app).toContain(
      '<source srcSet="https://x/mobile.jpg?name=&quot;hero&quot;&amp;w=640 640w" media="(max-width: 640px) and (min-resolution: &quot;2dppx&quot;)" type="image/svg+xml; charset=&quot;utf-8&quot;" sizes="calc(100vw - &quot;gap&quot;) &amp; 100vw" />'
    )
  })

  test('responsive image sources support bound srcSet expressions', () => {
    const { app } = compileNode(
      {
        image: {
          src: 'https://x/fallback.jpg',
          alt: '',
          sources: [{ srcSetExpr: 'heroSrcSet', media: '(min-width: 768px)' }]
        }
      },
      { docStates: [{ id: 'd1', name: 'heroSrcSet', type: 'string', defaultValue: '' }] }
    )

    expect(app).toContain('const heroSrcSet = useDocState("heroSrcSet")')
    expect(app).toContain('<source srcSet={heroSrcSet} media="(min-width: 768px)" />')
    expect(app).toContain('src="https://x/fallback.jpg"')
  })

  test('responsive image sources accept src and srcExpr aliases', () => {
    const { app } = compileNode(
      {
        image: {
          src: 'https://x/fallback.jpg',
          alt: '',
          sources: [
            { src: 'https://x/static-mobile.jpg', media: '(max-width: 640px)' },
            { srcExpr: 'mobileHeroSrc', type: 'image/webp' }
          ]
        }
      },
      { docStates: [{ id: 'd1', name: 'mobileHeroSrc', type: 'string', defaultValue: '' }] }
    )

    expect(app).toContain('const mobileHeroSrc = useDocState("mobileHeroSrc")')
    expect(app).toContain(
      '<source srcSet="https://x/static-mobile.jpg" media="(max-width: 640px)" />'
    )
    expect(app).toContain('<source srcSet={mobileHeroSrc} type="image/webp" />')
    expect(app).toContain('src="https://x/fallback.jpg"')
  })

  test('invalid responsive image sources are dropped without changing fallback image emit', () => {
    const { app, warnings } = compileNode({
      image: {
        src: 'https://x/fallback.jpg',
        alt: '',
        sources: [{ srcSetExpr: 'missingSrcSet' }, { media: '(max-width: 640px)' }]
      }
    })

    expect(warnings.some((w) => w.code === 'image-source-unknown')).toBe(true)
    expect(app).not.toContain('<picture>')
    expect(app).not.toContain('<source')
    expect(app).toContain('<img')
    expect(app).toContain('src="https://x/fallback.jpg"')
  })

  test('missing src → warn + plain node (not an <img>)', () => {
    const { app, warnings } = compileNode({ image: { alt: 'x' } })
    expect(warnings.map((w) => w.code)).toContain('image-missing-src')
    expect(app).not.toContain('<img')
  })

  test('bad srcExpr → skip (plain node)', () => {
    const { app, warnings } = compileNode({ image: { srcExpr: 'unknownVar', alt: '' } })
    expect(warnings.some((w) => w.code === 'image-src-unknown')).toBe(true)
    expect(app).not.toContain('<img')
  })

  test('invalid aspectRatio → warn + dropped', () => {
    const { app, warnings } = compileNode({ aspectRatio: 'wide' }, { type: 'FRAME' })
    expect(warnings.map((w) => w.code)).toContain('aspect-ratio-invalid')
    expect(app).not.toContain('aspect-[')
  })

  test('no image/aspect config → byte-identical (no <img>, no aspect)', () => {
    const { app } = compileNode({})
    expect(app).not.toContain('<img')
    expect(app).not.toContain('aspect-[')
  })

  test('image classes are seeded into the Tailwind safelist (index.css)', () => {
    const { files } = compileNode({
      image: { src: 'https://x/a.png', alt: 'a', objectFit: 'cover' },
      aspectRatio: '16/9'
    })
    const css = files.get('src/index.css') as string
    expect(css).toContain('object-cover')
    expect(css).toContain('aspect-[16/9]')
  })

  test('onClick on an image node emits on the <img>', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [{ id: 'd1', name: 'open', type: 'string', defaultValue: '' }]
    })
    graph.createNode('RECTANGLE', pageId, {
      name: 'Clickable',
      width: 100,
      height: 100,
      interactiveProps: { image: { src: 'https://x/a.png', alt: 'a' } },
      events: {
        onClick: [{ id: 'a', kind: 'setVariable', targetName: 'open', valueExpr: '"yes"' }]
      }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'img' })
    })
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain('<img')
    expect(app).toContain('onClick={')
    expect(app).toContain('setDocState("open", "yes")')
  })
})
