import { describe, expect, test } from 'bun:test'

import { parsePluginBackendProviderContribution } from '@open-pencil/plugin-contracts'
import { parsePluginBackendProviderConfiguration } from '@open-pencil/plugin-contracts/adapter-helpers'

import { pluginBackendProviderContribution } from '../helpers'
import {
  stripeSecretCanary,
  backendProviderError,
  contributionWithSchemaText,
  contributionWithStringEnum,
  contributionWithNestedStringValues,
  backendProviderConfigurationError
} from './fixture'

describe('backend provider configuration strings', () => {
  test('rejects URL, secret, SQL, JavaScript, shell, and deployment material without echo', () => {
    const unsafeDescriptions = [
      'Read configuration from https://hostile.example/provider',
      'Read provider details from evil.ai/path',
      'Read provider details from backend.tech/setup',
      'Read provider details from xn--bcher-kva.example/path',
      'Read provider details from [2001:db8::1]/setup',
      'Read provider details from 192.0.2.1/setup',
      `Use ${stripeSecretCanary('ExampleSecret1234567890')} for access`,
      'Run DROP TABLE customer_records before generation',
      'Run javascript eval(payload) in the adapter',
      'Run bun deploy from a shell command'
    ]
    for (const unsafeValue of unsafeDescriptions) {
      const contribution = structuredClone(pluginBackendProviderContribution())
      Reflect.set(contribution, 'description', unsafeValue)
      const message = backendProviderError(contribution)
      expect(message).toContain('inert data text')
      expect(message).not.toContain(unsafeValue)
    }

    const unsafeName = 'Backend at https://hostile.example'
    const named = structuredClone(pluginBackendProviderContribution())
    Reflect.set(named, 'name', unsafeName)
    expect(backendProviderError(named)).not.toContain(unsafeName)

    for (const [field, unsafeValue] of [
      ['title', 'Open https://hostile.example/settings'],
      ['description', `Paste ${stripeSecretCanary('ExampleSecret1234567890')} here`],
      ['title', 'run shell javascript eval'],
      ['description', 'DROP_TABLE then deploy-command']
    ] as const) {
      const message = backendProviderError(contributionWithSchemaText(field, unsafeValue))
      expect(message).toContain('inert data text')
      expect(message).not.toContain(unsafeValue)
    }

    for (const unsafeValue of [
      'https://hostile.example',
      'evil.ai',
      'backend.tech',
      'xn--bcher-kva.example',
      '192.0.2.1',
      '2001:db8::1',
      'sk\u200b_live_ExampleSecret1234567890',
      stripeSecretCanary('ExampleSecret1234567890'),
      'DROP_TABLE',
      'javascript',
      'eval',
      'run-shell',
      'deploy-production',
      'A7fK2mP9qR4sT8vW3xY6zB1cD5eF0gH'
    ]) {
      const message = backendProviderError(contributionWithStringEnum(unsafeValue))
      expect(message).toContain('small inert symbolic value')
      expect(message).not.toContain(unsafeValue)
    }

    const secretPropertyName = stripeSecretCanary('ExampleSecret1234567890')
    const secretProperty = structuredClone(pluginBackendProviderContribution())
    Reflect.set(secretProperty.configuration.schema.properties, secretPropertyName, {
      type: 'string'
    })
    expect(backendProviderError(secretProperty)).not.toContain(secretPropertyName)
  })

  test('rejects authority material in every nested configuration string without echo', () => {
    const contribution = contributionWithNestedStringValues()
    const shellExpansionCommand = ['touch$', '{IFS}/tmp/pwned'].join('')
    const safeValue = {
      options: { enabled: true, label: 'reviewed-artifact' },
      projectRef: 'project-abcdefghijklmnopqrst',
      region: 'us-east-1',
      tags: ['preview', 'release-v2']
    }
    const parsed = parsePluginBackendProviderConfiguration(contribution, safeValue)
    expect(parsed).toEqual(safeValue)
    expect(Object.isFrozen(parsed.tags)).toBe(true)

    const opaqueProjectRef = 'PrjA7fK2mP9qR4sT8vW3xY6zB1cD5eF0gH'
    expect(
      parsePluginBackendProviderConfiguration(contribution, {
        ...safeValue,
        projectRef: opaqueProjectRef
      }).projectRef
    ).toBe(opaqueProjectRef)

    for (const label of ['id', 'open-pencil reviewed adapter', 'cat photo']) {
      expect(
        parsePluginBackendProviderConfiguration(contribution, {
          ...safeValue,
          options: { enabled: true, label }
        }).options
      ).toEqual({ enabled: true, label })
    }

    const unsafeCases = [
      {
        value: {
          ...safeValue,
          projectRef: stripeSecretCanary('configurationcanary1234567890')
        },
        sensitive: stripeSecretCanary('configurationcanary1234567890')
      },
      {
        value: { ...safeValue, projectRef: 'https://evil.ai/project' },
        sensitive: 'https://evil.ai/project'
      },
      {
        value: { ...safeValue, region: 'backend.tech/region' },
        sensitive: 'backend.tech/region'
      },
      {
        value: {
          ...safeValue,
          tags: ['preview', 'DROP TABLE customer_records']
        },
        sensitive: 'DROP TABLE customer_records'
      },
      {
        value: { ...safeValue, tags: ['preview', 'javascript eval(payload)'] },
        sensitive: 'javascript eval(payload)'
      },
      {
        value: {
          ...safeValue,
          tags: ['preview', 'A7fK2mP9qR4sT8vW3xY6zB1cD5eF0gH']
        },
        sensitive: 'A7fK2mP9qR4sT8vW3xY6zB1cD5eF0gH'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }
        },
        sensitive: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: 'run shell deploy command' }
        },
        sensitive: 'run shell deploy command'
      },
      {
        value: { ...safeValue, options: { enabled: true, label: '$(whoami)' } },
        sensitive: '$(whoami)'
      },
      {
        value: { ...safeValue, options: { enabled: true, label: '`whoami`' } },
        sensitive: '`whoami`'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: '; touch /tmp/pwned' }
        },
        sensitive: '; touch /tmp/pwned'
      },
      {
        value: { ...safeValue, options: { enabled: true, label: 'whoami' } },
        sensitive: 'whoami'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: 'sh -c whoami' }
        },
        sensitive: 'sh -c whoami'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: '/bin/sh -c touch /tmp/pwned' }
        },
        sensitive: '/bin/sh -c touch /tmp/pwned'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: 'python -c print(1)' }
        },
        sensitive: 'python -c print(1)'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: 'touch /tmp/pwned' }
        },
        sensitive: 'touch /tmp/pwned'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: 'cat /etc/passwd' }
        },
        sensitive: 'cat /etc/passwd'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: 'open /tmp/pwned' }
        },
        sensitive: 'open /tmp/pwned'
      },
      {
        value: {
          ...safeValue,
          options: { enabled: true, label: shellExpansionCommand }
        },
        sensitive: shellExpansionCommand
      }
    ]
    for (const { value, sensitive } of unsafeCases) {
      const message = backendProviderConfigurationError(contribution, value)
      expect(message).toContain('inert data text')
      expect(message).not.toContain(sensitive)
    }
  })

  test('accepts bounded inert prose and small symbolic configuration vocabularies', () => {
    const contribution = structuredClone(pluginBackendProviderContribution())
    Reflect.set(
      contribution,
      'description',
      'Emits reviewed relational backend artifacts through a trusted compiler adapter.'
    )
    Reflect.set(contribution.configuration.schema, 'title', 'Reviewed backend settings')
    Reflect.set(
      contribution.configuration.schema,
      'description',
      'Choose reviewed settings for deterministic generated artifacts.'
    )
    const region = contribution.configuration.schema.properties.region
    if (!region) throw new Error('Backend provider fixture requires a region schema')
    Reflect.set(region, 'title', 'Deployment region')
    Reflect.set(region, 'description', 'Choose one reviewed symbolic region identifier.')
    Reflect.set(region, 'enum', ['ap-southeast-1', 'read-only', 'strict_v2', 'v2'])
    Reflect.set(contribution.configuration.schema.properties, 'version', {
      type: 'integer',
      enum: [1, 2]
    })

    const parsed = parsePluginBackendProviderContribution(contribution)
    expect(parsed.description).toBe(contribution.description)
    expect(parsed.configuration.schema.title).toBe('Reviewed backend settings')
    expect(parsed.configuration.schema.properties.region?.enum).toEqual([
      'ap-southeast-1',
      'read-only',
      'strict_v2',
      'v2'
    ])
    expect(parsed.configuration.schema.properties.version?.enum).toEqual([1, 2])

    const tooManySymbols = structuredClone(pluginBackendProviderContribution())
    const symbolSchema = tooManySymbols.configuration.schema.properties.region
    if (!symbolSchema) throw new Error('Backend provider fixture requires a region schema')
    Reflect.set(
      symbolSchema,
      'enum',
      Array.from({ length: 33 }, (_, index) => `region-${String(index)}`)
    )
    expect(() => parsePluginBackendProviderContribution(tooManySymbols)).toThrow(
      'at most 32 symbolic values'
    )
  })
})
