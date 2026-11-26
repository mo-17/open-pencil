<script setup lang="ts">
const COPY_STATUS_DURATION_MS = 1_500

import { computed, ref, watch } from 'vue'

import {
  buildRlsPolicySql,
  detectSupabaseSecretKey,
  type RlsTableRequirement
} from '@open-pencil/lowcode'
import { auditApplicationRuntime } from '@open-pencil/lowcode/application-runtime'
import type { SupabaseConfig } from '@open-pencil/scene-graph'
import { errorMessage } from '@open-pencil/std/errors'
import { useSceneComputed } from '@open-pencil/vue'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { usePresenceConflictBanner } from '@/app/editor/presence/use-presence-conflict-banner'
import { usePresenceTarget } from '@/app/editor/presence/use-presence-target'
import { toast } from '@/app/shell/ui'
import SupabaseSchemaInspector from '@/components/properties/Lowcode/SupabaseSchemaInspector.vue'
import { useSectionUI } from '@/components/ui/section'

const editor = useEditorStore()
const sectionCls = useSectionUI()
const panels = useMessages('panels')
const presence = usePresenceTarget('supabaseConfig')
const conflictBanner = usePresenceConflictBanner('supabaseConfig')

// Phase 3 §2 #2 — connection config lives on the root node only, persisted
// via `lowcode/supabaseConfig` pluginData. This panel is shown in the
// no-selection branch (root-level properties), before DocumentStatePanel.
const config = useSceneComputed<SupabaseConfig | undefined>(() => {
  const root = editor.graph.getNode(editor.graph.rootId)
  return root?.lowcodeSupabaseConfig
})

const urlInput = computed(() => config.value?.url ?? '')
const anonKeyInput = computed(() => config.value?.anonKey ?? '')
const schemaInput = computed(() => config.value?.schema ?? '')

// Local mirror of the public-key DOM input. `anonKey` remains the serialized
// compatibility field while the UI prefers current publishable keys.
// `buildPatch` refuses to persist
// an elevated Supabase key, so deriving `secretKeyDetected` from the committed
// config (`anonKeyInput`) would mean the bad value never reaches reactivity
// — banner, red border, and disabled Test button would all stay silent
// even though §2.7 risk row 1 demands all four indicators. Tracking what
// the user has typed locally lets the banner fire live on @input while
// the committed config stays clean. The watch resyncs only when the
// committed public key actually changes (undo/redo, external load), so a
// rejected secret/service_role/management attempt stays visible until cleared.
const anonKeyTyped = ref<string>(config.value?.anonKey ?? '')
watch(
  () => config.value?.anonKey,
  (val) => {
    anonKeyTyped.value = val ?? ''
  }
)

const testStatus = ref<'idle' | 'pending' | 'ok' | 'error'>('idle')
const testError = ref<string>('')

// Phase 3 §3.v8 — RLS policy advisor. The silent-0-row footgun (§3.8
// surprise #5) cannot be probed through the anon REST API, so instead of a
// live check we derive the user-scoped policies this document *needs* from
// every client and server Supabase action, LIST query, and Storage upload.
// The shared application-runtime audit owns traversal and deduplication.
const rlsRequirements = useSceneComputed<RlsTableRequirement[]>(() => {
  return auditApplicationRuntime(editor.graph).rlsRequirements
})

function requirementKey(req: RlsTableRequirement): string {
  return `${req.schema ?? 'public'}.${req.table}:${req.storageBucket ?? ''}`
}

function requirementLabel(req: RlsTableRequirement): string {
  const table = `${req.schema ?? 'public'}.${req.table}`
  return req.storageBucket ? `${table} (${req.storageBucket})` : table
}

// Tracks which table's SQL was just copied so the button label can flip to
// "Copied" briefly. Keyed by table name (one button per requirement).
const copiedTable = ref<string>('')
async function copyRlsSql(req: RlsTableRequirement): Promise<void> {
  try {
    await navigator.clipboard.writeText(buildRlsPolicySql(req))
    copiedTable.value = requirementKey(req)
    setTimeout(() => {
      if (copiedTable.value === requirementKey(req)) copiedTable.value = ''
    }, COPY_STATUS_DURATION_MS)
  } catch (err) {
    // Clipboard unavailable (rare in WKWebView) — the SQL is still visible
    // in the <pre> for manual selection, so a copy failure is non-fatal.
    console.warn('RLS SQL copy failed', err)
  }
}

// Toast guard: §2.2 #j — the RLS reminder fires once per editor session the
// first time the user opens this panel with both URL + public key filled in.
// Module-scoped so navigating between root and other selections doesn't
// re-fire it; survives panel remounts within the same browser tab.
let rlsToastShown = false
function maybeFireRlsToast(): void {
  if (rlsToastShown) return
  if (!urlInput.value || !anonKeyInput.value) return
  rlsToastShown = true
  toast.info(panels.value.lowcodeSupabaseRlsToast)
}

