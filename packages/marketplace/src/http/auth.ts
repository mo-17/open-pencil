import { timingSafeEqual } from 'node:crypto'

import {
  MARKETPLACE_ADMIN_ASSERTION_HEADER,
  verifyMarketplaceAdminAssertion
} from '#marketplace/admin-assertion'
import {
  MARKETPLACE_NONCE_NAMESPACES,
  verifyMarketplaceRequestSignature,
  type MarketplaceNonceStore,
  type MarketplaceSignedRequestHeaders
} from '#marketplace/auth'
import {
  assertMarketplaceOperatorAuthorization,
  type MarketplaceOperatorAuthorizationV2,
  type MarketplaceOperatorOperation
} from '#marketplace/operator-authorization'
import {
  type MarketplacePublisherMutationOperation,
  type MarketplaceVerifiedPublisherMutationRequest
} from '#marketplace/publisher/idempotency'
import { isMarketplaceLoopbackHost } from '#marketplace/serve-mode'
import { parseMarketplaceAuditActor, parseMarketplaceTimestamp } from '#marketplace/types'
import { type Context } from 'hono'

import { stringValue, boundedAdminAssertionBody } from './body'
import {
  type CreateMarketplaceHttpAppOptions,
  encoder,
  type MarketplaceHttpAdminOptions,
  type MarketplaceHttpAdminPrincipal
} from './contracts'
import { HttpError } from './responses'

function signedHeaders(context: Context): MarketplaceSignedRequestHeaders {
  const header = (name: string) => stringValue(context.req.header(name), `header ${name}`)
  return {
    audience: header('x-openpencil-marketplace-audience'),
    publisherId: header('x-openpencil-publisher-id'),
    keyId: header('x-openpencil-key-id'),
    timestamp: header('x-openpencil-timestamp'),
    nonce: header('x-openpencil-nonce'),
    signature: header('x-openpencil-signature')
  }
}

class MarketplacePublisherAuthorityResolutionFailureError extends Error {
  constructor() {
    super('Marketplace publisher authority resolution failed')
    this.name = 'MarketplacePublisherAuthorityResolutionFailureError'
  }
}

export async function authenticate(
  context: Context,
  body: Uint8Array,
  options: CreateMarketplaceHttpAppOptions,
  resolvePublicKey?: (
    publisherId: string,
    keyId: string,
    verifiedAt: number
  ) => Promise<CryptoKey | null>
) {
  const verifiedAt = (options.now ?? Date.now)()
  if (!Number.isSafeInteger(verifiedAt)) {
    throw new HttpError(503, 'Marketplace authentication clock is unavailable')
  }
  const resolve = async (publisherId: string, keyId: string): Promise<CryptoKey | null> => {
    try {
      return await (
        resolvePublicKey ??
        ((resolvedPublisherId, resolvedKeyId) =>
          options.service.resolveActivePublisherKey(resolvedPublisherId, resolvedKeyId, verifiedAt))
      )(publisherId, keyId, verifiedAt)
    } catch {
      throw new MarketplacePublisherAuthorityResolutionFailureError()
    }
  }
  let proof
  try {
    proof = await verifyMarketplaceRequestSignature(
      {
        method: context.req.method,
        url: context.req.url,
        body,
        headers: signedHeaders(context)
      },
      {
        audience: options.service.marketplaceId,
        now: () => verifiedAt,
        resolvePublicKey: resolve
      }
    )
  } catch (error) {
    if (error instanceof MarketplacePublisherAuthorityResolutionFailureError) {
      throw new HttpError(503, 'Marketplace publisher authority is unavailable')
    }
    throw new HttpError(401, 'Marketplace request authentication failed')
  }
  let consumed: boolean
  try {
    consumed = await options.service.nonces.consume(
      MARKETPLACE_NONCE_NAMESPACES.publisherRequestV2,
      proof.publisherId,
      proof.nonce,
      proof.freshUntil,
      verifiedAt
    )
  } catch {
    throw new HttpError(503, 'Marketplace request nonce authority is unavailable')
  }
  if (!consumed) throw new HttpError(401, 'Marketplace request authentication failed')
  return { publisherId: proof.publisherId, keyId: proof.keyId }
}

export async function authenticatePublisherMutation(
  context: Context,
  body: Uint8Array,
  options: CreateMarketplaceHttpAppOptions,
  operation: MarketplacePublisherMutationOperation,
  resolvePublicKey?: (publisherId: string, keyId: string) => Promise<CryptoKey | null>
): Promise<
  MarketplaceVerifiedPublisherMutationRequest & {
    readonly verifiedAt: number
  }
> {
  const verifiedAt = (options.now ?? Date.now)()
  if (!Number.isSafeInteger(verifiedAt)) {
    throw new HttpError(503, 'Marketplace authentication clock is unavailable')
  }
  const resolve = async (publisherId: string, keyId: string): Promise<CryptoKey | null> => {
    try {
      return await (
        resolvePublicKey ??
        ((resolvedPublisherId, resolvedKeyId) =>
          options.service.resolvePublisherKey(resolvedPublisherId, resolvedKeyId))
      )(publisherId, keyId)
    } catch {
      throw new MarketplacePublisherAuthorityResolutionFailureError()
    }
  }
  try {
    const proof = await verifyMarketplaceRequestSignature(
      {
        method: context.req.method,
        url: context.req.url,
        body,
        headers: signedHeaders(context)
      },
      {
        audience: options.service.marketplaceId,
        now: () => verifiedAt,
        resolvePublicKey: resolve
      }
    )
    return Object.freeze({ ...proof, operation, verifiedAt })
  } catch (error) {
    if (error instanceof MarketplacePublisherAuthorityResolutionFailureError) {
      throw new HttpError(503, 'Marketplace publisher authority is unavailable')
    }
    throw new HttpError(401, 'Marketplace request authentication failed')
  }
}

