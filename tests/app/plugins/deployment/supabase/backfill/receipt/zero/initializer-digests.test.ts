import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import { canonicalManifestJSON as canonicalJSON } from '@open-pencil/scene-graph/signed-manifest'

import {
  fixture,
  type InitializerMaterialV1,
  type JSONValue,
  type JSONObject
} from '#tests/helpers/lowcode/backend/receipt-zero/fixture'

function digestCanonicalDomain(domain: string, value: JSONValue): string {
  const hash = createHash('sha256')
  hash.update(domain, 'utf8')
  hash.update(Uint8Array.of(0))
  hash.update(canonicalJSON(value), 'utf8')
  return hash.digest('base64url')
}

function requiredString(owner: JSONObject, key: string): string {
  const value = owner[key]
  if (typeof value !== 'string') throw new TypeError(`${key} must be a string`)
  return value
}

function initializerIdentity(material: InitializerMaterialV1) {
  const planDigest = digestCanonicalDomain(fixture.planDomain, {
    format: fixture.initializerFormat,
    version: fixture.initializerVersion,
    material
  })
  return {
    planDigest,
    singleFlightKey: digestCanonicalDomain(fixture.singleFlightDomain, [
      'supabase-backfill-receipt-zero-initializer',
      planDigest
    ]),
    dispatchScopeKey: digestCanonicalDomain(fixture.scopeDomain, {
      format: fixture.initializerFormat,
      version: fixture.initializerVersion,
      providerId: requiredString(material.capture, 'providerId'),
      projectRef: requiredString(material.capture, 'projectRef')
    })
  }
}

function reversedInsertionOrder(value: JSONValue): JSONValue {
  if (Array.isArray(value)) return value.map(reversedInsertionOrder)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, entry]) => [key, reversedInsertionOrder(entry)])
  )
}

function mutated(
  domain: 'capture' | 'inspection' | 'installed' | 'source' | 'transaction',
  key: string,
  value: JSONValue
): InitializerMaterialV1 {
  const material = structuredClone(fixture.material)
  ;(material[domain] as { [key: string]: JSONValue })[key] = value
  return material
}

function collectFixtureValues(value: unknown): {
  readonly keys: readonly string[]
  readonly numbers: readonly number[]
  readonly strings: readonly string[]
} {
  const keys: string[] = []
  const numbers: number[] = []
  const strings: string[] = []
  const visit = (entry: unknown): void => {
    if (typeof entry === 'string') {
      strings.push(entry)
      return
    }
    if (typeof entry === 'number') {
      numbers.push(entry)
      return
    }
    if (entry === null || typeof entry !== 'object') return
    if (Array.isArray(entry)) {
      entry.forEach(visit)
      return
    }
    for (const [key, nested] of Object.entries(entry)) {
      keys.push(key)
      visit(nested)
    }
  }
  visit(value)
  return { keys, numbers, strings }
}

describe('Receipt-zero initializer digests', () => {
  test('pins plan, single-flight, and stable-scope digests independent of object insertion order', () => {
    expect(fixture.planDomain).toBe('openpencil.native-receipt-zero-initializer-plan.v1')
    expect(fixture.singleFlightDomain).toBe(
      'openpencil.native-receipt-zero-initializer-single-flight.v1'
    )
    expect(fixture.scopeDomain).toBe('openpencil.native-receipt-zero-initializer-stable-scope.v1')
    expect(initializerIdentity(fixture.material)).toEqual({
      planDigest: fixture.planDigest,
      singleFlightKey: fixture.singleFlightKey,
      dispatchScopeKey: fixture.dispatchScopeKey
    })

    const reordered = reversedInsertionOrder(fixture.material) as InitializerMaterialV1
    expect(canonicalJSON(reordered)).toBe(canonicalJSON(fixture.material))
    expect(initializerIdentity(reordered)).toEqual(initializerIdentity(fixture.material))
  })

  test('binds every prerequisite and exact transaction material while keeping scope stable', () => {
    const baseline = initializerIdentity(fixture.material)
    for (const material of [
      mutated('source', 'revision', 'revision-mutated'),
      mutated('installed', 'snapshotMarker', '1:2,3:5'),
      mutated('inspection', 'batchSize', 26),
      mutated('capture', 'capturedHighWater', 43),
      mutated('transaction', 'queryVersion', 'forged-query-version')
    ]) {
      const changed = initializerIdentity(material)
      expect(changed.planDigest).not.toBe(baseline.planDigest)
      expect(changed.singleFlightKey).not.toBe(baseline.singleFlightKey)
      expect(changed.dispatchScopeKey).toBe(baseline.dispatchScopeKey)
    }

    const moved = structuredClone(fixture.material)
    for (const domain of [moved.source, moved.installed, moved.capture]) {
      ;(domain as { [key: string]: JSONValue }).projectRef = 'bcdefghijklmnopqrstu'
    }
    const movedIdentity = initializerIdentity(moved)
    expect(movedIdentity.dispatchScopeKey).not.toBe(baseline.dispatchScopeKey)
    expect(movedIdentity.planDigest).not.toBe(baseline.planDigest)
  })

  test('contains digests and observations, never raw secrets, SQL, URLs, or runtime authority', () => {
    const { keys, numbers, strings } = collectFixtureValues(fixture)
    const forbiddenTopLevel = new Set([
      'authority',
      'credential',
      'endpoint',
      'pat',
      'personalAccessToken',
      'precommit',
      'sql',
      'url'
    ])
    expect(Object.keys(fixture).filter((key) => forbiddenTopLevel.has(key))).toEqual([])
    expect(keys.filter((key) => /(?:secret|password|token|credential)/i.test(key))).toEqual([])
    expect(keys.filter((key) => /(?:endpoint|precommit)/i.test(key))).toEqual([])
    expect(keys.filter((key) => /(?:url|uri)$/i.test(key))).toEqual([])
    expect(keys.filter((key) => /sql/i.test(key) && !key.endsWith('Digest'))).toEqual([])
    expect(
      keys.filter(
        (key) =>
          /(?:authority|capability|permit|handle|proof)/i.test(key) &&
          !/(?:Digest|Observed)$/.test(key)
      )
    ).toEqual([])
    expect(numbers.every((value) => Number.isSafeInteger(value))).toBe(true)
    for (const value of strings) {
      expect(value).not.toMatch(/(?:https?|postgres(?:ql)?):\/\//i)
      expect(value).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s|service[_-]?role/i)
      expect(value).not.toMatch(/\b(?:select|insert|update|delete|create|alter|drop)\s+/i)
    }
  })
})
