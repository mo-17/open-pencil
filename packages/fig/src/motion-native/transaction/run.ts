import type {
  FigmaNativeMotionApplyRequest,
  FigmaNativeMotionTransactionHost,
  FigmaNativeMotionTransactionResult,
  FigmaNativeMotionTransactionTarget
} from '#fig/motion-native/applicator'

import type { createFigmaMotionTransactionTools } from './tools'

// oxlint-disable-next-line eslint/complexity -- Mutation and rollback share the same transaction state.
export function runFigmaMotionTransaction(
  host: FigmaNativeMotionTransactionHost,
  target: FigmaNativeMotionTransactionTarget | null,
  requestInput: unknown,
  tools: ReturnType<typeof createFigmaMotionTransactionTools>
): FigmaNativeMotionTransactionResult {
  const {
    epsilon,
    ownershipLimit,
    removablePropertyFields,
    isRecord,
    closeNumber,
    propertyField,
    messageOf,
    safeNodeId,
    decodeOwnershipRaw,
    decodeRequest,
    baseResult,
    failed,
    conflict,
    captureState,
    existingPropertyNames,
    hasIndexedManualTracks,
    nativeMatches,
    nativeMatchesExactly,
    singleTimeline
  } = tools

  const initialNodeId = safeNodeId(target)
  let request: FigmaNativeMotionApplyRequest | null
  try {
    request = decodeRequest(requestInput)
  } catch {
    request = null
  }
  if (!request) {
    return failed(
      'adapter-config-invalid',
      'The Figma Motion adapter request is invalid',
      initialNodeId,
      [],
      null
    )
  }
  const managedFields = request.ownership.operations.map((operation) => operation.field.name)
  if (!target) {
    return failed('node-not-found', 'The target node was not found', null, managedFields, null)
  }
  const nodeId = initialNodeId
  try {
    if (
      nodeId === null ||
      typeof target.applyManualKeyframeTrack !== 'function' ||
      typeof target.removeManualKeyframeTrack !== 'function' ||
      typeof target.setTimelineDuration !== 'function' ||
      !isRecord(target.manualKeyframeTracks) ||
      !Array.isArray(target.animationStyles) ||
      !Array.isArray(target.timelines)
    ) {
      return failed(
        'motion-api-unavailable',
        'The selected node does not support the Figma Motion API',
        nodeId,
        managedFields,
        null
      )
    }
    if (
      typeof target.getSharedPluginData !== 'function' ||
      typeof target.setSharedPluginData !== 'function'
    ) {
      return failed(
        'ownership-api-unavailable',
        'The selected node cannot store Motion ownership safely',
        nodeId,
        managedFields,
        null
      )
    }
  } catch {
    return failed(
      'motion-api-unavailable',
      'The selected node Motion API capabilities could not be inspected safely',
      nodeId,
      managedFields,
      null
    )
  }
  try {
    if (typeof host.commitUndo !== 'function' || typeof host.triggerUndo !== 'function') {
      return failed(
        'undo-api-unavailable',
        'The plugin cannot guarantee an atomic Motion update',
        nodeId,
        managedFields,
        null
      )
    }
  } catch {
    return failed(
      'undo-api-unavailable',
      'The plugin undo capabilities could not be inspected safely',
      nodeId,
      managedFields,
      null
    )
  }

  let mutationStarted = false
  let preflight: { canonical: string; fingerprint: string } | null = null
  try {
    const rawOwnership = target.getSharedPluginData(
      request.ownershipNamespace,
      request.ownershipKey
    )
    const previous = decodeOwnershipRaw(rawOwnership)
    preflight = captureState(target, rawOwnership)
    const fingerprint = preflight.fingerprint
    const tracks = target.manualKeyframeTracks
    const animationStyles = target.animationStyles
    if (!isRecord(tracks) || !Array.isArray(animationStyles)) {
      throw new Error('Figma Motion capability readback changed during preflight')
    }
    const styles = [...animationStyles]
    const existingNames = existingPropertyNames(tracks)
    const unknownNames = existingNames.filter((name) => !removablePropertyFields.has(name))
    const destructive = request.conflictPolicy === 'replace-all'
    const ownedNames =
      previous.status === 'ok'
        ? new Set<string>(previous.value.operations.map((operation) => operation.field.name))
        : new Set<string>()
    const foreignNames = existingNames.filter((name) => !ownedNames.has(name))
    const replacesForeignMotion = destructive && (styles.length > 0 || foreignNames.length > 0)

    if (previous.status === 'invalid' && !destructive) {
      return conflict('ownership-invalid', previous.error, nodeId, managedFields, fingerprint)
    }
    if (styles.length > 0 && !destructive) {
      return conflict(
        'foreign-style',
        'The node has a Figma animation style that OpenPencil does not own',
        nodeId,
        managedFields,
        fingerprint
      )
    }
    if (hasIndexedManualTracks(tracks)) {
      return conflict(
        'foreign-indexed-track',
        'The node has indexed paint, stroke, or effect Motion tracks that cannot be replaced safely',
        nodeId,
        managedFields,
        fingerprint
      )
    }
    if (unknownNames.length > 0) {
      return conflict(
        'foreign-unknown-track',
        `The node has unknown native Motion tracks: ${unknownNames.join(', ')}`,
        nodeId,
        managedFields,
        fingerprint
      )
    }
    if (previous.status === 'none' && existingNames.length > 0 && !destructive) {
      return conflict(
        'foreign-track',
        'The node has native Motion tracks that OpenPencil does not own',
        nodeId,
        managedFields,
        fingerprint
      )
    }
    if (previous.status === 'ok' && !destructive) {
      if (foreignNames.length > 0) {
        return conflict(
          'foreign-track',
          `The node has additional native Motion tracks: ${foreignNames.join(', ')}`,
          nodeId,
          managedFields,
          fingerprint
        )
      }
      if (!nativeMatches(tracks, previous.value)) {
        return conflict(
          'native-edited',
          'The OpenPencil-owned native Motion tracks were edited in Figma',
          nodeId,
          managedFields,
          fingerprint
        )
      }
    }

    const timelineBefore = singleTimeline(target)
    const expectedTimelineDuration = Math.max(
      timelineBefore?.duration ?? 0,
      request.ownership.durationSeconds
    )
    if (
      timelineBefore &&
      timelineBefore.duration + epsilon < request.ownership.durationSeconds &&
      !request.allowTimelineGrowth
    ) {
      return conflict(
        'timeline-growth-required',
        'The containing Figma timeline is shared and must be explicitly allowed to grow',
        nodeId,
        managedFields,
        fingerprint
      )
    }
    if (
      previous.status === 'ok' &&
      !destructive &&
      previous.value.sourceSignature === request.ownership.sourceSignature &&
      timelineBefore &&
      timelineBefore.duration + epsilon >= request.ownership.durationSeconds
    ) {
      return {
        ...baseResult('unchanged', null, null, nodeId, managedFields, fingerprint),
        timelineId: timelineBefore.id,
        durationSeconds: timelineBefore.duration
      }
    }

    const serializedOwnership = JSON.stringify(request.ownership)
    if (serializedOwnership.length > ownershipLimit) {
      return failed(
        'ownership-too-large',
        'The Motion ownership record exceeds Figma shared plugin data limits',
        nodeId,
        managedFields,
        fingerprint
      )
    }
    if (destructive && styles.length > 0) {
      if (typeof target.removeAnimationStyle !== 'function') {
        return failed(
          'motion-api-unavailable',
          'The selected node cannot remove existing Figma animation styles',
          nodeId,
          managedFields,
          fingerprint
        )
      }
      if (styles.some((style) => !isRecord(style) || typeof style.id !== 'string')) {
        return failed(
          'motion-api-unavailable',
          'The selected node returned an invalid Figma animation style',
          nodeId,
          managedFields,
          fingerprint
        )
      }
    }

    host.commitUndo()
    mutationStarted = true

    if (destructive) {
      for (const style of styles) {
        if (!isRecord(style) || typeof style.id !== 'string') {
          throw new TypeError('The selected node returned an invalid Figma animation style')
        }
        if (typeof target.removeAnimationStyle !== 'function') {
          throw new TypeError('The selected node cannot remove existing Figma animation styles')
        }
        target.removeAnimationStyle(style.id)
      }
      for (const name of existingNames) {
        target.removeManualKeyframeTrack(propertyField(name))
      }
    } else if (previous.status === 'ok') {
      for (const operation of previous.value.operations) {
        target.removeManualKeyframeTrack(operation.field)
      }
    }
    for (const operation of request.ownership.operations) {
      target.applyManualKeyframeTrack(operation.field, operation.track)
    }

    let timeline = singleTimeline(target)
    if (!timeline) throw new Error('Figma did not create or expose a Motion timeline')
    const appliedTimelineId = timeline.id
    if (timelineBefore && appliedTimelineId !== timelineBefore.id) {
      throw new Error('Figma replaced the shared Motion timeline during apply')
    }
    if (timeline.duration + epsilon < expectedTimelineDuration) {
      target.setTimelineDuration(timeline.id, expectedTimelineDuration)
      timeline = singleTimeline(target)
    }
    if (
      !timeline ||
      timeline.id !== appliedTimelineId ||
      !closeNumber(timeline.duration, expectedTimelineDuration)
    ) {
      throw new Error('Figma Motion timeline readback did not preserve the exact expected state')
    }
    if (
      !isRecord(target.manualKeyframeTracks) ||
      !nativeMatchesExactly(target.manualKeyframeTracks, request.ownership)
    ) {
      throw new Error('Figma Motion track readback is not the exact requested property set')
    }
    if (!Array.isArray(target.animationStyles) || target.animationStyles.length !== 0) {
      throw new Error('Figma Motion style readback still contains an animation style')
    }

    target.setSharedPluginData(
      request.ownershipNamespace,
      request.ownershipKey,
      serializedOwnership
    )
    if (
      target.getSharedPluginData(request.ownershipNamespace, request.ownershipKey) !==
      serializedOwnership
    ) {
      throw new Error('Figma did not preserve the OpenPencil Motion ownership record')
    }

    host.commitUndo()
    mutationStarted = false
    return {
      ...baseResult('applied', null, null, nodeId, managedFields, fingerprint),
      timelineId: timeline.id,
      durationSeconds: timeline.duration,
      replacedForeignMotion: replacesForeignMotion
    }
  } catch (error) {
    let rolledBack = false
    if (mutationStarted && preflight) {
      try {
        host.triggerUndo()
        const rawAfterUndo = target.getSharedPluginData(
          request.ownershipNamespace,
          request.ownershipKey
        )
        const afterUndo = captureState(target, rawAfterUndo)
        rolledBack = afterUndo.canonical === preflight.canonical
      } catch {
        rolledBack = false
      }
    }
    return failed(
      'apply-failed',
      messageOf(error),
      nodeId,
      managedFields,
      preflight?.fingerprint ?? null,
      rolledBack
    )
  }
}
