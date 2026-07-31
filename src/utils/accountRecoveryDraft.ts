import type { AccountEntryDraft } from '../types'

export interface AccountRecoveryDraft {
  date: string
  entries: AccountEntryDraft[]
  savedAt: string
  reason: string
}

export type RecoveryDraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function accountRecoveryDraftKey(date: string) {
  return `account:recovery-draft:${date}`
}

export function readAccountRecoveryDraft(storage: RecoveryDraftStorage, date: string): AccountRecoveryDraft | null {
  try {
    const raw = storage.getItem(accountRecoveryDraftKey(date))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AccountRecoveryDraft>
    if (parsed.date !== date || !Array.isArray(parsed.entries) || typeof parsed.savedAt !== 'string') return null
    return {
      date,
      entries: parsed.entries,
      savedAt: parsed.savedAt,
      reason: typeof parsed.reason === 'string' ? parsed.reason : 'UNSAVED_CHANGES',
    }
  } catch {
    return null
  }
}

export function writeAccountRecoveryDraft(storage: RecoveryDraftStorage, draft: AccountRecoveryDraft) {
  storage.setItem(accountRecoveryDraftKey(draft.date), JSON.stringify(draft))
}

export function removeAccountRecoveryDraft(storage: RecoveryDraftStorage, date: string) {
  storage.removeItem(accountRecoveryDraftKey(date))
}
