import type { DeployEnvironment } from '@open-pencil/core/lowcode-deployment'

import type {
  DeployHistoryEntry,
  DeployHistoryProvider,
  DeployHistoryUIKit,
  DeployRuntimeConfig
} from '../history'
import { deployBuildOptionsSnapshot, deployRuntimeConfigSnapshot } from './build-config'
import { objectFields, type UnknownFields } from './fields'

export interface DeployRollbackDraft {
  provider: DeployHistoryProvider
  environment: DeployEnvironment
  site?: string
  uiKit: DeployHistoryUIKit
  i18nEnabled: boolean
  locales: string[]
  runtimeConfig?: DeployRuntimeConfig
}

export type DeployRollbackSupport = 'api-candidate' | 'dashboard-only' | 'unsupported'

export interface DeployRollbackContract {
  provider: string
  support: DeployRollbackSupport
  label: string
  requiredFields: string[]
  missingFields: string[]
  reason?: string
  dashboardUrl: string | null
}

export interface CloudflarePagesTargetMetadata {
  accountId?: string
  projectName?: string
  missingFields: string[]
  reason?: string
}

export interface VercelProjectTargetMetadata {
  projectName?: string
  missingFields: string[]
  reason?: string
}

export interface NetlifyRollbackTarget {
  token: string
  siteId: string
  deployId: string
}

export interface DeployRollbackResult {
  provider: DeployHistoryProvider
  deployId: string
  url?: string
}

const NETLIFY_API = 'https://api.netlify.com/api/v1'

export function deployRollbackDraft(entry: DeployHistoryEntry): DeployRollbackDraft | null {
  if (
    entry.provider !== 'netlify' &&
    entry.provider !== 'vercel' &&
    entry.provider !== 'cloudflare'
  ) {
    return null
  }
  const buildOptions = deployBuildOptionsSnapshot(entry)
  return {
    provider: entry.provider,
    environment: entry.environment,
    site: entry.site,
    uiKit: buildOptions.uiKit,
    i18nEnabled: buildOptions.i18nEnabled,
    locales: buildOptions.locales,
    runtimeConfig: deployRuntimeConfigSnapshot(entry.runtimeConfig)
  }
}

export function deployDashboardURL(
  entry: Pick<DeployHistoryEntry, 'provider' | 'deployId' | 'site'>
): string | null {
  if (entry.provider === 'netlify') {
    return `https://app.netlify.com/deploys/${encodeURIComponent(entry.deployId)}`
  }
  if (entry.provider === 'vercel') {
    return `https://vercel.com/deployments/${encodeURIComponent(entry.deployId)}`
  }
  if (entry.provider === 'cloudflare') {
    const target = parseCloudflarePagesTarget(entry.site)
    if (target.accountId && target.projectName) {
      return `https://dash.cloudflare.com/${encodeURIComponent(target.accountId)}/pages/view/${encodeURIComponent(target.projectName)}/${encodeURIComponent(entry.deployId)}`
    }
  }
  return null
}

export function parseCloudflarePagesTarget(site?: string): CloudflarePagesTargetMetadata {
  const raw = site?.trim()
  if (!raw) {
    return {
      missingFields: ['site'],
      reason: 'Cloudflare rollback needs a site target in account/project format.'
    }
  }
  const parts = raw.split('/')
  if (parts.length !== 2) {
    return {
      missingFields: ['accountId', 'projectName'],
      reason: 'Cloudflare rollback needs a site target in account/project format.'
    }
  }
  const [accountId, projectName] = parts.map((part) => part.trim())
  const missingFields = [
    ...(accountId ? [] : ['accountId']),
    ...(projectName ? [] : ['projectName'])
  ]
  if (missingFields.length > 0) {
    return {
      accountId: accountId || undefined,
      projectName: projectName || undefined,
      missingFields,
      reason: 'Cloudflare rollback needs both account id and project name.'
    }
  }
  return { accountId, projectName, missingFields: [] }
}

export function parseVercelProjectTarget(site?: string): VercelProjectTargetMetadata {
  const projectName = site?.trim()
  if (!projectName) {
    return {
      missingFields: ['projectName'],
      reason: 'Vercel rollback needs the project name used for the deployment.'
    }
  }
  return { projectName, missingFields: [] }
}

