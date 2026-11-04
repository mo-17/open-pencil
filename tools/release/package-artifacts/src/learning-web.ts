import { createHash } from 'node:crypto'
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'

import { resolveWorkspaceRoot } from './workspace/root'

const root = await resolveWorkspaceRoot(process.cwd())
const source = join(root, 'packages/marketplace/web/learn')
const output = join(source, 'dist')
const assets = join(output, 'assets')
const mediaIndex = process.argv.indexOf('--media-dir')
const mediaPath = mediaIndex !== -1 ? process.argv[mediaIndex + 1] : undefined
if (mediaIndex !== -1 && !mediaPath) throw new Error('--media-dir requires a directory')

await mkdir(assets, { recursive: true })
const result = await Bun.build({
  entrypoints: [join(source, 'main.ts')],
  outdir: assets,
  target: 'browser',
  format: 'esm',
  minify: true,
  naming: 'main.js'
})
if (!result.success) throw new AggregateError(result.logs, 'Learning website build failed')
await Promise.all([
  copyFile(join(source, 'index.html'), join(output, 'index.html')),
  copyFile(join(source, 'styles.css'), join(assets, 'main.css')),
  copyFile(join(source, 'lesson.css'), join(assets, 'lesson.css')),
  copyFile(join(source, 'responsive.css'), join(assets, 'responsive.css')),
  copyFile(join(root, 'assets/brand/mark.svg'), join(assets, 'mark.svg'))
])
// Keep a classroom already visited in the browser on the same script/style version as its HTML.
let index = await readFile(join(output, 'index.html'), 'utf8')
for (const name of ['main.js', 'main.css', 'lesson.css', 'responsive.css']) {
  const digest = createHash('sha256')
    .update(await readFile(join(assets, name)))
    .digest('hex')
    .slice(0, 12)
  index = index.replaceAll(`./assets/${name}`, `./assets/${name}?v=${digest}`)
}
await writeFile(join(output, 'index.html'), index)
if (mediaPath) {
  await cp(resolve(mediaPath), join(output, 'media'), { recursive: true })
}
console.log(`Learning website built: ${output}${mediaPath ? ' (media included)' : ''}`)
