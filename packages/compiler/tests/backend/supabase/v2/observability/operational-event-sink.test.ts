import { describe, expect, test } from 'bun:test'

import { SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2 } from '@open-pencil/compiler'

import { supabaseObservabilityApplicationV2 } from '#tests/helpers/compiler/backend/supabase/v2/helpers'
import { emittedArtifacts } from './fixture'

describe('Supabase observability operational-event sink', () => {
  test('emits a collision-safe one-shot private operational-event sink CAS schema only', () => {
    const result = emittedArtifacts()
    const review = JSON.parse(
      result.artifact(SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.reviewManifest)
    )
    const sink = review.expectedPostApplyState.operationalEventSink as {
      applicationScopeDigest: string
      schemaName: string
    }
    const sql = result.artifact(SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.operationalEventSinkSchema)
    const schema = `"${sink.schemaName}"`
    const revisions = `${schema}."operational_event_sink_revisions"`
    const heads = `${schema}."operational_event_sink_heads"`
    const refusal = sql.indexOf(
      'refuses to adopt or replace a pre-existing operational event sink schema'
    )
    const createSchema = sql.indexOf(`CREATE SCHEMA ${schema} AUTHORIZATION CURRENT_USER;`)

    expect(sink.applicationScopeDigest).toMatch(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u)
    expect(sink.schemaName).toMatch(/^op_observability_[a-z0-9_-]{20}$/u)
    expect(refusal).toBeGreaterThan(-1)
    expect(createSchema).toBeGreaterThan(refusal)
    expect(sql).toContain('including a truncated-name collision')
    expect(sql).toContain('FROM "pg_catalog"."pg_description" AS "prior_sink_marker"')
    expect(sql).toContain('LEFT("prior_sink_marker"."description"')
    expect(sql).not.toContain('"prior_sink_marker"."description" LIKE')
    expect(sql).toContain(`CREATE TABLE ${revisions} (`)
    expect(sql).toContain(`CREATE TABLE ${heads} (`)
    expect(sql).toContain(
      `'${sink.applicationScopeDigest.slice(0, 21)}' || '${sink.applicationScopeDigest.slice(21)}'`
    )
    expect(sql).toContain(
      `${sink.applicationScopeDigest.slice(0, 21)}.${sink.applicationScopeDigest.slice(21)}`
    )
    expect(sql).not.toContain(sink.applicationScopeDigest)
    expect(sql).toContain('PRIMARY KEY ("application_scope_digest", "revision")')
    expect(sql).toContain('PRIMARY KEY ("application_scope_digest")')
    expect(sql).toContain(
      `FOREIGN KEY (
      "application_scope_digest", "expected_revision", "expected_head_digest",
      "provider_id", "environment", "authority_digest",
      "anchor_prior_segment_last_occurred_at"
    ) REFERENCES ${revisions} (
      "application_scope_digest", "revision", "next_head_digest",
      "provider_id", "environment", "authority_digest", "segment_last_occurred_at"
    )`
    )
    expect(sql).toContain(
      `FOREIGN KEY (
      "application_scope_digest", "current_revision", "current_head_digest",
      "current_batch_digest", "provider_id", "environment", "authority_digest",
      "current_segment_last_occurred_at", "observed_at"
    ) REFERENCES ${revisions} (
      "application_scope_digest", "revision", "next_head_digest",
      "batch_digest", "provider_id", "environment", "authority_digest",
      "segment_last_occurred_at", "observed_at"
    )`
    )
    expect(sql).toContain('MATCH SIMPLE DEFERRABLE INITIALLY DEFERRED')
    expect(sql).toContain('MATCH FULL DEFERRABLE INITIALLY DEFERRED')
    expect(sql).toContain('"expected_revision" = "revision" - 1')
    expect(sql).toContain('"expected_head_digest" IS NOT DISTINCT FROM "segment_prior_head_digest"')
    expect(sql).toContain(
      '"expected_head_digest" IS NOT DISTINCT FROM "anchor_prior_segment_head_digest"'
    )
    expect(sql).toContain('"next_head_digest" = "segment_head_digest"')
    expect(sql).toContain('"anchor_trusted_head_digest" = "segment_head_digest"')
    expect(sql).toContain('"anchor_provider_id" = "provider_id"')
    expect(sql).toContain('"anchor_environment" = "environment"')
    expect(sql).toContain('"anchor_authority_digest" = "authority_digest"')
    expect(sql).toContain('"segment_last_occurred_at" text COLLATE "C" NOT NULL')
    expect(sql).toContain('"current_segment_last_occurred_at" text COLLATE "C" NOT NULL')
    expect(sql).toContain(
      'Release timestamps are Host-projected without rounding to fixed YYYY-MM-DDTHH:MM:SS.nnnnnnnnnZ text'
    )
    expect(sql).toContain(
      "'^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9][.][0-9]{9}Z$'"
    )
    expect(sql).toContain(
      '"isfinite"(CAST("segment_last_occurred_at" AS timestamp with time zone))'
    )
    expect(sql).toContain(
      'OR "anchor_prior_segment_last_occurred_at" <= "segment_last_occurred_at")'
    )
    expect(sql).toContain('"segment_last_occurred_at" <= "host_evaluated_at"')
    expect(sql).toContain('"current_segment_last_occurred_at" <= "observed_at"')
    expect(sql).toContain(
      '"chain_constraint"."conkey" = ARRAY[1, 3, 4, 11, 12, 13, 20]::smallint[]'
    )
    expect(sql).toContain(
      '"chain_constraint"."confkey" = ARRAY[1, 2, 5, 11, 12, 13, 26]::smallint[]'
    )
    expect(sql).toContain(
      '"head_constraint"."confkey" = ARRAY[1, 2, 5, 6, 11, 12, 13, 26, 30]::smallint[]'
    )
    expect(sql).toContain(
      '"anchor_prior_segment_open_attempt_ids"\n      IS NOT DISTINCT FROM ARRAY[]::text[]'
    )
    expect(sql).toContain('"cardinality"("anchor_prior_segment_open_attempt_ids") = 0')
    expect(sql).toContain('"cardinality"("ordered_event_digests") = "event_count"')
    expect(sql).toContain(
      `"array_to_string"("ordered_event_digests", ':') ~ '^(?:[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048])(?::[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]){0,255}$'`
    )
    expect(sql).toContain('"ordered_event_digests"["event_count"] = "segment_head_digest"')
    expect(sql).toContain('"host_evaluated_at" = "anchor_evaluated_at"')
    expect(sql).toContain('"observed_at" = "anchor_evaluated_at"')
    expect(sql.split('^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$').length - 1).toBe(14)
    expect(sql).not.toContain('^[A-Za-z0-9_-]{43}$')
    expect(sql).toContain('"proposal_host_anchor_authenticated" IS FALSE')
    expect(sql).toContain('"proposal_persistence_authority_granted" IS FALSE')
    expect(sql).toContain('"proposal_export_authority_granted" IS FALSE')
    expect(sql).toContain('"proposal_alert_authority_granted" IS FALSE')
    expect(sql).toContain('"proposal_release_authority_granted" IS FALSE')
    expect(sql).toContain('"batch_host_anchor_authenticated" IS FALSE')
    expect(sql).toContain('"batch_persistence_authority_granted" IS FALSE')
    expect(sql).toContain('"batch_export_authority_granted" IS FALSE')
    expect(sql).toContain('"batch_alert_authority_granted" IS FALSE')
    expect(sql).toContain('"batch_release_authority_granted" IS FALSE')
    expect(sql).toContain('operational event sink revisions are append-only')
    expect(sql).toContain('BEFORE UPDATE OR DELETE OR TRUNCATE ON')
    expect(sql).toContain('FROM "pg_catalog"."pg_attribute" AS "table_column"')
    const revisionColumnOrdinals = [
      ...sql.matchAll(
        /^\s+\('operational_event_sink_revisions', (\d+), '[^']+', "pg_catalog"\."to_regtype"/gmu
      )
    ].map((entry) => Number(entry[1]))
    const headColumnOrdinals = [
      ...sql.matchAll(
        /^\s+\('operational_event_sink_heads', (\d+), '[^']+', "pg_catalog"\."to_regtype"/gmu
      )
    ].map((entry) => Number(entry[1]))
    expect(revisionColumnOrdinals).toEqual(Array.from({ length: 40 }, (_, index) => index + 1))
    expect(headColumnOrdinals).toEqual(Array.from({ length: 9 }, (_, index) => index + 1))
    expect(
      sql.split(
        `('operational_event_sink_revisions', 3, 'expected_revision', "pg_catalog"."to_regtype"('pg_catalog.int8'), FALSE)`
      ).length - 1
    ).toBe(1)
    expect(sql).toContain(
      `('operational_event_sink_revisions', 35, 'proposal_release_authority_granted', "pg_catalog"."to_regtype"('pg_catalog.bool'), TRUE)`
    )
    expect(sql).toContain(
      `('operational_event_sink_revisions', 40, 'batch_release_authority_granted', "pg_catalog"."to_regtype"('pg_catalog.bool'), TRUE)`
    )
    expect(sql).toContain(
      `('operational_event_sink_heads', 9, 'observed_at', "pg_catalog"."to_regtype"('pg_catalog.text'), TRUE)`
    )
    expect(sql).toContain('canonical timestamp collation postcondition failed')
    expect(sql).toContain('FROM "pg_catalog"."pg_constraint" AS "table_constraint"')
    expect(sql).toContain('FROM "pg_catalog"."pg_index" AS "table_index"')
    expect(sql).toContain('"sink_schema"."nspowner" = expected_owner')
    expect(sql).toContain('"sink_relation"."relowner" <> expected_owner')
    expect(sql).toContain('"guard_proc"."proowner" = expected_owner')
    expect(sql).toContain('CROSS JOIN LATERAL "pg_catalog"."aclexplode"(')
    expect(sql).toContain('A non-owner retains a direct privilege')
    expect(sql).toContain('A known Supabase API role retains effective access')
    expect(sql).toContain('FROM PUBLIC, "anon", "authenticated", "authenticator";')
    expect(sql).toContain("CURRENT_USER IN ('anon', 'authenticated', 'authenticator', 'postgres')")
    expect(sql.match(/authenticator/gu)).toHaveLength(7)
    expect(sql).not.toContain('service_role')
    expect(sql).not.toContain(`INSERT INTO ${revisions}`)
    expect(sql).not.toContain(`UPDATE ${heads}`)
    expect(sql).not.toContain(`DELETE FROM ${revisions}`)
    expect(sql).not.toMatch(/\bINSERT\s+INTO\b/u)
    expect(sql).not.toMatch(/\bUPDATE\s+\S+\s+SET\b/u)
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/u)
    expect(sql).not.toMatch(/\bTRUNCATE\s+TABLE\b/u)
    expect(sql).not.toMatch(/\bMERGE\s+INTO\b/u)
    expect(sql).not.toContain('CREATE EXTENSION')
    expect(sql).not.toContain('CREATE POLICY')
    expect(sql).not.toContain('GRANT ')
    expect(sql).not.toContain('DROP ')
    expect(sql).not.toContain('jsonb')
    expect(sql).not.toContain('event_payload')
    expect(sql).toEndWith('COMMIT;\n')

    const distinctApplication = structuredClone(supabaseObservabilityApplicationV2())
    distinctApplication.applicationId = 'test.supabase-observability-collision-boundary'
    const distinctReview = JSON.parse(
      emittedArtifacts(distinctApplication).artifact(
        SUPABASE_OBSERVABILITY_ARTIFACT_PATHS_V2.reviewManifest
      )
    )
    expect(distinctReview.expectedPostApplyState.operationalEventSink).not.toMatchObject({
      applicationScopeDigest: sink.applicationScopeDigest,
      schemaName: sink.schemaName
    })
  })
})
