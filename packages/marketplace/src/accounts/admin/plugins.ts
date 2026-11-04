import type { Database } from 'bun:sqlite'

import { suspendedMarketplaceReleaseKeys } from '#marketplace/moderation'
import type { MarketplaceService } from '#marketplace/service'
import { marketplaceReleaseCoordinateKey } from '#marketplace/types'
import { Hono } from 'hono'
import * as v from 'valibot'

import { consumeAccountLimit } from '../database'
import { accountJSON, accountJSONRequestError } from '../request'
import {
  pluginAdminQuerySchema,
  pluginAdminMutationSchema,
  pluginDisplayMutationSchema
} from '../schema'
import {
  catalogDisplayEntries,
  catalogDisplayHistory,
  updateCatalogDisplay,
  DisplayConflictError
} from './display'
import { reauthenticatedUntil } from './users'

export function createPluginAdminRoutes(options: {
  database: Database
  origin: string
  marketplace?: MarketplaceService
  principal: (request: Request) => Promise<Response | { id: string; sessionId: string }>
}) {
  const app = new Hono()
  app.get('/', async (c) => {
    const user = await options.principal(c.req.raw)
    if (user instanceof Response) return user
    if (!options.marketplace) return accountJSON({ message: '插件管理尚未连接签名市场。' }, 503)
    const parsed = v.safeParse(pluginAdminQuerySchema, c.req.query())
    if (!parsed.success) return accountJSON({ message: '插件筛选条件无效。' }, 400)
    const state = await options.marketplace.snapshot()
    const suspended = suspendedMarketplaceReleaseKeys(state)
    const moderationEvents = state.auditEvents.filter(
      (event) => event.action === 'release.suspended' || event.action === 'release.restored'
    )
    const lastBySubject = new Map(moderationEvents.map((event) => [event.subject, event]))
    const reasons = new Map(
      state.auditContexts.map((context) => [context.sequence, context.reason])
    )
    const submissions = new Map(state.submissions.map((submission) => [submission.id, submission]))
    const displays = new Map(
      catalogDisplayEntries(options.database).map((entry) => [entry.pluginId, entry])
    )
    const query = parsed.output
    const search = query.search.toLowerCase()
    const entries = state.releases
      .map((release) => {
        const submission = submissions.get(release.submissionId)
        if (!submission) throw new Error('Release submission missing')
        const candidate = displays.get(release.coordinate.pluginId)
        const display = candidate?.publisherId === release.publisherId ? candidate : undefined
        const key = marketplaceReleaseCoordinateKey(release.coordinate)
        const last = lastBySubject.get(`release:${key}`)
        let status: 'withdrawn' | 'suspended' | 'listed' = 'listed'
        if (release.yankedAt) status = 'withdrawn'
        else if (suspended.has(key)) status = 'suspended'
        return {
          ...release.coordinate,
          name: display?.name ?? submission.listing.displayName,
          summary: display?.summary ?? submission.listing.summary,
          description: submission.listing.description,
          categories: display?.categories ?? [...submission.listing.categories],
          displayRevision: display?.revision ?? 0,
          sourceName: submission.listing.displayName,
          sourceSummary: submission.listing.summary,
          sourceCategories: [...submission.listing.categories],
          publisherId: release.publisherId,
          status,
          publishedAt: release.publishedAt,
          manifestDigest: release.manifestDigest,
          reason: release.yankReason ?? (last ? reasons.get(last.sequence) : null) ?? null
        }
      })
      .filter(
        (entry) =>
          (query.status === 'all' || entry.status === query.status) &&
          (!search ||
            [entry.name, entry.pluginId, entry.publisherId].some((value) =>
              value.toLowerCase().includes(search)
            ))
      )
      .sort(
        (a, b) =>
          b.publishedAt.localeCompare(a.publishedAt) ||
          a.pluginId.localeCompare(b.pluginId) ||
          b.version.localeCompare(a.version)
      )
    const matchingPlugins = new Set(entries.map((entry) => entry.pluginId))
    const logs = state.auditEvents
      .filter(
        (event) =>
          (event.action === 'release.suspended' || event.action === 'release.restored') &&
          (!search ||
            event.subject.toLowerCase().includes(search) ||
            matchingPlugins.has(event.subject.slice('release:'.length, event.subject.indexOf('@'))))
      )
      .slice(-50)
      .reverse()
      .map((event) => {
        const identity = event.actor.startsWith('account:')
          ? options.database
              .query<{ email: string }, [string]>('SELECT email FROM user WHERE id=?')
              .get(event.actor.slice('account:'.length))
          : null
        return {
          sequence: event.sequence,
          plugin: event.subject.slice('release:'.length),
          action: event.action,
          actor: identity?.email ?? event.actor,
          reason:
            state.auditContexts.find((context) => context.sequence === event.sequence)?.reason ??
            '',
          time: event.time
        }
      })
    return accountJSON({
      plugins: entries.slice((query.page - 1) * 20, query.page * 20),
      total: entries.length,
      page: query.page,
      pageSize: 20,
      head: state.auditEvents.at(-1)?.eventHash ?? '',
      reauthenticatedUntil: reauthenticatedUntil(options.database, user.sessionId),
      logs: [...logs, ...catalogDisplayHistory(options.database, query.search)]
        .sort((a, b) => b.time.localeCompare(a.time) || b.sequence - a.sequence)
        .slice(0, 50)
    })
  })
  async function currentAdministrator(request: Request) {
    const user = await options.principal(request)
    if (user instanceof Response) return user
    if (!reauthenticatedUntil(options.database, user.sessionId))
      return accountJSON({ message: '请先重新验证当前管理员密码。' }, 403)
    return user
  }
  async function authorizeMutation(request: Request) {
    const error = accountJSONRequestError(request, options.origin, '请从本站后台操作。')
    if (error) return error
    const user = await currentAdministrator(request)
    if (user instanceof Response) return user
    if (!options.marketplace) return accountJSON({ message: '插件管理尚未连接签名市场。' }, 503)
    if (!consumeAccountLimit(options.database, `admin/plugins/${user.id}`, 30, 60))
      return accountJSON({ message: '操作过于频繁，请稍后重试。' }, 429)
    return { marketplace: options.marketplace, user }
  }
  app.post('/availability', async (c) => {
    const request = c.req.raw
    const authorization = await authorizeMutation(request)
    if (authorization instanceof Response) return authorization
    const parsed = v.safeParse(
      v.pipe(v.string(), v.parseJson(), pluginAdminMutationSchema),
      await request.text()
    )
    if (!parsed.success) return accountJSON({ message: '请检查插件、操作原因和确认信息。' }, 400)
    const { pluginId, version, channel, action, reason, confirmation, expectedHead } = parsed.output
    if (confirmation !== `${pluginId}@${version}#${channel}`)
      return accountJSON({ message: '确认标识与目标版本不一致。' }, 400)
    const live = await currentAdministrator(request)
    if (live instanceof Response) return live
    try {
      await authorization.marketplace.moderateRelease(
        { pluginId, version, channel },
        action === 'suspend',
        expectedHead,
        { actor: `account:${live.id}`, reason }
      )
      return accountJSON({
        message:
          action === 'suspend' ? '插件版本已下架，操作已记录。' : '插件版本已恢复，操作已记录。'
      })
    } catch {
      return accountJSON({ message: '插件或市场状态已变化，请刷新列表后重新确认。' }, 409)
    }
  })
  app.post('/display', async (c) => {
    const request = c.req.raw,
      authorization = await authorizeMutation(request)
    if (authorization instanceof Response) return authorization
    const parsed = v.safeParse(
      v.pipe(v.string(), v.parseJson(), pluginDisplayMutationSchema),
      await request.text()
    )
    if (!parsed.success)
      return accountJSON({ message: '请检查名称、简介、分类、操作原因与确认信息。' }, 400)
    const input = parsed.output
    if (input.confirmation !== `${input.pluginId}@${input.version}#${input.channel}`)
      return accountJSON({ message: '确认标识与目标版本不一致。' }, 400)
    const state = await authorization.marketplace.snapshot()
    if (state.auditEvents.at(-1)?.eventHash !== input.expectedHead)
      return accountJSON({ message: '市场状态已变化，请刷新后重新确认。' }, 409)
    const release = state.releases.find(
      (entry) =>
        entry.coordinate.pluginId === input.pluginId &&
        entry.coordinate.version === input.version &&
        entry.coordinate.channel === input.channel
    )
    if (!release || release.yankedAt)
      return accountJSON({ message: '该发布版本不存在或已永久撤回。' }, 409)
    const live = await currentAdministrator(request)
    if (live instanceof Response) return live
    try {
      updateCatalogDisplay(options.database, live, release.publisherId, input)
      return accountJSON({ message: '插件名称、简介和分类已保存，网站展示立即生效，操作已记录。' })
    } catch (error) {
      if (error instanceof DisplayConflictError) return accountJSON({ message: error.message }, 409)
      return accountJSON({ message: '展示资料暂时无法保存，请刷新后重试。' }, 503)
    }
  })
  return app
}
