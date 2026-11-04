import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { resolveWorkspaceRoot } from './workspace/root'

const root = await resolveWorkspaceRoot(process.cwd())
const source = join(root, 'packages/marketplace/web')
const output = join(source, 'dist')
const assets = join(output, 'assets')

await mkdir(assets, { recursive: true })
const result = await Bun.build({
  entrypoints: [join(source, 'main.ts')],
  outdir: assets,
  target: 'browser',
  format: 'esm',
  minify: true,
  naming: 'main.js'
})
if (!result.success) throw new AggregateError(result.logs, 'Marketplace website build failed')

await Promise.all([
  copyFile(join(source, 'index.html'), join(output, 'index.html')),
  copyFile(join(source, 'styles.css'), join(assets, 'main.css')),
  copyFile(join(root, 'assets/brand/mark.svg'), join(assets, 'mark.svg'))
])
await mkdir(join(output, 'account'), { recursive: true })
const accountBuild = await Bun.build({
  entrypoints: [join(source, 'account/main.ts')],
  outdir: assets,
  target: 'browser',
  format: 'esm',
  minify: true,
  naming: 'account.js'
})
if (!accountBuild.success)
  throw new AggregateError(accountBuild.logs, 'Marketplace account website build failed')
await Promise.all([
  copyFile(join(source, 'account/index.html'), join(output, 'account/index.html')),
  copyFile(join(source, 'account/styles.css'), join(assets, 'account.css'))
])
const html = await readFile(join(output, 'index.html'), 'utf8')
await mkdir(join(output, 'admin'), { recursive: true })
const adminBuild = await Bun.build({
  entrypoints: [join(source, 'admin/main.ts')],
  outdir: assets,
  target: 'browser',
  format: 'esm',
  minify: true,
  naming: 'admin.js'
})
if (!adminBuild.success)
  throw new AggregateError(adminBuild.logs, 'Marketplace administration website build failed')
await Promise.all([
  copyFile(join(source, 'admin/index.html'), join(output, 'admin/index.html')),
  copyFile(join(source, 'admin/styles.css'), join(assets, 'admin.css'))
])
if (!html.includes('./assets/main.js') || !html.includes('./assets/main.css')) {
  throw new Error('Marketplace HTML must reference the built relative assets')
}
await writeFile(join(output, 'robots.txt'), 'User-agent: *\nAllow: /marketplace/\n')
console.log(`Marketplace website built: ${output}`)
