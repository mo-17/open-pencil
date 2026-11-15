import {
  canonicalManifestJSON as canonicalJSON,
  compareStableSemver as compareSemver
} from '../signed-manifest'
import { instantiateMotionRecipe } from './recipe/instantiate'
import type {
  MotionRecipe,
  MotionRecipeInstantiation,
  MotionRecipeInstantiationInput
} from './recipe/types'
import {
  type TEAM_MOTION_LIBRARY_FORMAT,
  type TEAM_MOTION_LIBRARY_SCHEMA_VERSION,
  parseTeamMotionLibraryManifest,
  invalid,
  entryId,
  semverParts,
  TEAM_MOTION_LIBRARY_LIMITS,
  strictRecord,
  required,
  boundedNumber
} from './team-library/manifest'
import type { MotionSpec, MotionValidationIssue } from './types'
import { instantiateUserMotionPreset, type UserMotionPreset } from './user-presets'
export {
  TEAM_MOTION_LIBRARY_FORMAT,
  TEAM_MOTION_LIBRARY_SCHEMA_VERSION,
  TEAM_MOTION_LIBRARY_LIMITS,
  TeamMotionLibraryValidationError,
  satisfiesTeamMotionEngineRange,
  parseTeamMotionLibraryPayload,
  parseTeamMotionLibraryManifest,
  validateTeamMotionLibraryManifest,
  serializeTeamMotionLibraryManifest,
  signTeamMotionLibraryManifest,
  verifyTeamMotionLibraryManifest
} from './team-library/manifest'

export const TEAM_MOTION_REGISTRY_STATE_VERSION = 1 as const

export interface TeamMotionIdentity {
  id: string
  name: string
}

export interface TeamMotionPublisher extends TeamMotionIdentity {
  keyId: string
}

export type TeamMotionLibrarySource = { kind: 'file'; ref: string } | { kind: 'url'; ref: string }

export interface TeamMotionNumberToken {
  id: string
  type: 'number'
  defaultValue: number
  min: number
  max: number
}

export interface TeamMotionTokenBinding {
  tokenId: string
  parameterId: string
}

export type TeamMotionLibraryEntry =
  | { kind: 'preset'; preset: UserMotionPreset }
  | { kind: 'recipe'; recipe: MotionRecipe; tokenBindings?: TeamMotionTokenBinding[] }

export interface TeamMotionLibraryPayload {
  format: typeof TEAM_MOTION_LIBRARY_FORMAT
  schemaVersion: typeof TEAM_MOTION_LIBRARY_SCHEMA_VERSION
  publisher: TeamMotionPublisher
  library: TeamMotionIdentity
  version: string
  engineRange: string
  source: TeamMotionLibrarySource
  releaseNotes?: string
  tokens?: TeamMotionNumberToken[]
  entries: TeamMotionLibraryEntry[]
}

export interface TeamMotionLibrarySignature {
  algorithm: 'Ed25519'
  keyId: string
  value: string
}

export interface TeamMotionLibraryIntegrity {
  algorithm: 'SHA-256'
  digest: string
  signature: TeamMotionLibrarySignature
}

export interface TeamMotionLibraryManifest extends TeamMotionLibraryPayload {
  integrity: TeamMotionLibraryIntegrity
}

export interface VerifiedTeamMotionLibrarySnapshot {
  manifest: TeamMotionLibraryManifest
  verifiedDigest: string
  verifiedKeyId: string
}

export interface TeamMotionLibraryDiff {
  fromVersion: string | null
  toVersion: string
  added: string[]
  removed: string[]
  updated: string[]
}

export interface TeamMotionLibraryReview {
  candidate: VerifiedTeamMotionLibrarySnapshot
  diff: TeamMotionLibraryDiff
  status: 'pending'
}

export interface TeamMotionLibraryRegistryState {
  version: typeof TEAM_MOTION_REGISTRY_STATE_VERSION
  accepted: VerifiedTeamMotionLibrarySnapshot
  history: VerifiedTeamMotionLibrarySnapshot[]
  pending?: TeamMotionLibraryReview
}

export type TeamMotionLibraryInstantiation =
  | { kind: 'preset'; entryId: string; motion: MotionSpec }
  | { kind: 'recipe'; entryId: string; result: MotionRecipeInstantiation }

export type TeamMotionLibraryValidationResult =
  | { success: true; value: TeamMotionLibraryManifest }
  | { success: false; issues: MotionValidationIssue[] }

function snapshot(value: VerifiedTeamMotionLibrarySnapshot): VerifiedTeamMotionLibrarySnapshot {
  const manifest = parseTeamMotionLibraryManifest(value.manifest)
  if (
    value.verifiedDigest !== manifest.integrity.digest ||
    value.verifiedKeyId !== manifest.integrity.signature.keyId
  ) {
    return invalid(
      'snapshot',
      'invalid_value',
      'Verified snapshot metadata does not match manifest'
    )
  }
  return {
    manifest,
    verifiedDigest: value.verifiedDigest,
    verifiedKeyId: value.verifiedKeyId
  }
}

