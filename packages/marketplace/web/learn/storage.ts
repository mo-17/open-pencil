// This static classroom owns its browser-only progress store independently of the editor.
/* oxlint-disable @open-pencil/runtime/no-direct-storage-access */

const PREFIX = 'openpencil-learn:'

export function readProgress(courseId: string, duration: number): number {
  try {
    const stored = Number(localStorage.getItem(`${PREFIX}${courseId}`))
    return Number.isFinite(stored) && stored > 0 && stored < duration - 2 ? stored : 0
  } catch {
    return 0
  }
}

export function writeProgress(courseId: string, seconds: number): boolean {
  try {
    localStorage.setItem(`${PREFIX}${courseId}`, String(seconds))
    return true
  } catch {
    return false
  }
}
