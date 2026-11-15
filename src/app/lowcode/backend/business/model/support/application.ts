import type { BackendHttpAPIOIDCAuthenticationIRV1 } from '@open-pencil/lowcode/backend'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { createBusinessBase, finishBusinessApplication } from '../base'
import { supportCommands } from './commands'
import { createSupportEntities, SUPPORT_ROLES } from './schema'

export function createSupportApplication(
  applicationId: string,
  authentication: BackendHttpAPIOIDCAuthenticationIRV1
) {
  const application = createBusinessBase(applicationId, authentication, SUPPORT_ROLES)
  const entities = createSupportEntities(application)
  if (application.commands) appendAll(application.commands.commands, supportCommands(entities))
  return finishBusinessApplication(application)
}
