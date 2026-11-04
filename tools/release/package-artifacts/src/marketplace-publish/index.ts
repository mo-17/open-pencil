import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { resolveWorkspaceRoot } from '../workspace/root'
import { createPublishJobs } from './jobs'
import { loadPublishProfile } from './profile'
import { createPublishWorkbench } from './server'

const { values } = parseArgs({
  options: { profile: { type: 'string' }, port: { type: 'string', default: '1477' } },
  strict: true
})
if (!values.profile)
  throw new Error(
    'Usage: bun run marketplace:publish:ui --profile /absolute/profile.json [--port 1477]'
  )
const port = Number(values.port)
if (!Number.isSafeInteger(port) || port < 1024 || port > 65535)
  throw new Error('Choose a local port from 1024 to 65535')
const workspace = await resolveWorkspaceRoot(process.cwd())
const profilePath = resolve(workspace, values.profile)
const profile = await loadPublishProfile(profilePath)
const build = await Bun.build({
  entrypoints: [fileURLToPath(new URL('./web/app.ts', import.meta.url))],
  target: 'browser',
  minify: true
})
if (!build.success) throw new Error('Unable to build publisher interface')
const output = build.outputs[0]
if (!output) throw new Error('Missing publisher interface')
const jobs = createPublishJobs(profile, profilePath)
const origin = `http://127.0.0.1:${port}`
const fetch = createPublishWorkbench(profile, jobs, origin, undefined, await output.text())
const server = Bun.serve({ hostname: '127.0.0.1', port, fetch })
process.stdout.write(
  `OpenPencil 插件发布台：${origin}\n仅接受本机同源访问。发布配置与密钥不会发送到浏览器。\n`
)
await new Promise<void>((fulfill) => {
  process.once('SIGINT', fulfill)
  process.once('SIGTERM', fulfill)
})
await server.stop(true)
await jobs.drain()
