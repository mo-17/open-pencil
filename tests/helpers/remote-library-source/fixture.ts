import { parsePenFile } from '@open-pencil/pen'
import { componentSubtreeVersion } from '@open-pencil/scene-graph/libraries'
import { encodeBase64URL, webCryptoBuffer } from '@open-pencil/scene-graph/signed-manifest'
import { fetchStub } from '@open-pencil/test-support/fetch'

import { type RemoteLibraryArtifactFormat } from '@/app/lowcode/remote-library-source'

export const MANIFEST_URL = 'https://libraries.openpencil.dev/brand/manifest.json'

export const ARTIFACT_URL = 'https://libraries.openpencil.dev/brand/library.pen'

export const FIG_ARTIFACT_URL = 'https://libraries.openpencil.dev/brand/library.fig'

export const UNSAFE_IMAGE_HASH = 'ab'.repeat(20)

export const PEN_SOURCE = `${JSON.stringify({
  version: '2.14',
  children: [
    {
      id: 'button',
      type: 'frame',
      name: 'Button',
      reusable: true,
      width: 120,
      height: 40,
      children: [{ id: 'label', type: 'text', content: 'Go' }]
    }
  ]
})}\n`

export const PEN_BYTES = new TextEncoder().encode(PEN_SOURCE)

const PEN_GRAPH = parsePenFile(PEN_SOURCE)

const PEN_COMPONENT_VERSION = componentSubtreeVersion(PEN_GRAPH, 'button')

export const VALID_COMPONENT = Object.freeze({
  key: 'button-key',
  name: 'Button',
  version: PEN_COMPONENT_VERSION,
  nodeId: 'button',
  type: 'COMPONENT'
})

interface ManifestFixtureOptions {
  artifactBytes?: Uint8Array
  artifactURL?: string
  format?: RemoteLibraryArtifactFormat
  mediaType?: string
  byteLength?: number
  digest?: string
  libraryId?: string
  name?: string
  components?: unknown[]
}

export interface FetchCall {
  href: string
  init: RequestInit | undefined
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', webCryptoBuffer(bytes))
  return encodeBase64URL(new Uint8Array(digest))
}

export async function manifestFixture(
  options: ManifestFixtureOptions = {}
): Promise<Record<string, unknown>> {
  const format = options.format ?? 'pen'
  const artifactBytes = options.artifactBytes ?? PEN_BYTES
  return {
    format: 'openpencil.component-library',
    schemaVersion: 1,
    libraryId: options.libraryId ?? 'brand-library',
    name: options.name ?? 'Brand Library',
    components: options.components ?? [VALID_COMPONENT],
    source: {
      kind: 'url',
      ref: options.artifactURL ?? (format === 'fig' ? FIG_ARTIFACT_URL : ARTIFACT_URL)
    },
    artifact: {
      format,
      mediaType:
        options.mediaType ?? (format === 'fig' ? 'application/octet-stream' : 'application/json'),
      byteLength: options.byteLength ?? artifactBytes.byteLength,
      integrity: {
        algorithm: 'SHA-256',
        digest: options.digest ?? (await sha256(artifactBytes))
      }
    }
  }
}

export function responseAt(url: string, body: BodyInit | null, init: ResponseInit = {}): Response {
  const response = new Response(body, init)
  Object.defineProperty(response, 'url', { configurable: true, value: url })
  return response
}

export function fixtureFetch(
  manifest: Record<string, unknown>,
  artifactResponse: () => Response,
  calls: FetchCall[] = []
): typeof globalThis.fetch {
  return fetchStub(async (input, init) => {
    const href = String(input)
    calls.push({ href, init })
    if (href === MANIFEST_URL) {
      return responseAt(MANIFEST_URL, JSON.stringify(manifest), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      })
    }
    if (href === ARTIFACT_URL || href === FIG_ARTIFACT_URL) return artifactResponse()
    throw new Error(`Unexpected request: ${href}`)
  })
}

export function artifactResponse(
  bytes: Uint8Array = PEN_BYTES,
  url = ARTIFACT_URL,
  mediaType = 'application/json',
  headers: Record<string, string> = {}
): Response {
  return responseAt(url, webCryptoBuffer(bytes), {
    status: 200,
    headers: { 'content-type': mediaType, ...headers }
  })
}

export function validManifestShell(): Record<string, unknown> {
  return {
    format: 'openpencil.component-library',
    schemaVersion: 1,
    libraryId: 'brand-library',
    name: 'Brand Library',
    source: { kind: 'url', ref: ARTIFACT_URL },
    artifact: {
      format: 'pen',
      mediaType: 'application/json',
      byteLength: PEN_BYTES.byteLength,
      integrity: { algorithm: 'SHA-256', digest: 'A'.repeat(43) }
    }
  }
}