function snapshotEntryMap(value: VerifiedTeamMotionLibrarySnapshot | null): Map<string, string> {
  return new Map(
    value?.manifest.entries.map((candidate) => [entryId(candidate), canonicalJSON(candidate)])
  )
}

export function diffTeamMotionLibraries(
  current: VerifiedTeamMotionLibrarySnapshot | null,
  candidate: VerifiedTeamMotionLibrarySnapshot
): TeamMotionLibraryDiff {
  const accepted = current ? snapshot(current) : null
  const next = snapshot(candidate)
  const before = snapshotEntryMap(accepted)
  const after = snapshotEntryMap(next)
  const added: string[] = []
  const removed: string[] = []
  const updated: string[] = []
  for (const [id, serialized] of after) {
    if (!before.has(id)) added.push(id)
    else if (before.get(id) !== serialized) updated.push(id)
  }
  for (const id of before.keys()) {
    if (!after.has(id)) removed.push(id)
  }
  return {
    fromVersion: accepted?.manifest.version ?? null,
    toVersion: next.manifest.version,
    added: added.sort(),
    removed: removed.sort(),
    updated: updated.sort()
  }
}

function matchingLibrary(
  current: VerifiedTeamMotionLibrarySnapshot,
  candidate: VerifiedTeamMotionLibrarySnapshot
): void {
  if (
    current.manifest.library.id !== candidate.manifest.library.id ||
    current.manifest.publisher.id !== candidate.manifest.publisher.id ||
    current.manifest.publisher.keyId !== candidate.manifest.publisher.keyId
  ) {
    invalid('candidate', 'invalid_value', 'Team Motion library identity or signing key changed')
  }
}

function requireForwardLibraryVersion(
  current: VerifiedTeamMotionLibrarySnapshot,
  candidate: VerifiedTeamMotionLibrarySnapshot
): void {
  const compared = compareSemver(
    semverParts(candidate.manifest.version),
    semverParts(current.manifest.version)
  )
  if (compared === 0) {
    if (candidate.verifiedDigest !== current.verifiedDigest) {
      invalid(
        'candidate.manifest.version',
        'invalid_value',
        'Library content changed without a version bump'
      )
    }
    invalid(
      'candidate.manifest.version',
      'invalid_value',
      'Team Motion updates require a strictly greater version'
    )
  }
  if (compared < 0) {
    invalid(
      'candidate.manifest.version',
      'invalid_value',
      'Team Motion updates cannot downgrade a library; use explicit rollback'
    )
  }
}

export function createTeamMotionLibraryRegistry(
  acceptedValue: VerifiedTeamMotionLibrarySnapshot
): TeamMotionLibraryRegistryState {
  return {
    version: TEAM_MOTION_REGISTRY_STATE_VERSION,
    accepted: snapshot(acceptedValue),
    history: []
  }
}

export function reviewTeamMotionLibraryUpdate(
  state: TeamMotionLibraryRegistryState,
  candidateValue: VerifiedTeamMotionLibrarySnapshot
): TeamMotionLibraryRegistryState {
  const current = parseTeamMotionLibraryRegistryState(state)
  const candidate = snapshot(candidateValue)
  matchingLibrary(current.accepted, candidate)
  requireForwardLibraryVersion(current.accepted, candidate)
  return {
    ...current,
    pending: {
      candidate,
      diff: diffTeamMotionLibraries(current.accepted, candidate),
      status: 'pending'
    }
  }
}

export function acceptTeamMotionLibraryReview(
  state: TeamMotionLibraryRegistryState
): TeamMotionLibraryRegistryState {
  const current = parseTeamMotionLibraryRegistryState(state)
  if (!current.pending) return invalid('registry.pending', 'invalid_value', 'No pending review')
  return {
    version: TEAM_MOTION_REGISTRY_STATE_VERSION,
    accepted: current.pending.candidate,
    history: [current.accepted, ...current.history].slice(0, TEAM_MOTION_LIBRARY_LIMITS.maxHistory)
  }
}

export function rejectTeamMotionLibraryReview(
  state: TeamMotionLibraryRegistryState
): TeamMotionLibraryRegistryState {
  const current = parseTeamMotionLibraryRegistryState(state)
  const { pending: _pending, ...withoutPending } = current
  return withoutPending
}

export function rollbackTeamMotionLibrary(
  state: TeamMotionLibraryRegistryState,
  digest: string
): TeamMotionLibraryRegistryState {
  const current = parseTeamMotionLibraryRegistryState(state)
  const index = current.history.findIndex((candidate) => candidate.verifiedDigest === digest)
  if (index === -1)
    return invalid('rollback.digest', 'invalid_value', 'Unknown verified history snapshot')
  const target = current.history[index]
  return {
    version: TEAM_MOTION_REGISTRY_STATE_VERSION,
    accepted: target,
    history: [
      current.accepted,
      ...current.history.filter((_, candidateIndex) => candidateIndex !== index)
    ].slice(0, TEAM_MOTION_LIBRARY_LIMITS.maxHistory)
  }
}

