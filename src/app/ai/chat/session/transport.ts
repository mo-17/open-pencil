import { type ChatTransport, type UIMessage } from 'ai'

import { acpAgentFor, providerKind } from '@open-pencil/core/constants'

import { resetACPDiagnostics } from '@/app/ai/agents/acp/diagnostics'
import { AgentSetupError, assertAgentReady } from '@/app/ai/agents/setup/readiness'
import { designSystemPromptFor } from '@/app/ai/chat/prompt-policy'
import { hasSteeringMessage } from '@/app/ai/chat/queue'
import { chatThinkingLevel } from '@/app/ai/chat/thinking'
import {
  createVisionRoleAnalyzer,
  VisualReferenceChatTransport
} from '@/app/ai/chat/visual-transport'
import { resolveModelConnectionAPIKey } from '@/app/ai/models'
import { resolveLanguageModelID } from '@/app/ai/models/language-model'
import { harnessSkills } from '@/app/ai/skills/harness'
import { createToolLoopTransport } from '@/app/ai/transports/tool-loop'
import { recordModelStepCompleted } from '@/app/diagnostics/events'
import type { AIDiagnosticContext } from '@/app/diagnostics/events/ai'

import type { AgentSessionLink } from '../history/types'
import { createACPTransport, errorMessage } from './connection'
import { resumeSessionId, emptyACPSessionCapabilities } from './history/state'
import type { createChatLifecycle } from './lifecycle'
import type { EditorStore } from './options'
import type { ChatSessionState, ActiveChatOptions, ACPTransport } from './state'

