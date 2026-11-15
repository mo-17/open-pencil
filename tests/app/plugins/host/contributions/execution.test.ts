import { describe, expect, test } from 'bun:test'

import type {
  DeclarativeCommandContributionV2,
  DeclarativeExporterContributionV1
} from '@open-pencil/plugin-contracts'
import type { JSONValue } from '@open-pencil/scene-graph/primitives'

import {
  inspectPluginCommandCompatibility,
  inspectPluginExporterCompatibility,
  runInstalledPluginCommand,
  runInstalledPluginExporter,
  type AppPluginHostExecutors
} from '@/app/plugins'
import {
  CLIPBOARD_TOOLKIT_PLUGIN_ID,
  ACCESSIBILITY_AUDIT_PLUGIN_ID,
  DESIGN_TOKENS_EXPORTER,
  DESIGN_TOKENS_EXPORTER_PLUGIN_ID,
  EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID,
  FLUTTER_EXPORTER_PLUGIN_ID,
  TAURI_REACT_EXPORTER,
  TAURI_REACT_EXPORTER_PLUGIN_ID
} from '@/app/plugins/host/ids'

import {
  commandContribution,
  executors,
  bundledManifest,
  EDITOR,
  installedPlugin,
  exporterContribution,
  expoExporterContribution,
  flutterExporterContribution,
  completedExportResult,
  accessibilityContribution,
  designTokensContribution,
  bundledManifestV2
} from '#tests/helpers/plugins/host/contributions/fixture'

