import type {
  FigmaNativeMotionApplyRequest,
  FigmaNativeMotionOwnershipRecord,
  FigmaNativeMotionTransactionResult,
  FigmaNativeMotionTransactionStatus,
  FigmaNativeMotionTransactionTarget
} from '#fig/motion-native/applicator'
import type {
  FigmaNativeMotionEasing,
  FigmaNativeMotionFieldName,
  FigmaNativeMotionOperation
} from '#fig/motion-native/index'

export function createFigmaMotionTransactionTools() {
  const epsilon = 0.000001
  const ownershipLimit = 100_000
  const expectedAPIRevision = 130
  const expectedSchema = 'openpencil.figma-native-motion-applicator'
  const expectedOwnershipNamespace = 'openpencil'
  const expectedOwnershipKey = 'nativeMotionAdapterV1'
  const supportedFields = [
    'OPACITY',
    'TRANSLATION_X',
    'TRANSLATION_Y',
    'ROTATION',
    'SCALE_X',
    'SCALE_Y'
  ]
  const indexedCollections = ['fills', 'strokes', 'effects']
  const removablePropertyFields = new Set([
    'CORNER_RADIUS',
    'STROKE_WEIGHT',
    'STACK_SPACING',
    'STACK_PADDING_LEFT',
    'STACK_PADDING_TOP',
    'STACK_PADDING_RIGHT',
    'STACK_PADDING_BOTTOM',
    'WIDTH',
    'HEIGHT',
    'RECTANGLE_TOP_LEFT_CORNER_RADIUS',
    'RECTANGLE_TOP_RIGHT_CORNER_RADIUS',
    'RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS',
    'RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS',
    'BORDER_TOP_WEIGHT',
    'BORDER_BOTTOM_WEIGHT',
    'BORDER_LEFT_WEIGHT',
    'BORDER_RIGHT_WEIGHT',
    'STACK_COUNTER_SPACING',
    'OPACITY',
    'GRID_ROW_GAP',
    'GRID_COLUMN_GAP',
    'TRANSLATION_X',
    'TRANSLATION_Y',
    'TRANSLATION_XY',
    'ROTATION',
    'SCALE_X',
    'SCALE_Y',
    'SCALE_XY',
    'PATH_TRIM_START',
    'PATH_TRIM_END'
  ])
  const maxDurationSeconds = 120
  const maxKeyframes = 32

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
  const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
    if (!isRecord(value)) return false
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  }
  const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
    isPlainRecord(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',')
  const finiteNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value)
  const closeNumber = (left: unknown, right: unknown): boolean =>
    finiteNumber(left) && finiteNumber(right) && Math.abs(left - right) <= epsilon
  const within = (value: unknown, min: number, max: number): value is number =>
    finiteNumber(value) && value >= min && value <= max
  const propertyField = (name: string) => ({ type: 'PROPERTY' as const, name })
  const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)
  const safeNodeId = (value: unknown): string | null => {
    try {
      return isRecord(value) && typeof value.id === 'string' ? value.id : null
    } catch {
      return null
    }
  }
  const sameFloat = (actual: unknown, expected: unknown): boolean =>
    exactKeys(actual, ['type', 'value']) &&
    exactKeys(expected, ['type', 'value']) &&
    actual.type === 'FLOAT' &&
    expected.type === 'FLOAT' &&
    closeNumber(actual.value, expected.value)

  const validFieldFloat = (field: string, value: unknown): boolean => {
    if (!exactKeys(value, ['type', 'value']) || value.type !== 'FLOAT') return false
    if (field === 'OPACITY') return within(value.value, 0, 1)
    if (field === 'ROTATION') return within(value.value, -36_000, 36_000)
    if (field === 'SCALE_X' || field === 'SCALE_Y') return within(value.value, 0, 100)
    return within(value.value, -100_000, 100_000)
  }

  const validEasing = (value: unknown): boolean => {
    if (!isPlainRecord(value) || typeof value.type !== 'string') return false
    if (value.type !== 'CUSTOM_CUBIC_BEZIER') {
      return (
        exactKeys(value, ['type']) &&
        ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_AND_OUT'].includes(value.type)
      )
    }
    const curve = value.easingFunctionCubicBezier
    return (
      exactKeys(value, ['easingFunctionCubicBezier', 'type']) &&
      exactKeys(curve, ['x1', 'x2', 'y1', 'y2']) &&
      within(curve.x1, 0, 1) &&
      within(curve.y1, -100, 100) &&
      within(curve.x2, 0, 1) &&
      within(curve.y2, -100, 100)
    )
  }

  const sameEasing = (actual: unknown, expected: unknown): boolean => {
    // Figma supplies a default easing on the first keyframe even though that easing has no segment.
    if (expected === undefined) return true
    if (!isRecord(actual) || !isRecord(expected) || actual.type !== expected.type) return false
    if (expected.type !== 'CUSTOM_CUBIC_BEZIER') return true
    const left = actual.easingFunctionCubicBezier
    const right = expected.easingFunctionCubicBezier
    return (
      isRecord(left) &&
      isRecord(right) &&
      closeNumber(left.x1, right.x1) &&
      closeNumber(left.y1, right.y1) &&
      closeNumber(left.x2, right.x2) &&
      closeNumber(left.y2, right.y2)
    )
  }

  // oxlint-disable-next-line eslint/complexity -- Keeping request decoding inside the serialized zero-closure preserves identical fail-closed validation in package, plugin, and generated-script execution.
  const decodeOperation = (
    value: unknown,
    durationSeconds: number
  ): FigmaNativeMotionOperation | null => {
    if (!exactKeys(value, ['field', 'track'])) return null
    const field = value.field
    const track = value.track
    if (
      !exactKeys(field, ['name', 'type']) ||
      field.type !== 'PROPERTY' ||
      typeof field.name !== 'string' ||
      !supportedFields.includes(field.name) ||
      !exactKeys(track, ['baseValue', 'keyframes']) ||
      !validFieldFloat(field.name, track.baseValue) ||
      !Array.isArray(track.keyframes) ||
      track.keyframes.length < 2 ||
      track.keyframes.length > maxKeyframes
    ) {
      return null
    }
    let previousPosition = -Infinity
    const keyframes: FigmaNativeMotionOperation['track']['keyframes'] = []
    for (const candidate of track.keyframes) {
      const keys = isPlainRecord(candidate) ? Object.keys(candidate).sort().join(',') : ''
      if (keys !== 'timelinePosition,value' && keys !== 'easing,timelinePosition,value') return null
      if (
        !isPlainRecord(candidate) ||
        !finiteNumber(candidate.timelinePosition) ||
        candidate.timelinePosition < 0 ||
        candidate.timelinePosition <= previousPosition ||
        candidate.timelinePosition > durationSeconds + epsilon ||
        !validFieldFloat(field.name, candidate.value) ||
        (candidate.easing !== undefined && !validEasing(candidate.easing))
      ) {
        return null
      }
      previousPosition = candidate.timelinePosition
      keyframes.push({
        timelinePosition: candidate.timelinePosition,
        value: {
          type: 'FLOAT',
          value: (candidate.value as { value: number }).value
        },
        ...(candidate.easing === undefined
          ? {}
          : { easing: candidate.easing as FigmaNativeMotionEasing })
      })
    }
    return {
      field: { type: 'PROPERTY', name: field.name as FigmaNativeMotionFieldName },
      track: {
        baseValue: {
          type: 'FLOAT',
          value: (track.baseValue as { value: number }).value
        },
        keyframes
      }
    }
  }

  const signatureFor = (ownership: {
    version: number
    apiRevision: number
    durationSeconds: number
    operations: unknown[]
  }): string =>
    JSON.stringify({
      version: ownership.version,
      apiRevision: ownership.apiRevision,
      durationSeconds: ownership.durationSeconds,
      operations: ownership.operations
    })

  const decodeOwnershipValue = (
    value: unknown
  ):
    | { status: 'ok'; value: FigmaNativeMotionOwnershipRecord }
    | { status: 'invalid'; error: string } => {
    if (
      !exactKeys(value, [
        'apiRevision',
        'durationSeconds',
        'operations',
        'sourceSignature',
        'version'
      ]) ||
      value.version !== 1 ||
      value.apiRevision !== expectedAPIRevision ||
      typeof value.sourceSignature !== 'string' ||
      value.sourceSignature.length === 0 ||
      value.sourceSignature.length > ownershipLimit ||
      !finiteNumber(value.durationSeconds) ||
      value.durationSeconds <= 0 ||
      value.durationSeconds > maxDurationSeconds ||
      !Array.isArray(value.operations) ||
      value.operations.length === 0 ||
      value.operations.length > supportedFields.length
    ) {
      return { status: 'invalid', error: 'Invalid ownership record shape' }
    }
    const operations: FigmaNativeMotionOperation[] = []
    for (const candidate of value.operations) {
      const operation = decodeOperation(candidate, value.durationSeconds)
      if (!operation) return { status: 'invalid', error: 'Invalid ownership operation' }
      operations.push(operation)
    }
    const names = operations.map((operation) => operation.field.name)
    if (new Set(names).size !== names.length) {
      return { status: 'invalid', error: 'Duplicate ownership fields' }
    }
    const ownership: FigmaNativeMotionOwnershipRecord = {
      version: 1,
      apiRevision: expectedAPIRevision,
      sourceSignature: value.sourceSignature,
      durationSeconds: value.durationSeconds,
      operations
    }
    if (signatureFor(ownership) !== ownership.sourceSignature) {
      return { status: 'invalid', error: 'Ownership signature does not match its operations' }
    }
    return { status: 'ok', value: ownership }
  }

  const decodeOwnershipRaw = (
    raw: string
  ):
    | { status: 'none' }
    | { status: 'ok'; value: FigmaNativeMotionOwnershipRecord }
    | { status: 'invalid'; error: string } => {
    if (raw === '') return { status: 'none' }
    if (raw.length > ownershipLimit) {
      return { status: 'invalid', error: 'Ownership record is too large' }
    }
    try {
      return decodeOwnershipValue(JSON.parse(raw))
    } catch (error) {
      return { status: 'invalid', error: messageOf(error) }
    }
  }

  const decodeRequest = (value: unknown): FigmaNativeMotionApplyRequest | null => {
    const requestFields = isRecord(value) ? value.supportedFields : undefined
    if (
      !exactKeys(value, [
        'allowTimelineGrowth',
        'apiRevision',
        'conflictPolicy',
        'ownership',
        'ownershipKey',
        'ownershipNamespace',
        'schema',
        'supportedFields',
        'version'
      ]) ||
      value.schema !== expectedSchema ||
      value.version !== 1 ||
      value.apiRevision !== expectedAPIRevision ||
      (value.conflictPolicy !== 'replace-owned' && value.conflictPolicy !== 'replace-all') ||
      typeof value.allowTimelineGrowth !== 'boolean' ||
      value.ownershipNamespace !== expectedOwnershipNamespace ||
      value.ownershipKey !== expectedOwnershipKey ||
      !Array.isArray(requestFields) ||
      requestFields.length !== supportedFields.length ||
      !supportedFields.every((field, index) => requestFields[index] === field)
    ) {
      return null
    }
    if (JSON.stringify(value).length > ownershipLimit) return null
    const ownership = decodeOwnershipValue(value.ownership)
    if (ownership.status !== 'ok') return null
    return {
      schema: expectedSchema,
      version: 1,
      apiRevision: expectedAPIRevision,
      conflictPolicy: value.conflictPolicy,
      allowTimelineGrowth: value.allowTimelineGrowth,
      ownershipNamespace: expectedOwnershipNamespace,
      ownershipKey: expectedOwnershipKey,
      supportedFields: [...supportedFields] as FigmaNativeMotionFieldName[],
      ownership: ownership.value
    }
  }

  const baseResult = (
    status: FigmaNativeMotionTransactionStatus,
    code: string | null,
    message: string | null,
    nodeId: string | null,
    managedFields: FigmaNativeMotionFieldName[],
    preflightFingerprint: string | null
  ): FigmaNativeMotionTransactionResult => ({
    status,
    code,
    message,
    nodeId,
    timelineId: null,
    durationSeconds: null,
    managedFields,
    replacedForeignMotion: false,
    rolledBack: false,
    preflightFingerprint
  })

  const failed = (
    code: string,
    message: string,
    nodeId: string | null,
    managedFields: FigmaNativeMotionFieldName[],
    preflightFingerprint: string | null,
    rolledBack = false
  ): FigmaNativeMotionTransactionResult => ({
    ...baseResult('failed', code, message, nodeId, managedFields, preflightFingerprint),
    rolledBack
  })

  const conflict = (
    code: string,
    message: string,
    nodeId: string,
    managedFields: FigmaNativeMotionFieldName[],
    preflightFingerprint: string
  ): FigmaNativeMotionTransactionResult =>
    baseResult('conflict', code, message, nodeId, managedFields, preflightFingerprint)

  const canonicalState = (value: unknown): string => {
    const active = new Set<object>()
    const visit = (current: unknown): string => {
      if (current === null) return 'null'
      if (current === undefined) return 'undefined'
      if (typeof current === 'string') return `string:${JSON.stringify(current)}`
      if (typeof current === 'boolean') return `boolean:${String(current)}`
      if (typeof current === 'number') {
        return Number.isFinite(current) ? `number:${String(current)}` : `number:${String(current)}`
      }
      if (typeof current !== 'object') {
        throw new TypeError(`Unsupported Figma Motion readback value type: ${typeof current}`)
      }
      if (active.has(current)) return 'circular'
      active.add(current)
      let serialized: string
      if (Array.isArray(current)) {
        serialized = `[${current.map(visit).join(',')}]`
      } else {
        serialized = `{${Object.keys(current)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${visit(Reflect.get(current, key))}`)
          .join(',')}}`
      }
      active.delete(current)
      return serialized
    }
    return visit(value)
  }

  const fingerprintFor = (canonical: string): string => {
    let hash = 0x811c9dc5
    for (let index = 0; index < canonical.length; index++) {
      hash ^= canonical.charCodeAt(index)
      hash = Math.imul(hash, 0x01000193)
    }
    return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, '0')}:${canonical.length}`
  }

  const captureState = (
    node: FigmaNativeMotionTransactionTarget,
    ownershipRaw: string
  ): { canonical: string; fingerprint: string } => {
    if (!Array.isArray(node.animationStyles)) {
      throw new TypeError('Figma Motion animation style readback is unavailable')
    }
    if (!isRecord(node.manualKeyframeTracks)) {
      throw new Error('Figma Motion manual track readback is unavailable')
    }
    if (!Array.isArray(node.timelines)) {
      throw new TypeError('Figma Motion timeline readback is unavailable')
    }
    const canonical = canonicalState({
      animationStyles: node.animationStyles,
      manualKeyframeTracks: node.manualKeyframeTracks,
      timelines: node.timelines,
      ownershipRaw
    })
    return { canonical, fingerprint: fingerprintFor(canonical) }
  }

  const existingPropertyNames = (tracks: Record<string, unknown>): string[] =>
    Object.keys(tracks).filter(
      (name) => !indexedCollections.includes(name) && tracks[name] !== undefined
    )
  const hasIndexedCollectionValue = (value: unknown): boolean => {
    if (value === undefined) return false
    if (Array.isArray(value)) {
      return value.length > 0 || Reflect.ownKeys(value).some((key) => key !== 'length')
    }
    if (isPlainRecord(value)) return Reflect.ownKeys(value).length > 0
    return true
  }
  const hasIndexedManualTracks = (tracks: Record<string, unknown>): boolean =>
    indexedCollections.some((name) => hasIndexedCollectionValue(tracks[name]))

  const bindingMatches = (binding: unknown, operation: FigmaNativeMotionOperation): boolean => {
    if (!isRecord(binding) || !sameFloat(binding.baseValue, operation.track.baseValue)) return false
    const keyframes = binding.keyframes
    if (!Array.isArray(keyframes)) return false
    if (keyframes.length !== operation.track.keyframes.length) return false
    return operation.track.keyframes.every((expected, index) => {
      const actual = keyframes[index]
      return (
        isRecord(actual) &&
        closeNumber(actual.timelinePosition, expected.timelinePosition) &&
        sameFloat(actual.value, expected.value) &&
        sameEasing(actual.easing, expected.easing)
      )
    })
  }
  const nativeMatches = (
    tracks: Record<string, unknown>,
    ownership: FigmaNativeMotionOwnershipRecord
  ): boolean =>
    ownership.operations.every((operation) =>
      bindingMatches(tracks[operation.field.name], operation)
    )
  const nativeMatchesExactly = (
    tracks: Record<string, unknown>,
    ownership: FigmaNativeMotionOwnershipRecord
  ): boolean => {
    const expectedNames = ownership.operations.map((operation) => operation.field.name)
    const actualNames = existingPropertyNames(tracks)
    return (
      actualNames.length === expectedNames.length &&
      expectedNames.every((name) => actualNames.includes(name)) &&
      !hasIndexedManualTracks(tracks) &&
      nativeMatches(tracks, ownership)
    )
  }

  const singleTimeline = (
    node: FigmaNativeMotionTransactionTarget
  ): { id: string; duration: number } | undefined => {
    if (!Array.isArray(node.timelines)) throw new Error('Figma Motion timelines are unavailable')
    if (node.timelines.length > 1) {
      throw new Error('Figma Motion timeline readback is ambiguous')
    }
    const timeline = node.timelines[0]
    if (timeline === undefined) return undefined
    if (
      !isRecord(timeline) ||
      typeof timeline.id !== 'string' ||
      !finiteNumber(timeline.duration) ||
      timeline.duration < 0
    ) {
      throw new Error('Figma Motion timeline readback is invalid')
    }
    return { id: timeline.id, duration: timeline.duration }
  }

  return {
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
  }
}
