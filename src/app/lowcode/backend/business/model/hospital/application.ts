import type { BackendHttpAPIOIDCAuthenticationIRV1 } from '@open-pencil/lowcode/backend'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { createBusinessBase, finishBusinessApplication } from '../base'
import { hospitalAppointmentCommands } from './appointments'
import { hospitalCatalogCommands } from './catalog'
import { HOSPITAL_ROLES } from './fields'
import { hospitalPatientCommands } from './patients'
import { createHospitalEntities } from './schema'
import { hospitalSlotCommands } from './slots'

export function createHospitalApplication(
  applicationId: string,
  authentication: BackendHttpAPIOIDCAuthenticationIRV1
) {
  const application = createBusinessBase(applicationId, authentication, HOSPITAL_ROLES)
  const entities = createHospitalEntities(application)
  if (application.commands)
    appendAll(application.commands.commands, [
      ...hospitalCatalogCommands(entities),
      ...hospitalSlotCommands(entities),
      ...hospitalPatientCommands(entities),
      ...hospitalAppointmentCommands(entities)
    ])
  return finishBusinessApplication(application)
}
