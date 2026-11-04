import type { Database } from 'bun:sqlite'

import { betterAuth } from 'better-auth'

import { accountDigest } from './database'
import { queueVerificationRecord } from './history'
import { emailIsRestricted } from './status'

export const ACCOUNT_API_PATH = '/marketplace/api/accounts'
export const ACCOUNT_PAGE_PATH = '/marketplace/account/'

export function createMarketplaceAccounts(options: {
  database: Database
  publicURL: string
  secret: string
}) {
  const origin = new URL(options.publicURL).origin
  const secure = origin.startsWith('https:')
  if (!secure && !['localhost', '127.0.0.1'].includes(new URL(origin).hostname)) {
    throw new Error('Marketplace accounts require HTTPS.')
  }
  if (options.secret.length < 32) throw new Error('Marketplace account secret is unavailable.')
  const enqueue = (email: string, kind: 'verify' | 'reset', token: string, seconds: number) => {
    if (emailIsRestricted(options.database, email)) return
    const now = Date.now()
    const url = `${origin}${ACCOUNT_PAGE_PATH}#${new URLSearchParams({ mode: kind, token })}`
    const digest = accountDigest(token)
    options.database.transaction(() => {
      options.database
        .query('INSERT OR REPLACE INTO marketplace_account_links VALUES (?, ?)')
        .run(digest, now + seconds * 1000)
      options.database
        .query(`INSERT OR IGNORE INTO marketplace_account_mail
        (id, recipient, kind, url, next, expires) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(digest, email, kind, url, now, now + seconds * 1000)
      queueVerificationRecord(options.database, {
        digest,
        email,
        purpose: kind,
        createdAt: now,
        expiresAt: now + seconds * 1000
      })
    })()
  }
  return betterAuth({
    appName: 'OpenPencil Market',
    baseURL: origin,
    basePath: ACCOUNT_API_PATH,
    secret: options.secret,
    database: options.database,
    trustedOrigins: [origin],
    logger: { disabled: true },
    advanced: {
      cookiePrefix: 'openpencil-market',
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, secure, sameSite: 'lax', path: '/marketplace' },
      ipAddress: { ipAddressHeaders: ['x-openpencil-client-ip'] },
      database: { generateId: 'uuid' }
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false }
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 1800,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => enqueue(user.email, 'reset', token, 1800)
    },
    emailVerification: {
      expiresIn: 1800,
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, token }) => enqueue(user.email, 'verify', token, 1800)
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 80,
      customRules: {
        '/sign-in/email': { window: 60, max: 8 },
        '/sign-up/email': { window: 60, max: 4 }
      }
    }
  })
}
