export interface ReceiptChange {
  ledgerIds: number[]
  affectedDates: string[]
  accountSyncKeys: string[]
}

const listeners = new Set<(change: ReceiptChange) => void>()

export function subscribeLocalReceiptChanges(listener: (change: ReceiptChange) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function notifyLocalReceiptChange(data: unknown) {
  if (!data || typeof data !== 'object' || !('receiptChange' in data)) return
  const change = data.receiptChange as ReceiptChange | undefined
  if (!Array.isArray(change?.ledgerIds) || change.ledgerIds.length === 0
    || !Array.isArray(change.affectedDates) || !Array.isArray(change.accountSyncKeys)) return
  for (const listener of listeners) listener(change)
}
