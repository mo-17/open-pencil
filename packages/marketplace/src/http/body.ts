import { MARKETPLACE_ADMIN_ASSERTION_LIMITS } from '#marketplace/admin-assertion'
import { MARKETPLACE_REQUEST_AUTH_LIMITS } from '#marketplace/auth'
import { type Context } from 'hono'

import type { MarketplaceHttpRecord, ParsedBody } from './contracts'
import { HttpError } from './responses'

function isRecord(value: unknown): value is MarketplaceHttpRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function record(value: unknown, path: string): MarketplaceHttpRecord {
  if (!isRecord(value)) {
    throw new TypeError(`${path} must be an object`)
  }
  return value
}

export function exactRecord(
  value: unknown,
  path: string,
  allowed: readonly string[],
  required: readonly string[] = allowed
): MarketplaceHttpRecord {
  const source = record(value, path)
  const keys = Object.keys(source)
  if (keys.some((key) => !allowed.includes(key))) {
    throw new TypeError(`${path} contains unknown fields`)
  }
  if (required.some((key) => !Object.hasOwn(source, key))) {
    throw new TypeError(`${path} is missing required fields`)
  }
  return source
}

export function stringValue(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${path} must be a non-empty string`)
  }
  return value
}

export function positiveSafeIntegerValue(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`${path} must be a positive safe integer`)
  }
  return value
}

export function optionalReason(value: unknown, path: string): string | null {
  if (value === undefined || value === null) return null
  return stringValue(value, path)
}

export async function boundedJSON(context: Context): Promise<ParsedBody> {
  const contentType = context.req.header('content-type')?.toLowerCase() ?? ''
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/.test(contentType)) {
    throw new HttpError(415, 'Request Content-Type must be application/json')
  }
  const contentLength = context.req.header('content-length')
  if (contentLength) {
    const parsed = Number(contentLength)
    if (
      !Number.isSafeInteger(parsed) ||
      parsed < 0 ||
      parsed > MARKETPLACE_REQUEST_AUTH_LIMITS.maxBodyBytes
    ) {
      throw new HttpError(413, 'Marketplace request body exceeds the byte limit')
    }
  }
  const reader = context.req.raw.body?.getReader()
  if (!reader) throw new TypeError('Marketplace request body must be non-empty')
  const chunks: Uint8Array[] = []
  let byteLength = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      byteLength += value.byteLength
      if (byteLength > MARKETPLACE_REQUEST_AUTH_LIMITS.maxBodyBytes) {
        await reader.cancel('Marketplace request body exceeds the byte limit')
        throw new HttpError(413, 'Marketplace request body exceeds the byte limit')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (byteLength === 0) {
    throw new TypeError('Marketplace request body must be non-empty')
  }
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new TypeError('Marketplace request body must contain valid UTF-8')
  }
  try {
    return { bytes, value: JSON.parse(text) }
  } catch {
    throw new TypeError('Marketplace request body must contain valid JSON')
  }
}

export async function boundedAdminAssertionBody(request: Request): Promise<Uint8Array> {
  const contentLength = request.headers.get('content-length')
  if (contentLength !== null) {
    const parsed = Number(contentLength)
    if (
      !Number.isSafeInteger(parsed) ||
      parsed < 0 ||
      parsed > MARKETPLACE_ADMIN_ASSERTION_LIMITS.maxBodyBytes
    ) {
      throw new HttpError(413, 'Marketplace admin assertion body exceeds the byte limit')
    }
  }
  const reader = request.clone().body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let byteLength = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      byteLength += value.byteLength
      if (byteLength > MARKETPLACE_ADMIN_ASSERTION_LIMITS.maxBodyBytes) {
        await reader.cancel('Marketplace admin assertion body exceeds the byte limit')
        throw new HttpError(413, 'Marketplace admin assertion body exceeds the byte limit')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
