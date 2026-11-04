import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** MIT as a complete SPDX identifier, including within a composite expression. */
const MIT_IDENTIFIER = /(?:^|[\s(])MIT\+?(?:$|[\s)])/i

export type PublishedLegalFiles = ReadonlyMap<string, Readonly<Record<string, Uint8Array>>>

export async function packageLegalFiles(
  root: string,
  sourceDir: string,
  license: string | undefined
): Promise<Record<string, Uint8Array>> {
  const ownLicense = join(sourceDir, 'LICENSE')
  const rootLicense = join(root, 'LICENSE')
  const hasOwnLicense = existsSync(ownLicense)
  const files: Record<string, Uint8Array> = {
    LICENSE: await readFile(hasOwnLicense ? ownLicense : rootLicense)
  }
  if (hasOwnLicense && MIT_IDENTIFIER.test(license ?? '')) {
    files['LICENSE-MIT'] = await readFile(rootLicense)
  }
  const notice = join(sourceDir, 'NOTICE')
  if (existsSync(notice)) files.NOTICE = await readFile(notice)
  return files
}