export function deployRollbackContract(
  entry: Pick<DeployHistoryEntry, 'provider' | 'deployId' | 'site'>
): DeployRollbackContract {
  const dashboardURL = deployDashboardURL(entry)
  if (entry.provider === 'netlify') {
    const hasTarget = typeof entry.site === 'string' && entry.site.trim() !== ''
    return {
      provider: 'netlify',
      support: hasTarget ? 'api-candidate' : 'dashboard-only',
      label: 'Restore deploy',
      requiredFields: ['token', 'site', 'deployId'],
      missingFields: hasTarget ? [] : ['site'],
      reason: hasTarget ? undefined : 'Netlify restore needs a site id or site slug.',
      dashboardUrl: dashboardURL
    }
  }
  if (entry.provider === 'cloudflare') {
    const target = parseCloudflarePagesTarget(entry.site)
    const hasTarget = target.missingFields.length === 0
    return {
      provider: 'cloudflare',
      support: hasTarget ? 'api-candidate' : 'dashboard-only',
      label: 'Rollback Pages deployment',
      requiredFields: ['token', 'accountId', 'projectName', 'deployId'],
      missingFields: target.missingFields,
      reason: hasTarget ? undefined : target.reason,
      dashboardUrl: dashboardURL
    }
  }
  if (entry.provider === 'vercel') {
    const target = parseVercelProjectTarget(entry.site)
    const missingFields = [...target.missingFields, 'productionAlias', 'projectOwner']
    return {
      provider: 'vercel',
      support: 'dashboard-only',
      label: 'Promote deployment',
      requiredFields: ['token', 'deployId', 'projectName', 'productionAlias', 'projectOwner'],
      missingFields,
      reason: `Vercel rollback needs ${missingFields.join(', ')} metadata not stored locally yet.`,
      dashboardUrl: dashboardURL
    }
  }
  return {
    provider: entry.provider,
    support: 'unsupported',
    label: 'Provider rollback',
    requiredFields: [],
    missingFields: [],
    reason: 'No rollback contract is defined for this provider.',
    dashboardUrl: dashboardURL
  }
}

export function deployRollbackContractLabel(contract: DeployRollbackContract): string {
  if (contract.support === 'api-candidate') return `${contract.label} API candidate`
  if (contract.support === 'dashboard-only') {
    const missing =
      contract.missingFields.length > 0 ? ` · missing ${contract.missingFields.join(', ')}` : ''
    return `${contract.label}: dashboard only${missing}`
  }
  return 'Rollback unsupported'
}

export function deployRollbackContractTitle(contract: DeployRollbackContract): string {
  const missing =
    contract.missingFields.length > 0 ? ` Missing: ${contract.missingFields.join(', ')}.` : ''
  return `${contract.reason ?? deployRollbackContractLabel(contract)}${missing}`
}

export async function restoreNetlifyDeploy(
  target: NetlifyRollbackTarget,
  fetcher: typeof fetch = fetch
): Promise<DeployRollbackResult> {
  const token = target.token.trim()
  const siteId = target.siteId.trim()
  const deployId = target.deployId.trim()
  if (!token) throw new Error('Netlify rollback requires a token.')
  if (!siteId) throw new Error('Netlify rollback requires a site id or site slug.')
  if (!deployId) throw new Error('Netlify rollback requires a deploy id.')

  const res = await fetcher(
    `${NETLIFY_API}/sites/${encodeURIComponent(siteId)}/deploys/${encodeURIComponent(deployId)}/restore`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
  )
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    const hint = res.status === 401 ? ' (check your token)' : ''
    throw new Error(`Netlify rollback failed: ${res.status}${hint}${detail ? ` — ${detail}` : ''}`)
  }
  const text = await res.text()
  const deploy = text ? objectFields(JSON.parse(text)) : null
  const restoredId = typeof deploy?.id === 'string' ? deploy.id : deployId
  const url = restoreDeployURL(deploy)
  return { provider: 'netlify', deployId: restoredId, url }
}

function restoreDeployURL(deploy: UnknownFields | null): string | undefined {
  if (typeof deploy?.ssl_url === 'string') return deploy.ssl_url
  if (typeof deploy?.url === 'string') return deploy.url
  return undefined
}
