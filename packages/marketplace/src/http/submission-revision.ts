import { parseMarketplaceSubmissionRevisionDiff } from '#marketplace/revision-diff'
import type { Context } from 'hono'

import type { CreateMarketplaceHttpAppOptions } from './contracts'
import { positivePathSequence } from './parameters'
import { HttpError, privateJSON } from './responses'

export async function submissionRevisionResponse(
  context: Context,
  service: CreateMarketplaceHttpAppOptions['service'],
  submissionId: string,
  publisherId: string
): Promise<Response> {
  const diff = await service.submissionRevisionDiff(
    submissionId,
    publisherId,
    positivePathSequence(context.req.param('fromRevision') ?? '', 'from submission revision'),
    positivePathSequence(context.req.param('toRevision') ?? '', 'to submission revision')
  )
  if (!diff) throw new HttpError(404, 'Marketplace submission was not found')
  return privateJSON(parseMarketplaceSubmissionRevisionDiff(diff))
}
