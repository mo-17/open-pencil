import { createPrivateKey } from 'node:crypto'
import { mkdir, writeFile, copyFile, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PublishProfile } from '#package-artifacts/marketplace-publish/profile'

import {
  createSqliteMarketplaceRepository,
  createFileMarketplaceArtifactStore,
  createMarketplaceOfflineSignerPolicy,
  initializeFileMarketplaceOfflineSignerPolicyStore,
  createFileMarketplaceOfflineSignerPolicyStore,
  prepareMarketplacePublicationProjection,
  createMarketplacePublicationRequest,
  marketplacePublicationReservationFromRequest,
  signMarketplacePublicationRequest,
  marketplacePublicationRequestBytes,
  createMarketplaceSignedPublicationBundle,
  importMarketplaceSignedPublicationBundle
} from '@open-pencil/marketplace'

import { publisherFixture } from './fixture'

export async function publicationPipelineFixture() {
  const fixture = await publisherFixture()
  const { directory, profile, root } = fixture
  const base = profile.remote.basePath
  await mkdir(join(base, 'current'), { recursive: true })
  await mkdir(join(base, 'data'), { recursive: true })
  await mkdir(join(base, 'config'), { recursive: true })
  const compiled = await Bun.build({
    entrypoints: [fileURLToPath(import.meta.resolve('@open-pencil/marketplace/cli'))],
    target: 'bun'
  })
  if (!compiled.success || !compiled.outputs[0])
    throw new Error('Cannot build isolated Marketplace CLI')
  await writeFile(
    profile.operatorCliPath,
    new Uint8Array(await compiled.outputs[0].arrayBuffer()),
    { mode: 0o700 }
  )
  await copyFile(profile.operatorCliPath, join(base, 'current', 'cli.js'))
  await writeFile(join(base, 'current', 'bun'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, {
    mode: 0o700
  })
  await copyFile(profile.rootPublicKeyPath, join(base, 'config', 'root-public.pem'))
  const privatePem = createPrivateKey({
    key: Buffer.from(await crypto.subtle.exportKey('pkcs8', root.privateKey)),
    format: 'der',
    type: 'pkcs8'
  }).export({ format: 'pem', type: 'pkcs8' })
  await writeFile(profile.rootPrivateKeyPath, privatePem, { mode: 0o600 })
  await writeFile(profile.operationLockPath, '', { mode: 0o600 })
  await writeFile(profile.autoRenewStatePath, JSON.stringify({ active: null }), { mode: 0o600 })
  const database = join(base, 'data', 'state.sqlite')
  const repository = createSqliteMarketplaceRepository({
    path: database,
    initialState: await fixture.repository.snapshot()
  })
  const artifacts = createFileMarketplaceArtifactStore(join(base, 'data', 'artifacts'))
  const state = await repository.snapshot()
  const authority = {
    marketplaceId: profile.marketplaceId,
    rootKeyId: profile.rootKeyId,
    publicBaseUrl: profile.publicBaseUrl
  }
  const policy = await createMarketplaceOfflineSignerPolicy({
    ...authority,
    rootPublicKey: root.publicKey,
    bootstrapState: state
  })
  await initializeFileMarketplaceOfflineSignerPolicyStore(profile.signerPolicyPath, policy)
  const plan = await prepareMarketplacePublicationProjection(state, artifacts, authority)
  const request = createMarketplacePublicationRequest({
    ...authority,
    state,
    baseline: null,
    plan,
    purpose: 'routine'
  })
  await repository.reservePublication(marketplacePublicationReservationFromRequest(request))
  const signed = await signMarketplacePublicationRequest({
    requestBytes: marketplacePublicationRequestBytes(request),
    state,
    previousPublication: null,
    rootPublicKey: root.publicKey,
    rootPrivateKey: root.privateKey,
    artifacts,
    policyStore: createFileMarketplaceOfflineSignerPolicyStore(profile.signerPolicyPath)
  })
  const initial = createMarketplaceSignedPublicationBundle(signed)
  await importMarketplaceSignedPublicationBundle({
    bundle: initial,
    repository,
    artifacts,
    rootPublicKey: root.publicKey,
    actor: 'admin:test'
  })
  await repository.close()
  const snapshotText = initial.snapshotJson
  const bin = join(directory, 'bin')
  await mkdir(bin)
  await writeFile(
    join(bin, 'ssh'),
    `#!/usr/bin/env python3
import shlex,subprocess,sys
assert sys.argv[-2]=='test@local.invalid'
r=subprocess.run(shlex.split(sys.argv[-1]),input=sys.stdin.buffer.read())
raise SystemExit(r.returncode)
`,
    { mode: 0o700 }
  )
  await writeFile(
    join(bin, 'scp'),
    `#!/usr/bin/env python3
import pathlib,shutil,sys
args=sys.argv[1:]
while args and args[0].startswith('-'): args=args[2:]
def local(value):
    if ':' in value:
        host,value=value.split(':',1)
        assert host=='test@local.invalid'
    return pathlib.Path(value)
target=local(args[-1])
for source in args[:-1]:
    path=local(source)
    marker=pathlib.Path(${JSON.stringify(join(directory, 'interrupt-artifact-download'))})
    if '/data/artifacts/' in str(path) and marker.exists():
        marker.unlink()
        raise SystemExit(1)
    shutil.copyfile(path,target/path.name if target.is_dir() else target)
`,
    { mode: 0o700 }
  )
  await writeFile(
    profile.artifactReviewPath,
    `import {readdir} from 'node:fs/promises';
for(const name of await readdir(${JSON.stringify(join(base, 'data', 'artifacts'))})) if(name.endsWith('.blob')) console.log(name.slice(0,-5));
`
  )
  // The network adapter is isolated; the test independently verifies the real signed bundle.
  await writeFile(
    profile.verifierPath,
    `import {writeFile} from 'node:fs/promises';
const args=Bun.argv.slice(2);const at=args.indexOf('--output');
await writeFile(args[at+1],JSON.stringify({ok:true,sequence:2,packageCount:1,rootSignatureVerified:true,catalogSignatureVerified:true}));
`
  )
  const profilePath = join(directory, 'profile.json')
  await writeFile(profilePath, JSON.stringify(profile), { mode: 0o600 })
  return { ...fixture, profilePath, bin, snapshotText, database, artifacts }
}

export async function seedWorkerBaseline(profile: PublishProfile, id: string, text: string) {
  const run = join(profile.workspace, id, 'runs', id)
  await mkdir(run, { recursive: true })
  await writeFile(join(run, 'baseline-snapshot.json'), text, { mode: 0o600 })
  return run
}

export async function publicationEvidence(directory: string) {
  const files = await readdir(directory)
  return Promise.all(
    files
      .filter((name) => name.endsWith('-last-result.json'))
      .map(async (name) => ({ name, text: await readFile(join(directory, name), 'utf8') }))
  )
}
