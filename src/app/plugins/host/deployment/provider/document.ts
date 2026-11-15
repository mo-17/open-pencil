import { compact } from 'es-toolkit/array'

import type { EditorStore } from '@/app/editor/active-store'
import { deployDocumentScope } from '@/app/lowcode/preview-pane/deploy/history'
import { deployScopeForStore } from '@/app/lowcode/preview-pane/deploy/scope'

import type { DeploymentPluginReview } from '../provider'
import { boundedDeploymentText } from '../text'
import { DeploymentPluginError } from './parameters'

const DOCUMENT_LABEL_MAX_LENGTH = 160

const DOCUMENT_IDENTITY_MAX_LENGTH = 192

export const DEPLOYMENT_PLUGIN_DOCUMENT_LIMITS = Object.freeze({
  maxLabelLength: DOCUMENT_LABEL_MAX_LENGTH,
  maxIdentityLength: DOCUMENT_IDENTITY_MAX_LENGTH
})

export function savedDocumentPath(editor: EditorStore): string {
  const path = editor.getDocumentPath()?.trim()
  if (!path) {
    throw new DeploymentPluginError(
      'saved-document-required',
      'Save the current document before deploying it.'
    )
  }
  return path
}

function boundedDocumentLabel(value: string, fallback: string): string {
  return boundedDeploymentText(value, fallback, DOCUMENT_LABEL_MAX_LENGTH, {
    collapseWhitespace: true
  })
}

function documentPathLabel(path: string): string {
  const segments = path.split(/[\\/]/u)
  return boundedDocumentLabel(segments.at(-1) ?? '', 'Saved OpenPencil document')
}

export function deploymentDocumentReview(
  editor: EditorStore,
  path: string
): Pick<DeploymentPluginReview, 'documentLabel' | 'documentIdentity'> {
  const binding = editor.getStorageBinding()
  const documentLabel = binding
    ? boundedDocumentLabel(binding.documentId, 'Remote OpenPencil document')
    : documentPathLabel(path)
  const documentScope = deployScopeForStore(editor)
  const pathScope = deployDocumentScope({ kind: 'path', path })
  const documentIdentity = compact([documentScope, pathScope]).join('\0')
  if (!documentScope || !pathScope || documentIdentity.length > DOCUMENT_IDENTITY_MAX_LENGTH) {
    throw new DeploymentPluginError(
      'review-required',
      'The current document identity is unavailable. Review the deployment again.'
    )
  }
  return Object.freeze({ documentLabel, documentIdentity })
}
