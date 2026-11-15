import {
  parseMarketplaceControlListQuery,
  type MarketplaceControlFilterRule
} from '#marketplace/control-contract'
import { type MarketplaceImpactRequest } from '#marketplace/impact'
import { MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS } from '#marketplace/service'
import {
  parseMarketplaceReason,
  MARKETPLACE_RELEASE_CHANNELS,
  MARKETPLACE_SUBMISSION_STATUSES
} from '#marketplace/types'
import { type Context } from 'hono'

import { parseSha256Base64URL } from '@open-pencil/scene-graph/signed-manifest'

import { exactRecord, stringValue, record, optionalReason } from './body'
import {
  type MarketplaceHttpRecord,
  type MarketplaceHttpAdminPrincipal,
  PUBLISHER_STATUSES,
  PUBLISHER_KEY_STATUSES,
  OWNERSHIP_STATUSES,
  SUBMISSION_STATUSES
} from './contracts'
import { channel } from './responses'

export function statusValue<Value extends string>(
  value: unknown,
  values: ReadonlySet<Value>,
  path: string
): Value {
  if (typeof value !== 'string' || !values.has(value as Value)) {
    throw new TypeError(`${path} is not supported`)
  }
  return value as Value
}

export function mutationContext(source: MarketplaceHttpRecord, actor: string) {
  return {
    actor,
    ...(typeof source.reason === 'string' ? { reason: source.reason } : {})
  }
}

export function operatorMutationContext(
  source: MarketplaceHttpRecord,
  principal: MarketplaceHttpAdminPrincipal & { correlationId: string }
) {
  return {
    actor: principal.actor,
    reason: parseMarketplaceReason(source.reason, 'operator mutation reason'),
    correlationId: principal.correlationId
  }
}

export function assertTypedIdentifier(
  value: unknown,
  expected: string,
  path = 'operator mutation typedIdentifier'
): void {
  if (value !== expected) throw new TypeError(`${path} does not exactly match the affected subject`)
}

export function authorityDigest(value: unknown, path = 'authorityDigest'): string {
  return parseSha256Base64URL(value, path)
}

export function positivePathSequence(value: string, path: string): number {
  if (!/^[1-9][0-9]*$/.test(value)) throw new TypeError(`${path} must be a positive integer`)
  const sequence = Number(value)
  if (!Number.isSafeInteger(sequence)) throw new TypeError(`${path} is outside the safe range`)
  return sequence
}

export function rejectQuery(context: Context, resource: string): void {
  if (new URL(context.req.url).search !== '') {
    throw new TypeError(`${resource} does not accept query fields`)
  }
}

export function publicAuditPageQuery(context: Context): { after?: number; limit?: number } {
  const parameters = new URL(context.req.url).searchParams
  for (const key of parameters.keys()) {
    if (key !== 'after' && key !== 'limit') {
      throw new TypeError('Public audit query contains unknown fields')
    }
  }
  for (const key of ['after', 'limit'] as const) {
    if (parameters.getAll(key).length > 1) {
      throw new TypeError(`Public audit ${key} must not be repeated`)
    }
  }
  const afterValue = parameters.get('after')
  const limitValue = parameters.get('limit')
  if (afterValue !== null && !/^(?:0|[1-9][0-9]*)$/.test(afterValue)) {
    throw new TypeError('Public audit after must be a non-negative integer')
  }
  if (limitValue !== null && !/^[1-9][0-9]*$/.test(limitValue)) {
    throw new TypeError('Public audit limit must be a positive integer')
  }
  const after = afterValue === null ? undefined : Number(afterValue)
  const limit = limitValue === null ? undefined : Number(limitValue)
  if (after !== undefined && !Number.isSafeInteger(after)) {
    throw new TypeError('Public audit after is outside the safe range')
  }
  if (
    limit !== undefined &&
    (!Number.isSafeInteger(limit) || limit > MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS.maxPageSize)
  ) {
    throw new TypeError(
      `Public audit limit must be between 1 and ${MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS.maxPageSize}`
    )
  }
  return {
    ...(after === undefined ? {} : { after }),
    ...(limit === undefined ? {} : { limit })
  }
}

export function statusQuery<const Value extends string>(values: readonly Value[]) {
  return { kind: 'enum' as const, values }
}