export function parseTeamMotionLibraryRegistryState(
  value: unknown
): TeamMotionLibraryRegistryState {
  const record = strictRecord(value, 'registry', ['version', 'accepted', 'history', 'pending'])
  if (required(record, 'version', 'registry') !== TEAM_MOTION_REGISTRY_STATE_VERSION) {
    return invalid('registry.version', 'invalid_value', 'Unsupported team Motion registry state')
  }
  const accepted = snapshot(
    required(record, 'accepted', 'registry') as VerifiedTeamMotionLibrarySnapshot
  )
  if (!Array.isArray(record.history)) {
    return invalid('registry.history', 'invalid_type', 'Expected an array')
  }
  if (record.history.length > TEAM_MOTION_LIBRARY_LIMITS.maxHistory) {
    return invalid('registry.history', 'limit_exceeded', 'Too many rollback snapshots')
  }
  const history = record.history.map((candidate) =>
    snapshot(candidate as VerifiedTeamMotionLibrarySnapshot)
  )
  const digests = new Set<string>([accepted.verifiedDigest])
  history.forEach((candidate, index) => {
    matchingLibrary(accepted, candidate)
    if (digests.has(candidate.verifiedDigest)) {
      invalid(`registry.history[${index}]`, 'invalid_value', 'Duplicate verified snapshot')
    }
    digests.add(candidate.verifiedDigest)
  })
  let pending: TeamMotionLibraryReview | undefined
  if (record.pending !== undefined) {
    const pendingRecord = strictRecord(record.pending, 'registry.pending', [
      'candidate',
      'diff',
      'status'
    ])
    if (pendingRecord.status !== 'pending') {
      return invalid('registry.pending.status', 'invalid_value', 'Expected pending review')
    }
    const candidate = snapshot(
      required(pendingRecord, 'candidate', 'registry.pending') as VerifiedTeamMotionLibrarySnapshot
    )
    matchingLibrary(accepted, candidate)
    requireForwardLibraryVersion(accepted, candidate)
    const expectedDiff = diffTeamMotionLibraries(accepted, candidate)
    if (canonicalJSON(pendingRecord.diff) !== canonicalJSON(expectedDiff)) {
      return invalid(
        'registry.pending.diff',
        'invalid_value',
        'Review diff does not match snapshots'
      )
    }
    pending = { candidate, diff: expectedDiff, status: 'pending' }
  }
  return {
    version: TEAM_MOTION_REGISTRY_STATE_VERSION,
    accepted,
    history,
    ...(pending ? { pending } : {})
  }
}

function resolvedTokenValues(
  manifest: TeamMotionLibraryManifest,
  input: Readonly<Record<string, number>> = {}
): Record<string, number> {
  const tokens = manifest.tokens ?? []
  for (const key of Object.keys(input)) {
    if (!tokens.some(({ id }) => id === key)) {
      invalid(`tokens.${key}`, 'unknown_key', 'Unknown team Motion token')
    }
  }
  return Object.fromEntries(
    tokens.map((definition) => [
      definition.id,
      Object.hasOwn(input, definition.id)
        ? boundedNumber(
            input[definition.id],
            `tokens.${definition.id}`,
            definition.min,
            definition.max
          )
        : definition.defaultValue
    ])
  )
}

export function instantiateTeamMotionLibraryEntry(
  snapshotValue: VerifiedTeamMotionLibrarySnapshot,
  entryIdentifier: string,
  input: {
    roleMapping?: MotionRecipeInstantiationInput['roleMapping']
    parameters?: Record<string, number>
    tokens?: Record<string, number>
  } = {}
): TeamMotionLibraryInstantiation {
  const verified = snapshot(snapshotValue)
  const manifest = verified.manifest
  const candidate = manifest.entries.find((entry) => entryId(entry) === entryIdentifier)
  if (!candidate) return invalid('entry.id', 'invalid_value', 'Unknown team Motion entry')
  if (candidate.kind === 'preset') {
    return {
      kind: 'preset',
      entryId: candidate.preset.id,
      motion: instantiateUserMotionPreset(candidate.preset)
    }
  }
  if (!input.roleMapping) {
    return invalid('instance.roleMapping', 'invalid_value', 'Recipe role mapping is required')
  }
  const tokenValues = resolvedTokenValues(manifest, input.tokens)
  const tokenParameters = Object.fromEntries(
    (candidate.tokenBindings ?? []).map(({ tokenId, parameterId }) => [
      parameterId,
      tokenValues[tokenId]
    ])
  )
  const result = instantiateMotionRecipe(candidate.recipe, {
    roleMapping: input.roleMapping,
    parameters: { ...tokenParameters, ...input.parameters }
  })
  return { kind: 'recipe', entryId: candidate.recipe.id, result }
}
