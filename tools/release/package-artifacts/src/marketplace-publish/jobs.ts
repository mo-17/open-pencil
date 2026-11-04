import { spawn } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as v from 'valibot'

import { randomHex } from '@open-pencil/scene-graph/random'

import type { PublishCandidate } from './candidate'
import type { PublishProfile } from './profile'
import { jobIdSchema, jobSchema, workerStateSchema, publicationReportSchema } from './schema'

export type PublishJob = v.InferOutput<typeof jobSchema>

async function readJSON<Schema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>(
  path: string,
  schema: Schema
) {
  return v.parse(v.pipe(v.string(), v.parseJson(), schema), await readFile(path, 'utf8'))
}

async function saveJob(directory: string, job: PublishJob) {
  const temporary = join(directory, 'job.pending.json')
  await writeFile(temporary, JSON.stringify(job), { mode: 0o600 })
  await rename(temporary, join(directory, 'job.json'))
}

export function createPublishJobs(
  profile: PublishProfile,
  profilePath: string,
  environment: NodeJS.ProcessEnv = process.env
) {
  const running = new Map<string, Promise<void>>()
  let starting = false
  const directoryFor = (id: string) => join(profile.workspace, v.parse(jobIdSchema, id))
  const load = (id: string) => readJSON(join(directoryFor(id), 'job.json'), jobSchema)
  return {
    async create(candidate: PublishCandidate) {
      await mkdir(profile.workspace, { recursive: true, mode: 0o700 })
      const id = `publish-${randomHex(12)}`
      const directory = directoryFor(id)
      await mkdir(directory, { mode: 0o700 })
      await mkdir(join(directory, 'packages'), { mode: 0o700 })
      const plugin = candidate.plan.addition
      await writeFile(join(directory, 'plan.json'), JSON.stringify(candidate.plan), {
        flag: 'wx',
        mode: 0o600
      })
      await writeFile(
        join(directory, 'packages', `${plugin.pluginId}.manifest.json`),
        candidate.manifestText,
        { flag: 'wx', mode: 0o600 }
      )
      await writeFile(
        join(directory, 'packages', `${plugin.pluginId}.listing.json`),
        candidate.listingText,
        { flag: 'wx', mode: 0o600 }
      )
      const job: PublishJob = {
        id,
        createdAt: new Date().toISOString(),
        digest: candidate.digest,
        pluginId: plugin.pluginId,
        version: plugin.version,
        title: plugin.listing.displayName,
        destination: profile.publicBaseUrl,
        baselineCount: candidate.plan.baseline.pluginIds.length,
        outcome: 'ready'
      }
      await saveJob(directory, job)
      return job
    },
    async list() {
      await mkdir(profile.workspace, { recursive: true, mode: 0o700 })
      const names = (await readdir(profile.workspace)).filter((name) => v.is(jobIdSchema, name))
      if (names.length > 1000) throw new Error('发布记录过多，请归档本地历史后重试。')
      const jobs = await Promise.all(names.map(load))
      return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20)
    },
    async inspect(id: string) {
      let job = await load(id)
      const run = join(directoryFor(id), 'runs', id)
      let phase: string = 'ready'
      let receipt: v.InferOutput<typeof publicationReportSchema> | null = null
      try {
        phase = (await readJSON(join(run, 'state.json'), workerStateSchema)).phase
      } catch (cause) {
        if (!(cause instanceof Error && 'code' in cause && cause.code === 'ENOENT')) throw cause
      }
      if (phase === 'verified') {
        receipt = await readJSON(join(run, 'live-verification.json'), publicationReportSchema)
        job = { ...job, outcome: 'published' }
      } else if (job.outcome === 'published' || (job.outcome === 'running' && !running.has(id))) {
        job = { ...job, outcome: 'interrupted' }
      }
      return { ...job, phase, receipt }
    },
    async start(id: string, digest: string) {
      if (starting) throw new Error('正在确认另一个发布，请稍后重试。')
      starting = true
      try {
        const job = await load(id)
        if (digest !== job.digest) throw new Error('确认内容已变化，请重新查看发布计划。')
        if (running.has(id)) return
        if (running.size > 0) throw new Error('另一个发布正在进行，请等待完成。')
        if (job.outcome === 'published') return
        if (job.outcome === 'ready' && Date.now() - Date.parse(job.createdAt) > 10 * 60_000)
          throw new Error('发布计划已过期，请重新检查插件包。')
        const directory = directoryFor(id)
        await saveJob(directory, { ...job, outcome: 'running' })
        const execute = async () => {
          const child = spawn(
            'python3',
            [
              fileURLToPath(new URL('./lock.py', import.meta.url)),
              profilePath,
              directory,
              digest,
              process.execPath,
              fileURLToPath(new URL('./worker.ts', import.meta.url))
            ],
            { stdio: ['ignore', 'pipe', 'pipe'], env: environment }
          )
          const log: Uint8Array[] = []
          let size = 0
          const capture = (part: Uint8Array) => {
            size += part.byteLength
            if (size < 1024 * 1024) log.push(part)
          }
          child.stdout.on('data', capture)
          child.stderr.on('data', capture)
          const code = await new Promise<number | null>((fulfill, reject) => {
            child.once('error', reject)
            child.once('close', fulfill)
          })
          await writeFile(join(directory, 'execution.log'), Buffer.concat(log), { mode: 0o600 })
          await saveJob(directory, { ...job, outcome: code === 0 ? 'published' : 'interrupted' })
        }
        const pending = execute()
          .catch(async () => saveJob(directory, { ...job, outcome: 'interrupted' }))
          .finally(() => {
            running.delete(id)
          })
        running.set(id, pending)
      } finally {
        starting = false
      }
    },
    async drain() {
      await Promise.all(running.values())
    }
  }
}

export type PublishJobs = ReturnType<typeof createPublishJobs>
