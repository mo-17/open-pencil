import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const configDir = dirname(fileURLToPath(import.meta.url))
export const docsDir = dirname(configDir)
export const repoRoot = dirname(dirname(docsDir))