// Phase 3 §2.7 risk row 1 — secret/service_role keys and Management PATs are
// elevated credentials and MUST never land in .fig / pluginData / git. The detector lives in
// `@open-pencil/lowcode` so the editor UI here and the
// lowcode AI tool (Phase 3 §3) share one source — a divergence between
// the two would be silent on this side (banner still shows) and dangerous
// on the tool side (key would persist).
const secretKeyDetected = computed(() => detectSupabaseSecretKey(anonKeyTyped.value))

function commit(next: SupabaseConfig | undefined): void {
  editor.updateNodeWithUndo(
    editor.graph.rootId,
    { lowcodeSupabaseConfig: next },
    'Update Supabase config'
  )
}

function buildPatch(url: string, anonKey: string, schema: string): SupabaseConfig | undefined {
  const u = url.trim()
  const k = anonKey.trim()
  const s = schema.trim()
  // §2.2 #j hard-reject: an elevated Supabase key NEVER persists. Mid-typing the
  // key is fine (banner shows), but the moment a commit would happen we
  // refuse to persist the bad value.
  if (k && detectSupabaseSecretKey(k)) return config.value
  if (!u && !k) return undefined
  return s ? { url: u, anonKey: k, schema: s } : { url: u, anonKey: k }
}

function updateURL(value: string): void {
  commit(buildPatch(value, anonKeyInput.value, schemaInput.value))
  testStatus.value = 'idle'
  testError.value = ''
}
function updateAnonKey(value: string): void {
  commit(buildPatch(urlInput.value, value, schemaInput.value))
  testStatus.value = 'idle'
  testError.value = ''
  maybeFireRlsToast()
}
function updateSchema(value: string): void {
  commit(buildPatch(urlInput.value, anonKeyInput.value, value))
  testStatus.value = 'idle'
  testError.value = ''
}

