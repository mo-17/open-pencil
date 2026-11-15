import type { BackendHttpAPIOIDCAuthenticationIRV1 } from '@open-pencil/lowcode/backend'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { createBusinessBase, finishBusinessApplication } from '../base'
import { crmCommands } from './commands'
import { createCRMEntities, CRM_MANAGER_ROLE } from './schema'

export function createCRMApplication(
  applicationId: string,
  authentication: BackendHttpAPIOIDCAuthenticationIRV1
) {
  const application = createBusinessBase(applicationId, authentication, [CRM_MANAGER_ROLE])
  const entities = createCRMEntities(application)
  if (application.commands) appendAll(application.commands.commands, crmCommands(entities))
  return finishBusinessApplication(application)
}
