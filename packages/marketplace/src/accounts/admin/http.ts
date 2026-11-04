import type { Database } from 'bun:sqlite'

import type { MarketplaceService } from '#marketplace/service'
import { Hono } from 'hono'
import * as v from 'valibot'

import { consumeAccountLimit } from '../database'
import { accountJSON, accountJSONRequestError } from '../request'
import {
  smtpAdminRequestSchema,
  administratorReauthenticationSchema,
  userActionSchema,
  userMutationSchema,
  userDirectoryQuerySchema,
  userAuditQuerySchema,
  verificationDirectoryQuerySchema
} from '../schema'
import type { createMarketplaceAccounts } from '../service'
import { accountIsActive } from '../status'
import { listUserAudit } from './audit'
import { listAccountUsers, listVerificationRecords } from './directory'
import { createPluginAdminRoutes } from './plugins'
import { AccountAdminError, type createSMTPSettingsService } from './settings'
import {
  mutateAccountUser,
  reauthenticatedUntil,
  rememberReauthentication,
  UserAdminError
} from './users'

export function createAccountAdminRoutes(options: {
  database: Database
  auth: ReturnType<typeof createMarketplaceAccounts>
  origin: string
  smtp: ReturnType<typeof createSMTPSettingsService>
  marketplace?: MarketplaceService
}) {
  const app = new Hono()
  async function principal(request: Request) {
    const session = await options.auth.api.getSession({ headers: request.headers })
    if (!session?.user.emailVerified || !accountIsActive(options.database, session.user.id))
      return accountJSON({ message: '请先登录管理员账号。' }, 401)
    const role = options.database
      .query<{ userId: string }, [string]>(
        'SELECT userId FROM marketplace_account_administrators WHERE userId = ?'
      )
      .get(session.user.id)
    if (!role) return accountJSON({ message: '此账号没有管理后台权限。' }, 403)
    return { ...session.user, sessionId: session.session.id }
  }
  async function passwordError(request: Request, password: string): Promise<Response | null> {
    try {
      await options.auth.api.verifyPassword({ body: { password }, headers: request.headers })
      return null
    } catch {
      return accountJSON({ message: '当前管理员密码不正确，请重新输入。' }, 403)
    }
  }
  app.route('/plugins', createPluginAdminRoutes({ ...options, principal }))
  app.get('/smtp', async (context) => {
    const user = await principal(context.req.raw)
    if (user instanceof Response) return user
    return accountJSON({ ...options.smtp.snapshot(), administrator: { email: user.email } })
  })
  app.get('/users', async (context) => {
    const user = await principal(context.req.raw)
    if (user instanceof Response) return user
    const parsed = v.safeParse(userDirectoryQuerySchema, context.req.query())
    if (!parsed.success) return accountJSON({ message: '用户列表筛选条件无效。' }, 400)
    return accountJSON({
      ...listAccountUsers(options.database, parsed.output),
      reauthenticatedUntil: reauthenticatedUntil(options.database, user.sessionId)
    })
  })
  app.get('/verifications', async (context) => {
    const user = await principal(context.req.raw)
    if (user instanceof Response) return user
    const parsed = v.safeParse(verificationDirectoryQuerySchema, context.req.query())
    if (!parsed.success) return accountJSON({ message: '验证记录筛选条件无效。' }, 400)
    return accountJSON(listVerificationRecords(options.database, parsed.output))
  })
  app.get('/user-logs', async (context) => {
    const user = await principal(context.req.raw)
    if (user instanceof Response) return user
    const parsed = v.safeParse(userAuditQuerySchema, context.req.query())
    if (!parsed.success)
      return accountJSON({ message: '日志筛选条件无效，请检查用户、操作类型和时间范围。' }, 400)
    return accountJSON(listUserAudit(options.database, parsed.output))
  })
  app.use('/users/*', async (context, next) => {
    if (context.req.method !== 'POST') return next()
    const request = context.req.raw
    const error = accountJSONRequestError(request, options.origin, '请从本站后台操作。')
    if (error) return error
    return next()
  })
  app.post('/users/reauthenticate', async (context) => {
    const request = context.req.raw
    const user = await principal(request)
    if (user instanceof Response) return user
    if (!consumeAccountLimit(options.database, `admin/users/password/${user.id}`, 5, 60))
      return accountJSON({ message: '验证过于频繁，请稍后重试。' }, 429)
    const parsed = v.safeParse(
      v.pipe(v.string(), v.parseJson(), administratorReauthenticationSchema),
      await request.text()
    )
    if (!parsed.success) return accountJSON({ message: '请输入当前管理员密码。' }, 400)
    const failure = await passwordError(request, parsed.output.currentPassword)
    if (failure) return failure
    // Recheck after password verification yields; logout must not create a reusable grant.
    const current = await principal(request)
    if (current instanceof Response) return current
    return accountJSON({ expiresAt: rememberReauthentication(options.database, current.sessionId) })
  })
  app.post('/users/:id/:action', async (context) => {
    const request = context.req.raw
    const user = await principal(request)
    if (user instanceof Response) return user
    if (!consumeAccountLimit(options.database, `admin/users/action/${user.id}`, 30, 60))
      return accountJSON({ message: '操作过于频繁，请稍后重试。' }, 429)
    const action = v.safeParse(userActionSchema, context.req.param('action'))
    const parsed = v.safeParse(
      v.pipe(v.string(), v.parseJson(), userMutationSchema),
      await request.text()
    )
    const id = context.req.param('id')
    if (!action.success || !parsed.success || id.length > 128)
      return accountJSON({ message: '用户操作无效，请重新确认。' }, 400)
    try {
      return accountJSON(
        mutateAccountUser(options.database, user, id, action.output, parsed.output)
      )
    } catch (error) {
      if (error instanceof UserAdminError)
        return accountJSON({ message: error.message }, error.status)
      return accountJSON({ message: '用户操作暂时不可用，请稍后重试。' }, 503)
    }
  })
  app.post('/smtp/:action', async (context) => {
    const request = context.req.raw
    if (
      request.headers.get('origin') !== options.origin ||
      request.headers.get('sec-fetch-site') === 'cross-site'
    ) {
      return accountJSON({ message: '请从本站后台操作。' }, 403)
    }
    const user = await principal(request)
    if (user instanceof Response) return user
    const action = context.req.param('action')
    if (action !== 'save' && action !== 'check' && action !== 'test')
      return accountJSON({ message: 'Not found' }, 404)
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
      return accountJSON({ message: '需要 JSON 请求。' }, 415)
    if (!consumeAccountLimit(options.database, `admin/smtp/${user.id}`, 5, 60))
      return accountJSON({ message: '操作过于频繁，请稍后重试。' }, 429)
    const parsed = v.safeParse(
      v.pipe(v.string(), v.parseJson(), smtpAdminRequestSchema),
      await request.text()
    )
    if (!parsed.success)
      return accountJSON(
        { message: '请检查 SMTP 配置和当前账号密码。仅支持 465/TLS 和 587/STARTTLS。' },
        400
      )
    const failure = await passwordError(request, parsed.output.currentPassword)
    if (failure) return failure
    try {
      return accountJSON(
        await options.smtp.execute(action, parsed.output, { id: user.id, email: user.email })
      )
    } catch (error) {
      if (error instanceof AccountAdminError)
        return accountJSON({ message: error.message }, error.status)
      return accountJSON({ message: '邮件设置暂时不可用，请联系服务器管理员。' }, 503)
    }
  })
  return app
}