export function createChatTransportOperations(
  state: ChatSessionState,
  {
    providerID,
    getActiveEditorStore,
    createACPTransportFactory,
    isACPProvider,
    createModelRuntime,
    isHarnessProvider
  }: ActiveChatOptions,
  lifecycle: ReturnType<typeof createChatLifecycle>
) {
  async function createActiveACPTransport(
    store: EditorStore,
    diagnosticContext: AIDiagnosticContext = {},
    agentSession?: AgentSessionLink
  ) {
    const generation = ++state.acpTransportGeneration
    const expectedProviderID = providerID.value
    state.acpConfigOptions.value = []
    lifecycle.resetACPSessionHistory()
    await lifecycle.detachACPTransport()
    if (generation !== state.acpTransportGeneration) {
      throw new Error('ACP provider changed while the previous session was closing.')
    }

    const sessionBinding =
      (await state.acpSessionPersistence?.resolve(store, expectedProviderID)) ?? null
    if (generation !== state.acpTransportGeneration || store !== getActiveEditorStore()) {
      throw new Error('ACP provider changed while the session binding was loading.')
    }
    state.activeACPSessionBinding = sessionBinding

    const requestedSessionId = resumeSessionId(agentSession, sessionBinding?.sessionId)
    state.acpSessionStatus.value = {
      state: 'connecting',
      sessionId: null,
      requestedSessionId,
      source: 'automatic',
      error: null,
      persistenceError: null,
      capabilities: emptyACPSessionCapabilities()
    }

    let transport: ACPTransport | null = null
    try {
      if (createACPTransportFactory === createACPTransport) await assertAgentReady('acp')
      transport = await createACPTransportFactory(expectedProviderID, {
        store,
        onAgentError: lifecycle.captureAgentError,
        onUsage: ({ model, ...usage }) =>
          recordModelStepCompleted(
            { provider: expectedProviderID, model: model ?? expectedProviderID, ...usage },
            diagnosticContext
          ),
        initialSessionId: requestedSessionId ?? undefined,
        resumeFallback: agentSession?.resume ? 'error' : 'new',
        onSession:
          agentSession &&
          ((id) => {
            const agent = acpAgentFor(expectedProviderID)
            if (id === null) agentSession.record(null)
            else if (agent) agentSession.record({ agent: agent.id, id })
          }),
        onConfigOptionsChange: (options) => {
          if (generation === state.acpTransportGeneration)
            state.acpConfigOptions.value = [...options]
        },
        onSessionSetup: (event) => {
          if (
            generation === state.acpTransportGeneration &&
            store === getActiveEditorStore() &&
            expectedProviderID === providerID.value &&
            isACPProvider.value
          ) {
            state.acpSessionStatus.value = lifecycle.sessionStatusFromSetup(
              event,
              requestedSessionId,
              'automatic'
            )
          }
        },
        onSessionOpened: (event) => {
          if (
            generation !== state.acpTransportGeneration ||
            !state.acpSessionPersistence ||
            !sessionBinding ||
            state.activeACPSessionBinding !== sessionBinding ||
            store !== getActiveEditorStore() ||
            expectedProviderID !== providerID.value ||
            !isACPProvider.value
          ) {
            return
          }
          const remembered = state.acpSessionPersistence.remember(sessionBinding, event)
          lifecycle.observeACPSessionDurability(remembered.durability, event.sessionId, () =>
            Boolean(
              generation === state.acpTransportGeneration &&
              state.activeACPSessionBinding === sessionBinding &&
              store === getActiveEditorStore() &&
              expectedProviderID === providerID.value &&
              isACPProvider.value
            )
          )
          if (remembered.documentChanged) {
            lifecycle.invalidateTransport(store)
          } else if (remembered.restoreFailed) {
            state.acpSessionRestoreNotice.value = { id: ++state.acpSessionRestoreNoticeId }
          }
        }
      })
      if (generation !== state.acpTransportGeneration) {
        throw new Error('ACP provider changed while the session was starting.')
      }
      state.acpTransportInstance = transport
      await transport.connect()
      if (generation !== state.acpTransportGeneration) {
        throw new Error('ACP provider changed while the session was connecting.')
      }
      return transport as ChatTransport<UIMessage>
    } catch (error) {
      if (transport && state.acpTransportInstance === transport) state.acpTransportInstance = null
      if (generation === state.acpTransportGeneration) {
        state.acpConfigOptions.value = []
        state.acpSessionStatus.value = {
          state: 'failed',
          sessionId: null,
          requestedSessionId,
          source: 'automatic',
          error: errorMessage(error),
          persistenceError: null,
          capabilities: { ...state.acpSessionStatus.value.capabilities }
        }
      }
      await transport?.destroy().catch(() => undefined)
      throw error
    }
  }

  async function createHarnessTransport(
    runtime: Extract<
      NonNullable<Awaited<ReturnType<typeof createModelRuntime>>>,
      { kind: 'harness' }
    >,
    sessionId?: string
  ) {
    const [{ HarnessChatTransport }, { buildPiMCPServers }, { getActiveTabId }] = await Promise.all(
      [import('@/app/ai/transports/pi'), import('@/app/integrations/mcp'), import('@/app/tabs')]
    )
    const apiKey = await resolveModelConnectionAPIKey(runtime.role.connection.id)
    const { readPiAccount } = await import('@/app/ai/agents/pi/settings')
    const account = apiKey ? null : await readPiAccount()
    if (!apiKey && !account?.signedIn) throw new AgentSetupError('pi-sign-in')
    const model =
      runtime.role.profile.customModelID ||
      runtime.role.profile.modelID ||
      account?.defaultModel ||
      ''
    if (!model) throw new AgentSetupError('pi-model')
    const harnessTransport = new HarnessChatTransport(
      sessionId ?? `tab-${getActiveTabId()}-${runtime.role.profile.id}`,
      {
        adapter: 'pi',
        sandbox: 'just-bash',
        model,
        settings: {
          thinkingLevel:
            runtime.role.profile.thinkingLevel === 'default'
              ? 'medium'
              : runtime.role.profile.thinkingLevel,
          permissionMode: runtime.role.profile.harnessPermissionMode ?? 'allow-edits'
        },
        instructions: designSystemPromptFor('delegated'),
        mcpServers: await buildPiMCPServers(),
        skills: await harnessSkills()
      },
      apiKey
        ? { OPENPENCIL_HARNESS_API_KEY: apiKey }
        : { OPENPENCIL_HARNESS_AGENT_DIR: account?.agentDir ?? '' }
    )
    state.harnessTransportInstance = harnessTransport
    return {
      transport: new VisualReferenceChatTransport({
        transport: harnessTransport,
        // The Harness protocol currently forwards text only. Route images
        // through the configured direct Vision role instead of dropping them.
        designSupportsVision: false,
        analyze: createVisionRoleAnalyzer()
      }) as ChatTransport<UIMessage>,
      dispose: () => {
        if (state.harnessTransportInstance === harnessTransport)
          state.harnessTransportInstance = null
        return harnessTransport.stop()
      }
    }
  }

  async function createTransport(
    store: EditorStore,
    sessionId?: string,
    diagnosticContext: AIDiagnosticContext = {}
  ) {
    resetACPDiagnostics()
    state.acpConfigOptions.value = []
    if (state.overrideTransport) return { transport: state.overrideTransport(), dispose: undefined }

    const runtime = await createModelRuntime('design')
    const harnessProviderActive =
      isHarnessProvider?.value ?? providerKind(providerID.value) === 'harness'
    if (harnessProviderActive) {
      if (runtime?.kind !== 'harness') {
        throw new Error('The Design agent is not configured for Pi')
      }
      return createHarnessTransport(runtime, sessionId)
    }
    if (runtime?.kind !== 'direct') {
      throw new Error('The Design model is not configured for direct API access')
    }
    try {
      const transport = createToolLoopTransport({
        store,
        providerID: runtime.role.connection.providerID,
        model: runtime.model,
        effectiveModelID: resolveLanguageModelID({
          providerID: runtime.role.connection.providerID,
          modelID: runtime.role.profile.modelID,
          customModelID: runtime.role.profile.customModelID
        }),
        maxOutputTokens: runtime.role.profile.maxOutputTokens,
        minReasoningEffort: runtime.minReasoningEffort,
        providerTools: runtime.providerTools,
        providerOptions: runtime.providerOptions,
        diagnosticContext,
        recorder: state.runRecorder,
        yieldWhen: hasSteeringMessage,
        thinkingLevel: () =>
          chatThinkingLevel.value === 'default'
            ? runtime.role.profile.thinkingLevel
            : chatThinkingLevel.value,
        onError: (error) => {
          if (store === state.currentChatStore && !state.transportDirty)
            state.activeProviderError ??= error
        }
      })
      return {
        transport: new VisualReferenceChatTransport({
          transport,
          designSupportsVision: runtime.role.profile.capabilities.includes('vision'),
          analyze: createVisionRoleAnalyzer()
        }) as ChatTransport<UIMessage>,
        dispose: runtime.dispose
      }
    } catch (error) {
      await runtime.dispose?.().catch(() => undefined)
      throw error
    }
  }

  return { createTransport, createActiveACPTransport }
}
