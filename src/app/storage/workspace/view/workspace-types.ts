import { type StorageDocumentBinding } from '@/app/integrations/storage'

export type WorkspaceIdentity = Omit<StorageDocumentBinding, 'documentId'>
