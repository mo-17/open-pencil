import { afterEach, expect, test } from 'bun:test'
import { rm, writeFile, readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { preparePublishCandidate } from '#package-artifacts/marketplace-publish/candidate'
import { createPublishJobs } from '#package-artifacts/marketplace-publish/jobs'
import {
  loadPublishProfile,
  parsePublishProfile
} from '#package-artifacts/marketplace-publish/profile'
import { jobResponseSchema } from '#package-artifacts/marketplace-publish/schema'
import { createPublishWorkbench } from '#package-artifacts/marketplace-publish/server'
import * as v from 'valibot'

import { publisherFixture } from '../helpers/marketplace-publish/fixture'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
const fixture = async () => {
  const result = await publisherFixture()
  directories.push(result.directory)
  return result
}

test('prepares an immutable signed candidate and rejects altered packages or publisher authority', async () => {
  const { profile, manifest, listing, snapshot } = await fixture()
  const input = { manifestText: JSON.stringify(manifest), listing }
  const candidate = await preparePublishCandidate(profile, input, snapshot)
  expect(candidate.plan.addition.pluginId).toBe('marketplace.test-workspace')
  expect(candidate.plan.baseline.pluginIds).toEqual([])
  const edited = structuredClone(manifest)
  edited.plugin.name = 'Tampered'
  await expect(
    preparePublishCandidate(profile, { ...input, manifestText: JSON.stringify(edited) }, snapshot)
  ).rejects.toThrow('签名验证失败')
  await expect(
    preparePublishCandidate(
      { ...profile, publisher: { ...profile.publisher, id: 'other.publisher' } },
      input,
      snapshot
    )
  ).rejects.toThrow('发布者')
  const changed = await preparePublishCandidate(
    profile,
    { ...input, listing: { ...listing, summary: 'Changed' } },
    snapshot
  )
  expect(changed.digest).not.toBe(candidate.digest)
  await expect(
    preparePublishCandidate(
      profile,
      { ...input, listing: { ...listing, script: 'execute' } },
      snapshot
    )
  ).rejects.toThrow('格式')
})

test('keeps profile authority local, rejects broad targets and enforces owner-only configuration', async () => {
  const { directory, profile } = await fixture()
  const path = join(directory, 'profile.json')
  await writeFile(path, JSON.stringify(profile), { mode: 0o600 })
  expect(await loadPublishProfile(path)).toEqual(profile)
  expect(() => parsePublishProfile(JSON.stringify({ ...profile, privateKey: 'SECRET' }))).toThrow()
  expect(() =>
    parsePublishProfile(JSON.stringify({ ...profile, publicBaseUrl: 'http://example.com/' }))
  ).toThrow()
  expect(() =>
    parsePublishProfile(
      JSON.stringify({ ...profile, remote: { ...profile.remote, host: 'host; command' } })
    )
  ).toThrow()
  await writeFile(join(directory, 'unsafe.json'), JSON.stringify(profile), { mode: 0o644 })
  await expect(loadPublishProfile(join(directory, 'unsafe.json'))).rejects.toThrow('0600')
})

test('requires a local session and exact same-origin JSON writes, without exposing signing references', async () => {
  const { directory, profile, snapshot, manifest, listing } = await fixture()
  const jobs = createPublishJobs(profile, join(directory, 'profile.json'))
  const origin = 'http://127.0.0.1:1477'
  const app = createPublishWorkbench(profile, jobs, origin, {
    snapshot: async () => snapshot,
    prepare: preparePublishCandidate
  })
  const call = (path: string, init?: RequestInit) =>
    app(
      new Request(origin + path, { ...init, headers: { Host: '127.0.0.1:1477', ...init?.headers } })
    )
  expect((await call('/api/state')).status).toBe(401)
  const home = await call('/')
  const cookie = home.headers.get('set-cookie')?.split(';')[0]
  if (!cookie) throw new Error('Expected HttpOnly session')
  expect(home.headers.get('set-cookie')).toContain('HttpOnly; SameSite=Strict')
  const otherOrigin = 'http://127.0.0.1:1478'
  const other = createPublishWorkbench(profile, jobs, otherOrigin, {
    snapshot: async () => snapshot,
    prepare: preparePublishCandidate
  })
  const otherHome = await other(new Request(otherOrigin, { headers: { Host: '127.0.0.1:1478' } }))
  const otherCookie = otherHome.headers.get('set-cookie')?.split(';')[0]
  const combined = `${cookie}; ${otherCookie}`
  expect((await call('/api/state', { headers: { Cookie: combined } })).status).toBe(200)
  expect(
    (
      await other(
        new Request(`${otherOrigin}/api/state`, {
          headers: { Host: '127.0.0.1:1478', Cookie: combined }
        })
      )
    ).status
  ).toBe(200)
  const body = JSON.stringify({ manifestText: JSON.stringify(manifest), listing })
  const headers = { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }
  expect(
    (
      await call('/api/prepare', {
        method: 'POST',
        body,
        headers: { ...headers, Origin: 'https://attacker.invalid' }
      })
    ).status
  ).toBe(403)
  expect(
    (
      await call('/api/prepare', {
        method: 'POST',
        body,
        headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' }
      })
    ).status
  ).toBe(403)
  expect(
    (
      await call('/api/prepare', {
        method: 'POST',
        body,
        headers: { ...headers, Host: 'rebinding.invalid' }
      })
    ).status
  ).toBe(403)
  expect((await call('/api/publish', { method: 'POST', body: '{}', headers })).status).toBe(400)
  const created = await call('/api/prepare', { method: 'POST', body, headers })
  expect(created.status).toBe(200)
  const state = await call('/api/state', { headers: { Cookie: cookie } })
  const text = await state.text()
  expect(text).toContain('marketplace.test-workspace')
  expect(text).not.toContain('ROOT_PRIVATE_REFERENCE')
  expect(text).not.toContain('SSH_SECRET_REFERENCE')
  expect(text).not.toContain('local.invalid')
  expect(state.headers.get('access-control-allow-origin')).toBeNull()
})

test('restores exact candidates, refuses changed confirmation and requires a verified receipt for success', async () => {
  const { directory, profile, snapshot, manifest, listing } = await fixture()
  const jobs = createPublishJobs(profile, join(directory, 'profile.json'))
  const candidate = await preparePublishCandidate(
    profile,
    { manifestText: JSON.stringify(manifest), listing },
    snapshot
  )
  const job = await jobs.create(candidate)
  const reloaded = createPublishJobs(profile, join(directory, 'profile.json'))
  expect((await reloaded.list())[0]?.digest).toBe(candidate.digest)
  await expect(reloaded.start(job.id, 'changed')).rejects.toThrow('确认内容')
  const path = join(profile.workspace, job.id)
  expect(await readFile(join(path, 'packages', `${job.pluginId}.manifest.json`), 'utf8')).toBe(
    candidate.manifestText
  )
  await mkdir(join(path, 'runs', job.id), { recursive: true })
  await writeFile(join(path, 'runs', job.id, 'state.json'), JSON.stringify({ phase: 'verified' }))
  await expect(reloaded.inspect(job.id)).rejects.toThrow()
  await writeFile(
    join(path, 'runs', job.id, 'live-verification.json'),
    JSON.stringify({
      ok: true,
      sequence: 2,
      packageCount: 1,
      rootSignatureVerified: true,
      catalogSignatureVerified: true
    })
  )
  const restored = await reloaded.inspect(job.id)
  expect(v.parse(jobResponseSchema, restored).outcome).toBe('published')
  expect(restored.receipt?.sequence).toBe(2)
})
