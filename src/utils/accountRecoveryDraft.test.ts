import assert from 'node:assert/strict'
import {
  accountRecoveryDraftKey,
  readAccountRecoveryDraft,
  removeAccountRecoveryDraft,
  writeAccountRecoveryDraft,
  type RecoveryDraftStorage,
} from './accountRecoveryDraft'

class MemoryStorage implements RecoveryDraftStorage {
  private values = new Map<string, string>()

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.values.set(key, value)
  }

  removeItem(key: string) {
    this.values.delete(key)
  }
}

const storage = new MemoryStorage()
const date = '2026-07-21'
const draft = {
  date,
  savedAt: '2026-07-21T10:20:30.000Z',
  reason: 'ENTRY_EDIT_CONFLICT',
  entries: [{
    syncKey: 'entry-recovery-1',
    date,
    direction: 'INCOME' as const,
    entryType: '销售单' as const,
    subject: 'XSCKD-20260721-0001',
    paymentMethod: '微信',
    amount: 120,
    remark: '',
  }],
}

writeAccountRecoveryDraft(storage, draft)
assert.equal(accountRecoveryDraftKey(date), `account:recovery-draft:${date}`)
assert.deepEqual(readAccountRecoveryDraft(storage, date), draft)
assert.equal(readAccountRecoveryDraft(storage, '2026-07-22'), null)

storage.setItem(accountRecoveryDraftKey(date), '{invalid json')
assert.equal(readAccountRecoveryDraft(storage, date), null)

storage.setItem(accountRecoveryDraftKey(date), JSON.stringify({ date, entries: [], savedAt: draft.savedAt }))
assert.equal(readAccountRecoveryDraft(storage, date)?.reason, 'UNSAVED_CHANGES')

removeAccountRecoveryDraft(storage, date)
assert.equal(readAccountRecoveryDraft(storage, date), null)

console.log('账户本机恢复草稿读写与损坏数据降级测试通过')
