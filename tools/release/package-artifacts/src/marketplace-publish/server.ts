import { readFile } from 'node:fs/promises'

import * as v from 'valibot'

import { randomHex } from '@open-pencil/scene-graph/random'

import { loadLiveSnapshot, preparePublishCandidate, PublishInputError } from './candidate'
import type { PublishJobs } from './jobs'
import type { PublishProfile } from './profile'
import { PublishRequestError, readPublishRequest } from './request'
import { jobIdSchema } from './schema'

const publishSchema = v.strictObject({
  id: jobIdSchema,
  digest: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/u)),
  confirmed: v.literal(true)
})
const csp =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"

export function createPublishWorkbench(
  profile: PublishProfile,
  jobs: PublishJobs,
  origin: string,
  dependencies = { snapshot: () => loadLiveSnapshot(profile), prepare: preparePublishCandidate },
  script = ''
) {
  const session = randomHex(32)
  const cookieName = `op_publish_${new URL(origin).port}`
  const headers = {
    'Content-Security-Policy': csp,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  }
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers })
  const asset = async (name: string, type: string) =>
    new Response(await readFile(new URL(`./web/${name}`, import.meta.url)), {
      headers: { ...headers, 'Content-Type': type }
    })
  const authorized = (request: Request) =>
    request.headers
      .get('cookie')
      ?.split(';')
      .some((part) => part.trim() === `${cookieName}=${session}`)
  async function getResponse(pathname: string) {
    if (pathname === '/app.js')
      return new Response(script, {
        headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' }
      })
    if (pathname === '/style.css') return asset('style.css', 'text/css; charset=utf-8')
    if (pathname === '/api/state')
      return json({
        name: profile.name,
        destination: profile.publicBaseUrl,
        publisherId: profile.publisher.id,
        jobs: await jobs.list()
      })
    if (pathname.startsWith('/api/job/') && pathname.endsWith('/report')) {
      const id = v.parse(jobIdSchema, pathname.slice('/api/job/'.length, -'/report'.length))
      const response = json(await jobs.inspect(id))
      response.headers.set('Content-Disposition', `attachment; filename="${id}.json"`)
      return response
    }
    if (pathname.startsWith('/api/job/'))
      return json(await jobs.inspect(v.parse(jobIdSchema, pathname.slice('/api/job/'.length))))
    return json({ error: '没有此操作。' }, 404)
  }
  return async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url)
      if (url.origin !== origin || request.headers.get('host') !== new URL(origin).host)
        return json({ error: '不允许此主机访问本地发布台。' }, 403)
      if (request.method === 'GET' && url.pathname === '/') {
        const response = await asset('index.html', 'text/html; charset=utf-8')
        response.headers.set(
          'Set-Cookie',
          `${cookieName}=${session}; Path=/; HttpOnly; SameSite=Strict`
        )
        return response
      }
      if (!authorized(request)) return json({ error: '请先打开本地发布台首页。' }, 401)
      if (request.method === 'GET') return await getResponse(url.pathname)
      if (request.method !== 'POST') return json({ error: '没有此操作。' }, 404)
      const input = await readPublishRequest(request, origin)
      if (url.pathname === '/api/prepare') {
        const snapshot = await dependencies.snapshot()
        const candidate = await dependencies.prepare(profile, input, snapshot)
        return json(await jobs.create(candidate))
      }
      if (url.pathname === '/api/publish') {
        const action = v.safeParse(publishSchema, input)
        if (!action.success) return json({ error: '请确认完整的发布计划。' }, 400)
        await jobs.start(action.output.id, action.output.digest)
        return json(await jobs.inspect(action.output.id))
      }
      return json({ error: '没有此操作。' }, 404)
    } catch (cause) {
      if (cause instanceof PublishRequestError) return json({ error: cause.message }, cause.status)
      if (cause instanceof PublishInputError) return json({ error: cause.message }, 400)
      if (cause instanceof v.ValiError)
        return json({ error: '数据格式不正确，请重新检查文件。' }, 400)
      return json(
        { error: '操作未完成。请检查本地发布配置或操作记录后重试；已有发布不会被覆盖。' },
        409
      )
    }
  }
}
