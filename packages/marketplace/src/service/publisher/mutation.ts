import {
  toMarketplaceControlPublisherKey,
  toMarketplaceControlSubmissionSummary
} from '#marketplace/control-contract'
import {
  MarketplacePublisherMutationTerminalError,
  MarketplacePublisherMutationCommitPlan,
  createMarketplacePublisherMutationResponse,
  type MarketplacePublisherMutationExecution,
  type MarketplacePublisherMutationTerminalCode,
  type MarketplaceVerifiedPublisherMutationRequest
} from '#marketplace/publisher/idempotency'
import {
  MarketplacePublisherMutationAuthorityError,
  assertActiveMarketplacePublisherMutationAuthority
} from '#marketplace/repository'
import {
  canTransitionMarketplaceSubmission,
  parseMarketplaceIdentity,
  parseMarketplaceReason,
  type MarketplaceStateV1,
  type MarketplaceSubmissionV1
} from '#marketplace/types'
import { canonicalPublicKey, artifactURL } from '#marketplace/service/common'
import type {
  CreateMarketplaceServiceOptions,
  MarketplacePublisherMutationCommand,
  SubmitMarketplacePluginInput
} from '#marketplace/service/contracts'
import {
  type PreparedMarketplaceSubmission,
  prepareSubmission,
  persistPreparedSubmissionArtifacts
} from '#marketplace/service/submission/artifacts'

export interface PublisherMutationExecutionContext {
  readonly options: CreateMarketplaceServiceOptions
  readonly publicBaseURL: string
  readonly request: MarketplaceVerifiedPublisherMutationRequest
  readonly actor: string
  readonly mutationTime: string
  readonly serverTime: number
}

type PublisherCommand<Type extends MarketplacePublisherMutationCommand['type']> = Extract<
  MarketplacePublisherMutationCommand,
  { readonly type: Type }
>

export function unsupportedPublisherMutation(command: never): never {
  throw new TypeError(`Unsupported Publisher mutation command: ${String(command)}`)
}

function terminalPublisherMutation(code: MarketplacePublisherMutationTerminalCode): never {
  throw new MarketplacePublisherMutationTerminalError(code)
}

function publisherMutationInput<Value>(operation: () => Value): Value {
  try {
    return operation()
  } catch (error) {
    if (error instanceof MarketplacePublisherMutationTerminalError) throw error
    if (error instanceof TypeError) terminalPublisherMutation('invalid-request')
    throw error
  }
}

async function publisherMutationInputAsync<Value>(operation: () => Promise<Value>): Promise<Value> {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof MarketplacePublisherMutationTerminalError) throw error
    if (
      error instanceof TypeError ||
      (error instanceof DOMException &&
        (error.name === 'DataError' || error.name === 'OperationError'))
    ) {
      terminalPublisherMutation('invalid-request')
    }
    throw error
  }
}

function assertPublisherMutationAuthority(
  state: MarketplaceStateV1,
  request: MarketplaceVerifiedPublisherMutationRequest,
  publisherId: string,
  mutationTime: string
): void {
  try {
    assertActiveMarketplacePublisherMutationAuthority(state, request, publisherId, mutationTime)
  } catch (error) {
    if (error instanceof MarketplacePublisherMutationAuthorityError) {
      terminalPublisherMutation('authority-inactive')
    }
    throw error
  }
}

async function preparePublisherSubmission(
  context: PublisherMutationExecutionContext,
  state: MarketplaceStateV1,
  input: SubmitMarketplacePluginInput,
  allowedSubmissionId?: string
): Promise<PreparedMarketplaceSubmission> {
  try {
    return await prepareSubmission(
      context.options,
      context.publicBaseURL,
      state,
      input,
      context.mutationTime,
      allowedSubmissionId
    )
  } catch (error) {
    if (error instanceof MarketplacePublisherMutationTerminalError) throw error
    if (
      error instanceof TypeError ||
      (error instanceof DOMException &&
        (error.name === 'DataError' || error.name === 'OperationError'))
    ) {
      terminalPublisherMutation('invalid-request')
    }
    if (error instanceof Error) {
      if (
        /^Publisher .+ is not active$/.test(error.message) ||
        /^Publisher key .+ is not active at the submission time$/.test(error.message) ||
        /^Authenticated request key .+ is not active at the submission time$/.test(error.message)
      ) {
        terminalPublisherMutation('authority-inactive')
      }
      if (
        error.message === 'Publisher does not own the submitted plugin id' ||
        /^Submission .+ already exists$/.test(error.message) ||
        /^Release coordinate .+ already has a submission$/.test(error.message)
      ) {
        terminalPublisherMutation('state-conflict')
      }
      if (
        error.message === 'Plugin manifest publisher does not match the authenticated publisher' ||
        error.message === 'Plugin manifest digest mismatch' ||
        error.message === 'Plugin manifest signature verification failed' ||
        error.message.startsWith('Plugin requires OpenPencil ')
      ) {
        terminalPublisherMutation('invalid-request')
      }
    }
    throw error
  }
}

