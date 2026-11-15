import { env } from 'node:process'

function requirePublicIdentifier(name: string, pattern: RegExp, description: string): void {
  const value = env[name] ?? ''
  if (!pattern.test(value)) throw new Error(`${name} must be ${description}`)
}

function requireHTTPSOrigin(name: string): void {
  const value = env[name] ?? ''
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} must be a canonical HTTPS origin`)
  }
  if (
    url.protocol !== 'https:' ||
    url.origin !== value ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error(`${name} must be a canonical HTTPS origin`)
  }
}

requirePublicIdentifier(
  'VITE_GOOGLE_DRIVE_CLIENT_ID',
  /^[A-Za-z0-9_-]{10,200}\.apps\.googleusercontent\.com$/,
  'a Google Desktop OAuth client ID'
)
requirePublicIdentifier(
  'VITE_ONEDRIVE_CLIENT_ID',
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  'a Microsoft Entra application client ID'
)
requireHTTPSOrigin('OPENPENCIL_GOOGLE_DRIVE_OAUTH_BROKER_ORIGIN')
requirePublicIdentifier(
  'VITE_ALIYUN_DRIVE_CLIENT_ID',
  /^[A-Za-z0-9._~-]{6,200}$/,
  'a public Aliyun Drive OAuth client ID'
)
requireHTTPSOrigin('OPENPENCIL_ALIYUN_DRIVE_OAUTH_BROKER_ORIGIN')
const aliyunRedirect = env.OPENPENCIL_ALIYUN_DRIVE_REDIRECT_URI ?? ''
let redirect
try {
  redirect = new URL(aliyunRedirect)
} catch {
  throw new Error(
    'OPENPENCIL_ALIYUN_DRIVE_REDIRECT_URI must be a fixed 127.0.0.1 loopback callback URI'
  )
}
const redirectPort = Number(redirect.port)
if (
  redirect.protocol !== 'http:' ||
  redirect.hostname !== '127.0.0.1' ||
  !Number.isInteger(redirectPort) ||
  redirectPort < 1024 ||
  redirectPort > 65535 ||
  redirect.pathname !== '/oauth/aliyun-drive/callback' ||
  redirect.search ||
  redirect.hash ||
  redirect.username ||
  redirect.password ||
  redirect.href !== aliyunRedirect
) {
  throw new Error(
    'OPENPENCIL_ALIYUN_DRIVE_REDIRECT_URI must be an exact http://127.0.0.1:<1024-65535>/oauth/aliyun-drive/callback URI'
  )
}
requirePublicIdentifier(
  'VITE_BAIDU_NETDISK_APP_KEY',
  /^[A-Za-z0-9_-]{6,128}$/,
  'a public Baidu OAuth App Key'
)
requireHTTPSOrigin('OPENPENCIL_BAIDU_NETDISK_OAUTH_BROKER_ORIGIN')