async function testConnection(): Promise<void> {
  if (!urlInput.value || !anonKeyInput.value) {
    testStatus.value = 'error'
    testError.value = panels.value.lowcodeSupabaseTestMissing
    return
  }
  if (secretKeyDetected.value) return
  testStatus.value = 'pending'
  testError.value = ''
  try {
    // Hit GoTrue's `/auth/v1/settings` rather than PostgREST root: on
    // current Supabase versions `/rest/v1/` requires the service_role key
    // (returns 401 with hint "Only the 'service_role' API key can be used
    // for this endpoint"). `/auth/v1/settings` is the only public endpoint
    // that takes a public `apikey` header AND returns 200, so it validates
    // URL + key in a single round-trip without ever asking for elevated
    // credentials. A successful settings fetch implies the project is
    // reachable and the publishable/legacy anon key is accepted by the gateway PostgREST
    // sits behind, so subsequent table queries will authenticate.
    const url = urlInput.value.replace(/\/$/, '') + '/auth/v1/settings'
    const res = await fetch(url, {
      headers: {
        apikey: anonKeyInput.value
      }
    })
    if (!res.ok) {
      // Surface Supabase's response body so the red banner shows the real
      // reason ("Invalid API key" / "JWT expired" / "TenantNotFound" / …)
      // instead of a bare HTTP code. Trim to 200 chars to keep the banner
      // readable; swallow body-read failures so we still report the status.
      const body = await res.text().catch(() => '')
      testStatus.value = 'error'
      testError.value = `HTTP ${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 200)}` : ''}`
      return
    }
    testStatus.value = 'ok'
  } catch (err) {
    testStatus.value = 'error'
    testError.value = errorMessage(err)
  }
}
</script>

<template>
  <div
    data-test-id="lowcode-supabase-config-section"
    :class="sectionCls.wrapper"
    @focusin="presence.onFocusIn"
    @focusout="presence.onFocusOut"
  >
    <p
      v-if="conflictBanner"
      data-test-id="lowcode-supabase-config-conflict"
      class="mb-1.5 text-[0.625rem] text-warning"
    >
      {{ conflictBanner }}
    </p>
    <div class="mb-1.5 flex items-center justify-between">
      <label class="text-[0.6875rem] text-muted">{{ panels.lowcodeSupabaseConfig }}</label>
      <span
        v-if="testStatus !== 'idle'"
        data-test-id="lowcode-supabase-status-dot"
        :class="[
          'size-2 rounded-full',
          testStatus === 'pending' && 'bg-muted',
          testStatus === 'ok' && 'bg-success-fill',
          testStatus === 'error' && 'bg-error-fill'
        ]"
      />
    </div>

    <div class="flex flex-col gap-1.5">
      <input
        :value="urlInput"
        :aria-label="panels.lowcodeSupabaseUrl"
        data-test-id="lowcode-supabase-url"
        spellcheck="false"
        :placeholder="panels.lowcodeSupabaseUrlPlaceholder"
        class="min-w-0 rounded border border-border bg-input px-2 py-1 font-mono text-xs text-surface outline-none focus:border-accent"
        @change="updateURL(($event.target as HTMLInputElement).value)"
      />
      <input
        :value="anonKeyTyped"
        :aria-label="panels.lowcodeSupabaseAnonKey"
        :aria-invalid="secretKeyDetected ? 'true' : undefined"
        data-test-id="lowcode-supabase-anon-key"
        spellcheck="false"
        :placeholder="panels.lowcodeSupabaseAnonKeyPlaceholder"
        :class="[
          'min-w-0 rounded border bg-input px-2 py-1 font-mono text-xs text-surface outline-none focus:border-accent',
          secretKeyDetected ? 'border-error' : 'border-border'
        ]"
        @input="anonKeyTyped = ($event.target as HTMLInputElement).value"
        @change="updateAnonKey(($event.target as HTMLInputElement).value)"
      />
      <input
        :value="schemaInput"
        :aria-label="panels.lowcodeSupabaseSchema"
        data-test-id="lowcode-supabase-schema"
        spellcheck="false"
        :placeholder="panels.lowcodeSupabaseSchemaPlaceholder"
        class="min-w-0 rounded border border-border bg-input px-2 py-1 font-mono text-xs text-surface outline-none focus:border-accent"
        @change="updateSchema(($event.target as HTMLInputElement).value)"
      />
      <button
        type="button"
        data-test-id="lowcode-supabase-test"
        :disabled="testStatus === 'pending' || secretKeyDetected"
        class="rounded border border-border px-2 py-1 text-[0.6875rem] text-muted hover:bg-hover hover:text-surface disabled:cursor-not-allowed disabled:opacity-50"
        @click="testConnection"
      >
        {{ testStatus === 'pending' ? panels.lowcodeSupabaseTesting : panels.lowcodeSupabaseTest }}
      </button>
    </div>

    <p
      v-if="secretKeyDetected"
      data-test-id="lowcode-supabase-service-role-error"
      class="mt-1 rounded border border-error/40 bg-error/10 px-2 py-1 text-[0.625rem] text-error"
    >
      {{ panels.lowcodeSupabaseServiceRoleReject }}
    </p>
    <p
      v-else-if="testStatus === 'error'"
      data-test-id="lowcode-supabase-test-error"
      class="mt-1 rounded border border-error/40 bg-error/10 px-2 py-1 text-[0.625rem] text-error"
    >
      {{ testError }}
    </p>
    <p
      v-else-if="testStatus === 'ok'"
      data-test-id="lowcode-supabase-test-ok"
      class="mt-1 text-[0.625rem] text-success"
    >
      {{ panels.lowcodeSupabaseTestOk }}
    </p>

    <p data-test-id="lowcode-supabase-rls-note" class="mt-1.5 text-[0.625rem] text-muted">
      {{ panels.lowcodeSupabaseRlsNote }}
    </p>
    <p data-test-id="lowcode-supabase-current-user-note" class="mt-1 text-[0.625rem] text-muted">
      {{ panels.lowcodeSupabaseCurrentUserNote }}
    </p>

    <SupabaseSchemaInspector :config="config" />

    <div
      v-if="config && rlsRequirements.length"
      data-test-id="lowcode-supabase-rls-advisor"
      class="mt-2 border-t border-border pt-2"
    >
      <label class="text-[0.6875rem] text-muted">{{ panels.lowcodeSupabaseRlsHeading }}</label>
      <div
        v-for="req in rlsRequirements"
        :key="requirementKey(req)"
        data-test-id="lowcode-supabase-rls-table"
        class="mt-1.5 flex flex-col gap-1"
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="font-mono text-xs text-surface">{{ requirementLabel(req) }}</span>
          <span
            v-for="cmd in req.commands"
            :key="cmd"
            class="rounded bg-hover px-1 text-[0.5625rem] uppercase text-muted"
            >{{ cmd }}</span
          >
        </div>
        <p
          v-if="req.needsWriteWarning"
          class="rounded border border-warning/40 bg-warning/10 px-2 py-1 text-[0.625rem] text-warning"
        >
          {{ panels.lowcodeSupabaseRlsWriteWarning }}
        </p>
        <pre
          data-test-id="lowcode-supabase-rls-sql"
          class="overflow-x-auto rounded border border-border bg-input px-2 py-1 font-mono text-[0.625rem] text-surface"
          >{{ buildRlsPolicySql(req) }}</pre>
        <button
          type="button"
          data-test-id="lowcode-supabase-rls-copy"
          class="self-start rounded border border-border px-2 py-0.5 text-[0.625rem] text-muted hover:bg-hover hover:text-surface"
          @click="copyRlsSql(req)"
        >
          {{
            copiedTable === requirementKey(req)
              ? panels.lowcodeSupabaseRlsCopied
              : panels.lowcodeSupabaseRlsCopy
          }}
        </button>
      </div>
    </div>
  </div>
</template>