export async function executePublisherRegistration(
  context: PublisherMutationExecutionContext,
  command: PublisherCommand<'publisher.register'>
): Promise<MarketplacePublisherMutationExecution> {
  const { actor, mutationTime, options, request } = context
  const id = publisherMutationInput(() =>
    parseMarketplaceIdentity(command.input.publisher.id, 'publisher id')
  )
  if (id === 'admin-assertion-v1' || id === 'admin-assertion-v2') {
    terminalPublisherMutation('invalid-request')
  }
  if (
    id !== request.publisherId ||
    command.input.key.publisherId !== request.publisherId ||
    command.input.key.keyId !== request.keyId
  ) {
    terminalPublisherMutation('authority-mismatch')
  }
  if (command.input.publisher.displayName.length > 128) {
    terminalPublisherMutation('invalid-request')
  }
  const existing = await options.repository.snapshot()
  if (
    existing.publishers.some(({ id: publisherId }) => publisherId === id) ||
    existing.publisherKeys.some(({ keyId }) => keyId === command.input.key.keyId)
  ) {
    terminalPublisherMutation('publisher-registration-conflict')
  }
  const canonical = await publisherMutationInputAsync(() => canonicalPublicKey(command.input.key))
  return options.repository.executePublisherMutation(
    request,
    context.serverTime,
    async (transaction) => {
      const current = transaction.snapshot()
      if (
        current.publishers.some(({ id: publisherId }) => publisherId === id) ||
        current.publisherKeys.some(({ keyId }) => keyId === canonical.input.keyId)
      ) {
        terminalPublisherMutation('publisher-registration-conflict')
      }
      const publisher = await transaction.createPublisher(
        { id, displayName: command.input.publisher.displayName },
        { actor, time: mutationTime }
      )
      await transaction.registerPublisherKey(canonical.input, { actor, time: mutationTime })
      return createMarketplacePublisherMutationResponse('publisher.register', publisher)
    }
  )
}

export function executePublisherOwnership(
  context: PublisherMutationExecutionContext,
  command: PublisherCommand<'ownership.request'>
): Promise<MarketplacePublisherMutationExecution> {
  const { actor, mutationTime, options, request } = context
  const publisherId = publisherMutationInput(() =>
    parseMarketplaceIdentity(command.publisherId, 'publisher id')
  )
  if (publisherId !== request.publisherId) {
    terminalPublisherMutation('authority-mismatch')
  }
  const pluginId = publisherMutationInput(() =>
    parseMarketplaceIdentity(command.pluginId, 'ownership plugin id')
  )
  return options.repository.executePublisherMutation(
    request,
    context.serverTime,
    async (transaction) => {
      const current = transaction.snapshot()
      assertPublisherMutationAuthority(current, request, publisherId, mutationTime)
      if (current.ownerships.some((ownership) => ownership.pluginId === pluginId)) {
        terminalPublisherMutation('state-conflict')
      }
      const ownership = await transaction.requestOwnership(
        { pluginId, publisherId },
        { actor, time: mutationTime }
      )
      return createMarketplacePublisherMutationResponse('ownership.request', ownership)
    }
  )
}

export async function executePublisherKeyRotation(
  context: PublisherMutationExecutionContext,
  command: PublisherCommand<'key.rotate'>
): Promise<MarketplacePublisherMutationExecution> {
  const { actor, mutationTime, options, request } = context
  const canonical = await publisherMutationInputAsync(() => canonicalPublicKey(command.input))
  if (
    canonical.input.publisherId !== request.publisherId ||
    canonical.input.predecessorKeyId !== request.keyId
  ) {
    terminalPublisherMutation('authority-mismatch')
  }
  return options.repository.executePublisherMutation(
    request,
    context.serverTime,
    async (transaction) => {
      const current = transaction.snapshot()
      assertPublisherMutationAuthority(current, request, canonical.input.publisherId, mutationTime)
      if (current.publisherKeys.some(({ keyId }) => keyId === canonical.input.keyId)) {
        terminalPublisherMutation('state-conflict')
      }
      const predecessor = current.publisherKeys.find(({ keyId }) => keyId === request.keyId)
      if (
        !predecessor ||
        Date.parse(predecessor.notBefore) >= Date.parse(canonical.input.notBefore)
      ) {
        terminalPublisherMutation('invalid-request')
      }
      const key = await transaction.registerPublisherKey(canonical.input, {
        actor,
        time: mutationTime
      })
      return createMarketplacePublisherMutationResponse(
        'key.rotate',
        toMarketplaceControlPublisherKey(key)
      )
    }
  )
}

