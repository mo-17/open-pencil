import type { BackendHttpAPIOIDCAuthenticationIRV1 } from '@open-pencil/lowcode/backend'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { createBusinessBase, finishBusinessApplication } from '../base'
import { inventoryCatalogCommands } from './catalog'
import { INVENTORY_ROLES } from './fields'
import { inventoryPurchaseCommands } from './purchases'
import { createInventoryEntities } from './schema'
import { inventoryStockCommands } from './stock'

export function createInventoryApplication(
  applicationId: string,
  authentication: BackendHttpAPIOIDCAuthenticationIRV1
) {
  const application = createBusinessBase(applicationId, authentication, INVENTORY_ROLES)
  const entities = createInventoryEntities(application)
  if (application.commands)
    appendAll(application.commands.commands, [
      ...inventoryCatalogCommands(entities),
      ...inventoryPurchaseCommands(entities),
      ...inventoryStockCommands(entities)
    ])
  return finishBusinessApplication(application)
}
