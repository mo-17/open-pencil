import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  CODEPEN_SIDECAR_NAME,
  CODEPEN_SIDECAR_TARGETS,
  codePenSidecarBinaryHeaderMatchesTarget,
  codePenSidecarBuildCommand,
  codePenSidecarNativeRuntimeMatchesTarget,
  codePenSidecarOutputPath,
  codePenSidecarTargetFromTauriEnvironment,
  parseCodePenSidecarBuildArgs,
  parseCodePenSidecarTarget
} from '#codepen-sidecar/scripts/build'
import * as v from 'valibot'

import { repoPath } from '@open-pencil/test-support/paths'

describe('CodePen sidecar packaging contract', () => {
  test('covers exactly the five desktop release targets', () => {
    expect(CODEPEN_SIDECAR_TARGETS).toEqual({
      'aarch64-apple-darwin': {
        bunTarget: 'bun-darwin-arm64',
        extension: '',
        format: 'mach-o'
      },
      'x86_64-apple-darwin': {
        bunTarget: 'bun-darwin-x64-baseline',
        extension: '',
        format: 'mach-o'
      },
      'x86_64-pc-windows-msvc': {
        bunTarget: 'bun-windows-x64-baseline',
        extension: '.exe',
        format: 'pe'
      },
      'aarch64-pc-windows-msvc': {
        bunTarget: 'bun-windows-arm64',
        extension: '.exe',
        format: 'pe'
      },
      'x86_64-unknown-linux-gnu': {
        bunTarget: 'bun-linux-x64-baseline',
        extension: '',
        format: 'elf'
      }
    })
  })

  test('derives only supported triples from Tauri hook environment values', () => {
    expect(
      codePenSidecarTargetFromTauriEnvironment({
        TAURI_ENV_PLATFORM: 'darwin',
        TAURI_ENV_ARCH: 'aarch64'
      })
    ).toBe('aarch64-apple-darwin')
    expect(
      codePenSidecarTargetFromTauriEnvironment({
        TAURI_ENV_PLATFORM: 'windows',
        TAURI_ENV_ARCH: 'x86_64'
      })
    ).toBe('x86_64-pc-windows-msvc')
    expect(() =>
      codePenSidecarTargetFromTauriEnvironment({
        TAURI_ENV_PLATFORM: 'linux',
        TAURI_ENV_ARCH: 'aarch64'
      })
    ).toThrow('Unsupported CodePen sidecar target')
  })

  test('uses the exact externalBin suffix and Windows extension', () => {
    const directory = join('desktop', 'binaries')
    expect(codePenSidecarOutputPath('aarch64-apple-darwin', directory)).toBe(
      join(directory, `${CODEPEN_SIDECAR_NAME}-aarch64-apple-darwin`)
    )
    expect(codePenSidecarOutputPath('aarch64-pc-windows-msvc', directory)).toBe(
      join(directory, `${CODEPEN_SIDECAR_NAME}-aarch64-pc-windows-msvc.exe`)
    )
  })

  test('validates executable architecture instead of accepting only container magic', () => {
    const machArm = new Uint8Array(64)
    machArm.set([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01])
    expect(codePenSidecarBinaryHeaderMatchesTarget(machArm, 'aarch64-apple-darwin')).toBeTrue()
    expect(codePenSidecarBinaryHeaderMatchesTarget(machArm, 'x86_64-apple-darwin')).toBeFalse()

    const peArm = new Uint8Array(256)
    peArm.set([0x4d, 0x5a])
    peArm[0x3c] = 0x80
    peArm.set([0x50, 0x45, 0, 0, 0x64, 0xaa], 0x80)
    expect(codePenSidecarBinaryHeaderMatchesTarget(peArm, 'aarch64-pc-windows-msvc')).toBeTrue()
    expect(codePenSidecarBinaryHeaderMatchesTarget(peArm, 'x86_64-pc-windows-msvc')).toBeFalse()

    const elf = new Uint8Array(64)
    elf.set([0x7f, 0x45, 0x4c, 0x46])
    elf.set([0x3e, 0], 18)
    expect(codePenSidecarBinaryHeaderMatchesTarget(elf, 'x86_64-unknown-linux-gnu')).toBeTrue()
  })

  test('rejects arbitrary targets and build arguments', () => {
    expect(() => parseCodePenSidecarTarget('universal-apple-darwin')).toThrow(
      'Unsupported CodePen sidecar target'
    )
    expect(() =>
      parseCodePenSidecarBuildArgs(['--output', '/tmp/attacker'], {
        TAURI_ENV_PLATFORM: 'darwin',
        TAURI_ENV_ARCH: 'aarch64'
      })
    ).toThrow('Unknown CodePen sidecar build option')
    expect(() => parseCodePenSidecarBuildArgs([], {})).toThrow('target is required')
  })

  test('disables every runtime config autoload channel in the compile command', () => {
    const command = codePenSidecarBuildCommand(
      'aarch64-pc-windows-msvc',
      'desktop/binaries/sidecar.exe'
    )
    expect(command).toContain('--no-compile-autoload-dotenv')
    expect(command).toContain('--no-compile-autoload-bunfig')
    expect(command).toContain('--no-compile-autoload-tsconfig')
    expect(command).toContain('--no-compile-autoload-package-json')
    expect(command).toContain('--windows-hide-console')
    expect(command.some((argument) => argument.includes('autoload-dotenv='))).toBeFalse()
    expect(command.at(-2)).toBe('--outfile=desktop/binaries/sidecar.exe')
  })

  test('accepts one explicit target and the verify-only operation', () => {
    expect(
      parseCodePenSidecarBuildArgs(['--target=x86_64-unknown-linux-gnu', '--verify-only'])
    ).toEqual({ target: 'x86_64-unknown-linux-gnu', verifyOnly: true, nativeRuntime: false })
    expect(
      parseCodePenSidecarBuildArgs([], {
        TAURI_ENV_PLATFORM: 'darwin',
        TAURI_ENV_ARCH: 'aarch64',
        OPENPENCIL_CODEPEN_SIDECAR_PREBUILT: '1'
      })
    ).toEqual({ target: 'aarch64-apple-darwin', verifyOnly: true, nativeRuntime: false })
  })

  test('uses a native Bun runtime only on the matching desktop architecture', () => {
    expect(
      parseCodePenSidecarBuildArgs(['--target=x86_64-pc-windows-msvc', '--native-runtime'])
    ).toEqual({
      target: 'x86_64-pc-windows-msvc',
      verifyOnly: false,
      nativeRuntime: true
    })
    expect(() =>
      parseCodePenSidecarBuildArgs([
        '--target=x86_64-pc-windows-msvc',
        '--native-runtime',
        '--verify-only'
      ])
    ).toThrow('--native-runtime is only valid while building')
    expect(
      codePenSidecarNativeRuntimeMatchesTarget('x86_64-pc-windows-msvc', 'win32', 'x64')
    ).toBeTrue()
    expect(
      codePenSidecarNativeRuntimeMatchesTarget('aarch64-pc-windows-msvc', 'win32', 'arm64')
    ).toBeTrue()
    expect(
      codePenSidecarNativeRuntimeMatchesTarget('aarch64-pc-windows-msvc', 'win32', 'x64')
    ).toBeFalse()

    const command = codePenSidecarBuildCommand(
      'x86_64-pc-windows-msvc',
      'desktop/binaries/sidecar.exe',
      true
    )
    expect(command.some((argument) => argument.startsWith('--target='))).toBeFalse()
    expect(command).toContain('--windows-hide-console')
  })

  test('Tauri bundles and permits only the zero-argument sidecar identity', () => {
    const config = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({
          bundle: v.looseObject({ externalBin: v.array(v.string()) }),
          build: v.looseObject({
            beforeBuildCommand: v.string(),
            beforeBundleCommand: v.string()
          })
        })
      ),
      readFileSync(repoPath('desktop/tauri.conf.json'), 'utf8')
    )
    expect(config.bundle.externalBin).toEqual(['binaries/openpencil-codepen-sidecar'])
    expect(config.build.beforeBuildCommand).toContain('bun run build:codepen-sidecar')
    expect(config.build.beforeBundleCommand).toBe('bun run build:codepen-sidecar --verify-only')

    const capability = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({
          permissions: v.array(
            v.union([
              v.string(),
              v.looseObject({
                identifier: v.string(),
                allow: v.optional(v.array(v.looseObject({ name: v.optional(v.string()) })))
              })
            ])
          )
        })
      ),
      readFileSync(repoPath('desktop/capabilities/host-processes.json'), 'utf8')
    )
    const spawn = capability.permissions.find(
      (permission) =>
        typeof permission === 'object' && permission.identifier === 'shell:allow-spawn'
    )
    const sidecar =
      typeof spawn === 'object'
        ? spawn.allow?.find((entry) => entry.name === 'binaries/openpencil-codepen-sidecar')
        : undefined
    expect(sidecar).toEqual({
      name: 'binaries/openpencil-codepen-sidecar',
      sidecar: true,
      args: false
    })
  })

  test('release CI builds every target and smokes every native runner', () => {
    const workflow = readFileSync(repoPath('.github/workflows/build.yml'), 'utf8')
    const windows = readFileSync(
      repoPath('tools/release/release-packages/src/native/verify-windows-bun.sh'),
      'utf8'
    )
    const build = readFileSync(
      repoPath('tools/release/release-packages/src/native/build-codepen-sidecar.sh'),
      'utf8'
    )
    const signed = readFileSync(
      repoPath('tools/release/release-packages/src/native/verify-signed-codepen.sh'),
      'utf8'
    )
    const rootManifest = v.parse(
      v.pipe(v.string(), v.parseJson(), v.looseObject({ packageManager: v.string() })),
      readFileSync(repoPath('package.json'), 'utf8')
    )
    const bunVersion = rootManifest.packageManager.replace(/^bun@/, '')
    for (const [target, config] of Object.entries(CODEPEN_SIDECAR_TARGETS)) {
      expect(workflow).toContain(`target: ${target}`)
      expect(workflow).toContain(`bunRuntimeCache: ${config.bunTarget.replace('arm64', 'aarch64')}`)
    }
    expect(workflow).toContain('platform: macos-15-intel')
    expect(workflow).toContain('platform: windows-11-arm')
    expect(workflow).toContain(
      `bunDownloadUrl: https://github.com/oven-sh/bun/releases/download/bun-v${bunVersion}/bun-windows-x64-baseline.zip`
    )
    expect(workflow).toContain(
      `bunDownloadUrl: https://github.com/oven-sh/bun/releases/download/bun-v${bunVersion}/bun-windows-aarch64.zip`
    )
    expect(workflow.match(new RegExp(`bunVersion: ${bunVersion}`, 'g'))).toHaveLength(2)
    expect(workflow).toContain(
      'bunExecutableSha256: cb1d8e6564e655e49d30cead359750a1cbbd12f42651caa4b62244d7bd93c244'
    )
    expect(workflow).toContain(
      'bunExecutableSha256: ee42e8757c6dce6d60435f079942960e56941c1783b77b7b72d3bb75c8677859'
    )
    expect(workflow).toContain('name: Verify native Windows Bun runtime')
    expect(windows).toContain('test "$(bun -p \'process.platform\')" = "win32"')
    expect(windows).toContain('test "$actual_sha256" = "$EXPECTED_BUN_SHA256"')
    expect(build).toContain('sidecar_args+=(--native-runtime)')
    expect(workflow).toContain('name: Smoke CodePen sidecar protocol')
    expect(workflow).toContain('if: matrix.nativeSmoke')
    expect(workflow).toContain('name: Verify signed macOS CodePen sidecar')
    expect(signed).toContain('codesign --verify --deep --strict')
    expect(signed).toContain('--binary="$sidecar_path"')
    expect(workflow).toContain("OPENPENCIL_CODEPEN_SIDECAR_PREBUILT: '1'")
  })

  test('release CI retries only an incomplete target runtime cache entry', () => {
    const workflow = readFileSync(repoPath('.github/workflows/build.yml'), 'utf8')
    const script = readFileSync(
      repoPath('tools/release/release-packages/src/native/build-codepen-sidecar.sh'),
      'utf8'
    )
    const dollar = '$'
    expect(workflow).toContain('shell: bash')
    expect(workflow).toContain(
      `CODEPEN_BUN_RUNTIME_CACHE_NAME: ${dollar}{{ matrix.bunRuntimeCache }}`
    )
    expect(script).toContain(
      `expected_error="Failed to extract executable for '${dollar}{CODEPEN_BUN_RUNTIME_CACHE_NAME}-v${dollar}{bun_version}'. The download may be incomplete."`
    )
    expect(script).toContain('grep -Fq -- "$expected_error" "$build_log"')
    expect(script).toContain(
      `cache_entry="$HOME/.bun/install/cache/${dollar}{CODEPEN_BUN_RUNTIME_CACHE_NAME}-v${dollar}{bun_version}"`
    )
    expect(script).toContain('rm -rf -- "$cache_entry"')
    expect(script).not.toContain('rm -rf -- "$HOME/.bun/install/cache"')
    expect(script).toContain(`bun run build:codepen-sidecar "${dollar}{sidecar_args[@]}"`)
    expect(script).toContain(
      `bun run build:codepen-sidecar "--target=\${OPENPENCIL_BUILD_TARGET}" --verify-only`
    )
  })

  test('root quality gates own the private sidecar source, scripts, and tests', () => {
    const packageJSON = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({ scripts: v.record(v.string(), v.string()) })
      ),
      readFileSync(repoPath('package.json'), 'utf8')
    )
    expect(packageJSON.scripts['lint:structure']).toMatch(/\s\.$/)
    expect(packageJSON.scripts.format).toMatch(/\s\.$/)
    expect(packageJSON.scripts.lint).toContain('@open-pencil/codepen-sidecar lint')
    const sidecarPackageJSON = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({ scripts: v.record(v.string(), v.string()) })
      ),
      readFileSync(repoPath('packages/codepen-sidecar/package.json'), 'utf8')
    )
    for (const path of ['src', 'scripts', 'tests']) {
      expect(sidecarPackageJSON.scripts.lint).toContain(path)
    }
    expect(packageJSON.scripts['build:packages']).toContain('@open-pencil/codepen-sidecar')
    expect(packageJSON.scripts['test:unit']).toContain('tools/dev/unit-tests/src/run.ts')
    const unitTestGroups = readFileSync(repoPath('tools/dev/unit-tests/src/shards.ts'), 'utf8')
    expect(unitTestGroups).toContain("'packages/codepen-sidecar/tests'")
    expect(packageJSON.scripts['test:coverage']).toContain('tools/dev/unit-tests/src/run.ts')
    expect(packageJSON.scripts['test:coverage']).toContain('--coverage')
  })
})
