import type { EditorState } from './types'

export function createDocumentLoadingActions(
  state: Pick<EditorState, 'loading'>,
  requestRepaint: () => void,
  clearRendererDocumentCaches: () => void
) {
  let manualLoading = state.loading
  let loadingLeaseCount = 0
  let cacheReleasingLeaseCount = 0

  function updateLoadingState(loading: boolean) {
    if (state.loading === loading) return
    state.loading = loading
    // Render requests raised while loading are intentionally allowed to sleep.
    // A repaint on completion wakes every canvas without invalidating scene data.
    if (!loading) requestRepaint()
  }

  function setLoading(loading: boolean) {
    const enteringManualLoading = loading && !manualLoading
    manualLoading = loading
    if (enteringManualLoading) clearRendererDocumentCaches()
    updateLoadingState(manualLoading || loadingLeaseCount > 0)
  }

  function beginLoading(options: { releaseDocumentCaches?: boolean } = {}) {
    const releasesDocumentCaches = options.releaseDocumentCaches !== false
    if (releasesDocumentCaches && cacheReleasingLeaseCount === 0) {
      clearRendererDocumentCaches()
    }
    if (releasesDocumentCaches) cacheReleasingLeaseCount++
    loadingLeaseCount++
    updateLoadingState(true)

    let released = false
    return () => {
      if (released) return
      released = true
      loadingLeaseCount = Math.max(0, loadingLeaseCount - 1)
      if (releasesDocumentCaches) {
        cacheReleasingLeaseCount = Math.max(0, cacheReleasingLeaseCount - 1)
      }
      if (loadingLeaseCount !== 0) return
      updateLoadingState(manualLoading)
    }
  }

  return { setLoading, beginLoading }
}
