import { parsePluginBackendProviderContribution } from '@open-pencil/plugin-contracts'
import { parsePluginBackendProviderConfiguration } from '@open-pencil/plugin-contracts/adapter-helpers'

import { pluginBackendProviderContribution } from '../helpers'

export function stripeSecretCanary(suffix: string): string {
  return ['sk', 'live', suffix].join('_')
}

export function backendProviderError(value: unknown): string {
  try {
    parsePluginBackendProviderContribution(value)
  } catch (cause) {
    if (cause instanceof TypeError) return cause.message
    throw cause
  }
  throw new Error('Expected backend provider contribution parsing to fail')
}

export function backendProviderConfigurationError(
  contribution: ReturnType<typeof pluginBackendProviderContribution>,
  value: unknown
): string {
  try {
    parsePluginBackendProviderConfiguration(contribution, value)
  } catch (cause) {
    if (cause instanceof TypeError) return cause.message
    throw cause
  }
  throw new Error('Expected backend provider configuration parsing to fail')
}

export function contributionWithSchemaText(
  field: 'title' | 'description',
  value: string
): ReturnType<typeof pluginBackendProviderContribution> {
  const contribution = structuredClone(pluginBackendProviderContribution())
  const region = contribution.configuration.schema.properties.region
  if (!region) throw new Error('Backend provider fixture requires a region schema')
  Reflect.set(region, field, value)
  return contribution
}

export function contributionWithStringEnum(
  value: string
): ReturnType<typeof pluginBackendProviderContribution> {
  const contribution = structuredClone(pluginBackendProviderContribution())
  const region = contribution.configuration.schema.properties.region
  if (!region) throw new Error('Backend provider fixture requires a region schema')
  Reflect.set(region, 'enum', [value])
  return contribution
}

export function contributionWithNestedStringValues(): ReturnType<
  typeof pluginBackendProviderContribution
> {
  const contribution = structuredClone(pluginBackendProviderContribution())
  const properties = contribution.configuration.schema.properties
  const region = properties.region
  const options = properties.options
  if (!region || !options || options.type !== 'object') {
    throw new Error('Backend provider fixture requires region and options schemas')
  }
  Reflect.deleteProperty(region, 'enum')
  Reflect.set(options.properties, 'label', { type: 'string' })
  Reflect.set(properties, 'tags', { type: 'array', items: { type: 'string' } })
  return contribution
}
