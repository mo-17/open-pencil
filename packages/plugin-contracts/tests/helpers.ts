import { pluginBackendProviderContribution as sharedBackendProvider } from '@open-pencil/test-support/plugins/manifest'

export {
  pluginConnectorContract,
  pluginPayload,
  pluginStorageProviderContribution
} from '@open-pencil/test-support/plugins/manifest'

export function pluginBackendProviderContribution(providerId = 'supabase') {
  const contribution = sharedBackendProvider(providerId)
  return {
    ...contribution,
    capabilities: contribution.capabilities.filter(
      (capability) => !capability.startsWith('storage.')
    ),
    configuration: {
      schema: {
        type: 'object',
        properties: {
          options: {
            type: 'object',
            properties: { enabled: { type: 'boolean' } },
            additionalProperties: false
          },
          projectRef: { type: 'string', minLength: 1, maxLength: 64 },
          region: { type: 'string', enum: ['ap-southeast-1', 'us-east-1'] }
        },
        required: ['projectRef', 'region'],
        additionalProperties: false
      },
      maxBytes: 512
    }
  } satisfies ReturnType<typeof sharedBackendProvider>
}
