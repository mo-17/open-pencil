import {
  type PluginContributionDataContractV2,
  type PluginManifestPayloadV2,
  type PluginObjectParameterSchemaV2
} from '@open-pencil/plugin-contracts'

import { APPLICATION_SECURITY_READINESS_HOST_CONTRACT } from '../host/application-security-readiness'
import {
  ACCESSIBILITY_AUDIT_COMMAND,
  ACCESSIBILITY_AUDIT_PLUGIN_ID,
  DESIGN_SYSTEM_AUDIT_COMMAND,
  DESIGN_SYSTEM_AUDIT_PLUGIN_ID
} from '../host/ids'
import { EMPTY_OBJECT_SCHEMA, bundledUtilityManifestV2 } from './manifest'

const NON_NEGATIVE_INTEGER_SCHEMA = Object.freeze({ type: 'integer' as const, minimum: 0 })

const BOOLEAN_SCHEMA = Object.freeze({ type: 'boolean' as const })

export const EMPTY_DATA_CONTRACT: PluginContributionDataContractV2 = Object.freeze({
  schema: EMPTY_OBJECT_SCHEMA,
  maxBytes: 2
})

const ACCESSIBILITY_ISSUE_SCHEMA: PluginObjectParameterSchemaV2 = Object.freeze({
  type: 'object',
  properties: Object.freeze({
    ruleId: Object.freeze({ type: 'string', minLength: 1, maxLength: 128 }),
    severity: Object.freeze({ type: 'string', enum: Object.freeze(['error', 'warning', 'info']) }),
    message: Object.freeze({ type: 'string', maxLength: 1_000 }),
    nodeId: Object.freeze({ type: 'string', maxLength: 256 }),
    nodeName: Object.freeze({ type: 'string', maxLength: 256 }),
    nodePath: Object.freeze({
      type: 'array',
      items: Object.freeze({ type: 'string', maxLength: 256 }),
      maxItems: 32
    }),
    suggestion: Object.freeze({ type: 'string', maxLength: 1_000 })
  }),
  required: Object.freeze(['ruleId', 'severity', 'message', 'nodeId', 'nodeName', 'nodePath']),
  additionalProperties: false,
  minProperties: 6,
  maxProperties: 7
})

const ACCESSIBILITY_RESULT_CONTRACT: PluginContributionDataContractV2 = Object.freeze({
  schema: Object.freeze({
    type: 'object',
    properties: Object.freeze({
      kind: Object.freeze({ type: 'string', enum: Object.freeze(['static-accessibility-audit']) }),
      scope: Object.freeze({ type: 'string', enum: Object.freeze(['document']) }),
      errorCount: NON_NEGATIVE_INTEGER_SCHEMA,
      warningCount: NON_NEGATIVE_INTEGER_SCHEMA,
      infoCount: NON_NEGATIVE_INTEGER_SCHEMA,
      issueCount: NON_NEGATIVE_INTEGER_SCHEMA,
      truncated: BOOLEAN_SCHEMA,
      issues: Object.freeze({
        type: 'array',
        items: ACCESSIBILITY_ISSUE_SCHEMA,
        maxItems: 2_000
      }),
      notEvaluated: Object.freeze({
        type: 'array',
        items: Object.freeze({ type: 'string', maxLength: 1_000 }),
        maxItems: 16
      })
    }),
    required: Object.freeze([
      'kind',
      'scope',
      'errorCount',
      'warningCount',
      'infoCount',
      'issueCount',
      'truncated',
      'issues',
      'notEvaluated'
    ]),
    additionalProperties: false,
    minProperties: 9,
    maxProperties: 9
  }),
  maxBytes: 512 * 1024
})

const DESIGN_SYSTEM_ISSUE_SCHEMA: PluginObjectParameterSchemaV2 = Object.freeze({
  type: 'object',
  properties: Object.freeze({
    category: Object.freeze({
      type: 'string',
      enum: Object.freeze(['tokens', 'components', 'spacing', 'typography'])
    }),
    code: Object.freeze({ type: 'string', minLength: 1, maxLength: 96 }),
    severity: Object.freeze({ type: 'string', enum: Object.freeze(['warning', 'info']) }),
    message: Object.freeze({ type: 'string', maxLength: 800 }),
    nodeId: Object.freeze({ type: 'string', maxLength: 256 }),
    nodeName: Object.freeze({ type: 'string', maxLength: 256 })
  }),
  required: Object.freeze(['category', 'code', 'severity', 'message']),
  additionalProperties: false,
  minProperties: 4,
  maxProperties: 6
})

