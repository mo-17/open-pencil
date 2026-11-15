import type { BackendHttpAPIOIDCAuthenticationIRV1 } from '@open-pencil/lowcode/backend'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { createBusinessBase, finishBusinessApplication } from '../base'
import { surveyDraftCommands } from './drafts'
import { SURVEY_ROLES } from './fields'
import { surveyResponseCommands } from './responses'
import { createSurveyEntities } from './schema'

export function createSurveysApplication(
  applicationId: string,
  authentication: BackendHttpAPIOIDCAuthenticationIRV1
) {
  const application = createBusinessBase(applicationId, authentication, SURVEY_ROLES)
  const entities = createSurveyEntities(application)
  if (application.commands)
    appendAll(application.commands.commands, [
      ...surveyDraftCommands(entities),
      ...surveyResponseCommands(entities)
    ])
  return finishBusinessApplication(application)
}
