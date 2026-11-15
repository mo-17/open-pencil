import { describe, expect, test } from 'bun:test'

import {
  backendProviderPlanDigestV2,
  emitBackendProviderPlanV2,
  SUPABASE_AUTOMATION_ARTIFACT_PATHS_V2,
  SUPABASE_AUTOMATION_PROVIDER_BUNDLE_V2,
  SUPABASE_BACKEND_PROVIDER_BUNDLE_V2,
  SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2,
  SUPABASE_OBSERVABILITY_PROVIDER_ADAPTER_VERSION_V2,
  SUPABASE_OBSERVABILITY_PROVIDER_BUNDLE_V2,
  type BackendProviderPlanV2
} from '@open-pencil/compiler'

import { expectRecord } from '#tests/helpers/assert'

import { supabaseObservabilityApplicationV2 } from '#tests/helpers/compiler/backend/supabase/v2/helpers'
import { emittedArtifacts, createPlan } from './observability/fixture'

describe('Supabase Backend Provider V2 observability review artifacts', () => {
  test('uses an independent read-only trust domain without changing older candidate descriptors', () => {
    expect(SUPABASE_OBSERVABILITY_PROVIDER_ADAPTER_VERSION_V2).toBe('2.5.0')
    expect(SUPABASE_BACKEND_PROVIDER_BUNDLE_V2.descriptor.adapterVersion).toBe('2.3.0')
    expect(SUPABASE_AUTOMATION_PROVIDER_BUNDLE_V2.descriptor.adapterVersion).toBe('2.4.0')
    expect(SUPABASE_OBSERVABILITY_PROVIDER_BUNDLE_V2.descriptor.adapterId).not.toBe(
      SUPABASE_BACKEND_PROVIDER_BUNDLE_V2.descriptor.adapterId
    )
    expect(SUPABASE_OBSERVABILITY_PROVIDER_BUNDLE_V2.descriptor.adapterId).not.toBe(
      SUPABASE_AUTOMATION_PROVIDER_BUNDLE_V2.descriptor.adapterId
    )

    const first = emittedArtifacts()
    const second = emittedArtifacts()
    expect(first.plan.planDigest).toBe(second.plan.planDigest)
    expect(first.emission.manifestDigest).toBe(second.emission.manifestDigest)
    expect([...first.emission.files]).toEqual([...second.emission.files])
    expect(first.plan.actualCapabilities).toEqual([
      'audit.events',
      'drift.detect',
      'jobs.schedule',
      'migrations.schema',
      'observability.logs',
      'observability.metrics',
      'observability.traces',
      'queues.consume',
      'queues.publish',
      'server.functions',
      'webhooks.deliver',
      'webhooks.receive',
      'workflows.durable-execution',
      'workflows.idempotency',
      'workflows.retry'
    ])
    expect(Object.keys(first.plan.adapterPlans)).toEqual([
      'server',
      'migrations',
      'automations',
      'observability'
    ])
    expect(first.plan.capabilities.every((entry) => entry.included)).toBe(true)
  })

  test('emits bounded contracts for one Host-owned snapshot and append-only audit sink', () => {
    const result = emittedArtifacts()
    expect(
      Object.values(SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2).every((path) =>
        result.emission.files.has(path)
      )
    ).toBe(true)
    const review = JSON.parse(
      result.artifact(SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.reviewManifest)
    )
    const inspection = JSON.parse(
      result.artifact(SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.inspectionContract)
    )
    const audit = JSON.parse(
      result.artifact(SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.auditContract)
    )

    expect(review).toMatchObject({
      reviewOnly: true,
      readOnly: true,
      applyAllowed: false,
      deployAllowed: false,
      releaseReady: false,
      executableRuntimeEmitted: false
    })
    expect(review.blockers).toEqual(
      expect.arrayContaining([
        'trusted-host-observation-runner-not-implemented',
        'single-snapshot-inspection-receipt-required',
        'operational-event-sink-schema-not-applied',
        'operational-event-sink-postgrest-exposed-schema-inventory-required',
        'operational-event-sink-host-cas-writer-not-implemented',
        'operational-event-sink-post-apply-receipt-not-implemented',
        'live-drift-and-observability-tests-required'
      ])
    )
    expect(review.expectedPostApplyState.operationalEventSink).toMatchObject({
      exactHeadCasFields: [
        'current_revision',
        'current_head_digest',
        'current_batch_digest',
        'provider_id',
        'environment',
        'authority_digest',
        'current_segment_last_occurred_at',
        'observed_at'
      ],
      anchorBinding: 'exact-prior-head-prior-time-domain-authority-and-evaluated-at',
      segmentLastOccurredAtBinding: 'host-derived-final-event-and-exact-successor-anchor-bound',
      postgrestExposedSchemaInventory:
        'expected-not-exposed-unverified-until-trusted-post-apply-receipt',
      timestampProjection: 'trusted-host-zero-pad-to-nine-fractional-digits-without-rounding'
    })
    expect(review.requiredManualChecks).toContain(
      'verify-operational-event-sink-schema-absent-from-postgrest-exposed-schemas'
    )
    expect(inspection).toMatchObject({
      reviewOnly: true,
      inputAuthority: {
        transport: 'trusted-desktop-host-single-snapshot',
        compilerSuppliedSqlAccepted: false,
        callerSuppliedSqlAccepted: false,
        callerSuppliedUrlAccepted: false,
        callerSuppliedHeadersAccepted: false,
        callerSuppliedCredentialAccepted: false
      },
      observationBoundary: {
        applicationRows: 'forbidden',
        credentialMaterial: 'forbidden',
        rawErrors: 'forbidden'
      },
      outcome: {
        receiptFormat: 'openpencil.source-migration-drift-receipt',
        receiptVersion: 1,
        sourceLedgerMutationAuthority: false,
        releaseAuthority: false
      }
    })
    expect(inspection.declaredDataModelDigest).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    expect(inspection.declaredSubjectDigest).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    expect(inspection.expectedSourceLedgerSchemaDigest).toBeNull()
    expect(inspection.expectedSourceLedgerSchemaDigestAuthority).toBe(
      'trusted-host-current-environment-only'
    )
    expect(result.plan.adapterPlans.migrations).toMatchObject({
      targetModelDigest: inspection.declaredDataModelDigest
    })
    expect(expectRecord(result.plan.adapterPlans.observability).operationalEventSink).toMatchObject(
      {
        proposalAndBatchAuthorityClaims: 'fixed-false',
        timestampProjection: 'trusted-host-zero-pad-to-nine-fractional-digits-without-rounding',
        expectedPostgrestExposure: 'not-exposed',
        postgrestExposureVerified: false,
        hostCasWriterEmitted: false,
        databaseApplied: false,
        trustedReceiptAccepted: false
      }
    )
    expect(inspection.plan.driftDetection.schedule).toEqual({
      automationId: 'schema-drift-check',
      cron: '15 3 * * *',
      mode: 'read-only',
      scope: 'declared-schema',
      timezone: 'UTC'
    })
    expect(audit).toMatchObject({
      reviewOnly: true,
      appendOnlySinkProvisioned: false,
      telemetrySinkProvisioned: false,
      schemaCandidate: {
        emitted: true,
        reviewOnly: true,
        databaseApplied: false,
        eventPayloadStored: false,
        hostCasWriterEmitted: false,
        networkTransportEmitted: false,
        credentialAuthorityCreated: false,
        telemetryDrainEmitted: false,
        expectedPostgrestExposure: 'not-exposed',
        postgrestExposureVerified: false,
        applyAuthorityCreated: false,
        verifyAuthorityCreated: false,
        releaseAuthorityCreated: false
      },
      eventEnvelope: {
        format: 'openpencil.backend-operational-event',
        version: 1,
        maximumSegmentEvents: 256,
        trustedAnchorFormat: 'openpencil.backend-operational-anchor',
        appendAuthorityFormat: 'openpencil.backend-operational-append-authority',
        hostAuthenticatedAnchorRequired: true,
        atomicHeadCasRequired: true
      },
      retention: 'operator-policy-required',
      export: 'operator-controlled-required'
    })
    expect(audit.schemaCandidate.applicationScopeDigest).toMatch(
      /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u
    )
    expect(audit.schemaCandidate.schemaName).toMatch(/^op_observability_[a-z0-9_-]{20}$/u)
    expect(audit.sinkEnvelope).toEqual({
      batchFormat: 'openpencil.backend-operational-event-sink-batch',
      proposalFormat: 'openpencil.backend-operational-event-sink-cas-proposal',
      version: 1,
      maximumRevision: Number.MAX_SAFE_INTEGER,
      exactBindings: [
        'trusted-anchor',
        'expected-revision-and-head',
        'next-revision-and-head',
        'segment-prior-and-head',
        'segment-last-occurred-at-and-successor-prior-time',
        'ordered-event-digests-and-count',
        'batch-digest',
        'observed-at',
        'provider-environment-authority'
      ],
      canonicalDigestPattern: '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$',
      timestampPattern:
        '^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9][.][0-9]{9}Z$',
      timestampProjection: 'trusted-host-zero-pad-to-nine-fractional-digits-without-rounding',
      explicitNullSemantics: 'initial-null-successor-non-null',
      proposalAndBatchAuthorityClaims: 'fixed-false',
      eventPayloadStored: false
    })
    expect(audit.eventEnvelope.exactFields).toEqual(
      expect.arrayContaining([
        'eventId',
        'operationId',
        'attemptId',
        'authorityDigest',
        'phase',
        'outcome',
        'previousEventDigest'
      ])
    )
    expect(audit.integrity).toEqual({
      canonicalEncoding: 'openpencil.canonical-manifest-json-utf8.v1',
      clockRegression: 'reject',
      digest: 'sha256',
      duplicateEventId: 'reject',
      globalEventAndAttemptReservationRequired: true,
      previousEventDigestRequired: true
    })
    expect(audit.forbiddenEventFields).toEqual(
      expect.arrayContaining(['authorization', 'databasePassword', 'rawSql', 'rowData', 'secret'])
    )
    expect(result.emission.manifest.requiredSecrets).toHaveLength(3)
    const automationSql = result.artifact(SUPABASE_AUTOMATION_ARTIFACT_PATHS_V2.sql)
    expect(automationSql).toContain("'automationId', 'scheduled-publish'")
    expect(automationSql).not.toContain('schema-drift-check')
  })

  test('creates no scheduler, database, network, credential, telemetry-sink, or release authority', () => {
    const result = emittedArtifacts()
    expect(result.plan.adapterPlans.observability).toMatchObject({
      reviewOnly: true,
      inspectionTransport: 'trusted-desktop-host-single-snapshot',
      releaseReady: false,
      runtimeAuthorityCreated: false,
      credentialAuthorityCreated: false,
      databaseAuthorityCreated: false,
      networkAuthorityCreated: false,
      schedulerAuthorityCreated: false,
      telemetrySinkAuthorityCreated: false
    })
    const joined = [
      SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.reviewManifest,
      SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.inspectionContract,
      SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.auditContract
    ]
      .map((path) => result.artifact(path))
      .join('\n')
    expect(joined).not.toContain('service_role')
    expect(joined).not.toContain('Authorization:')
    expect(joined).not.toContain('CREATE ')
    expect(joined).not.toContain('SELECT ')
    expect(joined).not.toContain('fetch(')
    expect(joined).not.toContain('WEBHOOK_INGRESS_HMAC')
    expect(joined).not.toContain('WEBHOOK_EGRESS_ENDPOINT')
    expect(joined).not.toContain('WEBHOOK_EGRESS_HMAC')
    const schema = result.artifact(
      SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.operationalEventSinkSchema
    )
    expect(schema).not.toContain('Authorization:')
    expect(schema).not.toContain('fetch(')
    expect(schema).not.toContain('WEBHOOK_INGRESS_HMAC')
    expect(schema).not.toContain('WEBHOOK_EGRESS_ENDPOINT')
    expect(schema).not.toContain('WEBHOOK_EGRESS_HMAC')
  })

  test('keeps a pure drift and telemetry declaration free of unrelated pgmq artifacts', () => {
    const application = structuredClone(supabaseObservabilityApplicationV2())
    application.automations.queues = []
    application.automations.webhookDestinations = []
    application.automations.automations = application.automations.automations.filter(
      (entry) => entry.action.kind === 'drift.detect'
    )
    application.capabilities = application.capabilities.filter(
      (entry) =>
        !['queues.consume', 'queues.publish', 'webhooks.deliver', 'webhooks.receive'].includes(
          entry.capability
        )
    )
    application.secrets = []

    const result = emittedArtifacts(application)
    expect(result.plan.adapterPlans.automations).toMatchObject({
      automationPlan: null,
      ordinaryAutomationArtifactsEmitted: false,
      scheduleId: 'schema-drift-check',
      ordinaryAutomationReviewSqlEmitted: false,
      driftSchedulerSqlEmitted: false
    })
    for (const path of Object.values(SUPABASE_AUTOMATION_ARTIFACT_PATHS_V2)) {
      expect(result.emission.files.has(path)).toBe(false)
    }
    expect(result.emission.manifest.requiredSecrets).toEqual([])
  })

  test('fails closed for delivery authority and non-drift automations', () => {
    const application = structuredClone(supabaseObservabilityApplicationV2())
    const automation = application.automations.automations.at(0)
    if (!automation) throw new Error('Expected observability automation fixture')
    automation.action = {
      kind: 'webhook.deliver',
      destinationId: 'foreign',
      payloadExpression: 'input'
    }
    const result = createPlan(application).result
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'backend-webhook-destination-missing' })
      ])
    )
  })

  test('fails closed in preview, omits server authority in prototypes, and rejects plan tampering', () => {
    const preview = createPlan(supabaseObservabilityApplicationV2(), 'preview')
    expect(preview.result.ok).toBe(false)
    if (!preview.result.ok) {
      expect(preview.result.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'backend-v2-preview-server-capability-unavailable' })
      )
    }

    const prototype = createPlan(supabaseObservabilityApplicationV2(), 'source-only-prototype')
    expect(prototype.result.ok).toBe(true)
    if (prototype.result.ok) {
      expect(Object.keys(prototype.result.plan.adapterPlans)).toEqual(['migrations'])
      expect(
        prototype.result.plan.capabilities
          .filter((entry) => entry.capability !== 'migrations.schema')
          .every((entry) => !entry.included)
      ).toBe(true)
      expect(
        prototype.result.plan.capabilities.find((entry) => entry.capability === 'migrations.schema')
          ?.included
      ).toBe(true)
    }

    const planned = createPlan()
    expect(planned.result.ok).toBe(true)
    if (!planned.result.ok) return
    const plan = structuredClone(planned.result.plan) as BackendProviderPlanV2
    ;(plan.adapterPlans.observability as { releaseReady: boolean }).releaseReady = true
    ;(plan as { planDigest: string }).planDigest = backendProviderPlanDigestV2(plan)
    const emitted = emitBackendProviderPlanV2(planned.registry, {
      plan,
      selection: planned.selection
    })
    expect(emitted.ok).toBe(false)
    if (emitted.ok) return
    expect(emitted.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'backend-provider-v2-plan-stale' })
    )
  })
})
