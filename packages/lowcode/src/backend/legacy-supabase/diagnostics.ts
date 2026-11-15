import { type BackendDiagnostic } from '../types'

interface LegacyPropertyBag {
  readonly [key: string]: unknown
}

export function issue(
  diagnostics: BackendDiagnostic[],
  code: string,
  severity: BackendDiagnostic['severity'],
  path: string,
  message: string
): void {
  diagnostics.push({ code, severity, path, message })
}

export function propertyBag(value: unknown): LegacyPropertyBag | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as LegacyPropertyBag)
    : undefined
}
