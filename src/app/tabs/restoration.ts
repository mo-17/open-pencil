import { getRecoveryStore, type RecoverySnapshotMeta } from '@/app/document/recovery'
import { recoverySessionId } from '@/app/document/recovery/session'

import { readFigForTab, showImportedGraph } from './fig-document'
import { failPreparation, reusableTabStore, releaseOpeningTab } from './preparation'
import { createTab, closeTab, tabsRef } from './state'

/** Checkpoints are copies: never retarget or replace the user's current source document. */
export async function openCheckpointInNewTab(
  bytes: Uint8Array,
  documentName: string
): Promise<void> {
  const { store, id } = createTab()
  store.state.documentName = `${documentName} (checkpoint)`
  const load = store.preparationController.begin({
    kind: 'recovery-restore',
    subject: store.state.documentName
  })
  let succeeded = false
  try {
    const ownedBytes = bytes.slice()
    const file = new File([ownedBytes.buffer], `${documentName}.fig`, {
      type: 'application/octet-stream'
    })
    const graph = await readFigForTab(file, store, load)
    await showImportedGraph(store, graph, undefined, load)
    await store.persistRecoveryNow()
    succeeded = true
  } catch (error) {
    failPreparation(load, 'decode-failed', error)
    await closeTab(id, 'discard')
    throw error
  } finally {
    if (succeeded) load.complete()
  }
}

export async function listRecoverySnapshots(): Promise<RecoverySnapshotMeta[]> {
  return getRecoveryStore().list()
}

/** The recovery copies of the documents open in tabs, which belong to those tabs while open. */
export function openRecoveryIds(): Set<string> {
  return new Set(
    tabsRef.value.filter((tab) => tab.kind === 'document').map((tab) => tab.store.getRecoveryId())
  )
}

export async function discardRecoverySnapshot(id: string): Promise<void> {
  await getRecoveryStore().remove(id)
}

export async function restoreRecoverySnapshot(id: string): Promise<void> {
  const snapshot = await getRecoveryStore().read(id)
  if (!snapshot) throw new Error('Recovery snapshot is no longer available')

  const opening = reusableTabStore()
  const { store } = opening
  const load = store.preparationController.begin({
    kind: 'recovery-restore',
    subject: snapshot.documentName
  })
  let succeeded = false
  try {
    load.update({ phase: 'reading', detail: snapshot.documentName })
    const fileBytes = new Uint8Array(snapshot.figBytes)
    const file = new File([fileBytes.buffer], `${snapshot.documentName}.fig`, {
      type: 'application/octet-stream'
    })
    load.update({ phase: 'decoding', detail: snapshot.documentName })
    const imported = await readFigForTab(file, store, load)

    await showImportedGraph(
      store,
      imported,
      async () => {
        store.state.documentName = snapshot.documentName
        await store.adoptRecoverySnapshot(id, undefined, snapshot.updatedAt)
        await getRecoveryStore().claim(id, recoverySessionId)
      },
      load
    )
    succeeded = true
  } catch (error) {
    failPreparation(load, 'decode-failed', error)
    await releaseOpeningTab(opening, { keepRecovery: true })
    throw error
  } finally {
    if (succeeded) load.complete()
  }
}
