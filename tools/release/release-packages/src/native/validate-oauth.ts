const clientId = process.env.VITE_GOOGLE_DRIVE_CLIENT_ID ?? ''
if (!/^[A-Za-z0-9_-]{10,200}\.apps\.googleusercontent\.com$/.test(clientId)) {
  throw new Error('VITE_GOOGLE_DRIVE_CLIENT_ID must be a Google Desktop OAuth client ID')
}
const oneDriveClientId = process.env.VITE_ONEDRIVE_CLIENT_ID ?? ''
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(oneDriveClientId)) {
  throw new Error('VITE_ONEDRIVE_CLIENT_ID must be a Microsoft Entra application client ID')
}
const origin = process.env.OPENPENCIL_GOOGLE_DRIVE_OAUTH_BROKER_ORIGIN ?? ''
let parsed
try {
  parsed = new URL(origin)
} catch {
  throw new Error('OPENPENCIL_GOOGLE_DRIVE_OAUTH_BROKER_ORIGIN must be a canonical HTTPS origin')
}
if (
  parsed.protocol !== 'https:' ||
  parsed.origin !== origin ||
  parsed.pathname !== '/' ||
  parsed.search ||
  parsed.hash ||
  parsed.username ||
  parsed.password
) {
  throw new Error('OPENPENCIL_GOOGLE_DRIVE_OAUTH_BROKER_ORIGIN must be a canonical HTTPS origin')
}
const requirePublicIdentifier = (name, pattern, description) => {
  const value = process.env[name] ?? ''
  if (!pattern.test(value)) throw new Error(`${name} must be ${description}`)
}
const requireHttpsOrigin = (name) => {
  const value = process.env[name] ?? ''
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
  'VITE_ALIYUN_DRIVE_CLIENT_ID',
  /^[A-Za-z0-9._~-]{6,200}$/,
  'a public Aliyun Drive OAuth client ID'
)
requireHttpsOrigin('OPENPENCIL_ALIYUN_DRIVE_OAUTH_BROKER_ORIGIN')
const aliyunRedirect = process.env.OPENPENCIL_ALIYUN_DRIVE_REDIRECT_URI ?? ''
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
requireHttpsOrigin('OPENPENCIL_BAIDU_NETDISK_OAUTH_BROKER_ORIGIN')
