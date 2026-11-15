import { describe, expect, test } from 'bun:test'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { parsePenFile, REMOTE_PEN_PARSE_LIMITS } from '@open-pencil/pen'
import { componentSubtreeVersion } from '@open-pencil/scene-graph/libraries'
import { REMOTE_COMPONENT_LIBRARY_DESCRIPTOR_LIMITS } from '@open-pencil/scene-graph/remote-library-manifest'
import { fetchStub } from '@open-pencil/test-support/fetch'

import {
  REMOTE_LIBRARY_LIMITS,
  loadRemoteLibraryCandidate,
  parseRemoteLibraryManifestText,
  parseRemoteLibraryURL
} from '@/app/lowcode/remote-library-source'

import {
  manifestFixture,
  FIG_ARTIFACT_URL,
  ARTIFACT_URL,
  PEN_BYTES,
  VALID_COMPONENT,
  validManifestShell,
  type FetchCall,
  MANIFEST_URL,
  fixtureFetch,
  artifactResponse,
  PEN_SOURCE,
  UNSAFE_IMAGE_HASH,
  responseAt
} from '#tests/helpers/remote-library-source/fixture'

describe('remote component library source', () => {
  test('uses the shared strict descriptor limits', () => {
    expect(REMOTE_LIBRARY_LIMITS).toMatchObject(REMOTE_COMPONENT_LIBRARY_DESCRIPTOR_LIMITS)
  })

  test('accepts only canonical public HTTPS URLs, with an explicit loopback HTTP test escape hatch', () => {
    const rejected = [
      'http://libraries.openpencil.dev/manifest.json',
      'https://user:secret@libraries.openpencil.dev/manifest.json',
      'https://libraries.openpencil.dev/manifest.json#fragment',
      'https://libraries.openpencil.dev/manifest.json?channel=beta',
      'https://libraries.openpencil.dev:8443/manifest.json',
      'https://127.0.0.1/manifest.json',
      'https://intranet/manifest.json',
      'https://xn--bcher-kva.openpencil.dev/manifest.json',
      'https://libraries.openpencil.test/manifest.json',
      'https://LIBRARIES.openpencil.dev/manifest.json',
      'https://libraries.openpencil.dev:443/manifest.json'
    ]
    for (const value of rejected) expect(() => parseRemoteLibraryURL(value)).toThrow()

    expect(() => parseRemoteLibraryURL('http://127.0.0.1:4173/manifest.json')).toThrow('HTTPS')
    expect(
      parseRemoteLibraryURL('http://127.0.0.1:4173/manifest.json', {
        allowLoopbackHttp: true
      }).href
    ).toBe('http://127.0.0.1:4173/manifest.json')
    expect(() =>
      parseRemoteLibraryURL('http://192.168.1.2:4173/manifest.json', {
        allowLoopbackHttp: true
      })
    ).toThrow('HTTPS')
  })

  test('strictly parses the v1 manifest, media type, digest, URL extension, and exact fields', async () => {
    const valid = await manifestFixture()
    const wrongExtension = await manifestFixture({ artifactURL: FIG_ARTIFACT_URL })
    const wrongMediaType = await manifestFixture({ mediaType: 'text/plain' })
    const paddedDigest = await manifestFixture({ digest: `${'A'.repeat(43)}=` })
    const oversizedArtifact = await manifestFixture({
      format: 'fig',
      artifactURL: FIG_ARTIFACT_URL,
      byteLength: REMOTE_LIBRARY_LIMITS.maxArtifactBytes + 1
    })
    const oversizedPenArtifact = await manifestFixture({
      byteLength: REMOTE_PEN_PARSE_LIMITS.maxBytes + 1
    })
    const figAbovePenLimit = await manifestFixture({
      format: 'fig',
      artifactURL: FIG_ARTIFACT_URL,
      byteLength: REMOTE_PEN_PARSE_LIMITS.maxBytes + 1
    })
    const uppercasePenPath = await manifestFixture({
      artifactURL: 'https://libraries.openpencil.dev/brand/library.PEN'
    })
    expect(parseRemoteLibraryManifestText(JSON.stringify(valid))).toMatchObject({
      format: 'openpencil.component-library',
      schemaVersion: 1,
      libraryId: 'brand-library',
      source: { kind: 'url', ref: ARTIFACT_URL },
      artifact: {
        format: 'pen',
        mediaType: 'application/json',
        byteLength: PEN_BYTES.byteLength,
        integrity: { algorithm: 'SHA-256' }
      }
    })

    expect(() =>
      parseRemoteLibraryManifestText(JSON.stringify({ ...valid, unsignedExtra: true }))
    ).toThrow('exactly')
    expect(() => parseRemoteLibraryManifestText(JSON.stringify(wrongExtension))).toThrow(
      'end in .pen'
    )
    expect(() => parseRemoteLibraryManifestText(JSON.stringify(wrongMediaType))).toThrow(
      'application/json'
    )
    expect(() => parseRemoteLibraryManifestText(JSON.stringify(paddedDigest))).toThrow('SHA-256')
    expect(() => parseRemoteLibraryManifestText(JSON.stringify(oversizedArtifact))).toThrow(
      'byteLength'
    )
    expect(() => parseRemoteLibraryManifestText(JSON.stringify(oversizedPenArtifact))).toThrow(
      `1 to ${REMOTE_PEN_PARSE_LIMITS.maxBytes} for pen`
    )
    expect(
      parseRemoteLibraryManifestText(JSON.stringify(figAbovePenLimit)).artifact.byteLength
    ).toBe(REMOTE_PEN_PARSE_LIMITS.maxBytes + 1)
    expect(
      parseRemoteLibraryManifestText(JSON.stringify(uppercasePenPath)).source.ref.endsWith('.PEN')
    ).toBe(true)
  })

  test('bounds component count and all manifest identifiers and rejects control characters', async () => {
    const tooManyComponents = Array.from(
      { length: REMOTE_LIBRARY_LIMITS.maxComponents + 1 },
      () => VALID_COMPONENT
    )
    const oversizedManifest = await manifestFixture({ components: tooManyComponents })
    expect(() => parseRemoteLibraryManifestText(JSON.stringify(oversizedManifest))).toThrow(
      'more than'
    )

    const invalidComponents = [
      { ...VALID_COMPONENT, key: 'k'.repeat(REMOTE_LIBRARY_LIMITS.maxComponentKeyLength + 1) },
      { ...VALID_COMPONENT, nodeId: 'n'.repeat(REMOTE_LIBRARY_LIMITS.maxNodeIdLength + 1) },
      { ...VALID_COMPONENT, version: 'v'.repeat(REMOTE_LIBRARY_LIMITS.maxVersionLength + 1) },
      { ...VALID_COMPONENT, name: 'n'.repeat(REMOTE_LIBRARY_LIMITS.maxNameLength + 1) },
      { ...VALID_COMPONENT, key: 'key\u0000control' }
    ]
    const invalidManifests = [
      await manifestFixture({
        libraryId: 'l'.repeat(REMOTE_LIBRARY_LIMITS.maxLibraryIdLength + 1)
      }),
      await manifestFixture({ name: 'bad\nname' }),
      ...invalidComponents.map((component) => ({
        ...validManifestShell(),
        components: [component]
      }))
    ]
    for (const value of invalidManifests) {
      expect(() => parseRemoteLibraryManifestText(JSON.stringify(value))).toThrow()
    }

    for (const components of [
      [],
      [VALID_COMPONENT, { ...VALID_COMPONENT, nodeId: 'other-node' }],
      [VALID_COMPONENT, { ...VALID_COMPONENT, key: 'other-key' }]
    ]) {
      const manifest = await manifestFixture({ components })
      expect(() => parseRemoteLibraryManifestText(JSON.stringify(manifest))).toThrow()
    }
  })

  test('loads and validates a real .pen artifact with credential-free no-redirect requests', async () => {
    const manifest = await manifestFixture()
    const calls: FetchCall[] = []
    const candidate = await loadRemoteLibraryCandidate(MANIFEST_URL, {
      fetchImpl: fixtureFetch(manifest, () => artifactResponse(), calls)
    })

    expect(candidate.manifestURL).toBe(MANIFEST_URL)
    expect(candidate.artifact).toMatchObject({
      url: ARTIFACT_URL,
      format: 'pen',
      byteLength: PEN_BYTES.byteLength
    })
    expect(candidate.sourceGraph.getNode('button')?.type).toBe('COMPONENT')
    expect(Object.hasOwn(candidate.artifact, 'bytes')).toBe(false)
    expect(calls.map((call) => call.href)).toEqual([MANIFEST_URL, ARTIFACT_URL])
    for (const { init } of calls) {
      expect(init).toMatchObject({
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store'
      })
      expect(init?.signal).toBeInstanceOf(AbortSignal)
    }
    expect(new Headers(calls[0]?.init?.headers).get('accept')).toBe('application/json')
    expect(new Headers(calls[1]?.init?.headers).get('accept')).toBe('application/json')
    expect(calls[0]?.init?.signal).toBe(calls[1]?.init?.signal)
  })

  test('loads and validates a real .fig artifact through the bounded all-pages decoder', async () => {
    const registry = new IORegistry(BUILTIN_IO_FORMATS)
    const figSourceGraph = parsePenFile(PEN_SOURCE)
    figSourceGraph.updateNode('button', { componentKey: 'fig-button-key' })
    const written = await registry.writeDocument('fig', figSourceGraph, { renderThumbnail: false })
    if (!(written.data instanceof Uint8Array)) throw new Error('Expected binary .fig output')
    const bytes = written.data
    const decoded = await registry.readDocumentAs(
      'fig',
      { name: 'library.fig', mimeType: 'application/octet-stream', data: bytes },
      { populate: 'all' }
    )
    const component = [...decoded.graph.nodes.values()].find((node) => node.type === 'COMPONENT')
    if (!component) throw new Error('Expected a decoded .fig component')
    const components = [
      {
        key: 'fig-button-key',
        name: component.name,
        version: componentSubtreeVersion(decoded.graph, component.id),
        nodeId: component.id,
        type: 'COMPONENT'
      }
    ]
    const manifest = await manifestFixture({
      artifactBytes: bytes,
      artifactURL: FIG_ARTIFACT_URL,
      format: 'fig',
      components
    })

    const candidate = await loadRemoteLibraryCandidate(MANIFEST_URL, {
      fetchImpl: fixtureFetch(manifest, () =>
        artifactResponse(bytes, FIG_ARTIFACT_URL, 'application/octet-stream')
      )
    })
    expect(candidate.artifact.format).toBe('fig')
    expect(
      [...candidate.sourceGraph.nodes.values()].some(
        (node) => node.type === 'COMPONENT' && node.componentKey === 'fig-button-key'
      )
    ).toBe(true)
  })

  test('rejects a remote artifact whose referenced image has an unsafe header', async () => {
    const registry = new IORegistry(BUILTIN_IO_FORMATS)
    const figSourceGraph = parsePenFile(PEN_SOURCE)
    figSourceGraph.updateNode('button', {
      componentKey: 'fig-button-key',
      fills: [
        {
          type: 'IMAGE',
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          imageHash: UNSAFE_IMAGE_HASH,
          imageScaleMode: 'FILL'
        }
      ]
    })
    figSourceGraph.images.set(UNSAFE_IMAGE_HASH, new Uint8Array([1, 2, 3]))
    const written = await registry.writeDocument('fig', figSourceGraph, { renderThumbnail: false })
    if (!(written.data instanceof Uint8Array)) throw new Error('Expected binary .fig output')
    const bytes = written.data
    const decoded = await registry.readDocumentAs(
      'fig',
      { name: 'library.fig', mimeType: 'application/octet-stream', data: bytes },
      { populate: 'all' }
    )
    const component = [...decoded.graph.nodes.values()].find((node) => node.type === 'COMPONENT')
    if (!component) throw new Error('Expected a decoded .fig component')
    const manifest = await manifestFixture({
      artifactBytes: bytes,
      artifactURL: FIG_ARTIFACT_URL,
      format: 'fig',
      components: [
        {
          key: 'fig-button-key',
          name: component.name,
          version: componentSubtreeVersion(decoded.graph, component.id),
          nodeId: component.id,
          type: 'COMPONENT'
        }
      ]
    })

    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(manifest, () =>
          artifactResponse(bytes, FIG_ARTIFACT_URL, 'application/octet-stream')
        )
      })
    ).rejects.toThrow(
      /image "7037807198c22a7d2b0807371d763779a84fdfcf".*complete PNG, JPEG, or WebP/
    )
  })

  test('rejects manifest status, content type, redirect, invalid UTF-8, and declared overflow', async () => {
    const cases: Array<{ response: () => Response; message: string }> = [
      {
        response: () =>
          responseAt(MANIFEST_URL, '{}', {
            status: 503,
            headers: { 'content-type': 'application/json' }
          }),
        message: 'HTTP 503'
      },
      {
        response: () =>
          responseAt(MANIFEST_URL, '<html>', {
            status: 200,
            headers: { 'content-type': 'text/html' }
          }),
        message: 'application/json'
      },
      {
        response: () =>
          responseAt('https://cdn.openpencil.dev/manifest.json', '{}', {
            status: 200,
            headers: { 'content-type': 'application/json' }
          }),
        message: 'redirects'
      },
      {
        response: () =>
          responseAt(MANIFEST_URL, Uint8Array.of(0xc3, 0x28), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          }),
        message: 'UTF-8'
      },
      {
        response: () =>
          responseAt(MANIFEST_URL, '{}', {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'content-length': String(REMOTE_LIBRARY_LIMITS.maxManifestBytes + 1)
            }
          }),
        message: 'byte limit'
      }
    ]
    for (const current of cases) {
      const fetchImpl = fetchStub(async () => current.response())
      await expect(loadRemoteLibraryCandidate(MANIFEST_URL, { fetchImpl })).rejects.toThrow(
        current.message
      )
    }
  })

  test('fails closed when the decoded artifact does not match the component manifest', async () => {
    const manifest = await manifestFixture({
      components: [{ ...VALID_COMPONENT, nodeId: 'missing-component' }]
    })
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(manifest, () => artifactResponse())
      })
    ).rejects.toThrow(/does not match.*cannot be resolved/)
  })
})
