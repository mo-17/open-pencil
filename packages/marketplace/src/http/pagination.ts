import {
  MARKETPLACE_CONTROL_SCHEMA_VERSION,
  createRandomMarketplaceControlCursorKey,
  decodeMarketplaceControlCursor,
  encodeMarketplaceControlCursor,
  parseMarketplaceControlPage,
  parseMarketplaceControlPublisherAuditPage,
  type MarketplaceControlCursorBinding,
  type MarketplaceControlItemParser,
  type MarketplaceControlListQuery,
  type MarketplaceControlResource
} from '#marketplace/control-contract'
import type { MarketplaceControlReadPage } from '#marketplace/control-reader'
import { MARKETPLACE_AUDIT_ACTIONS } from '#marketplace/types'
import { type Context } from 'hono'

import type { CreateMarketplaceHttpAppOptions } from './contracts'
import { enumQueryFilter } from './parameters'
import { privateJSON } from './responses'

function queryFilters(query: MarketplaceControlListQuery): Record<string, string> {
  const filters: Record<string, string> = {}
  for (const [name, value] of Object.entries(query.filters)) {
    if (value !== undefined) filters[name] = value
  }
  return Object.fromEntries(
    Object.entries(filters).sort(([left], [right]) => left.localeCompare(right))
  )
}

export function createHttpPagination(options: CreateMarketplaceHttpAppOptions) {
  const cursorKey = options.cursorKey
    ? Promise.resolve(options.cursorKey)
    : createRandomMarketplaceControlCursorKey()
  async function paginatedValue<Item>(
    _context: Context,
    resource: MarketplaceControlResource,
    scope: string,
    query: MarketplaceControlListQuery,
    parseItem: MarketplaceControlItemParser<Item>,
    read: (
      page: MarketplaceControlReadPage & { expectedStateToken: string }
    ) => Promise<{ items: readonly Item[]; nextAfter: string | null; stateToken: string }>
  ) {
    const stateToken = await options.service.control.stateToken()
    const binding: MarketplaceControlCursorBinding = {
      resource,
      scope,
      sort: query.sort,
      filters: queryFilters(query),
      stateToken
    }
    const decoded = query.cursor
      ? await decodeMarketplaceControlCursor(query.cursor, await cursorKey, binding)
      : null
    const result = await read({
      limit: query.limit,
      ...(decoded ? { after: decoded.after } : {}),
      expectedStateToken: stateToken
    })
    const nextCursor = result.nextAfter
      ? await encodeMarketplaceControlCursor(
          {
            schemaVersion: MARKETPLACE_CONTROL_SCHEMA_VERSION,
            ...binding,
            stateToken: result.stateToken,
            after: result.nextAfter
          },
          await cursorKey
        )
      : null
    return parseMarketplaceControlPage(
      {
        schemaVersion: MARKETPLACE_CONTROL_SCHEMA_VERSION,
        items: result.items,
        nextCursor
      },
      parseItem
    )
  }

  async function paginated<Item>(
    context: Context,
    resource: MarketplaceControlResource,
    scope: string,
    query: MarketplaceControlListQuery,
    parseItem: MarketplaceControlItemParser<Item>,
    read: (
      page: MarketplaceControlReadPage & { expectedStateToken: string }
    ) => Promise<{ items: readonly Item[]; nextAfter: string | null; stateToken: string }>
  ): Promise<Response> {
    return privateJSON(await paginatedValue(context, resource, scope, query, parseItem, read))
  }

  async function publisherAuditPage(
    _context: Context,
    publisherId: string,
    query: MarketplaceControlListQuery
  ): Promise<Response> {
    const stateToken = await options.service.control.stateToken()
    const binding: MarketplaceControlCursorBinding = {
      resource: 'audit',
      scope: `publisher:${publisherId}`,
      sort: query.sort,
      filters: queryFilters(query),
      stateToken
    }
    const decoded = query.cursor
      ? await decodeMarketplaceControlCursor(query.cursor, await cursorKey, binding)
      : null
    const result = await options.service.control.publisherAudit(publisherId, {
      limit: query.limit,
      ...(decoded ? { after: decoded.after } : {}),
      expectedStateToken: stateToken,
      ...(query.filters.action
        ? {
            action: enumQueryFilter(
              query.filters.action,
              MARKETPLACE_AUDIT_ACTIONS,
              'publisher audit action filter'
            )
          }
        : {})
    })
    const nextCursor = result.nextAfter
      ? await encodeMarketplaceControlCursor(
          {
            schemaVersion: MARKETPLACE_CONTROL_SCHEMA_VERSION,
            ...binding,
            stateToken: result.stateToken,
            after: result.nextAfter
          },
          await cursorKey
        )
      : null
    return privateJSON(
      parseMarketplaceControlPublisherAuditPage({
        schemaVersion: MARKETPLACE_CONTROL_SCHEMA_VERSION,
        publisherId,
        items: result.items,
        nextCursor
      })
    )
  }
  return { paginated, paginatedValue, publisherAuditPage }
}

export type HttpPagination = ReturnType<typeof createHttpPagination>
