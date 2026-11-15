import { afterEach, describe, expect, test } from 'bun:test'
import { chmod, link, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseMarketplacePublisherSignedEnvelope } from '@open-pencil/marketplace'
import { marketplaceCommand } from '@open-pencil/marketplace/cli'
import { exportEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

import { temporaryDirectories, MARKETPLACE_ID, privateKeyPem } from './fixture'

async function declaredCommand(
  value: ReturnType<typeof declaredSubCommands> extends Promise<infer Commands>
    ? Commands[keyof Commands]
    : never
) {
  return typeof value === 'function' ? await value() : await value
}

async function declaredMeta(command: Awaited<ReturnType<typeof declaredCommand>>) {
  const value = command.meta
  return typeof value === 'function' ? await value() : await value
}

async function declaredSubCommands(command: typeof marketplaceCommand) {
  const value = command.subCommands
  if (!value) throw new Error('Expected declared CLI subcommands')
  return typeof value === 'function' ? await value() : await value
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

describe('Publisher signed-envelope CLI', () => {
  test('registers a runnable request sign CLI without exposing publish or yank operations', async () => {
    const commands = await declaredSubCommands(marketplaceCommand)
    const request = await declaredCommand(commands.request)
    const requestCommands = await declaredSubCommands(request)
    expect((await declaredMeta(await declaredCommand(requestCommands.sign)))?.name).toBe('sign')
    expect((await declaredCommand(requestCommands.sign)).args?.operation).toMatchObject({
      required: true
    })
  })

  test('CLI accepts a named local key reference without printing the key or exact request body', async () => {
    const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
    const directory = await mkdtemp(join(tmpdir(), 'openpencil-phase6-cli-'))
    temporaryDirectories.push(directory)
    const bodyPath = join(directory, 'body.json')
    const outputPath = join(directory, 'request.opm-request.json')
    const body = '{"pluginId":"acme.analytics","publisherId":"acme"}\n'
    await writeFile(bodyPath, body, { encoding: 'utf8', mode: 0o600 })
    const processResult = Bun.spawn(
      [
        process.execPath,
        join(process.cwd(), 'packages/marketplace/src/cli/index.ts'),
        'request',
        'sign',
        '--operation',
        'ownership.request',
        '--audience',
        MARKETPLACE_ID,
        '--publisher',
        'acme',
        '--key-id',
        'acme.release',
        '--body',
        bodyPath,
        '--output',
        outputPath,
        '--private-key-env',
        'PHASE6_LOCAL_PRIVATE_KEY'
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PHASE6_LOCAL_PRIVATE_KEY: await privateKeyPem(keyPair.privateKey)
        },
        stdout: 'pipe',
        stderr: 'pipe'
      }
    )
    const [exitCode, stdout, stderr] = await Promise.all([
      processResult.exited,
      new Response(processResult.stdout).text(),
      new Response(processResult.stderr).text()
    ])
    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' })
    expect(stdout).not.toContain('PRIVATE KEY')
    expect(stdout).not.toContain('acme.analytics')
    expect(stdout).not.toContain(body.trim())
    expect(Object.keys(JSON.parse(stdout)).sort()).toEqual([
      'bodyDigest',
      'operation',
      'output',
      'schemaVersion',
      'signedAt',
      'target'
    ])
    expect((await stat(outputPath)).mode & 0o777).toBe(0o600)
    const parsed = parseMarketplacePublisherSignedEnvelope(
      JSON.parse(await readFile(outputPath, 'utf8'))
    )
    expect(new TextDecoder().decode(parsed.body)).toBe(body)
  })

  test('CLI signs a Publisher registration envelope without printing key material or body data', async () => {
    const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
    const directory = await mkdtemp(join(tmpdir(), 'openpencil-phase6-register-cli-'))
    temporaryDirectories.push(directory)
    const bodyPath = join(directory, 'publisher-registration.json')
    const outputPath = join(directory, 'publisher-registration.opm-request.json')
    const body = `${JSON.stringify({
      publisher: { id: 'acme', displayName: 'Acme Plugins' },
      key: {
        keyId: 'acme.release',
        publisherId: 'acme',
        publicKeyPem: await exportEd25519PublicKeyPem(keyPair.publicKey),
        notBefore: '2026-01-01T00:00:00.000Z',
        notAfter: '2027-01-01T00:00:00.000Z',
        predecessorKeyId: null
      }
    })}\n`
    await writeFile(bodyPath, body, { encoding: 'utf8', mode: 0o600 })
    const processResult = Bun.spawn(
      [
        process.execPath,
        join(process.cwd(), 'packages/marketplace/src/cli/index.ts'),
        'request',
        'sign',
        '--operation',
        'publisher.register',
        '--audience',
        MARKETPLACE_ID,
        '--publisher',
        'acme',
        '--key-id',
        'acme.release',
        '--body',
        bodyPath,
        '--output',
        outputPath,
        '--private-key-env',
        'PHASE6_REGISTER_PRIVATE_KEY'
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PHASE6_REGISTER_PRIVATE_KEY: await privateKeyPem(keyPair.privateKey)
        },
        stdout: 'pipe',
        stderr: 'pipe'
      }
    )
    const [exitCode, stdout, stderr] = await Promise.all([
      processResult.exited,
      new Response(processResult.stdout).text(),
      new Response(processResult.stderr).text()
    ])

    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' })
    expect(stdout).not.toContain('PRIVATE KEY')
    expect(stdout).not.toContain('PUBLIC KEY')
    expect(stdout).not.toContain('Acme Plugins')
    const parsed = parseMarketplacePublisherSignedEnvelope(
      JSON.parse(await readFile(outputPath, 'utf8'))
    )
    expect(parsed).toMatchObject({
      operation: 'publisher.register',
      method: 'POST',
      target: '/v1/publishers/register',
      headers: { publisherId: 'acme', keyId: 'acme.release' }
    })
    expect(new TextDecoder().decode(parsed.body)).toBe(body)
    expect((await stat(outputPath)).mode & 0o777).toBe(0o600)
  })

  test('rejects a group/world-readable Publisher private-key file before signing', async () => {
    if (process.platform === 'win32') return
    const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
    const directory = await mkdtemp(join(tmpdir(), 'openpencil-phase6-key-mode-'))
    temporaryDirectories.push(directory)
    const keyPath = join(directory, 'publisher-private.pem')
    const bodyPath = join(directory, 'body.json')
    const outputPath = join(directory, 'request.opm-request.json')
    await writeFile(keyPath, await privateKeyPem(keyPair.privateKey), { mode: 0o600 })
    await chmod(keyPath, 0o644)
    await writeFile(bodyPath, '{"pluginId":"acme.analytics","publisherId":"acme"}\n', {
      mode: 0o600
    })
    const command = [
      process.execPath,
      join(process.cwd(), 'packages/marketplace/src/cli/index.ts'),
      'request',
      'sign',
      '--operation',
      'ownership.request',
      '--audience',
      MARKETPLACE_ID,
      '--publisher',
      'acme',
      '--key-id',
      'acme.release',
      '--body',
      bodyPath,
      '--output',
      outputPath,
      '--private-key',
      keyPath
    ]
    const processResult = Bun.spawn(command, {
      cwd: process.cwd(),
      stdout: 'pipe',
      stderr: 'pipe'
    })
    const [exitCode, stdout, stderr] = await Promise.all([
      processResult.exited,
      new Response(processResult.stdout).text(),
      new Response(processResult.stderr).text()
    ])
    expect(exitCode).not.toBe(0)
    expect(stdout).toBe('')
    expect(stderr).toContain('owner-only regular file')
    expect(stderr).not.toContain('PRIVATE KEY')
    await expect(stat(outputPath)).rejects.toThrow()

    await chmod(keyPath, 0o600)
    const secureProcess = Bun.spawn(command, {
      cwd: process.cwd(),
      stdout: 'pipe',
      stderr: 'pipe'
    })
    const [secureExitCode, secureStdout, secureStderr] = await Promise.all([
      secureProcess.exited,
      new Response(secureProcess.stdout).text(),
      new Response(secureProcess.stderr).text()
    ])
    expect({ secureExitCode, secureStderr }).toEqual({ secureExitCode: 0, secureStderr: '' })
    expect(secureStdout).not.toContain('PRIVATE KEY')
    expect(secureStdout).not.toContain('acme.analytics')
    expect((await stat(outputPath)).mode & 0o777).toBe(0o600)
  })

  test('rejects symlinked and multiply-linked private-key files before signing', async () => {
    if (process.platform === 'win32') return
    const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
    const directory = await mkdtemp(join(tmpdir(), 'openpencil-phase6-key-links-'))
    temporaryDirectories.push(directory)
    const keyPath = join(directory, 'private.pem')
    const symlinkPath = join(directory, 'private-symlink.pem')
    const hardlinkPath = join(directory, 'private-hardlink.pem')
    const bodyPath = join(directory, 'body.json')
    await writeFile(keyPath, await privateKeyPem(keyPair.privateKey), { mode: 0o600 })
    await symlink(keyPath, symlinkPath)
    await link(keyPath, hardlinkPath)
    await writeFile(bodyPath, '{"pluginId":"acme.analytics","publisherId":"acme"}\n', {
      mode: 0o600
    })

    for (const [label, privateKeyPath] of [
      ['symlink', symlinkPath],
      ['hardlink', hardlinkPath]
    ] as const) {
      const outputPath = join(directory, `${label}.opm-request.json`)
      const processResult = Bun.spawn(
        [
          process.execPath,
          join(process.cwd(), 'packages/marketplace/src/cli/index.ts'),
          'request',
          'sign',
          '--operation',
          'ownership.request',
          '--audience',
          MARKETPLACE_ID,
          '--publisher',
          'acme',
          '--key-id',
          'acme.release',
          '--body',
          bodyPath,
          '--output',
          outputPath,
          '--private-key',
          privateKeyPath
        ],
        { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' }
      )
      const [exitCode, stdout, stderr] = await Promise.all([
        processResult.exited,
        new Response(processResult.stdout).text(),
        new Response(processResult.stderr).text()
      ])
      expect(exitCode).not.toBe(0)
      expect(stdout).toBe('')
      expect(stderr).toContain('Private-key file must be')
      await expect(stat(outputPath)).rejects.toThrow()
    }
  })
})
