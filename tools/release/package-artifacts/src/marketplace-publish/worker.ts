const PUBLISHED_WORKER_CHECK_TIMEOUT_MS = 15_000

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, open, readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import * as v from 'valibot'

import {
  createFileMarketplaceArtifactStore,
  digestMarketplaceArtifact,
  loadMarketplacePreviousPublicationEvidence,
  marketplacePublicationRequestBytes,
  marketplacePublicationRequestDigest,
  openMarketplacePublicationHandoff,
  parseMarketplaceListingMetadata,
  parseMarketplaceOfflineSignerPolicyJSON,
  parseMarketplacePublicationHandoffBytes,
  parseMarketplaceSignedPublicationBundleBytes,
  prepareMarketplacePublicationProjection,
  verifyMarketplacePublicationRequestEvidence,
  verifyMarketplaceSignedPublicationBundle
} from '@open-pencil/marketplace'
import {
  parseMarketplaceSnapshotBytes,
  parseVersionedPluginPackageBytes,
  verifyMarketplaceSnapshot,
  verifyVersionedPluginPackage
} from '@open-pencil/plugin-contracts'
import {
  canonicalManifestJSON,
  importEd25519PublicKeyPem
} from '@open-pencil/scene-graph/signed-manifest'

import { loadPublishProfile } from './profile'

const [profilePath, candidateDirectory, approval] = Bun.argv.slice(2)
if (!profilePath || !candidateDirectory || !approval)
  throw new Error('Missing publication arguments')
const profile = await loadPublishProfile(profilePath)
const WORK = resolve(candidateDirectory)
const PACKAGES = `${WORK}/packages`
const CLI = profile.operatorCliPath
const AUTHORITY = {
  marketplaceId: profile.marketplaceId,
  rootKeyId: profile.rootKeyId,
  publicBaseUrl: profile.publicBaseUrl
}
const PUBLISHER = profile.publisher.id
const KEY = profile.publisher.keyId
const remote = profile.remote.host
const remoteBase = profile.remote.basePath
const sshKey = profile.remote.sshKeyPath
const runId = WORK.split('/').at(-1)
if (!runId || !/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(runId)) throw new Error('Invalid run id')
const SSH = [
  '-p',
  String(profile.remote.port),
  '-i',
  sshKey,
  '-o',
  'IdentitiesOnly=yes',
  '-o',
  'BatchMode=yes',
  '-o',
  'StrictHostKeyChecking=yes',
  '-o',
  'ConnectTimeout=10',
  '-o',
  'ServerAliveInterval=15',
  '-o',
  'ServerAliveCountMax=2'
]
const SCP = SSH.map((arg) => (arg === '-p' ? '-P' : arg))
const root = await importEd25519PublicKeyPem(await readFile(profile.rootPublicKeyPath, 'utf8'))
const publisher = await importEd25519PublicKeyPem(
  await readFile(profile.publisher.publicKeyPath, 'utf8')
)
const json = async (path: string): Promise<unknown> => {
  const parsed = v.safeParse(
    v.pipe(v.string(), v.parseJson(), v.unknown()),
    await readFile(path, 'utf8')
  )
  if (!parsed.success) throw new Error(`Invalid JSON: ${path}`)
  return parsed.output
}
async function exists(path: string) {
  try {
    await lstat(path)
    return true
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return false
    throw cause
  }
}
async function save(path: string, value: unknown) {
  const temporary = `${path}.${process.pid}.tmp`
  const file = await open(temporary, 'wx', 0o600)
  try {
    await file.writeFile(JSON.stringify(value, null, 2))
    await file.sync()
  } finally {
    await file.close()
  }
  await rename(temporary, path)
}
const hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const fingerprint = async (key: CryptoKey) =>
  digestMarketplaceArtifact(new Uint8Array(await crypto.subtle.exportKey('spki', key)))
