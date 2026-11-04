import { afterEach, expect, test } from 'bun:test'
import { rm, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { preparePublishCandidate } from '#package-artifacts/marketplace-publish/candidate'
import { createPublishJobs } from '#package-artifacts/marketplace-publish/jobs'

import {
  createSqliteMarketplaceRepository,
  parseMarketplaceSignedPublicationBundleJSON,
  loadMarketplacePreviousPublicationEvidence,
  verifyMarketplaceSignedPublicationBundle,
  parseMarketplacePublicationHandoffBytes,
  openMarketplacePublicationHandoff
} from '@open-pencil/marketplace'
import { parseMarketplaceSnapshotJSON } from '@open-pencil/plugin-contracts'

import {
  publicationPipelineFixture,
  seedWorkerBaseline,
  publicationEvidence
} from '../helpers/marketplace-publish/pipeline'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

test('downloads the configured marketplace baseline and preserves its exact signed bytes', async () => {
  const fixture = await publicationPipelineFixture()
  directories.push(fixture.directory)
  const { profile, manifest, listing, profilePath, bin, snapshotText } = fixture
  const candidate = await preparePublishCandidate(
    profile,
    { manifestText: JSON.stringify(manifest), listing },
    parseMarketplaceSnapshotJSON(snapshotText)
  )
  const job = await createPublishJobs(profile, profilePath).create(candidate)
  const requestPath = join(fixture.directory, 'snapshot-request.txt')
  const preload = join(fixture.directory, 'snapshot-transport.ts')
  const expectedURL = new URL('v1/snapshot', profile.publicBaseUrl).href
  await writeFile(
    preload,
    `import { writeFile } from 'node:fs/promises'
globalThis.fetch = async (input) => {
  const url = String(input)
  await writeFile(${JSON.stringify(requestPath)}, url)
  if (url !== ${JSON.stringify(expectedURL)}) throw new Error('Unexpected marketplace authority')
  return new Response(${JSON.stringify(snapshotText)}, {headers: {'content-type': 'application/json'}})
}
`
  )
  const child = Bun.spawn(
    [
      process.execPath,
      '--preload',
      preload,
      fileURLToPath(import.meta.resolve('#package-artifacts/marketplace-publish/worker')),
      profilePath,
      join(profile.workspace, job.id),
      job.digest
    ],
    {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        OPENPENCIL_MARKETPLACE_EXPANSION_LOCKED: '1'
      },
      stdout: 'pipe',
      stderr: 'pipe'
    }
  )
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ])
  expect(await readFile(requestPath, 'utf8')).toBe(expectedURL)
  expect({ code, stdout, stderr }).toMatchObject({ code: 0 })
  expect(
    await readFile(
      join(profile.workspace, job.id, 'runs', job.id, 'baseline-snapshot.json'),
      'utf8'
    )
  ).toBe(snapshotText)
}, 90_000)

test('runs the real CLI ownership, review, offline signer and import pipeline with isolated transport, and resumes exactly', async () => {
  const fixture = await publicationPipelineFixture()
  directories.push(fixture.directory)
  const { profile, manifest, listing, profilePath, bin, root, database, artifacts } = fixture
  const baseline = parseMarketplaceSnapshotJSON(fixture.snapshotText)
  const candidate = await preparePublishCandidate(
    profile,
    { manifestText: JSON.stringify(manifest), listing },
    baseline
  )
  const jobs = createPublishJobs(profile, profilePath, {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`
  })
  const job = await jobs.create(candidate)
  const run = await seedWorkerBaseline(profile, job.id, fixture.snapshotText)
  const policyBefore = await readFile(profile.signerPolicyPath, 'utf8')
  await writeFile(join(fixture.directory, 'interrupt-artifact-download'), 'interrupt once')
  await jobs.start(job.id, job.digest)
  await jobs.drain()
  expect((await jobs.inspect(job.id)).outcome).toBe('interrupted')
  expect(await readFile(profile.signerPolicyPath, 'utf8')).toBe(policyBefore)
  const simultaneous = await Promise.allSettled([
    jobs.start(job.id, job.digest),
    jobs.start(job.id, job.digest)
  ])
  expect(simultaneous.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  expect(simultaneous.filter((result) => result.status === 'rejected')).toHaveLength(1)
  await jobs.drain()
  const finished = await jobs.inspect(job.id)
  if (finished.outcome !== 'published') {
    const log = await readFile(join(profile.workspace, job.id, 'execution.log'), 'utf8')
    throw new Error(`${log}\n${JSON.stringify(await publicationEvidence(run))}`)
  }
  expect(finished.receipt?.sequence).toBe(2)
  const handoff = openMarketplacePublicationHandoff(
    parseMarketplacePublicationHandoffBytes(
      new Uint8Array(await readFile(join(run, 'handoff.json')))
    )
  )
  const bundle = parseMarketplaceSignedPublicationBundleJSON(
    await readFile(join(run, 'signed-bundle.json'), 'utf8')
  )
  const previousPublication = await loadMarketplacePreviousPublicationEvidence(
    handoff.state,
    artifacts
  )
  await verifyMarketplaceSignedPublicationBundle(bundle, {
    state: handoff.state,
    previousPublication,
    rootPublicKey: root.publicKey
  })
  expect(handoff.request.review.changes).toHaveLength(4)
  const repository = createSqliteMarketplaceRepository({ path: database })
  try {
    const before = await repository.snapshot()
    expect(before.releases.map((entry) => entry.coordinate.pluginId)).toEqual([manifest.plugin.id])
    expect(before.publications).toHaveLength(2)
    await jobs.start(job.id, job.digest)
    await jobs.drain()
    expect((await repository.snapshot()).auditEvents).toEqual(before.auditEvents)
  } finally {
    await repository.close()
  }
}, 90_000)
