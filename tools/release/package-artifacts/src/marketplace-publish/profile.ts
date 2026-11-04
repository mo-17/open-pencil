import { readFile, lstat } from 'node:fs/promises'
import { isAbsolute, normalize, dirname } from 'node:path'

import * as v from 'valibot'

const pathSchema = v.pipe(
  v.string(),
  v.check(
    (value) => isAbsolute(value) && normalize(value) === value && dirname(value) !== value,
    'Use a canonical absolute local path'
  )
)
const identitySchema = v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u))
const remotePathSchema = v.pipe(v.string(), v.regex(/^\/[a-zA-Z0-9/._-]+$/u))
const profileSchema = v.strictObject({
  schemaVersion: v.literal(1),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
  marketplaceId: identitySchema,
  rootKeyId: identitySchema,
  publicBaseUrl: v.pipe(
    v.string(),
    v.url(),
    v.check((value) => {
      const url = new URL(value)
      return (
        url.protocol === 'https:' &&
        url.pathname === '/' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      )
    })
  ),
  rootPublicKeyPath: pathSchema,
  rootPrivateKeyPath: pathSchema,
  signerPolicyPath: pathSchema,
  operatorCliPath: pathSchema,
  verifierPath: pathSchema,
  artifactReviewPath: pathSchema,
  workspace: pathSchema,
  operationLockPath: pathSchema,
  manualLockPath: pathSchema,
  autoRenewStatePath: pathSchema,
  publisher: v.strictObject({
    id: identitySchema,
    keyId: identitySchema,
    publicKeyPath: pathSchema
  }),
  remote: v.strictObject({
    host: v.pipe(v.string(), v.regex(/^[a-z_][a-z0-9_-]*@[a-zA-Z0-9.-]+$/u)),
    port: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
    sshKeyPath: pathSchema,
    basePath: remotePathSchema
  })
})

export type PublishProfile = v.InferOutput<typeof profileSchema>

export function parsePublishProfile(text: string): PublishProfile {
  return v.parse(v.pipe(v.string(), v.maxLength(32_768), v.parseJson(), profileSchema), text)
}

export async function loadPublishProfile(path: string): Promise<PublishProfile> {
  const info = await lstat(path)
  if (
    !info.isFile() ||
    info.size > 32_768 ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    throw new Error('发布配置必须是当前用户拥有的 0600 文件。')
  return parsePublishProfile(await readFile(path, 'utf8'))
}