const rawPlan = v.parse(v.record(v.string(), v.unknown()), await json(`${WORK}/plan.json`))
const batchDigest = digestMarketplaceArtifact(
  new TextEncoder().encode(canonicalManifestJSON(rawPlan))
)
if (batchDigest !== approval || process.env.OPENPENCIL_MARKETPLACE_EXPANSION_LOCKED !== '1')
  throw new Error('Publication requires the exact reviewed plan and operation lock')
const plan = v.parse(
  v.object({
    marketplaceId: v.string(),
    rootKeyId: v.string(),
    publicBaseUrl: v.string(),
    publisherId: v.string(),
    publisherKeyId: v.string(),
    baseline: v.object({
      sequence: v.number(),
      digest: v.string(),
      pluginIds: v.array(v.string())
    }),
    addition: v.object({
      pluginId: v.string(),
      version: v.string(),
      manifestArtifactDigest: v.string(),
      listingArtifactDigest: v.string()
    })
  }),
  rawPlan
)
if (
  plan.marketplaceId !== profile.marketplaceId ||
  plan.rootKeyId !== profile.rootKeyId ||
  plan.publicBaseUrl !== profile.publicBaseUrl ||
  plan.publisherId !== PUBLISHER ||
  plan.publisherKeyId !== KEY
)
  throw new Error('Reviewed authority differs from the selected profile')
const OLD_IDS = plan.baseline.pluginIds.sort()
const NEW_IDS = [plan.addition.pluginId]
const VERSION = plan.addition.version
const plugins = await Promise.all(
  NEW_IDS.map(async (id) => {
    const manifestFile = `${id}.manifest.json`
    const listingFile = `${id}.listing.json`
    for (const name of [manifestFile, listingFile]) {
      const stat = await lstat(`${PACKAGES}/${name}`)
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024)
        throw new Error('Only bounded regular public package files are allowed')
    }
    const manifestBytes = new Uint8Array(await readFile(`${PACKAGES}/${manifestFile}`))
    const listingBytes = new Uint8Array(await readFile(`${PACKAGES}/${listingFile}`))
    if (
      digestMarketplaceArtifact(manifestBytes) !== plan.addition.manifestArtifactDigest ||
      digestMarketplaceArtifact(listingBytes) !== plan.addition.listingArtifactDigest
    )
      throw new Error('Candidate bytes differ from the reviewed plan')
    const manifest = parseVersionedPluginPackageBytes(manifestBytes)
    if (
      manifest.plugin.id !== id ||
      manifest.plugin.version !== VERSION ||
      manifest.publisher.id !== PUBLISHER ||
      manifest.publisher.keyId !== KEY
    )
      throw new Error(`Unexpected package identity: ${id}`)
    const verified = await verifyVersionedPluginPackage(manifest, publisher, {
      expectedKeyId: KEY
    })
    return {
      id,
      version: VERSION,
      manifestFile,
      listingFile,
      manifestSha256: hex(manifestBytes),
      listingSha256: hex(listingBytes),
      manifestDigest: verified.verifiedDigest,
      listing: parseMarketplaceListingMetadata(await json(`${PACKAGES}/${listingFile}`))
    }
  })
)
const batch = {
  format: 'openpencil-reviewed-marketplace-expansion-v1',
  remoteBase,
  runId,
  baseline: plan.baseline,
  ...AUTHORITY,
  publisherId: PUBLISHER,
  publisherKeyId: KEY,
  rootFingerprint: await fingerprint(root),
  publisherFingerprint: await fingerprint(publisher),
  plugins
}
const batchText = canonicalManifestJSON(batch)
const auto = v.parse(
  v.object({ active: v.nullable(v.unknown()) }),
  await json(profile.autoRenewStatePath)
)
if (auto.active !== null)
  throw new Error('Automatic renewal has an unfinished run; recover it before expansion')
const run = `${WORK}/runs/${runId}`
const remoteRun = `${remoteBase}/expansions/${runId}`
await mkdir(run, { recursive: true, mode: 0o700 })
if (!(await exists(`${run}/operator-cli.js`)))
  await copyFile(profile.operatorCliPath, `${run}/operator-cli.js`)