function bearerToken(context: Context): string | null {
  const authorization = context.req.header('authorization')
  const match = /^Bearer ([\x21-\x7e]+)$/.exec(authorization ?? '')
  return match?.[1] ?? null
}

function equalToken(left: string, right: string): boolean {
  const leftBytes = encoder.encode(left)
  const rightBytes = encoder.encode(right)
  return leftBytes.byteLength === rightBytes.byteLength && timingSafeEqual(leftBytes, rightBytes)
}

function configuredAdminToken(admin: MarketplaceHttpAdminOptions): string {
  if (typeof admin.token !== 'string' || admin.token.length < 32 || admin.token.length > 512) {
    throw new HttpError(503, 'Admin HTTP authentication is not configured')
  }
  return admin.token
}

async function authenticateAdminServiceAssertion(
  context: Context,
  assertion: string,
  secret: string,
  now: () => number,
  nonces: MarketplaceNonceStore
): Promise<MarketplaceHttpAdminPrincipal> {
  if (context.req.header('authorization') !== undefined) {
    throw new HttpError(401, 'Admin service assertion is invalid')
  }
  try {
    const principal = await verifyMarketplaceAdminAssertion(
      {
        assertion,
        method: context.req.method,
        url: context.req.url,
        body: await boundedAdminAssertionBody(context.req.raw)
      },
      { token: secret, nonces, now }
    )
    const pathname = new URL(context.req.url).pathname
    if (principal.authorization === undefined) {
      if (context.req.method !== 'GET' || pathname.startsWith('/admin/operator/')) {
        throw new HttpError(401, 'V1 admin service assertions are restricted to legacy reads')
      }
      return {
        actor: principal.actor,
        source: 'service-v1',
        requestId: principal.requestId,
        correlationId: principal.correlationId
      }
    }
    if (!pathname.startsWith('/admin/operator/') || !principal.assertionTimestamp) {
      throw new HttpError(401, 'V2 operator assertions are restricted to operator routes')
    }
    return {
      actor: principal.actor,
      source: 'operator-v2',
      requestId: principal.requestId,
      correlationId: principal.correlationId,
      authorization: principal.authorization,
      assertionTimestamp: principal.assertionTimestamp
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(401, 'Admin service assertion is invalid')
  }
}

export async function authenticateAdmin(
  context: Context,
  admin: MarketplaceHttpAdminOptions | undefined,
  now: () => number,
  nonces: MarketplaceNonceStore
): Promise<MarketplaceHttpAdminPrincipal> {
  if (!admin?.enabled) throw new HttpError(404, 'Admin HTTP routes are disabled')
  const hostname = new URL(context.req.url).hostname.replace(/^\[|\]$/g, '')
  if (!isMarketplaceLoopbackHost(hostname)) {
    throw new HttpError(404, 'Admin HTTP routes are only available on loopback')
  }
  const assertion = context.req.header(MARKETPLACE_ADMIN_ASSERTION_HEADER)
  if (context.req.method !== 'GET' && context.req.method !== 'HEAD' && assertion === undefined) {
    throw new HttpError(401, 'A V2 operator assertion is required for admin mutations')
  }
  if (assertion !== undefined) {
    return authenticateAdminServiceAssertion(
      context,
      assertion,
      configuredAdminToken(admin),
      now,
      nonces
    )
  }
  if (admin.requireServiceAssertion) {
    throw new HttpError(401, 'Admin service assertion is required')
  }
  if (admin.authenticate) {
    const principal = await admin.authenticate(context.req.raw)
    if (!principal) throw new HttpError(401, 'Admin principal is invalid')
    const actor = parseMarketplaceAuditActor(principal.actor, 'admin principal actor')
    const expiresAt =
      typeof principal.expiresAt === 'number'
        ? principal.expiresAt
        : Date.parse(parseMarketplaceTimestamp(principal.expiresAt, 'admin principal expiry'))
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now()) {
      throw new HttpError(401, 'Admin principal is expired')
    }
    return { actor, source: 'custom' }
  }
  const secret = configuredAdminToken(admin)
  const provided = bearerToken(context)
  if (!provided || !equalToken(provided, secret)) {
    throw new HttpError(401, 'Admin bearer token is invalid')
  }
  return { actor: 'admin:legacy-loopback', source: 'legacy' }
}

export async function authenticateOperator(
  context: Context,
  options: CreateMarketplaceHttpAppOptions,
  now: () => number,
  expectedOperation: MarketplaceOperatorOperation
): Promise<
  MarketplaceHttpAdminPrincipal & {
    source: 'operator-v2'
    correlationId: string
    authorization: MarketplaceOperatorAuthorizationV2
    assertionTimestamp: string
  }
> {
  const principal = await authenticateAdmin(context, options.admin, now, options.service.nonces)
  if (
    principal.source !== 'operator-v2' ||
    !principal.authorization ||
    !principal.assertionTimestamp ||
    !principal.correlationId
  ) {
    throw new HttpError(401, 'A V2 operator assertion is required')
  }
  try {
    assertMarketplaceOperatorAuthorization(principal.authorization, expectedOperation, {
      assertionTimestamp: principal.assertionTimestamp,
      now: now()
    })
  } catch {
    throw new HttpError(403, 'Marketplace operator authorization is invalid')
  }
  return principal as MarketplaceHttpAdminPrincipal & {
    source: 'operator-v2'
    correlationId: string
    authorization: MarketplaceOperatorAuthorizationV2
    assertionTimestamp: string
  }
}
