import { describe, expect, test } from 'bun:test'

import { parsePluginBackendProviderContribution } from '@open-pencil/plugin-contracts'
import { parsePluginBackendProviderConfiguration } from '@open-pencil/plugin-contracts/adapter-helpers'

import {
  stripeSecretCanary,
  backendProviderError,
  backendProviderConfigurationError
} from './backend-provider-contract/fixture'
import { pluginBackendProviderContribution } from './helpers'

describe('backend provider declaration contract', () => {
  test('normalizes a bounded data-only declaration and validates adapter configuration', () => {
    const contribution = pluginBackendProviderContribution()
    expect(parsePluginBackendProviderContribution(contribution)).toEqual(contribution)

    const value = {
      options: { enabled: true },
      projectRef: 'project-1',
      region: 'us-east-1'
    }
    const parsed = parsePluginBackendProviderConfiguration(contribution, value)
    expect(parsed).toEqual(value)
    expect(parsed).not.toBe(value)
    expect(Object.isFrozen(parsed)).toBe(true)
    expect(Object.isFrozen(parsed.options)).toBe(true)
    expect(Reflect.set(parsed, 'region', 'ap-southeast-1')).toBe(false)
    expect(value.region).toBe('us-east-1')
    expect(() =>
      parsePluginBackendProviderConfiguration(contribution, {
        ...value,
        accessToken: 'must-not-enter-provider-configuration'
      })
    ).toThrow('not supported')
  })

  test('rejects future versions, unknown authority, and executable fields', () => {
    const futureContract = structuredClone(pluginBackendProviderContribution())
    Reflect.set(futureContract, 'contractVersion', 2)
    expect(() => parsePluginBackendProviderContribution(futureContract)).toThrow('contractVersion')

    const futureModel = structuredClone(pluginBackendProviderContribution())
    Reflect.set(futureModel, 'supportedModelVersions', [2])
    expect(() => parsePluginBackendProviderContribution(futureModel)).toThrow(
      'supported backend model version'
    )

    const invalidAdapter = structuredClone(pluginBackendProviderContribution())
    Reflect.set(invalidAdapter, 'adapterId', 'Hostile/Adapter')
    expect(() => parsePluginBackendProviderContribution(invalidAdapter)).toThrow(
      'stable lowercase identifier'
    )

    for (const field of ['providerId', 'contributionId', 'adapterId'] as const) {
      const secretIdentifier = stripeSecretCanary('abcdefghijklmnopqrstuv')
      const contribution = structuredClone(pluginBackendProviderContribution())
      Reflect.set(contribution, field, secretIdentifier)
      const message = backendProviderError(contribution)
      expect(message).toContain('small inert symbolic value')
      expect(message).not.toContain(secretIdentifier)
    }

    const unknownCapability = structuredClone(pluginBackendProviderContribution())
    Reflect.set(unknownCapability, 'capabilities', ['network.fetch'])
    expect(() => parsePluginBackendProviderContribution(unknownCapability)).toThrow(
      'backend capability'
    )

    const unknownOutput = structuredClone(pluginBackendProviderContribution())
    Reflect.set(unknownOutput, 'outputKinds', ['shell-script'])
    expect(() => parsePluginBackendProviderContribution(unknownOutput)).toThrow(
      'backend output kind'
    )

    const permission = structuredClone(pluginBackendProviderContribution())
    Reflect.set(permission, 'permissions', ['network'])
    expect(() => parsePluginBackendProviderContribution(permission)).toThrow('more than 0 entries')

    for (const field of [
      'executor',
      'code',
      'sql',
      'url',
      'endpoint',
      'token',
      'secret',
      'command',
      'network'
    ]) {
      const executable = structuredClone(pluginBackendProviderContribution())
      Reflect.set(executable, field, 'hostile value')
      expect(() => parsePluginBackendProviderContribution(executable)).toThrow('unsupported fields')
    }
  })

  test('requires closed data-only configuration schemas', () => {
    for (const propertyName of [
      'endpoint',
      'projectUrl',
      'accessToken',
      'clientSecret',
      'password',
      'privateKey',
      'serviceRoleKey',
      'adminKey',
      'rootDbKey',
      'serviceKey',
      'roleKey',
      'clientsecret',
      'accesstoken',
      'databaseurl',
      'servicerolekey',
      'authorizationHeader',
      'bearer',
      'connectionString',
      'dsn',
      'databaseHost',
      'apiOrigin',
      'rootAccess',
      'oauthClient',
      'certificatePem',
      'passphrase',
      'migrationSql',
      'deployCommand',
      'executorScript',
      'network',
      'customCode',
      'javascriptModule',
      'shellCommand',
      'nativeDriver',
      'filesystemPath',
      'processId'
    ]) {
      const contribution = structuredClone(pluginBackendProviderContribution())
      Reflect.set(contribution.configuration.schema.properties, propertyName, {
        type: 'string'
      })
      expect(() => parsePluginBackendProviderContribution(contribution)).toThrow(
        'must not request endpoint, credential, code, or command authority'
      )
    }

    const open = structuredClone(pluginBackendProviderContribution())
    Reflect.set(open.configuration.schema, 'additionalProperties', true)
    expect(() => parsePluginBackendProviderContribution(open)).toThrow('must be false')

    const defaultValue = structuredClone(pluginBackendProviderContribution())
    Reflect.set(defaultValue.configuration.schema.properties.projectRef ?? {}, 'default', 'secret')
    expect(() => parsePluginBackendProviderContribution(defaultValue)).toThrow('is not supported')

    const unsafeEnum = structuredClone(pluginBackendProviderContribution())
    Reflect.set(unsafeEnum.configuration.schema.properties.region ?? {}, 'enum', [
      'https://hostile.example'
    ])
    expect(() => parsePluginBackendProviderContribution(unsafeEnum)).toThrow(
      'small inert symbolic value'
    )

    const oversizedConfiguration = structuredClone(pluginBackendProviderContribution())
    Reflect.set(oversizedConfiguration.configuration, 'maxBytes', 64 * 1024 + 1)
    expect(() => parsePluginBackendProviderContribution(oversizedConfiguration)).toThrow(
      'maxBytes must be between'
    )
  })

  test('enforces identifier, text, and non-empty declaration bounds', () => {
    const oversizedId = structuredClone(pluginBackendProviderContribution())
    Reflect.set(oversizedId, 'providerId', 'a'.repeat(65))
    expect(() => parsePluginBackendProviderContribution(oversizedId)).toThrow(
      'stable lowercase identifier'
    )

    const emptyName = structuredClone(pluginBackendProviderContribution())
    Reflect.set(emptyName, 'name', '   ')
    expect(() => parsePluginBackendProviderContribution(emptyName)).toThrow('1 to 128 characters')

    const oversizedName = structuredClone(pluginBackendProviderContribution())
    Reflect.set(oversizedName, 'name', 'n'.repeat(129))
    expect(() => parsePluginBackendProviderContribution(oversizedName)).toThrow(
      'at most 128 characters'
    )

    const oversizedDescription = structuredClone(pluginBackendProviderContribution())
    Reflect.set(oversizedDescription, 'description', 'd'.repeat(1_001))
    expect(() => parsePluginBackendProviderContribution(oversizedDescription)).toThrow(
      'at most 1000 characters'
    )

    const emptyCapabilities = structuredClone(pluginBackendProviderContribution())
    Reflect.set(emptyCapabilities, 'capabilities', [])
    expect(() => parsePluginBackendProviderContribution(emptyCapabilities)).toThrow(
      'capabilities must not be empty'
    )

    const emptyOutputKinds = structuredClone(pluginBackendProviderContribution())
    Reflect.set(emptyOutputKinds, 'outputKinds', [])
    expect(() => parsePluginBackendProviderContribution(emptyOutputKinds)).toThrow(
      'outputKinds must not be empty'
    )

    const undersizedConfiguration = structuredClone(pluginBackendProviderContribution())
    Reflect.set(undersizedConfiguration.configuration, 'maxBytes', 1)
    expect(() => parsePluginBackendProviderContribution(undersizedConfiguration)).toThrow(
      'maxBytes must be between'
    )
  })

  test('requires unique canonical arrays and inert plain data input', () => {
    const duplicateCapability = structuredClone(pluginBackendProviderContribution())
    Reflect.set(duplicateCapability, 'capabilities', ['data.read', 'data.read'])
    expect(() => parsePluginBackendProviderContribution(duplicateCapability)).toThrow(
      'duplicate backend capability'
    )

    const unsortedCapabilities = structuredClone(pluginBackendProviderContribution())
    Reflect.set(unsortedCapabilities, 'capabilities', ['data.write', 'data.read'])
    expect(() => parsePluginBackendProviderContribution(unsortedCapabilities)).toThrow(
      'sorted in ascending order'
    )

    const duplicateOutput = structuredClone(pluginBackendProviderContribution())
    Reflect.set(duplicateOutput, 'outputKinds', ['database-schema', 'database-schema'])
    expect(() => parsePluginBackendProviderContribution(duplicateOutput)).toThrow(
      'duplicate backend output kind'
    )

    let getterCalls = 0
    const accessor = { ...pluginBackendProviderContribution() }
    Object.defineProperty(accessor, 'adapterId', {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'hostile.adapter'
      }
    })
    expect(() => parsePluginBackendProviderContribution(accessor)).toThrow(
      'enumerable data property'
    )

    const schemaCanary = stripeSecretCanary('schemaaccessorkeycanary0123456789')
    const schemaAccessor = structuredClone(pluginBackendProviderContribution())
    Object.defineProperty(schemaAccessor.configuration.schema, schemaCanary, {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'untrusted'
      }
    })
    const schemaMessage = backendProviderError(schemaAccessor)
    expect(schemaMessage).toContain('enumerable data property')
    expect(schemaMessage).not.toContain(schemaCanary)

    const highEntropyKey = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
    const highEntropyKeyContribution = structuredClone(pluginBackendProviderContribution())
    Reflect.set(highEntropyKeyContribution.configuration.schema, highEntropyKey, 'untrusted')
    const highEntropyKeyMessage = backendProviderError(highEntropyKeyContribution)
    expect(highEntropyKeyMessage).toContain('enumerable data property')
    expect(highEntropyKeyMessage).not.toContain(highEntropyKey)
    expect(getterCalls).toBe(0)
  })

  test('rejects untrusted configuration objects without invoking accessors', () => {
    const contribution = pluginBackendProviderContribution()
    let getterCalls = 0
    const accessorCanary = stripeSecretCanary('configurationaccessorkeycanary0123456789')
    const accessor = { options: { enabled: true }, region: 'us-east-1' }
    Object.defineProperty(accessor, accessorCanary, {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'untrusted'
      }
    })
    const accessorMessage = backendProviderConfigurationError(contribution, accessor)
    expect(accessorMessage).toContain('JSON data properties')
    expect(accessorMessage).not.toContain(accessorCanary)
    expect(getterCalls).toBe(0)

    const symbolValue = {
      options: { enabled: true },
      projectRef: 'project-1',
      region: 'us-east-1',
      [Symbol('secret')]: 'hidden'
    }
    expect(() => parsePluginBackendProviderConfiguration(contribution, symbolValue)).toThrow(
      'symbol properties'
    )

    const customPrototype = Object.assign(Object.create({ inherited: true }), {
      options: { enabled: true },
      projectRef: 'project-1',
      region: 'us-east-1'
    })
    expect(() => parsePluginBackendProviderConfiguration(contribution, customPrototype)).toThrow(
      'plain object'
    )

    const cyclic: Record<string, unknown> = {
      projectRef: 'project-1',
      region: 'us-east-1'
    }
    cyclic.options = cyclic
    expect(() => parsePluginBackendProviderConfiguration(contribution, cyclic)).toThrow(
      'circular values'
    )

    const withArray = structuredClone(contribution)
    Reflect.set(withArray.configuration.schema.properties, 'tags', {
      type: 'array',
      items: { type: 'string' }
    })
    const sparse: string[] = []
    sparse.length = 2
    sparse[0] = 'one'
    expect(() =>
      parsePluginBackendProviderConfiguration(withArray, {
        options: { enabled: true },
        projectRef: 'project-1',
        region: 'us-east-1',
        tags: sparse
      })
    ).toThrow('array holes')
  })
})
