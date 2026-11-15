import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { uniq } from 'es-toolkit'

import {
  openMarketplacePublicationHandoff,
  parseMarketplacePublicationHandoffBytes,
  type MarketplaceStateV1
} from '@open-pencil/marketplace'
import { appendAll } from '@open-pencil/scene-graph/arrays'

export function publicationArtifactDigests(state: MarketplaceStateV1, publicBaseURL: string) {
  const digestFromURL = (value: string) => {
    const url = new URL(value)
    if (
      url.origin !== new URL(publicBaseURL).origin ||
      url.search ||
      url.hash ||
      !/^\/v1\/artifacts\/[A-Za-z0-9_-]{43}$/u.test(url.pathname)
    )
      throw new Error('Unexpected publication artifact URL')
    return url.pathname.slice('/v1/artifacts/'.length)
  }
  const digests: string[] = []
  for (const submission of state.submissions)
    for (const revision of [submission, ...submission.revisionHistory]) {
      digests.push(revision.artifactDigest)
      if (revision.runtimeCoordinate)
        digests.push(digestFromURL(revision.runtimeCoordinate.packageUrl))
    }
  for (const release of state.releases) {
    digests.push(release.artifactDigest)
    if (release.runtimeCoordinate) digests.push(digestFromURL(release.runtimeCoordinate.packageUrl))
  }
  const previous = state.publications.at(-1)
  if (!previous) throw new Error('Previous publication evidence is required')
  appendAll(digests, [
    previous.snapshotArtifactDigest,
    ...previous.catalogs.map((entry) => entry.artifactDigest)
  ])
  if (previous.runtimeIndexArtifactDigest) digests.push(previous.runtimeIndexArtifactDigest)
  return uniq(digests).sort()
}

if (import.meta.main) {
  const [mode, directory] = Bun.argv.slice(2)
  if (mode !== 'digests' || !directory)
    throw new Error('Usage: artifact-digests.ts digests RUN_DIRECTORY')
  const { state, request } = openMarketplacePublicationHandoff(
    parseMarketplacePublicationHandoffBytes(
      new Uint8Array(await readFile(join(directory, 'handoff.json')))
    )
  )
  process.stdout.write(`${publicationArtifactDigests(state, request.publicBaseUrl).join('\n')}\n`)
}