export async function executePublisherSubmissionCreation(
  context: PublisherMutationExecutionContext,
  command: PublisherCommand<'submission.create'>
): Promise<MarketplacePublisherMutationExecution> {
  const { actor, mutationTime, options, publicBaseURL, request } = context
  if (
    command.input.publisherId !== request.publisherId ||
    command.input.authenticatedRequestKeyId !== request.keyId
  ) {
    terminalPublisherMutation('authority-mismatch')
  }
  const initialState = await options.repository.snapshot()
  assertPublisherMutationAuthority(initialState, request, command.input.publisherId, mutationTime)
  const prepared = await preparePublisherSubmission(context, initialState, command.input)
  return options.repository.executePublisherMutation(
    request,
    context.serverTime,
    async (transaction) => {
      const current = transaction.snapshot()
      assertPublisherMutationAuthority(current, request, command.input.publisherId, mutationTime)
      const currentKey = current.publisherKeys.find(
        ({ keyId }) => keyId === prepared.validation.signingKeyId
      )
      if (currentKey?.publicKeyPem !== prepared.signingPublicKeyPem) {
        terminalPublisherMutation('state-conflict')
      }
      if (
        current.submissions.some(
          (submission) =>
            submission.id === command.input.id ||
            (submission.coordinate.pluginId === prepared.validation.coordinate.pluginId &&
              submission.coordinate.version === prepared.validation.coordinate.version &&
              submission.coordinate.channel === prepared.validation.coordinate.channel)
        )
      ) {
        terminalPublisherMutation('state-conflict')
      }
      const submission = await transaction.createSubmission(
        {
          id: parseMarketplaceIdentity(command.input.id, 'submission id'),
          publisherId: prepared.validation.publisherId,
          coordinate: prepared.validation.coordinate,
          manifestDigest: prepared.validation.manifestDigest,
          artifactDigest: prepared.validation.artifactDigest,
          manifestUrl: artifactURL(publicBaseURL, prepared.validation.artifactDigest),
          listing: prepared.listing,
          listingDigest: prepared.validation.listingDigest,
          runtimeCoordinate: prepared.runtimeCoordinate,
          signingKeyId: prepared.validation.signingKeyId,
          authenticatedRequestKeyId: prepared.validation.authenticatedRequestKeyId
        },
        { actor, time: mutationTime }
      )
      await transaction.transitionSubmission(submission.id, 'awaiting_review', {
        actor,
        time: mutationTime
      })
      const committed = transaction
        .snapshot()
        .submissions.find(({ id }) => id === submission.id) as MarketplaceSubmissionV1
      return new MarketplacePublisherMutationCommitPlan(
        'submission.create',
        createMarketplacePublisherMutationResponse(
          'submission.create',
          toMarketplaceControlSubmissionSummary(committed)
        ),
        () => persistPreparedSubmissionArtifacts(options.artifacts, prepared)
      )
    }
  )
}