describe('app plugin host contribution execution', () => {
  test('fails disabled and blocked commands before invoking the injected host executor', async () => {
    const calls: string[] = []
    const contribution = commandContribution()
    const host = executors((kind, id) => calls.push(`${kind}:${id ?? ''}`))
    const manifest = bundledManifest(CLIPBOARD_TOOLKIT_PLUGIN_ID)

    await expect(
      runInstalledPluginCommand(EDITOR, installedPlugin(manifest, false), contribution, host)
    ).rejects.toThrow('Plugin is disabled')
    await expect(
      runInstalledPluginCommand(
        EDITOR,
        installedPlugin(manifest, true, 'Publisher key was revoked'),
        contribution,
        host
      )
    ).rejects.toThrow('Publisher key was revoked')
    expect(calls).toEqual([])
  })

  test('fails disabled and blocked exporters before invoking the injected host executor', async () => {
    const calls: string[] = []
    const contribution = exporterContribution()
    const host = executors((kind, id) => calls.push(`${kind}:${id ?? ''}`))
    const manifest = bundledManifest(TAURI_REACT_EXPORTER_PLUGIN_ID)

    await expect(
      runInstalledPluginExporter(EDITOR, installedPlugin(manifest, false), contribution, host)
    ).rejects.toThrow('Plugin is disabled')
    await expect(
      runInstalledPluginExporter(
        EDITOR,
        installedPlugin(manifest, true, 'Local activation policy blocked this plugin'),
        contribution,
        host
      )
    ).rejects.toThrow('Local activation policy blocked this plugin')
    expect(calls).toEqual([])
  })

  test('fails exporter identity and extension mismatches before resolving an executor', async () => {
    const calls: string[] = []
    const host = executors((kind, id) => calls.push(`${kind}:${id ?? ''}`))
    const trusted = exporterContribution()
    const cases: Array<{
      manifestPluginId: string
      contribution: DeclarativeExporterContributionV1
      message: string
    }> = [
      {
        manifestPluginId: TAURI_REACT_EXPORTER_PLUGIN_ID,
        contribution: { ...trusted, adapterId: 'publisher.unreviewed-exporter' },
        message: 'Plugin exporter adapter is not trusted'
      },
      {
        manifestPluginId: 'publisher.other',
        contribution: trusted,
        message: 'is not authorized to use adapter'
      },
      {
        manifestPluginId: TAURI_REACT_EXPORTER_PLUGIN_ID,
        contribution: { ...trusted, exporterId: 'different-exporter' },
        message: 'does not authorize exporter'
      },
      {
        manifestPluginId: TAURI_REACT_EXPORTER_PLUGIN_ID,
        contribution: { ...trusted, fileExtension: '.tar' },
        message: `requires ${TAURI_REACT_EXPORTER.fileExtension} output`
      }
    ]

    for (const testCase of cases) {
      const manifest = bundledManifest(TAURI_REACT_EXPORTER_PLUGIN_ID)
      manifest.plugin.id = testCase.manifestPluginId
      manifest.contributions.exporters = [testCase.contribution]
      await expect(
        runInstalledPluginExporter(
          EDITOR,
          installedPlugin(manifest, true),
          testCase.contribution,
          host
        )
      ).rejects.toThrow(testCase.message)
    }

    expect(calls).toEqual([])
  })

  test('fails closed when the exact trusted adapter has no registered executor', async () => {
    const contribution = exporterContribution()
    const resolvedAdapterIds: string[] = []
    const host = {
      async clipboard() {
        return 'unused'
      },
      resolveExporter(adapterId) {
        resolvedAdapterIds.push(adapterId)
        return undefined
      }
    } satisfies AppPluginHostExecutors

    await expect(
      runInstalledPluginExporter(
        EDITOR,
        installedPlugin(bundledManifest(TAURI_REACT_EXPORTER_PLUGIN_ID), true),
        contribution,
        host
      )
    ).rejects.toThrow(`Plugin exporter executor is unavailable: ${contribution.adapterId}`)
    expect(resolvedAdapterIds).toEqual([contribution.adapterId])
  })

  test('forwards cancellation to the trusted exporter and rejects pre-aborted calls', async () => {
    const contribution = exporterContribution()
    const plugin = installedPlugin(bundledManifest(TAURI_REACT_EXPORTER_PLUGIN_ID), true)
    const controller = new AbortController()
    let receivedSignal: AbortSignal | undefined
    let resolveCount = 0
    const host = {
      async clipboard() {
        return 'unused'
      },
      resolveExporter() {
        resolveCount += 1
        return async (_editor, signal) => {
          receivedSignal = signal
          return { fileName: 'demo.zip', fileCount: 1, warnings: [], saved: true }
        }
      }
    } satisfies AppPluginHostExecutors

    await expect(
      runInstalledPluginExporter(EDITOR, plugin, contribution, host, controller.signal)
    ).resolves.toMatchObject({ status: 'completed' })
    expect(receivedSignal).not.toBe(controller.signal)
    expect(receivedSignal?.aborted).toBe(false)
    expect(resolveCount).toBe(1)

    controller.abort()
    await expect(
      runInstalledPluginExporter(EDITOR, plugin, contribution, host, controller.signal)
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(resolveCount).toBe(1)
  })

  test('invokes reviewed executors only after all declaration and identity gates pass', async () => {
    const calls: string[] = []
    const host = executors((kind, id) => calls.push(`${kind}:${id ?? ''}`))
    const command = commandContribution()
    const exporter = exporterContribution()
    const expoExporter = expoExporterContribution()
    const flutterExporter = flutterExporterContribution()

    await expect(
      runInstalledPluginCommand(
        EDITOR,
        installedPlugin(bundledManifest(CLIPBOARD_TOOLKIT_PLUGIN_ID), true),
        command,
        host
      )
    ).resolves.toEqual({ status: 'completed', message: `ran ${command.commandId}` })
    await expect(
      runInstalledPluginExporter(
        EDITOR,
        installedPlugin(bundledManifest(TAURI_REACT_EXPORTER_PLUGIN_ID), true),
        exporter,
        host
      )
    ).resolves.toEqual(completedExportResult())
    await expect(
      runInstalledPluginExporter(
        EDITOR,
        installedPlugin(bundledManifest(FLUTTER_EXPORTER_PLUGIN_ID), true),
        flutterExporter,
        host
      )
    ).resolves.toEqual(completedExportResult())
    await expect(
      runInstalledPluginExporter(
        EDITOR,
        installedPlugin(bundledManifest(EXPO_REACT_NATIVE_EXPORTER_PLUGIN_ID), true),
        expoExporter,
        host
      )
    ).resolves.toEqual(completedExportResult())
    expect(calls).toEqual([
      `clipboard:${command.commandId}`,
      `exporter-resolve:${exporter.adapterId}`,
      `exporter:${exporter.adapterId}`,
      `exporter-resolve:${flutterExporter.adapterId}`,
      `exporter:${flutterExporter.adapterId}`,
      `exporter-resolve:${expoExporter.adapterId}`,
      `exporter:${expoExporter.adapterId}`
    ])
  })

  test('enforces exact v2 permissions and exporter outputs before resolving host code', () => {
    const command = accessibilityContribution()
    const exporter = designTokensContribution()

    expect(inspectPluginCommandCompatibility(ACCESSIBILITY_AUDIT_PLUGIN_ID, command)).toEqual({
      ok: true,
      status: 'compatible'
    })
    expect(
      inspectPluginCommandCompatibility(ACCESSIBILITY_AUDIT_PLUGIN_ID, {
        ...command,
        permissions: []
      })
    ).toMatchObject({ ok: false, status: 'permissions-mismatch' })
    expect(
      inspectPluginCommandCompatibility(ACCESSIBILITY_AUDIT_PLUGIN_ID, {
        ...command,
        permissions: ['document.read', 'file.save']
      })
    ).toMatchObject({ ok: false, status: 'permissions-mismatch' })

    expect(inspectPluginExporterCompatibility(DESIGN_TOKENS_EXPORTER_PLUGIN_ID, exporter)).toEqual({
      ok: true,
      status: 'compatible'
    })
    expect(
      inspectPluginExporterCompatibility(DESIGN_TOKENS_EXPORTER_PLUGIN_ID, {
        ...exporter,
        outputs: [{ extension: '.json', mimeType: 'text/plain' }]
      })
    ).toMatchObject({ ok: false, status: 'outputs-mismatch' })
    expect(exporter.outputs).toEqual(DESIGN_TOKENS_EXPORTER.outputs)
  })

  test('validates v2 arguments before execution and structured result data afterward', async () => {
    const contribution = accessibilityContribution()
    const plugin = installedPlugin(bundledManifestV2(ACCESSIBILITY_AUDIT_PLUGIN_ID), true)
    const received: unknown[] = []
    let resultData: JSONValue = {
      kind: 'static-accessibility-audit',
      scope: 'document',
      errorCount: 0,
      warningCount: 0,
      infoCount: 0,
      issueCount: 0,
      truncated: false,
      issues: [],
      notEvaluated: []
    }
    const host = {
      async clipboard() {
        return 'unused'
      },
      resolveCommand() {
        return async (_editor, args) => {
          received.push(args)
          return { status: 'completed' as const, message: 'audit', data: resultData }
        }
      },
      resolveExporter() {
        return undefined
      }
    } satisfies AppPluginHostExecutors

    await expect(
      runInstalledPluginCommand(EDITOR, plugin, contribution, host, {})
    ).resolves.toEqual(expect.objectContaining({ status: 'completed', data: resultData }))
    expect(received).toEqual([{}])
    await expect(
      runInstalledPluginCommand(EDITOR, plugin, contribution, host, { unexpected: true })
    ).rejects.toThrow('not supported')
    expect(received).toHaveLength(1)

    const issue = {
      ruleId: 'contrast',
      severity: 'warning',
      message: 'x'.repeat(1_000),
      nodeId: 'node',
      nodeName: 'Node',
      nodePath: []
    }
    resultData = {
      kind: 'static-accessibility-audit',
      scope: 'document',
      errorCount: 0,
      warningCount: 600,
      infoCount: 0,
      issueCount: 600,
      truncated: false,
      issues: Array.from({ length: 600 }, () => issue),
      notEvaluated: []
    }
    await expect(runInstalledPluginCommand(EDITOR, plugin, contribution, host, {})).rejects.toThrow(
      'contract limit'
    )
    const receivedBeforeDeclarationTampering = received.length

    const widened: DeclarativeCommandContributionV2 = {
      ...structuredClone(contribution),
      parameters: {
        ...structuredClone(contribution.parameters),
        schema: {
          ...structuredClone(contribution.parameters.schema),
          properties: { secret: { type: 'string' } }
        }
      }
    }
    await expect(
      runInstalledPluginCommand(EDITOR, plugin, widened, host, { secret: 'value' })
    ).rejects.toThrow('not declared')

    let toJSONCalled = false
    const forged = Object.assign(widened, {
      toJSON() {
        toJSONCalled = true
        return contribution
      }
    })
    await expect(
      runInstalledPluginCommand(EDITOR, plugin, forged, host, { secret: 'value' })
    ).rejects.toThrow('not declared')
    expect(toJSONCalled).toBe(false)
    expect(received).toHaveLength(receivedBeforeDeclarationTampering)

    let getterCalled = false
    const accessor = structuredClone(contribution) as DeclarativeCommandContributionV2
    Object.defineProperty(accessor, 'parameters', {
      enumerable: true,
      get() {
        getterCalled = true
        return contribution.parameters
      }
    })
    await expect(runInstalledPluginCommand(EDITOR, plugin, accessor, host, {})).rejects.toThrow(
      'enumerable data field'
    )
    expect(getterCalled).toBe(false)
    expect(received).toHaveLength(receivedBeforeDeclarationTampering)
  })
})