const DESIGN_SYSTEM_SUMMARY_SCHEMA: PluginObjectParameterSchemaV2 = Object.freeze({
  type: 'object',
  properties: Object.freeze({
    visitedNodeCount: Object.freeze({ type: 'integer', minimum: 0 }),
    variableCount: Object.freeze({ type: 'integer', minimum: 0 }),
    collectionCount: Object.freeze({ type: 'integer', minimum: 0 }),
    componentSetCount: Object.freeze({ type: 'integer', minimum: 0 }),
    spacingValueCount: Object.freeze({ type: 'integer', minimum: 0 }),
    fontFamilyCount: Object.freeze({ type: 'integer', minimum: 0 }),
    fontSizeCount: Object.freeze({ type: 'integer', minimum: 0 }),
    textStyleCount: Object.freeze({ type: 'integer', minimum: 0 })
  }),
  required: Object.freeze([
    'visitedNodeCount',
    'variableCount',
    'collectionCount',
    'componentSetCount',
    'spacingValueCount',
    'fontFamilyCount',
    'fontSizeCount',
    'textStyleCount'
  ]),
  additionalProperties: false,
  minProperties: 8,
  maxProperties: 8
})

const DESIGN_SYSTEM_RESULT_CONTRACT: PluginContributionDataContractV2 = Object.freeze({
  schema: Object.freeze({
    type: 'object',
    properties: Object.freeze({
      kind: Object.freeze({ type: 'string', enum: Object.freeze(['static-design-system-audit']) }),
      scope: Object.freeze({ type: 'string', enum: Object.freeze(['document']) }),
      pluginId: Object.freeze({
        type: 'string',
        enum: Object.freeze([DESIGN_SYSTEM_AUDIT_PLUGIN_ID])
      }),
      commandId: Object.freeze({
        type: 'string',
        enum: Object.freeze([DESIGN_SYSTEM_AUDIT_COMMAND.commandId])
      }),
      warningCount: NON_NEGATIVE_INTEGER_SCHEMA,
      infoCount: NON_NEGATIVE_INTEGER_SCHEMA,
      issueCount: NON_NEGATIVE_INTEGER_SCHEMA,
      truncated: BOOLEAN_SCHEMA,
      summary: DESIGN_SYSTEM_SUMMARY_SCHEMA,
      issues: Object.freeze({
        type: 'array',
        items: DESIGN_SYSTEM_ISSUE_SCHEMA,
        maxItems: 1_000
      }),
      notEvaluated: Object.freeze({
        type: 'array',
        items: Object.freeze({ type: 'string', maxLength: 1_000 }),
        maxItems: 8
      })
    }),
    required: Object.freeze([
      'kind',
      'scope',
      'pluginId',
      'commandId',
      'warningCount',
      'infoCount',
      'issueCount',
      'truncated',
      'summary',
      'issues',
      'notEvaluated'
    ]),
    additionalProperties: false,
    minProperties: 11,
    maxProperties: 11
  }),
  maxBytes: 512 * 1024
})

export function accessibilityAuditManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: ACCESSIBILITY_AUDIT_PLUGIN_ID,
      name: 'Static Accessibility Audit',
      version: '1.0.0'
    },
    {
      commands: [
        {
          ...ACCESSIBILITY_AUDIT_COMMAND,
          name: 'Run static accessibility audit',
          description:
            'Inspect the current document with OpenPencil static accessibility rules and return a bounded report.',
          parameters: EMPTY_DATA_CONTRACT,
          result: ACCESSIBILITY_RESULT_CONTRACT
        }
      ]
    }
  )
}

export function designSystemAuditManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: DESIGN_SYSTEM_AUDIT_PLUGIN_ID,
      name: 'Static Design System Audit',
      version: '1.0.0'
    },
    {
      commands: [
        {
          ...DESIGN_SYSTEM_AUDIT_COMMAND,
          name: 'Run static design-system audit',
          description:
            'Inspect token, component-variant, spacing, and typography consistency with bounded static checks.',
          parameters: EMPTY_DATA_CONTRACT,
          result: DESIGN_SYSTEM_RESULT_CONTRACT
        }
      ]
    }
  )
}

export function applicationSecurityReadinessManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: APPLICATION_SECURITY_READINESS_HOST_CONTRACT.pluginId,
      name: 'Application Security Readiness',
      version: '1.0.0'
    },
    {
      commands: [
        {
          ...APPLICATION_SECURITY_READINESS_HOST_CONTRACT.command,
          name: 'Run application security readiness audit',
          description:
            'Run a bounded, local, static production-readiness review without returning document content or secrets.'
        }
      ]
    }
  )
}
