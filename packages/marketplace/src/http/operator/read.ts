import {
  MARKETPLACE_CONTROL_SCHEMA_VERSION,
  parseMarketplaceControlListQuery,
  parseMarketplaceOperatorOverview,
  parseMarketplaceOperatorPublications
} from '#marketplace/control-contract'
import { authenticateOperator } from '#marketplace/http/auth'
import type { CreateMarketplaceHttpAppOptions } from '#marketplace/http/contracts'
import type { HttpPagination } from '#marketplace/http/pagination'
import { rejectQuery, positivePathSequence } from '#marketplace/http/parameters'
import { privateJSON, HttpError } from '#marketplace/http/responses'
import { parseMarketplaceSubmissionPresentation } from '#marketplace/presentation'
import { parseMarketplaceSubmissionRevisionDiff } from '#marketplace/revision-diff'
import {
  parseMarketplaceSubmissionCurrentCheckReport,
  parseMarketplaceSubmissionReviewerHistory,
  parseMarketplaceSubmissionReviewerHistoryQuery
} from '#marketplace/submission-assurance'
import { parseMarketplacePublication } from '#marketplace/types'
import type { Hono } from 'hono'

export function registerOperatorRoutes(
  app: Hono,
  options: CreateMarketplaceHttpAppOptions,
  now: () => number,
  paginatedValue: HttpPagination['paginatedValue']
): void {
  app.get('/admin/operator/overview', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'operator.overview.read')
    rejectQuery(context, 'Operator overview')
    const auditAccess =
      principal.authorization.role === 'security_admin' ||
      principal.authorization.role === 'super_admin'
        ? 'available'
        : 'restricted'
    return privateJSON(
      parseMarketplaceOperatorOverview(await options.service.control.overview(auditAccess))
    )
  })

  app.get('/admin/operator/submissions/:submissionId/presentation', async (context) => {
    await authenticateOperator(context, options, now, 'operator.submission.presentation.read')
    rejectQuery(context, 'Operator submission presentation')
    const submissionId = context.req.param('submissionId')
    const submission = await options.service.control.submission(submissionId)
    if (!submission) throw new HttpError(404, 'Marketplace submission was not found')
    const presentation = await options.service.submissionPresentation(
      submissionId,
      submission.publisherId
    )
    if (!presentation) throw new HttpError(404, 'Marketplace submission was not found')
    return privateJSON(parseMarketplaceSubmissionPresentation(presentation))
  })

  app.get(
    '/admin/operator/submissions/:submissionId/revision-diff/:fromRevision/:toRevision',
    async (context) => {
      await authenticateOperator(context, options, now, 'operator.submission.revision-diff.read')
      rejectQuery(context, 'Operator submission revision diff')
      const submissionId = context.req.param('submissionId')
      const submission = await options.service.control.submission(submissionId)
      if (!submission) throw new HttpError(404, 'Marketplace submission was not found')
      const diff = await options.service.submissionRevisionDiff(
        submissionId,
        submission.publisherId,
        positivePathSequence(context.req.param('fromRevision'), 'from submission revision'),
        positivePathSequence(context.req.param('toRevision'), 'to submission revision')
      )
      if (!diff) throw new HttpError(404, 'Marketplace submission was not found')
      return privateJSON(parseMarketplaceSubmissionRevisionDiff(diff))
    }
  )

  app.get('/admin/operator/submissions/:submissionId/current-check-report', async (context) => {
    await authenticateOperator(
      context,
      options,
      now,
      'operator.submission.current-check-report.read'
    )
    rejectQuery(context, 'Operator submission current check report')
    const report = await options.service.submissionCurrentCheckReport(
      context.req.param('submissionId')
    )
    if (!report) throw new HttpError(404, 'Marketplace submission was not found')
    return privateJSON(parseMarketplaceSubmissionCurrentCheckReport(report))
  })

  app.get('/admin/operator/submissions/:submissionId/reviewer-history', async (context) => {
    await authenticateOperator(context, options, now, 'operator.submission.reviewer-history.read')
    const history = await options.service.submissionReviewerHistory(
      context.req.param('submissionId'),
      parseMarketplaceSubmissionReviewerHistoryQuery(new URL(context.req.url).search)
    )
    if (!history) throw new HttpError(404, 'Marketplace submission was not found')
    return privateJSON(parseMarketplaceSubmissionReviewerHistory(history))
  })

  app.get('/admin/operator/publications', async (context) => {
    const principal = await authenticateOperator(
      context,
      options,
      now,
      'operator.publications.read'
    )
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['sequence'],
      defaultSort: 'sequence'
    })
    const publications = await paginatedValue(
      context,
      'publications',
      `operator:${principal.actor}`,
      query,
      parseMarketplacePublication,
      (page) => options.service.control.publications(page)
    )
    return privateJSON(
      parseMarketplaceOperatorPublications({
        schemaVersion: MARKETPLACE_CONTROL_SCHEMA_VERSION,
        onlineSigning: {
          enabled: false,
          reason: 'Online root signing is disabled; use the offline publication workflow'
        },
        publications
      })
    )
  })
}
