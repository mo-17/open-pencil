import { describe, expect, test } from 'bun:test'

import { fetchStub } from '@open-pencil/test-support/fetch'

import { loadRemoteLibraryCandidate } from '@/app/lowcode/remote-library-source'

import {
  manifestFixture,
  responseAt,
  MANIFEST_URL,
  fixtureFetch,
  artifactResponse,
  PEN_BYTES,
  ARTIFACT_URL
} from '#tests/helpers/remote-library-source/fixture'

describe('remote component library artifact transport', () => {
  test('requires same-origin artifacts and the exact artifact response media type and URL', async () => {
    const crossOrigin = await manifestFixture({
      artifactURL: 'https://cdn.openpencil.dev/brand/library.pen'
    })
    let calls = 0
    const crossOriginFetch = fetchStub(async () => {
      calls += 1
      return responseAt(MANIFEST_URL, JSON.stringify(crossOrigin), {
        headers: { 'content-type': 'application/json' }
      })
    })
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, { fetchImpl: crossOriginFetch })
    ).rejects.toThrow('same origin')
    expect(calls).toBe(1)

    const manifest = await manifestFixture()
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(manifest, () =>
          artifactResponse(PEN_BYTES, ARTIFACT_URL, 'text/plain')
        )
      })
    ).rejects.toThrow('application/json')
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(manifest, () =>
          responseAt(ARTIFACT_URL, PEN_BYTES, {
            status: 404,
            headers: { 'content-type': 'application/json' }
          })
        )
      })
    ).rejects.toThrow('HTTP 404')
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(manifest, () =>
          artifactResponse(PEN_BYTES, 'https://libraries.openpencil.dev/brand/other.pen')
        )
      })
    ).rejects.toThrow('redirects')
  })

  test('rejects declared and streamed artifact overflow and cancels the overflowing reader', async () => {
    const manifest = await manifestFixture()
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(manifest, () =>
          artifactResponse(PEN_BYTES, ARTIFACT_URL, 'application/json', {
            'content-length': String(PEN_BYTES.byteLength + 1)
          })
        )
      })
    ).rejects.toThrow('byte limit')

    let cancelled = false
    const overflow = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(PEN_BYTES)
        controller.enqueue(Uint8Array.of(0))
      },
      cancel() {
        cancelled = true
      }
    })
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(manifest, () =>
          responseAt(ARTIFACT_URL, overflow, {
            headers: { 'content-type': 'application/json' }
          })
        )
      })
    ).rejects.toThrow('byte limit')
    expect(cancelled).toBe(true)
  })

  test('requires exact artifact length and SHA-256 digest before decoding', async () => {
    const longerDeclaration = await manifestFixture({ byteLength: PEN_BYTES.byteLength + 1 })
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(longerDeclaration, () =>
          artifactResponse(PEN_BYTES, ARTIFACT_URL, 'application/json', {
            'content-length': String(PEN_BYTES.byteLength)
          })
        )
      })
    ).rejects.toThrow('length mismatch')

    const wrongDigest = await manifestFixture({ digest: 'A'.repeat(43) })
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: fixtureFetch(wrongDigest, () => artifactResponse())
      })
    ).rejects.toThrow('SHA-256 digest')
  })

  test('uses decoded response bytes when Content-Encoding changes Content-Length semantics', async () => {
    const manifest = await manifestFixture()
    const candidate = await loadRemoteLibraryCandidate(MANIFEST_URL, {
      fetchImpl: fixtureFetch(manifest, () =>
        artifactResponse(PEN_BYTES, ARTIFACT_URL, 'application/json', {
          'content-encoding': 'gzip',
          'content-length': String(Math.max(1, PEN_BYTES.byteLength - 5))
        })
      )
    })

    expect(candidate.sourceGraph.getNode('button')?.type).toBe('COMPONENT')
  })

  test('combines caller abort and timeout, cancelling an active response reader', async () => {
    const alreadyAborted = new AbortController()
    alreadyAborted.abort(new DOMException('already cancelled', 'AbortError'))
    let preAbortedCalls = 0
    const unexpectedFetch = fetchStub(async () => {
      preAbortedCalls += 1
      throw new Error('A pre-aborted load must not fetch')
    })
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, {
        fetchImpl: unexpectedFetch,
        signal: alreadyAborted.signal
      })
    ).rejects.toThrow('already cancelled')
    expect(preAbortedCalls).toBe(0)

    let started!: () => void
    const reading = new Promise<void>((resolve) => {
      started = resolve
    })
    let cancelled = false
    const pendingBody = new ReadableStream<Uint8Array>({
      pull() {
        started()
      },
      cancel() {
        cancelled = true
      }
    })
    const controller = new AbortController()
    const fetchImpl = fetchStub(async () =>
      responseAt(MANIFEST_URL, pendingBody, {
        headers: { 'content-type': 'application/json' }
      })
    )
    const pending = loadRemoteLibraryCandidate(MANIFEST_URL, {
      fetchImpl,
      signal: controller.signal
    })
    await reading
    controller.abort(new DOMException('caller cancelled', 'AbortError'))
    await expect(pending).rejects.toThrow('caller cancelled')
    expect(cancelled).toBe(true)

    const neverFetch = fetchStub(
      () =>
        new Promise<Response>(() => {
          void 0
        })
    )
    await expect(
      loadRemoteLibraryCandidate(MANIFEST_URL, { fetchImpl: neverFetch, timeoutMs: 5 })
    ).rejects.toMatchObject({ name: 'TimeoutError' })
  })
})