const operatorSha256 = hex(new Uint8Array(await readFile(`${run}/operator-cli.js`)))
const phaseSchema = v.picklist([
  'staging',
  'prepared',
  'sign-started',
  'signed',
  'imported',
  'verified'
])
const stateSchema = v.strictObject({
  runId: v.string(),
  batchDigest: v.string(),
  operatorSha256: v.string(),
  phase: phaseSchema
})
let state = (await exists(`${run}/state.json`))
  ? v.parse(stateSchema, await json(`${run}/state.json`))
  : { runId, batchDigest, operatorSha256, phase: 'staging' as const }
if (
  state.runId !== runId ||
  state.batchDigest !== batchDigest ||
  state.operatorSha256 !== operatorSha256
)
  throw new Error('Run is bound to different reviewed package bytes')
await save(`${run}/state.json`, state)
async function phase(value: v.InferOutput<typeof phaseSchema>) {
  state = { ...state, phase: value }
  await save(`${run}/state.json`, state)
}
async function command(
  program: string,
  args: string[],
  input?: string,
  label = program
): Promise<string> {
  return new Promise((fulfill, reject) => {
    const child = spawn(program, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 120_000,
      killSignal: 'SIGKILL'
    })
    const stdout: Uint8Array[] = []
    const stderr: Uint8Array[] = []
    let length = 0
    child.stdout.on('data', (chunk: Uint8Array) => {
      length += chunk.byteLength
      if (length > 64 * 1024 * 1024) child.kill('SIGKILL')
      else stdout.push(chunk)
    })
    child.stderr.on('data', (chunk: Uint8Array) => stderr.push(chunk))
    child.on('error', reject)
    async function complete(code: number | null, signal: NodeJS.Signals | null): Promise<void> {
      try {
        const output = new TextDecoder().decode(Buffer.concat(stdout))
        const error = new TextDecoder().decode(Buffer.concat(stderr))
        await save(`${run}/${label.replace(/[^a-z0-9-]/gu, '-')}-last-result.json`, {
          code,
          signal,
          stdout: output,
          stderr: error
        })
        if (code === 0 && length <= 64 * 1024 * 1024) fulfill(output)
        else
          reject(
            new Error(
              `${label} failed (${code ?? signal}); preserve this SAME run and resume. See its last-result JSON.`
            )
          )
      } catch (cause) {
        reject(
          cause instanceof Error ? cause : new Error('Cannot record command result', { cause })
        )
      }
    }
    child.on('close', (code, signal) => {
      void complete(code, signal)
    })
    child.stdin.end(input ?? '')
  })
}
const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
const ssh = (script: string, args: string[], label: string) =>
  command(
    'ssh',
    [...SSH, remote, ['bash', '-s', '--', ...args].map(quote).join(' ')],
    script,
    label
  )
const scpGet = async (source: string, target: string) => {
  await command('scp', [...SCP, `${remote}:${source}`, `${target}.download`], undefined, 'download')
  if (await exists(target)) {
    if (
      hex(new Uint8Array(await readFile(target))) !==
      hex(new Uint8Array(await readFile(`${target}.download`)))
    )
      throw new Error('Downloaded evidence differs from the preserved same-run file')
  } else await rename(`${target}.download`, target)
}
const policyPath = profile.signerPolicyPath
if (!(await exists(`${run}/batch.json`)))
  await writeFile(`${run}/batch.json`, batchText, { mode: 0o600, flag: 'wx' })
else if ((await readFile(`${run}/batch.json`, 'utf8')) !== batchText)
  throw new Error('Preserved batch differs')
