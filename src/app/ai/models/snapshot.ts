import { cloneFeaturePolicy } from './feature-policy'
import { aiModelSettings } from './store'
import type { AIModelSettings } from './types'

export function modelSettingsSnapshot(): AIModelSettings {
  const settings = aiModelSettings.value
  return {
    version: 2,
    connections: settings.connections.map((connection) => ({ ...connection })),
    models: settings.models.map((profile) => ({
      ...profile,
      capabilities: [...profile.capabilities],
      featurePolicy: cloneFeaturePolicy(profile.featurePolicy)
    })),
    assignments: { ...settings.assignments }
  }
}
