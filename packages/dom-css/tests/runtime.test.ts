import { describe, expect, it } from 'bun:test'

import { exportHTMLBundle } from '#dom-css/export/bundle'
import { serializeHTML } from '#dom-css/export/html'

import { createCSSRuntime, parseHTMLDocument } from '@open-pencil/dom-css'
import { cardDocument } from '@open-pencil/test-support/dom-css'

describe('@open-pencil/dom-css runtime', () => {
  it('serializes DesignDOM as HTML', () => {
    expect(serializeHTML(cardDocument)).toContain('<article class="card">')
    expect(serializeHTML(cardDocument)).toContain('OpenPencil')
  })

  it('keeps attributes without a value, which selectors such as scoped styles match', () => {
    const html = serializeHTML(parseHTMLDocument('<div class="nav" data-v-8c3dd060 hidden></div>'))

    expect(html).toContain('<div class="nav" data-v-8c3dd060 hidden>')
  })

  it('keeps images with invalid Base64 inline instead of extracting them', async () => {
    const src = 'data:image/png;base64,A'
    const bundle = await exportHTMLBundle(
      {
        type: 'document',
        children: [{ type: 'element', tagName: 'img', attrs: { src }, children: [] }]
      },
      { html: 'standalone', assets: 'external' }
    )
    const page = bundle.files.find((file) => file.path === bundle.entrypoint)

    expect(bundle.files.some((file) => file.path.includes('/images/'))).toBe(false)
    expect(String(page?.content)).toContain(src)
  })

  it('serializes inline styles as Tailwind classes when requested', () => {
    const html = serializeHTML(
      {
        type: 'document',
        children: [
          {
            type: 'element',
            tagName: 'section',
            attrs: { class: 'card' },
            inlineStyle: {
              display: 'flex',
              padding: '16px',
              gap: '8px',
              'background-color': 'white'
            },
            children: [{ type: 'text', text: 'OpenPencil' }]
          }
        ]
      },
      { style: 'tailwind' }
    )

    expect(html).toBe('<section class="card flex p-4 gap-2 bg-white">OpenPencil</section>')
  })

  it('exports standalone HTML documents when requested', async () => {
    const bundle = await exportHTMLBundle(cardDocument, { html: 'standalone' })
    const html = String(bundle.files[0]?.content)

    expect(html).toContain('<!doctype html>')
    expect(html).toContain('data-open-pencil-html="standalone"')
    expect(html).toContain('OpenPencil')
    expect(html).not.toContain('@tailwindcss/browser@4')
  })

  it('precompiles Tailwind CSS for standalone Tailwind HTML', async () => {
    const bundle = await exportHTMLBundle(cardDocument, {
      html: 'standalone',
      style: 'tailwind'
    })
    const html = String(bundle.files[0]?.content)

    expect(html).toContain('<style>')
    expect(html).not.toContain('@tailwindcss/browser@4')
  })

  it('parses HTML with inline styles', () => {
    const document = parseHTMLDocument(
      '<section class="card" style="width: 320px; color: rgb(17, 24, 39)">OpenPencil</section>'
    )
    const section = document.children[0]

    expect(section?.type).toBe('element')
    if (section?.type !== 'element') return
    expect(section.tagName).toBe('section')
    expect(section.attrs.class).toBe('card')
    expect(section.inlineStyle?.width).toBe('320px')
    expect(section.inlineStyle?.color).toBe('rgb(17, 24, 39)')
    expect(section.children[0]).toEqual({ type: 'text', text: 'OpenPencil' })
  })

  it('drops active inline resource values while preserving ordinary declarations', () => {
    const document = parseHTMLDocument(
      '<section style="background-image: url(\'data:image/svg+xml;utf8,<svg></svg>\'); width: 320px">OpenPencil</section>'
    )
    const section = document.children[0]

    expect(section?.type).toBe('element')
    if (section?.type !== 'element') return
    expect(section.inlineStyle?.['background-image']).toBeUndefined()
    expect(section.inlineStyle?.width).toBe('320px')
  })

  it('removes active markup and dangerous URLs while preserving safe import resources', () => {
    const embeddedImage = 'data:image/png;base64,AAAA'
    const document = parseHTMLDocument(`
      <main id="hero" class="card" onclick="globalThis.pwned = 1"
        style="color: red; background-image: url(https://attacker.invalid/bg); width: 320px">
        <script>globalThis.pwned = 2</script>
        <iframe srcdoc="<script>globalThis.pwned = 3</script>"></iframe>
        <object data="https://attacker.invalid/object"></object>
        <img alt="Remote" src="https://attacker.invalid/pixel" onerror="globalThis.pwned = 4">
        <img alt="Embedded" src="${embeddedImage}">
        <a href="javascript:globalThis.pwned = 5" autofocus>Label</a>
        <security-probe>custom element</security-probe>
      </main>
    `)
    const html = serializeHTML(document)

    expect(html).toContain(
      '<main id="hero" class="card" style="color: red; background-image: url(https://attacker.invalid/bg); width: 320px">'
    )
    expect(html).toContain('<img alt="Remote" src="https://attacker.invalid/pixel">')
    expect(html).toContain(`<img alt="Embedded" src="${embeddedImage}">`)
    expect(html).toContain('<a>Label</a>')
    expect(html).not.toMatch(/script|iframe|object|security-probe|on(?:click|error)|javascript:/i)
  })

  it('sanitizes caller-built DesignDOM during serialization', () => {
    const html = serializeHTML({
      type: 'document',
      children: [
        {
          type: 'element',
          tagName: 'iframe',
          attrs: { srcdoc: '<script>globalThis.pwned = 1</script>' },
          children: []
        },
        {
          type: 'element',
          tagName: 'section',
          attrs: {
            class: 'card',
            onclick: 'globalThis.pwned = 2',
            style: 'color: red; background: url(javascript:globalThis.pwned=3)'
          },
          inlineStyle: {
            color: 'red',
            background: 'url(javascript:globalThis.pwned=3)'
          },
          children: [{ type: 'text', text: 'Safe content' }]
        }
      ]
    })

    expect(html).toBe('<section class="card" style="color: red">Safe content</section>')
  })

  it('has no runtime to default to outside a browser', () => {
    expect(() => createCSSRuntime()).toThrow('createHTMLEngineRuntime')
  })
})
