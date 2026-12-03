import type { AccountEntryDraft } from '../types'

export type AccountRowPersistencePlan =
  | { kind: 'patch', syncKey: string, entry: AccountEntryDraft, expectedVersion: number, snapshot: string }
  | { kind: 'delete', syncKey: string, expectedVersion: number }
  | { kind: 'reorder', items: Array<{ syncKey: string, expectedVersion: number }> }

/** 该行正在被编辑，本轮跳过；调用方不能把它当作“已保存”。 */
export const ACCOUNT_ROW_PERSISTENCE_DEFERRED = 'deferred' as const
export type AccountRowPersistenceResult =
  | AccountRowPersistencePlan
  | typeof ACCOUNT_ROW_PERSISTENCE_DEFERRED
  | null

export function accountEntryBusinessSnapshot(entry: AccountEntryDraft) {
  const { id: _id, version: _version, sortOrder: _sortOrder, ...business } = entry
  return JSON.stringify(business)
}

function isDeferredSyncKey(syncKey: string, deferred?: string | ReadonlySet<string> | null) {
  if (!deferred || !syncKey) return false
  return typeof deferred === 'string' ? deferred === syncKey : deferred.has(syncKey)
}

export function planAccountRowPersistence(
  currentEntries: AccountEntryDraft[],
  savedEntries: AccountEntryDraft[],
  deferredSyncKey?: string | ReadonlySet<string> | null,
): AccountRowPersistenceResult {
  const currentByKey = new Map(currentEntries.map(entry => [String(entry.syncKey ?? ''), entry]))
  const savedByKey = new Map(savedEntries.map(entry => [String(entry.syncKey ?? ''), entry]))
  let deferred = false

  for (const baseline of savedEntries) {
    const syncKey = String(baseline.syncKey ?? '')
    if (currentByKey.has(syncKey)) continue
    if (isDeferredSyncKey(syncKey, deferredSyncKey)) {
      deferred = true
      continue
    }
    return { kind: 'delete', syncKey, expectedVersion: Number(baseline.version ?? 0) }
  }

  for (const entry of currentEntries) {
    const syncKey = String(entry.syncKey ?? '')
    const baseline = savedByKey.get(syncKey)
    const snapshot = accountEntryBusinessSnapshot(entry)
    if (baseline && snapshot === accountEntryBusinessSnapshot(baseline)) continue
    if (isDeferredSyncKey(syncKey, deferredSyncKey)) {
      deferred = true
      continue
    }
    return {
      kind: 'patch',
      syncKey,
      entry,
      snapshot,
      expectedVersion: Number(baseline?.version ?? 0),
    }
  }

  const currentKeys = currentEntries.map(entry => String(entry.syncKey ?? ''))
  const savedKeys = [...savedEntries]
    .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))
    .map(entry => String(entry.syncKey ?? ''))
  const needsReorder = currentKeys.some((key, index) => key !== savedKeys[index])
    || currentEntries.some((entry, index) => Number(entry.sortOrder ?? index)
      !== Number(savedByKey.get(String(entry.syncKey ?? ''))?.sortOrder ?? index))
  if (!deferred && currentKeys.length === savedKeys.length && needsReorder) {
    return {
      kind: 'reorder',
      items: currentKeys.map(syncKey => ({
        syncKey,
        expectedVersion: Number(savedByKey.get(syncKey)?.version ?? 0),
      })),
    }
  }
  return deferred ? ACCOUNT_ROW_PERSISTENCE_DEFERRED : null
}