if (!(await exists(`${run}/baseline-snapshot.json`))) {
  const response = await fetch(new URL('v1/snapshot', profile.publicBaseUrl), {
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(PUBLISHED_WORKER_CHECK_TIMEOUT_MS)
  })
  if (response.status !== 200) throw new Error('Current baseline snapshot is unavailable')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > 4 * 1024 * 1024) throw new Error('Baseline snapshot exceeds limit')
  await verifyMarketplaceSnapshot(parseMarketplaceSnapshotBytes(bytes), root, {
    expectedMarketplaceId: AUTHORITY.marketplaceId,
    expectedKeyId: AUTHORITY.rootKeyId
  })
  await writeFile(`${run}/baseline-snapshot.json`, bytes, { mode: 0o600, flag: 'wx' })
}
if (state.phase === 'staging') {
  const policy = parseMarketplaceOfflineSignerPolicyJSON(await readFile(policyPath, 'utf8'))
  if (policy.pending) throw new Error('Signer has a pending request; recover it first')
  const baseline = parseMarketplaceSnapshotBytes(
    new Uint8Array(await readFile(`${run}/baseline-snapshot.json`))
  )
  if (
    baseline.sequence !== plan.baseline.sequence ||
    baseline.integrity.digest !== plan.baseline.digest ||
    baseline.listings
      .map(({ pluginId }) => pluginId)
      .sort()
      .join(',') !== OLD_IDS.join(',') ||
    policy.highWater?.sequence !== baseline.sequence ||
    policy.highWater.snapshotDigest !== baseline.integrity.digest ||
    policy.highWater.snapshotArtifactDigest !==
      digestMarketplaceArtifact(new Uint8Array(await readFile(`${run}/baseline-snapshot.json`)))
  )
    throw new Error(
      'Baseline does not match the preserved signer high-water and reviewed baseline plugins'
    )
  await ssh(
    'set -Eeuo pipefail\numask 077\nrun=$1/expansions/$2\nmkdir -p "$run/packages"\nif [[ -f "$run/batch.json" ]]; then [[ $(sha256sum "$run/batch.json" | cut -d " " -f 1) == "$3" ]]; fi\nif [[ -f "$run/operator-cli.js" ]]; then [[ $(sha256sum "$run/operator-cli.js" | cut -d " " -f 1) == "$4" ]]; fi\n',
    [remoteBase, runId, hex(new TextEncoder().encode(batchText)), operatorSha256],
    'create-remote-run'
  )
  await command(
    'scp',
    [...SCP, `${run}/batch.json`, `${remote}:${remoteRun}/batch.json`],
    undefined,
    'upload-batch'
  )
  await command(
    'scp',
    [...SCP, `${run}/operator-cli.js`, `${remote}:${remoteRun}/operator-cli.js`],
    undefined,
    'upload-operator-cli'
  )
  await command(
    'scp',
    [
      ...SCP,
      ...plugins.flatMap(({ manifestFile, listingFile }) => [
        `${PACKAGES}/${manifestFile}`,
        `${PACKAGES}/${listingFile}`
      ]),
      `${remote}:${remoteRun}/packages/`
    ],
    undefined,
    'upload-packages'
  )
  await ssh(
    await readFile(new URL('./remote-stage.sh', import.meta.url), 'utf8'),
    [remoteBase, runId, hex(new TextEncoder().encode(batchText)), operatorSha256],
    'remote-stage'
  )
  await scpGet(`${remoteRun}/handoff.json`, `${run}/handoff.json`)
  await mkdir(`${run}/artifacts`, { recursive: true, mode: 0o700 })
  const digests = await command(
    process.execPath,
    [profile.artifactReviewPath, 'digests', run],
    undefined,
    'artifact-digests'
  )
  for (const digest of digests.trim().split('\n')) {
    if (!/^[A-Za-z0-9_-]{43}$/u.test(digest)) throw new Error('Invalid CAS digest')
    await scpGet(`${remoteBase}/data/artifacts/${digest}.blob`, `${run}/artifacts/${digest}.blob`)
  }
  await phase('prepared')
}