export function enumQueryFilter<const Value extends string>(
  value: string | undefined,
  values: readonly Value[],
  path: string
): Value | undefined {
  if (value === undefined) return undefined
  const matched = values.find((candidate) => candidate === value)
  if (!matched) throw new TypeError(`${path} is not supported`)
  return matched
}

export function createdListQuery<const Filter extends string>(
  context: Context,
  filters: Record<Filter, MarketplaceControlFilterRule>
) {
  return parseMarketplaceControlListQuery(new URL(context.req.url).search, {
    sorts: ['created'],
    defaultSort: 'created',
    filters
  })
}

export function releaseCoordinateFilters(
  filters: { channel?: string; pluginId?: string },
  resource: 'submission' | 'release'
) {
  return {
    ...(filters.channel
      ? {
          channel: enumQueryFilter(
            filters.channel,
            MARKETPLACE_RELEASE_CHANNELS,
            `${resource} channel filter`
          )
        }
      : {}),
    ...(filters.pluginId ? { pluginId: filters.pluginId } : {})
  }
}

export function submissionStatusFilter(status: string | undefined) {
  return status
    ? {
        status: enumQueryFilter(status, MARKETPLACE_SUBMISSION_STATUSES, 'submission status filter')
      }
    : {}
}

export function impactRequest(value: unknown): MarketplaceImpactRequest {
  const source = exactRecord(value, 'impact preview', ['operation', 'subject', 'target'])
  const operation = stringValue(source.operation, 'impact preview operation')
  const subject = record(source.subject, 'impact preview subject')
  const target = record(source.target, 'impact preview target')
  switch (operation) {
    case 'publisher.status':
      exactRecord(subject, 'impact preview subject', ['publisherId'])
      exactRecord(target, 'impact preview target', ['status', 'reason'], ['status'])
      return {
        operation,
        publisherId: stringValue(subject.publisherId, 'impact preview publisher id'),
        status: statusValue(target.status, PUBLISHER_STATUSES, 'impact preview publisher status'),
        reason: optionalReason(target.reason, 'impact preview reason')
      }
    case 'publisher-key.status':
      exactRecord(subject, 'impact preview subject', ['keyId'])
      exactRecord(target, 'impact preview target', ['status', 'reason'], ['status'])
      return {
        operation,
        keyId: stringValue(subject.keyId, 'impact preview key id'),
        status: statusValue(
          target.status,
          PUBLISHER_KEY_STATUSES,
          'impact preview publisher key status'
        ),
        reason: optionalReason(target.reason, 'impact preview reason')
      }
    case 'ownership.status':
      exactRecord(subject, 'impact preview subject', ['pluginId'])
      exactRecord(target, 'impact preview target', ['status', 'reason'], ['status'])
      return {
        operation,
        pluginId: stringValue(subject.pluginId, 'impact preview plugin id'),
        status: statusValue(target.status, OWNERSHIP_STATUSES, 'impact preview ownership status'),
        reason: optionalReason(target.reason, 'impact preview reason')
      }
    case 'submission.status':
      exactRecord(subject, 'impact preview subject', ['submissionId'])
      exactRecord(target, 'impact preview target', ['status', 'reason'], ['status'])
      return {
        operation,
        submissionId: stringValue(subject.submissionId, 'impact preview submission id'),
        status: statusValue(target.status, SUBMISSION_STATUSES, 'impact preview submission status'),
        reason: optionalReason(target.reason, 'impact preview reason')
      }
    case 'submission.publish':
      exactRecord(subject, 'impact preview subject', ['submissionId'])
      exactRecord(target, 'impact preview target', [], [])
      return {
        operation,
        submissionId: stringValue(subject.submissionId, 'impact preview submission id')
      }
    case 'release.yank':
      exactRecord(subject, 'impact preview subject', ['pluginId', 'version', 'channel'])
      exactRecord(target, 'impact preview target', ['reason'])
      return {
        operation,
        coordinate: {
          pluginId: stringValue(subject.pluginId, 'impact preview plugin id'),
          version: stringValue(subject.version, 'impact preview version'),
          channel: channel(stringValue(subject.channel, 'impact preview channel'))
        },
        reason: stringValue(target.reason, 'impact preview reason')
      }
    case 'marketplace.publish':
      exactRecord(subject, 'impact preview subject', [], [])
      exactRecord(target, 'impact preview target', [], [])
      return { operation }
    default:
      throw new TypeError('impact preview operation is not supported')
  }
}
