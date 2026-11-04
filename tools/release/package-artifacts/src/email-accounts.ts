import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { resolveWorkspaceRoot } from './workspace/root'

const root = await resolveWorkspaceRoot(process.cwd())
const output = join(root, 'packages/marketplace/dist-accounts')
await mkdir(output, { recursive: true })
const result = await Bun.build({
  entrypoints: [join(root, 'packages/marketplace/src/accounts/runtime.ts')],
  outdir: output,
  naming: 'accounts.js',
  target: 'bun',
  format: 'esm',
  minify: true
})
if (!result.success)
  throw new AggregateError(result.logs, 'Marketplace account service build failed')
console.log(`Marketplace account service built: ${output}`)
