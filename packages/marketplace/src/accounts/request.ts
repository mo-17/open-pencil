import type { Database } from 'bun:sqlite'

import * as v from 'valibot'

import { accountDigest, consumeAccountLimit, takeAccountLink } from './database'
import {
  emailRequestSchema,
  loginSchema,
  registrationSchema,
  resetPasswordSchema,
  verificationSchema
} from './schema'
import { ACCOUNT_API_PATH, ACCOUNT_PAGE_PATH } from './service'
import { emailIsRestricted } from './status'

const logoutSchema = v.strictObject({})
const schemas = {
  register: registrationSchema,
  login: loginSchema,
  resend: emailRequestSchema,
  forgot: emailRequestSchema,
  reset: resetPasswordSchema,
  verify: verificationSchema,
  logout: logoutSchema
}
type Operation = keyof typeof schemas
type Input = v.InferOutput<(typeof schemas)[Operation]>
const paths: Record<Operation, string> = {
  register: '/sign-up/email',
  login: '/sign-in/email',
  resend: '/send-verification-email',
  forgot: '/request-password-reset',
  reset: '/reset-password',
  logout: '/sign-out',
  verify: '/verify-email'
}

export function accountJSON(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff'
    }
  })
}

export function accountJSONRequestError(
  request: Request,
  origin: string,
  originMessage: string
): Response | null {
  if (
    request.headers.get('origin') !== origin ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    return accountJSON({ message: originMessage }, 403)
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return accountJSON({ message: '需要 JSON 请求。' }, 415)
  return null
}

function isOperation(value: string): value is Operation {
  return Object.hasOwn(schemas, value)
}

function checkLimits(database: Database, operation: Operation, value: Input, ip: string): boolean {
  if (!consumeAccountLimit(database, `ip/${operation}/${ip}`, operation === 'login' ? 10 : 6, 60))
    return false
  return (
    !('email' in value) ||
    operation === 'login' ||
    consumeAccountLimit(database, `email/${operation}/${value.email}`, 3, 600)
  )
}

export function restrictedAccountResponse(operation: Operation): Response {
  if (operation === 'register' || operation === 'resend' || operation === 'forgot')
    return accountJSON({ message: '如该邮箱可用，邮件将发送到收件箱，请同时检查垃圾邮件。' })
  return accountJSON(
    {
      message:
        operation === 'login' ? '邮箱或密码错误，或邮箱尚未验证。' : '链接已失效，请重新发送邮件。'
    },
    400
  )
}

function accountSubjectEmail(database: Database, value: Input): string | null {
  if ('email' in value) return value.email
  if (!('token' in value)) return null
  return (
    database
      .query<{ email: string }, [string]>(
        'SELECT email FROM marketplace_verification_records WHERE tokenDigest = ?'
      )
      .get(accountDigest(value.token))?.email ?? null
  )
}

function redeemLink(database: Database, operation: Operation, value: Input): string | null | false {
  if ((operation !== 'reset' && operation !== 'verify') || !('token' in value)) return null
  return takeAccountLink(database, value.token) ? accountDigest(value.token) : false
}

export async function prepareAccountRequest(
  request: Request,
  operation: string,
  options: {
    database: Database
    origin: string
    mailReady: () => boolean
  }
): Promise<
  | {
      request: Request
      operation: Operation
      redeemedLinkDigest: string | null
      subjectEmail: string | null
    }
  | Response
> {
  const error = accountJSONRequestError(request, options.origin, '请从插件市场页面操作。')
  if (error) return error
  if (!isOperation(operation)) return accountJSON({ message: '没有此账号操作。' }, 404)
  const parsed = v.safeParse(
    v.pipe(v.string(), v.parseJson(), schemas[operation]),
    await request.text()
  )
  if (!parsed.success) return accountJSON({ message: '请检查邮箱、姓名及密码（12–128 位）。' }, 400)
  const value = parsed.output
  const ip = request.headers.get('x-openpencil-client-ip') ?? 'unknown'
  if (!checkLimits(options.database, operation, value, ip))
    return accountJSON({ message: '操作过于频繁，请稍后重试。' }, 429)
  if (['register', 'resend', 'forgot'].includes(operation) && !options.mailReady()) {
    return accountJSON({ message: '验证邮件服务尚未就绪，请稍后再试。' }, 503)
  }
  const subjectEmail = accountSubjectEmail(options.database, value)
  if (subjectEmail && emailIsRestricted(options.database, subjectEmail))
    return restrictedAccountResponse(operation)
  const redeemedLinkDigest = redeemLink(options.database, operation, value)
  if (redeemedLinkDigest === false) {
    return accountJSON({ message: '链接已失效，请重新发送邮件。' }, 400)
  }
  return {
    operation,
    subjectEmail,
    redeemedLinkDigest,
    request: upstreamAccountRequest(request, options.origin, ip, operation, value)
  }
}

function upstreamAccountRequest(
  original: Request,
  origin: string,
  ip: string,
  operation: Operation,
  value: Input
): Request {
  const headers = new Headers({
    'content-type': 'application/json',
    origin,
    'x-openpencil-client-ip': ip
  })
  const cookie = original.headers.get('cookie')
  if (cookie) headers.set('cookie', cookie)
  let target = `${origin}${ACCOUNT_API_PATH}${paths[operation]}`
  let body: unknown = value
  if (operation === 'register' || operation === 'resend')
    body = { ...value, callbackURL: `${origin}${ACCOUNT_PAGE_PATH}` }
  if (operation === 'forgot') body = { ...value, redirectTo: `${origin}${ACCOUNT_PAGE_PATH}` }
  if (operation === 'verify' && 'token' in value)
    target += `?${new URLSearchParams({ token: value.token })}`
  return new Request(target, {
    method: operation === 'verify' ? 'GET' : 'POST',
    headers,
    body: operation === 'verify' ? undefined : JSON.stringify(body)
  })
}

export function accountOperationResponse(result: Response, operation: Operation): Response {
  let status = 400
  if (result.ok) status = 200
  else if (result.status === 429) status = 429
  else if (result.status >= 500) status = 503
  let message = '操作成功。'
  if (!result.ok)
    message =
      operation === 'login'
        ? '邮箱或密码错误，或邮箱尚未验证。'
        : '操作未完成，链接可能已失效，请重试。'
  else if (['register', 'resend', 'forgot'].includes(operation))
    message = '如该邮箱可用，邮件将发送到收件箱，请同时检查垃圾邮件。'
  else if (operation === 'verify') message = '邮箱验证成功，请使用密码登录。'
  // Never forward bearer tokens, internal user fields, or caller-selected redirects.
  const response = accountJSON({ message }, status)
  for (const cookie of result.headers.getSetCookie()) response.headers.append('set-cookie', cookie)
  return response
}
