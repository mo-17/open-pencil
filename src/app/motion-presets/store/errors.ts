export type MotionPresetLibraryStoreErrorCode =
  | 'read-failed'
  | 'invalid-json'
  | 'future-schema'
  | 'invalid-library'
  | 'write-failed'
  | 'blocked'
  | 'unknown-preset'
  | 'unknown-library'
  | 'duplicate-name'

export class MotionPresetLibraryStoreError extends Error {
  constructor(
    readonly code: MotionPresetLibraryStoreErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = 'MotionPresetLibraryStoreError'
  }
}

export function storeError(
  code: MotionPresetLibraryStoreErrorCode,
  message: string,
  cause?: unknown
): MotionPresetLibraryStoreError {
  return new MotionPresetLibraryStoreError(
    code,
    message,
    cause === undefined ? undefined : { cause }
  )
}

export function asStoreError(error: unknown): MotionPresetLibraryStoreError {
  return error instanceof MotionPresetLibraryStoreError
    ? error
    : storeError(
        'invalid-library',
        error instanceof Error ? error.message : 'Invalid motion preset library.',
        error
      )
}