export async function executePublisherSubmissionRevision(
  context: PublisherMutationExecutionContext,
  command: PublisherCommand<'submission.revise'>
): Promise<MarketplacePublisherMutationExecution> {
  const { actor, mutationTime, options, publicBaseURL, request } = context
  const submissionId = publisherMutationInput(() =>
    parseMarketplaceIdentity(command.submissionId, 'submission id')
  )
  const publisherId = publisherMutationInput(() =>
    parseMarketplaceIdentity(command.input.publisherId, 'publisher id')
  )
  if (publisherId !== request.publisherId) {
    terminalPublisherMutation('resource-not-found')
  }
  if (!Number.isSafeInteger(command.input.expectedRevision) || command.input.expectedRevision < 1) {
    terminalPublisherMutation('invalid-request')
  }
  const initialState = await options.repository.snapshot()
  assertPublisherMutationAuthority(initialState, request, publisherId, mutationTime)
  const current = initialState.submissions.find(({ id }) => id === submissionId)
  if (!current || current.publisherId !== publisherId) {
    terminalPublisherMutation('resource-not-found')
  }
  if (current.status !== 'validation_failed' && current.status !== 'changes_requested') {
    terminalPublisherMutation('state-conflict')
  }
  if (current.revision !== command.input.expectedRevision) {
    terminalPublisherMutation('state-conflict')
  }
  const prepared = await preparePublisherSubmission(
    context,
    initialState,
    {
      id: submissionId,
      publisherId,
      channel: current.coordinate.channel,
      manifest: command.input.manifest,
      listing: command.input.listing,
      ...(command.input.runtimePackage === undefined
        ? {}
        : { runtimePackage: command.input.runtimePackage }),
      authenticatedRequestKeyId: request.keyId
    },
    submissionId
  )
  if (
    prepared.validation.coordinate.pluginId !== current.coordinate.pluginId ||
    prepared.validation.coordinate.version !== current.coordinate.version ||
    prepared.validation.coordinate.channel !== current.coordinate.channel
  ) {
    terminalPublisherMutation('state-conflict')
  }
  if (prepared.validation.manifestDigest === current.manifestDigest) {
    terminalPublisherMutation('state-conflict')
  }
  return options.repository.executePublisherMutation(
    request,
    context.serverTime,
    async (transaction) => {
      const transactionState = transaction.snapshot()
      assertPublisherMutationAuthority(transactionState, request, publisherId, mutationTime)
      const transactionSubmission = transactionState.submissions.find(
        ({ id }) => id === submissionId
      )
      if (!transactionSubmission || transactionSubmission.publisherId !== publisherId) {
        terminalPublisherMutation('resource-not-found')
      }
      if (
        (transactionSubmission.status !== 'validation_failed' &&
          transactionSubmission.status !== 'changes_requested') ||
        transactionSubmission.revision !== command.input.expectedRevision ||
        transactionSubmission.coordinate.pluginId !== prepared.validation.coordinate.pluginId ||
        transactionSubmission.coordinate.version !== prepared.validation.coordinate.version ||
        transactionSubmission.coordinate.channel !== prepared.validation.coordinate.channel
      ) {
        terminalPublisherMutation('state-conflict')
      }
      const currentSigningKey = transactionState.publisherKeys.find(
        ({ keyId }) => keyId === prepared.validation.signingKeyId
      )
      if (currentSigningKey?.publicKeyPem !== prepared.signingPublicKeyPem) {
        terminalPublisherMutation('state-conflict')
      }
      const revised = await transaction.reviseSubmission(
        {
          id: submissionId,
          publisherId,
          coordinate: prepared.validation.coordinate,
          manifestDigest: prepared.validation.manifestDigest,
          artifactDigest: prepared.validation.artifactDigest,
          manifestUrl: artifactURL(publicBaseURL, prepared.validation.artifactDigest),
          listing: prepared.listing,
          listingDigest: prepared.validation.listingDigest,
          runtimeCoordinate: prepared.runtimeCoordinate,
          signingKeyId: prepared.validation.signingKeyId,
          authenticatedRequestKeyId: prepared.validation.authenticatedRequestKeyId
        },
        command.input.expectedRevision,
        { actor, time: mutationTime }
      )
      return new MarketplacePublisherMutationCommitPlan(
        'submission.revise',
        createMarketplacePublisherMutationResponse(
          'submission.revise',
          toMarketplaceControlSubmissionSummary(revised)
        ),
        () => persistPreparedSubmissionArtifacts(options.artifacts, prepared)
      )
    }
  )
}

export function executePublisherSubmissionWithdrawal(
  context: PublisherMutationExecutionContext,
  command: PublisherCommand<'submission.withdraw'>
): Promise<MarketplacePublisherMutationExecution> {
  const { actor, mutationTime, options, request } = context
  const publisherId = publisherMutationInput(() =>
    parseMarketplaceIdentity(command.publisherId, 'publisher id')
  )
  if (publisherId !== request.publisherId) {
    terminalPublisherMutation('authority-mismatch')
  }
  const submissionId = publisherMutationInput(() =>
    parseMarketplaceIdentity(command.submissionId, 'submission id')
  )
  const reason = publisherMutationInput(() =>
    parseMarketplaceReason(command.reason, 'withdrawal reason')
  )
  return options.repository.executePublisherMutation(
    request,
    context.serverTime,
    async (transaction) => {
      const current = transaction.snapshot()
      assertPublisherMutationAuthority(current, request, publisherId, mutationTime)
      const submission = current.submissions.find(({ id }) => id === submissionId)
      if (!submission || submission.publisherId !== publisherId) {
        terminalPublisherMutation('resource-not-found')
      }
      if (!canTransitionMarketplaceSubmission(submission.status, 'withdrawn')) {
        terminalPublisherMutation('state-conflict')
      }
      const withdrawn = await transaction.transitionSubmission(submissionId, 'withdrawn', {
        actor,
        reason,
        time: mutationTime
      })
      return createMarketplacePublisherMutationResponse(
        'submission.withdraw',
        toMarketplaceControlSubmissionSummary(withdrawn)
      )
    }
  )
}
