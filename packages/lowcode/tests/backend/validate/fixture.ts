import { backendApplicationFixture } from '../fixture'

export function applicationWithWorkflowStep(step: unknown) {
  const input = backendApplicationFixture()
  input.secrets.push({
    kind: 'environment',
    name: 'API_URL',
    exposure: 'server',
    required: true
  })
  Reflect.set(input.workflows, 'workflows', [
    {
      id: 'main',
      name: 'main',
      trigger: { kind: 'http', method: 'POST', access: 'authenticated' },
      parameters: [],
      steps: [step]
    },
    {
      id: 'target',
      name: 'target',
      trigger: { kind: 'http', method: 'POST', access: 'authenticated' },
      parameters: [],
      steps: []
    }
  ])
  return input
}
