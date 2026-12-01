import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { uniq } from 'es-toolkit'
import * as v from 'valibot'

import { repoPath } from '@open-pencil/test-support/paths'

import {
  LOCAL_PROCESS_CREDENTIAL_ENV,
  resolvePreviewNativeCommand
} from '@/app/lowcode/preview-pane/host/native-command'
import { buildMicrofrontendExportArgs } from '@/app/lowcode/preview-pane/microfrontend-export/command'

const shellScopeSchema = v.object({
  permissions: v.array(
    v.union([
      v.string(),
      v.object({
        identifier: v.string(),
        allow: v.optional(
          v.array(
            v.object({
              name: v.optional(v.string()),
              cmd: v.optional(v.string()),
              sidecar: v.optional(v.boolean()),
              args: v.optional(v.union([v.boolean(), v.array(v.unknown())]))
            })
          )
        )
      })
    ])
  )
})

function spawnScope() {
  const text = readFileSync(repoPath('desktop/capabilities/host-processes.json'), 'utf8')
  const capability = v.parse(v.pipe(v.string(), v.parseJson(), shellScopeSchema), text)
  const spawn = capability.permissions.find(
    (permission) => typeof permission !== 'string' && permission.identifier === 'shell:allow-spawn'
  )
  return typeof spawn === 'string' ? [] : (spawn?.allow ?? [])
}

/** The arguments a scope entry lets through for `args`, the way the shell plugin builds them. */
function allowedArgs(scope: boolean | unknown[] | undefined, args: string[]): unknown[] | null {
  if (scope === false) return []
  if (!Array.isArray(scope)) return null
  return scope.map((allowed, index) => {
    if (typeof allowed === 'string') return allowed
    const validator = v.parse(v.object({ validator: v.string() }), allowed).validator
    const value = args[index] ?? ''
    return new RegExp(validator).test(value) ? value : { rejected: value }
  })
}

describe('shell scope', () => {
  const localSpawns = [
    resolvePreviewNativeCommand('lowcode-preview', [
      'packages/compiler/src/dev-server.ts',
      '--root',
      '/tmp/project with spaces',
      '--target',
      'react'
    ]),
    resolvePreviewNativeCommand('lowcode-preview', [
      'packages/compiler/src/dev-server.ts',
      '--root',
      '/tmp/project',
      '--target',
      'vue',
      '--local-backend',
      JSON.stringify({ test: 'connection passed to the existing parser' })
    ]),
    resolvePreviewNativeCommand('lowcode-preview', [
      'packages/compiler/src/managed-preview/cli.ts',
      '--session',
      '00000000-0000-4000-8000-000000000001'
    ]),
    resolvePreviewNativeCommand('flutter-preview', ['tools/dev/flutter-preview/src/index.ts']),
    resolvePreviewNativeCommand(
      'lowcode-preview',
      buildMicrofrontendExportArgs({
        snapshotPath: '/tmp/document.fig',
        outDir: '/tmp/build with spaces',
        target: 'react',
        appId: 'openpencil.sample',
        version: '1.2.3',
        packageName: '@demo/sample',
        uiKit: 'shadcn'
      })
    ),
    resolvePreviewNativeCommand('lowcode-preview', [
      'packages/cli/src/index.ts',
      'deploy',
      '/tmp/document.fig',
      '--provider',
      'netlify',
      '--environment',
      'preview',
      '--json',
      '--i18n',
      '--locale',
      'en-US',
      '--locale',
      'zh-CN',
      '--backend-provider-stdin'
    ])
  ]

  for (const resolved of localSpawns) {
    test(`allows the complete fixed ${resolved.command} invocation`, () => {
      const entry = spawnScope().find((candidate) => candidate.name === resolved.command)
      expect(entry?.cmd).toBe('bun')
      expect(allowedArgs(entry?.args, resolved.args)).toEqual(resolved.args)
      expect(allowedArgs(entry?.args, [...resolved.args, '--eval', 'test-code'])).toEqual(
        resolved.args
      )
    })
  }

  test('rejects unreviewed native entrypoints and CLI actions', () => {
    expect(() => resolvePreviewNativeCommand('lowcode-preview', ['arbitrary.ts'])).toThrow()
    expect(() =>
      resolvePreviewNativeCommand('lowcode-preview', ['packages/cli/src/index.ts', 'eval'])
    ).toThrow()
    expect(Object.values(LOCAL_PROCESS_CREDENTIAL_ENV)).toEqual(['', '', ''])
  })

  test('keeps the CodePen sidecar without arguments', () => {
    const entry = spawnScope().find(
      (candidate) => candidate.name === 'binaries/openpencil-codepen-sidecar'
    )
    expect(entry?.sidecar).toBe(true)
    expect(allowedArgs(entry?.args, [])).toEqual([])
  })

  test('only grants the bounded low-code and sidecar commands', () => {
    expect(spawnScope().map((entry) => entry.name).sort()).toEqual(
      uniq([...localSpawns.map((entry) => entry.command), 'binaries/openpencil-codepen-sidecar']).sort()
    )
  })
})
