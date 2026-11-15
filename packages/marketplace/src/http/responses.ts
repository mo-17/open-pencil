import { serializeMarketplaceControlJSON } from '#marketplace/control-contract'
import { type MarketplacePublisherMutationExecution } from '#marketplace/publisher/idempotency'
import { type MarketplaceService } from '#marketplace/service'
import { MARKETPLACE_RELEASE_CHANNELS, type MarketplaceReleaseChannel } from '#marketplace/types'

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 500 | 503,
    message: string
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export function publisherMutationResponse(
  execution: MarketplacePublisherMutationExecution
): Response {
  return new Response(execution.response.json, {
    status: execution.response.status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff'
    }
  })
}

export function artifactResponse(
  artifact: Awaited<ReturnType<MarketplaceService['artifact']>>,
  immutable = true
): Response {
  if (!artifact) throw new HttpError(404, 'Marketplace artifact was not found')
  return new Response(new Uint8Array(artifact.bytes).buffer, {
    status: 200,
    headers: {
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
      'content-length': String(artifact.byteLength),
      'content-type': 'application/json; charset=utf-8',
      etag: `"${artifact.digest}"`,
      'x-content-type-options': 'nosniff'
    }
  })
}

export function channel(value: string): MarketplaceReleaseChannel {
  if (!MARKETPLACE_RELEASE_CHANNELS.includes(value as MarketplaceReleaseChannel)) {
    throw new HttpError(404, 'Marketplace catalog channel was not found')
  }
  return value as MarketplaceReleaseChannel
}

export function privateJSON(value: unknown, status = 200): Response {
  return new Response(serializeMarketplaceControlJSON(value), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff'
    }
  })
}
