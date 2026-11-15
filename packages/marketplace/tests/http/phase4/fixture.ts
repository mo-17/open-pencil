import { expect } from 'bun:test'

import {
  createMarketplaceHttpApp,
  createMarketplaceService,
  createMemoryMarketplaceArtifactStore,
  createMemoryMarketplaceNonceStore,
  createMemoryMarketplaceRepository,
  signMarketplaceRequest,
  type MarketplaceRepository,
  type MarketplaceTransaction,
  type MarketplaceService
} from '@open-pencil/marketplace'
import { signPluginManifest, type PluginManifestPayloadV1 } from '@open-pencil/plugin-contracts'
import { exportEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'
import { pluginPayload } from '@open-pencil/test-support/plugins/manifest'

export const NOW = '2026-08-05T12:00:00.000Z'

export const BEFORE = '2026-08-05T11:59:00.000Z'

export const LOOPBACK_ORIGIN = 'http://localhost'

export const MARKETPLACE_ID = 'openpencil-marketplace'

export const OPERATOR_TOKEN = 'phase4-operator-credential'

export const EXPIRED_TOKEN = 'phase4-expired-credential'

export const LEGACY_TOKEN = 'l'.repeat(32)

export const V2_OPERATOR_ACTOR = `portal:${'A'.repeat(43)}`

export const V2_STEP_UP_GRANT_DIGEST = 'A'.repeat(43)

export const encoder = new TextEncoder()

interface TestPublisher {
  id: string
  keyId: string
  keyPair: CryptoKeyPair
  pluginId: string
}

interface Phase4AdminPrincipal {
  actor: string
  expiresAt: number
}

interface MarketplaceHttpTestRecord {
  [key: string]: unknown
}

interface MarketplaceHttpTestPage {
  schemaVersion: 1
  items: MarketplaceHttpTestRecord[]
  nextCursor: string | null
}

interface Phase4AdminOptions {
  enabled: boolean
  token?: string
  authenticate?: (request: Request) => Promise<Phase4AdminPrincipal | null>
}

interface Phase4Fixture {
  app: ReturnType<typeof createMarketplaceHttpApp>
  artifacts: ReturnType<typeof createMemoryMarketplaceArtifactStore>
  afterNextPublisherMutationOperation(operation: () => unknown): void
  beforeNextTransaction(operation: (transaction: MarketplaceTransaction) => unknown): void
  createApp(admin?: Phase4AdminOptions): ReturnType<typeof createMarketplaceHttpApp>
  mutateRepository(operation: (transaction: MarketplaceTransaction) => unknown): Promise<unknown>
  nextNonce(): string
  publishers: Record<'alpha' | 'beta', TestPublisher>
  service: MarketplaceService
  submissions: {
    alphaDraftV2: Awaited<ReturnType<MarketplaceService['submit']>>
    alphaDraftV3: Awaited<ReturnType<MarketplaceService['submit']>>
    alphaRelease: Awaited<ReturnType<MarketplaceService['submit']>>
    betaDraft: Awaited<ReturnType<MarketplaceService['submit']>>
  }
}

export function payloadFor(
  publisher: TestPublisher,
  version: string,
  moduleName = `${publisher.id} module`
): PluginManifestPayloadV1 {
  const payload = pluginPayload(version, moduleName)
  return {
    ...payload,
    plugin: {
      ...payload.plugin,
      id: publisher.pluginId,
      name: `${publisher.id} plugin`,
      version
    },
    publisher: {
      id: publisher.id,
      name: publisher.id,
      keyId: publisher.keyId
    }
  }
}

export function listing(
  publisherId: string,
  version: string,
  description = 'Phase 4 test listing'
) {
  return {
    displayName: `${publisherId} ${version}`,
    summary: `${publisherId} marketplace submission ${version}`,
    description,
    categories: [`${publisherId}-utility`],
    iconUrl: null,
    homepageUrl: null
  }
}

async function registerPublisher(
  service: MarketplaceService,
  id: string,
  pluginId: string,
  notAfter = '2027-01-01T00:00:00.000Z'
): Promise<TestPublisher> {
  const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const publisher = { id, keyId: `${id}.release`, keyPair, pluginId }
  await service.registerPublisher(
    {
      publisher: { id, displayName: `${id} plugins` },
      key: {
        keyId: publisher.keyId,
        publisherId: id,
        publicKeyPem: await exportEd25519PublicKeyPem(keyPair.publicKey),
        notBefore: '2026-01-01T00:00:00.000Z',
        notAfter
      }
    },
    { actor: `publisher:${id}`, time: BEFORE }
  )
  await service.transitionPublisherKey(publisher.keyId, 'active', {
    actor: 'admin:fixture',
    time: BEFORE
  })
  await service.transitionPublisher(id, 'active', { actor: 'admin:fixture', time: BEFORE })
  await service.requestOwnership(pluginId, id, { actor: `publisher:${id}`, time: BEFORE })
  await service.transitionOwnership(pluginId, 'active', {
    actor: 'admin:fixture',
    time: BEFORE
  })
  return publisher
}

async function submitVersion(
  service: MarketplaceService,
  publisher: TestPublisher,
  id: string,
  version: string,
  moduleName?: string
) {
  const manifest = await signPluginManifest(
    payloadFor(publisher, version, moduleName),
    publisher.keyPair.privateKey
  )
  const submission = await service.submit(
    {
      id,
      publisherId: publisher.id,
      channel: 'stable',
      manifest,
      listing: listing(publisher.id, version)
    },
    { actor: `publisher:${publisher.id}`, time: NOW }
  )
  return { manifest, submission }
}

export function principalAdminOptions(): Phase4AdminOptions {
  return {
    enabled: true,
    async authenticate(request) {
      const credential = request.headers.get('authorization')
      if (credential === `Bearer ${OPERATOR_TOKEN}`) {
        return {
          actor: 'admin:operator-alice',
          expiresAt: Date.parse(NOW) + 60_000
        }
      }
      if (credential === `Bearer ${EXPIRED_TOKEN}`) {
        return {
          actor: 'admin:expired-operator',
          expiresAt: Date.parse(NOW) - 1
        }
      }
      return null
    }
  }
}

export async function phase4Fixture(
  clocks: { serviceNow?: string; httpNow?: string; publisherKeyNotAfter?: string } = {}
): Promise<Phase4Fixture> {
  const backingRepository = createMemoryMarketplaceRepository()
  let afterNextPublisherMutationOperation: (() => unknown) | null = null
  let beforeNextTransaction: ((transaction: MarketplaceTransaction) => unknown) | null = null
  const repository: MarketplaceRepository = {
    nonces: backingRepository.nonces,
    snapshot: () => backingRepository.snapshot(),
    async immutableSnapshot() {
      return backingRepository.immutableSnapshot
        ? backingRepository.immutableSnapshot()
        : backingRepository.snapshot()
    },
    async transaction(operation) {
      const before = beforeNextTransaction
      beforeNextTransaction = null
      if (before) {
        await backingRepository.transaction(async (transaction) => {
          await before(transaction)
        })
      }
      return backingRepository.transaction(operation)
    },
    inspectPublisherMutation: (request, currentTime) =>
      backingRepository.inspectPublisherMutation(request, currentTime),
    async executePublisherMutation(request, currentTime, operation) {
      const before = beforeNextTransaction
      beforeNextTransaction = null
      if (before) {
        await backingRepository.transaction(async (transaction) => {
          await before(transaction)
        })
      }
      const after = afterNextPublisherMutationOperation
      afterNextPublisherMutationOperation = null
      return backingRepository.executePublisherMutation(
        request,
        currentTime,
        async (transaction) => {
          const result = await operation(transaction)
          if (after) await after()
          return result
        }
      )
    }
  }
  const artifacts = createMemoryMarketplaceArtifactStore()
  const service = createMarketplaceService({
    repository,
    artifacts,
    marketplaceId: MARKETPLACE_ID,
    publicBaseUrl: 'https://plugins.example.com/',
    now: () => new Date(clocks.serviceNow ?? NOW)
  })
  const alpha = await registerPublisher(
    service,
    'alpha',
    'alpha.analytics',
    clocks.publisherKeyNotAfter
  )
  const beta = await registerPublisher(service, 'beta', 'beta.toolbox', clocks.publisherKeyNotAfter)

  const alphaReleaseResult = await submitVersion(service, alpha, 'alpha-release-v1', '1.0.0')
  await service.transitionSubmission(alphaReleaseResult.submission.id, 'approved', {
    actor: 'admin:fixture',
    time: NOW
  })
  await service.publishSubmission(alphaReleaseResult.submission.id, {
    actor: 'admin:fixture',
    time: NOW
  })
  const alphaDraftV2 = (await submitVersion(service, alpha, 'alpha-draft-v2', '2.0.0')).submission
  const alphaDraftV3 = (await submitVersion(service, alpha, 'alpha-draft-v3', '3.0.0')).submission
  const betaDraft = (await submitVersion(service, beta, 'beta-draft-v1', '1.0.0')).submission

  let nonce = 0
  const nextNonce = () => `phase4nonce${String(++nonce).padStart(6, '0')}`
  const createApp = (admin?: Phase4AdminOptions) =>
    createMarketplaceHttpApp({
      service,
      nonces: createMemoryMarketplaceNonceStore(() => Date.parse(NOW)),
      now: () => Date.parse(clocks.httpNow ?? NOW),
      ...(admin
        ? {
            // Fail-first compatibility: Phase 4 adds the trusted authenticator shape.
            admin: admin as never
          }
        : {})
    })
  const app = createApp(principalAdminOptions())
  return {
    app,
    artifacts,
    afterNextPublisherMutationOperation(operation) {
      if (afterNextPublisherMutationOperation) {
        throw new Error('A Publisher mutation operation hook is already armed')
      }
      afterNextPublisherMutationOperation = operation
    },
    beforeNextTransaction(operation) {
      if (beforeNextTransaction) throw new Error('A transaction race hook is already armed')
      beforeNextTransaction = operation
    },
    createApp,
    mutateRepository: (operation) => backingRepository.transaction(operation),
    nextNonce,
    publishers: { alpha, beta },
    service,
    submissions: {
      alphaDraftV2,
      alphaDraftV3,
      alphaRelease: alphaReleaseResult.submission,
      betaDraft
    }
  }
}

export function signedHeaderRecord(
  headers: Awaited<ReturnType<typeof signMarketplaceRequest>>,
  hasBody: boolean
): Record<string, string> {
  return {
    ...(hasBody ? { 'content-type': 'application/json' } : {}),
    'x-openpencil-marketplace-audience': headers.audience,
    'x-openpencil-publisher-id': headers.publisherId,
    'x-openpencil-key-id': headers.keyId,
    'x-openpencil-timestamp': headers.timestamp,
    'x-openpencil-nonce': headers.nonce,
    'x-openpencil-signature': headers.signature
  }
}

export async function signedInit(
  fixture: Phase4Fixture,
  publisherId: 'alpha' | 'beta',
  url: string,
  options: { method?: 'GET' | 'POST'; value?: unknown; timestamp?: string; nonce?: string } = {}
): Promise<RequestInit> {
  const publisher = fixture.publishers[publisherId]
  const method = options.method ?? 'GET'
  const body = options.value === undefined ? undefined : JSON.stringify(options.value)
  const signature = await signMarketplaceRequest(
    {
      audience: MARKETPLACE_ID,
      publisherId,
      keyId: publisher.keyId,
      method,
      url,
      timestamp: options.timestamp ?? NOW,
      nonce: options.nonce ?? fixture.nextNonce(),
      body: encoder.encode(body ?? '')
    },
    publisher.keyPair.privateKey
  )
  return {
    method,
    headers: signedHeaderRecord(signature, body !== undefined),
    ...(body === undefined ? {} : { body })
  }
}

export async function signedRequest(
  fixture: Phase4Fixture,
  publisherId: 'alpha' | 'beta',
  path: string,
  options: { method?: 'GET' | 'POST'; value?: unknown; timestamp?: string } = {}
): Promise<Response> {
  const url = `${LOOPBACK_ORIGIN}${path}`
  return fixture.app.request(url, await signedInit(fixture, publisherId, url, options))
}

function adminHeaders(token = OPERATOR_TOKEN, additions: Record<string, string> = {}) {
  return { authorization: `Bearer ${token}`, ...additions }
}

export async function adminRequest(
  app: ReturnType<typeof createMarketplaceHttpApp>,
  path: string,
  options: {
    method?: 'GET' | 'POST'
    token?: string
    value?: unknown
    headers?: Record<string, string>
    origin?: string
  } = {}
): Promise<Response> {
  const body = options.value === undefined ? undefined : JSON.stringify(options.value)
  return app.request(`${options.origin ?? LOOPBACK_ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...adminHeaders(options.token, options.headers),
      ...(body === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(body === undefined ? {} : { body })
  })
}

export async function jsonRecord(response: Response): Promise<MarketplaceHttpTestRecord> {
  const value = await response.json()
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Expected an object response')
  }
  return value as MarketplaceHttpTestRecord
}

export async function page(response: Response) {
  const value = await jsonRecord(response)
  expect(value.schemaVersion).toBe(1)
  if (!Array.isArray(value.items)) throw new TypeError('Expected page items')
  const items = value.items.map((item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new TypeError('Expected page item object')
    }
    return item as MarketplaceHttpTestRecord
  })
  if (value.nextCursor !== null && typeof value.nextCursor !== 'string') {
    throw new TypeError('Expected nullable page cursor')
  }
  return {
    schemaVersion: 1,
    items,
    nextCursor: value.nextCursor
  } satisfies MarketplaceHttpTestPage
}

export function tamperCursor(value: string): string {
  const index = Math.max(0, value.length - 1)
  const replacement = value[index] === 'A' ? 'B' : 'A'
  return `${value.slice(0, index)}${replacement}`
}