const { request, state: onlineState } = openMarketplacePublicationHandoff(
  parseMarketplacePublicationHandoffBytes(new Uint8Array(await readFile(`${run}/handoff.json`)))
)
const artifacts = createFileMarketplaceArtifactStore(`${run}/artifacts`)
const previousPublication = await loadMarketplacePreviousPublicationEvidence(onlineState, artifacts)
const evidence = await verifyMarketplacePublicationRequestEvidence(
  {
    requestBytes: marketplacePublicationRequestBytes(request),
    state: onlineState,
    previousPublication
  },
  root,
  { now: () => Date.parse(request.generatedAt) }
)
const requestDigest = marketplacePublicationRequestDigest(request)
const derived = await prepareMarketplacePublicationProjection(onlineState, artifacts, {
  ...AUTHORITY,
  now: () => new Date(request.generatedAt),
  validityMilliseconds: Date.parse(request.expiresAt) - Date.parse(request.generatedAt)
})
if (
  canonicalManifestJSON(derived) !== canonicalManifestJSON(request.plan) ||
  request.purpose !== 'routine' ||
  request.marketplaceId !== AUTHORITY.marketplaceId ||
  request.rootKeyId !== AUTHORITY.rootKeyId ||
  request.publicBaseUrl !== AUTHORITY.publicBaseUrl
)
  throw new Error('Request plan or authority differs from exact independently verified state')
const expectedChanges = NEW_IDS.flatMap((id) => [
  `ownership:${id}`,
  `catalog-entry:stable/${id}@${VERSION}`,
  `listing:${id}`,
  `listing-release:${id}/stable`
]).sort()
if (
  request.review.changes.some(
    (change) => change.operation !== 'add' || change.beforeDigest !== null
  ) ||
  request.review.changes
    .map(({ subject }) => subject)
    .sort()
    .join(',') !== expectedChanges.join(',')
)
  throw new Error(
    'Expansion must add exactly only the reviewed plugin ownerships, catalog entries, listings and stable releases, preserving all old content'
  )
if (request.plan.runtimeIndex !== null || request.baseline?.runtimeIndex !== null)
  throw new Error('This campaign does not authorize runtime index changes')
const stable = request.plan.catalogs.find(({ channel }) => channel === 'stable')
if (
  !stable ||
  stable.catalog.entries.length !== OLD_IDS.length + 1 ||
  request.plan.snapshot.listings.length !== OLD_IDS.length + 1
)
  throw new Error('Expected the reviewed baseline plus one new plugin')
for (const item of plugins) {
  const entry = stable.catalog.entries.find(({ pluginId }) => pluginId === item.id)
  const listing = request.plan.snapshot.listings.find(({ pluginId }) => pluginId === item.id)
  if (
    !entry ||
    entry.version !== VERSION ||
    entry.digest !== item.manifestDigest ||
    entry.publisherId !== PUBLISHER ||
    entry.keyId !== KEY ||
    !listing ||
    listing.name !== item.listing.displayName ||
    listing.summary !== item.listing.summary ||
    canonicalManifestJSON([...listing.categories].sort()) !==
      canonicalManifestJSON([...item.listing.categories].sort())
  )
    throw new Error(`Projection differs from approved package: ${item.id}`)
}
const policy = parseMarketplaceOfflineSignerPolicyJSON(await readFile(policyPath, 'utf8'))
if (
  policy.marketplaceId !== AUTHORITY.marketplaceId ||
  policy.rootKeyId !== AUTHORITY.rootKeyId ||
  policy.publicBaseUrl !== AUTHORITY.publicBaseUrl ||
  policy.rootSpkiSha256 !== batch.rootFingerprint ||
  (policy.pending && policy.pending.requestDigest !== requestDigest) ||
  !policy.highWater ||
  !(
    (policy.highWater.sequence + 1 === request.expectedNextSequence &&
      policy.highWater.snapshotDigest === request.previousPublicationSnapshotDigest &&
      policy.highWater.snapshotArtifactDigest ===
        request.previousPublicationSnapshotArtifactDigest) ||
    (policy.highWater.sequence === request.expectedNextSequence &&
      policy.highWater.requestDigest === requestDigest)
  )
)
  throw new Error('Signer policy does not authorize this exact forward request or same-run replay')
