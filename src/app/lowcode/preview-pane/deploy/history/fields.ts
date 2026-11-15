export interface UnknownFields {
  [key: string]: unknown
}

export function objectFields(value: unknown): UnknownFields | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as UnknownFields
}
