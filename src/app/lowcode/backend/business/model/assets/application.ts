import type { BackendHttpAPIOIDCAuthenticationIRV1 } from '@open-pencil/lowcode/backend'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { createBusinessBase, finishBusinessApplication } from '../base'
import { assetCatalogCommands, assetLifecycleCommands } from './catalog'
import { ASSET_ROLES } from './fields'
import { assetIssueCommands, assetReturnCommand } from './fulfillment'
import { assetRequestCommands, assetWithdrawCommands } from './requests'
import { createAssetEntities } from './schema'

export function createAssetsApplication(
  applicationId: string,
  authentication: BackendHttpAPIOIDCAuthenticationIRV1
) {
  const application = createBusinessBase(applicationId, authentication, ASSET_ROLES)
  const entities = createAssetEntities(application)
  if (application.commands)
    appendAll(application.commands.commands, [
      ...assetCatalogCommands(entities),
      ...assetRequestCommands(entities),
      ...assetWithdrawCommands(entities),
      ...assetIssueCommands(entities),
      assetReturnCommand(entities),
      ...assetLifecycleCommands(entities)
    ])
  return finishBusinessApplication(application)
}