await save(`${run}/review.json`, {
  ok: true,
  batchDigest,
  requestDigest,
  sequence: request.expectedNextSequence,
  generatedAt: request.generatedAt,
  expiresAt: request.expiresAt,
  changes: request.review.changes,
  previousRootEvidenceVerified: true,
  exactStateAndPlanVerified: evidence.requestDigest === requestDigest,
  existingPluginsPreserved: true,
  newPluginIds: NEW_IDS
})
await save(
  `${run}/expected-packages.json`,
  stable.catalog.entries.map(({ pluginId, version, digest, publisherId, keyId }) => ({
    pluginId,
    version,
    digest,
    publisherId,
    keyId
  }))
)
if (state.phase === 'prepared' || state.phase === 'sign-started') {
  const recovery =
    policy.pending?.requestDigest === requestDigest ||
    policy.highWater.requestDigest === requestDigest
  if (Date.now() >= Date.parse(request.expiresAt) && !recovery)
    throw new Error(
      'Unsigned request expired; preserve it and explicitly cancel before creating a new campaign'
    )
  if (!(await exists(`${run}/signed-bundle.json`))) {
    if (!(await exists(`${run}/signer-policy.before.json`)))
      await copyFile(policyPath, `${run}/signer-policy.before.json`)
    await phase('sign-started')
    await command(
      process.execPath,
      [
        CLI,
        'publication',
        'sign',
        '--handoff',
        `${run}/handoff.json`,
        '--artifacts',
        `${run}/artifacts`,
        '--policy',
        policyPath,
        '--private-key',
        profile.rootPrivateKeyPath,
        '--public-key',
        profile.rootPublicKeyPath,
        '--approve-request-digest',
        requestDigest,
        '--output',
        `${run}/signed-bundle.json`,
        '--json'
      ],
      undefined,
      'offline-sign'
    )
  }
  await phase('signed')
}
const bundle = parseMarketplaceSignedPublicationBundleBytes(
  new Uint8Array(await readFile(`${run}/signed-bundle.json`))
)
if (bundle.requestDigest !== requestDigest)
  throw new Error('Signed bundle belongs to another request')
await verifyMarketplaceSignedPublicationBundle(bundle, {
  state: onlineState,
  previousPublication,
  rootPublicKey: root,
  now: () => Date.parse(request.generatedAt)
})
if (state.phase === 'signed') {
  await command(
    'scp',
    [...SCP, `${run}/signed-bundle.json`, `${remote}:${remoteRun}/signed-bundle.upload`],
    undefined,
    'upload-signed-bundle'
  )
  await ssh(
    'set -Eeuo pipefail\numask 077\nbase=$1\nrun=$base/expansions/$2\nif [[ -f "$run/signed-bundle.json" ]]; then cmp "$run/signed-bundle.json" "$run/signed-bundle.upload"; else mv "$run/signed-bundle.upload" "$run/signed-bundle.json"; fi\n"$base/current/bun" "$base/current/cli.js" publication import --database "$base/data/state.sqlite" --artifacts "$base/data/artifacts" --marketplace-id "$3" --public-base-url "$4" --public-key "$base/config/root-public.pem" --bundle "$run/signed-bundle.json" --actor admin:visual-publisher --json > "$run/import-result.json"\ncat "$run/import-result.json"\n',
    [remoteBase, runId, AUTHORITY.marketplaceId, AUTHORITY.publicBaseUrl],
    'remote-import'
  )
  await phase('imported')
}
await command(
  process.execPath,
  [
    profile.verifierPath,
    '--profile',
    profilePath,
    '--expected-packages',
    `${run}/expected-packages.json`,
    '--expected-sequence',
    String(request.expectedNextSequence),
    '--output',
    `${run}/live-verification.json`
  ],
  undefined,
  'live-verify'
)
await phase('verified')
process.stdout.write(
  `${JSON.stringify({ ok: true, status: 'published', runId, batchDigest, requestDigest, sequence: request.expectedNextSequence, plugins: OLD_IDS.length + 1, privateKeysUploaded: false })}\n`
)
