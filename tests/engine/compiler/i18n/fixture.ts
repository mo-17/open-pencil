import { compile, withDefaults } from '@open-pencil/compiler'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

/**
 * Phase 3 §9 — emitted-artifact i18n runtime (react-intl). With
 * `options.i18n` on, every visible design string (TEXT content, BUTTON text,
 * SELECT/RADIO option labels) is externalized into `src/locales/en.json` under
 * a content-hash id and rendered via `<FormattedMessage>`; the app is wrapped in
 * `<I18nProvider>` and `react-intl` is added to package.json. Off → output is
 * byte-identical to a non-i18n compile.
 */
export function pageWithText(): { graph: SceneGraph; pageId: string } {
  const graph = makeSceneGraph()
  const pageId = firstPageId(graph)
  const frame = graph.createNode('FRAME', pageId, {
    width: 200,
    height: 100,
    layoutMode: 'VERTICAL'
  })
  graph.createNode('TEXT', frame.id, { text: 'Hello world', width: 120, height: 20 })
  return { graph, pageId }
}

export function compileI18n(graph: SceneGraph, pageId: string, i18n: boolean) {
  return compile({ graph, pageIds: [pageId], options: withDefaults({ packageName: 'comp', i18n }) })
}

/**
 * Phase 3 §9 v2 — target locales + LocaleSwitcher. `options.locales` declares
 * extra languages: each gets a `src/locales/<code>.json` stub (pre-filled with
 * the source strings) registered in the runtime, plus a `<LocaleSwitcher>`.
 */
export function compileLocales(locales: string[]) {
  const graph = makeSceneGraph()
  const pageId = firstPageId(graph)
  const frame = graph.createNode('FRAME', pageId, {
    width: 200,
    height: 100,
    layoutMode: 'VERTICAL'
  })
  graph.createNode('TEXT', frame.id, { text: 'Hello', width: 80, height: 20 })
  return compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ packageName: 'comp', i18n: true, locales })
  })
}

/**
 * Phase 3 §9 v8 — configurable source locale. `CompilerOptions.sourceLocale`
 * selects the language the canvas strings are authored in; it drives the source
 * catalog filename, the runtime default locale, and the target-exclusion seed.
 */
export function compileWithSource(sourceLocale: string | undefined, locales: string[] = []) {
  const graph = makeSceneGraph()
  const pageId = firstPageId(graph)
  const frame = graph.createNode('FRAME', pageId, {
    width: 200,
    height: 100,
    layoutMode: 'VERTICAL'
  })
  graph.createNode('TEXT', frame.id, { text: 'Hello', width: 80, height: 20 })
  return compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ packageName: 'comp', i18n: true, sourceLocale, locales })
  })
}

/**
 * Phase 3 §9 v4 — ICU interpolation: a visible text literal with `${expr}`
 * placeholders is externalized as an ICU message (`Welcome, {name}!`) plus a
 * `values={{ name: <expr> }}` prop on `<FormattedMessage>`. Interpolation is
 * gated on i18n; a parse failure / unknown reference falls back to a static
 * message; no `${}` → byte-identical to §9 v1.
 */
export function pageWithInterpolation(
  text: string,
  opts: { state?: string; docState?: string } = {}
): { graph: SceneGraph; pageId: string } {
  const graph = makeSceneGraph()
  const pageId = firstPageId(graph)
  if (opts.state) {
    graph.updateNode(pageId, {
      state: [{ id: 's1', name: opts.state, type: 'string', defaultValue: '' }]
    })
  }
  if (opts.docState) {
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [{ id: 'd1', name: opts.docState, type: 'string', defaultValue: '' }]
    })
  }
  const frame = graph.createNode('FRAME', pageId, {
    width: 200,
    height: 100,
    layoutMode: 'VERTICAL'
  })
  graph.createNode('TEXT', frame.id, { text, width: 160, height: 20 })
  return { graph, pageId }
}

/**
 * Phase 3 §9 v7 — translation authoring data model. The document carries a
 * root-level `lowcodeTranslations` catalog (locale → source message → translated
 * string). The compiler pre-fills each target `locales/<code>.json` from it,
 * falling back to the source string for missing entries; authoring a translation
 * for a locale auto-wires its catalog + runtime + switcher even when the locale
 * is not listed in `options.locales`.
 */
export function compileWithTranslations(
  translations: Record<string, Record<string, string>>,
  locales: string[] = []
) {
  const graph = makeSceneGraph()
  const pageId = firstPageId(graph)
  const frame = graph.createNode('FRAME', pageId, {
    width: 200,
    height: 100,
    layoutMode: 'VERTICAL'
  })
  graph.createNode('TEXT', frame.id, { text: 'Hello', width: 80, height: 20 })
  graph.createNode('BUTTON', frame.id, {
    width: 100,
    height: 32,
    interactiveProps: { text: 'Submit' }
  })
  graph.updateNode(graph.rootId, { lowcodeTranslations: translations })
  return compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ packageName: 'comp', i18n: true, locales })
  })
}
