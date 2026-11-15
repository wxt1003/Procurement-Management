import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { getAccountEntriesSnapshot, getDatabaseGeneration, openAppDatabase, saveAccountEntriesForDate } from './db'
import { mergeReconciliation, refreshReconciliationRows } from '../src/domain/accountReconciliation'
import type { AccountEntry } from '../src/types'
import { CREATE_ACCOUNT_ENTRIES_TABLE_SQL, CREATE_API_INDEXES_SQL } from './schema'
import { upgradeAccountEntryCostType } from './db/migrations'
import { migrateAccountExpenses } from './db/money/expenseSchema'

const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'reconciliation-db-'))
const db = openAppDatabase(path.join(dir, 'test.db'))
const date = '2026-11-13'
const generation = getDatabaseGeneration(db)
const ordinary = (syncKey: string, amount: number) => ({ syncKey, date, entryType: '费用', subject: syncKey, paymentMethod: '银行', amount, remark: '' })
try {
  // Emulate an existing database with the old CHECK, then preserve its data and indexes on upgrade.
  db.exec('DROP TABLE account_entries')
  db.exec(CREATE_ACCOUNT_ENTRIES_TABLE_SQL.replace("'费用', '成本'", "'费用'"))
  db.exec(CREATE_API_INDEXES_SQL)
  migrateAccountExpenses(db)
  const original = saveAccountEntriesForDate(db, date, [ordinary('edit', 500), ordinary('delete', -50)], 0, 'reconciliation-seed', generation)
  const indexesBefore = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'account_entries' ORDER BY name").all()
  db.prepare("UPDATE account_entries SET payment_reminder_ignored_at = 'kept' WHERE sync_key = 'edit'").run()
  upgradeAccountEntryCostType(db)
  upgradeAccountEntryCostType(db)
  assert.equal((db.prepare("SELECT payment_reminder_ignored_at AS value FROM account_entries WHERE sync_key = 'edit'").get() as { value: string }).value, 'kept')
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'account_entries' ORDER BY name").all(), indexesBefore)
  const baseline = original.rows as AccountEntry[]
  const rows = refreshReconciliationRows(baseline, [])
  rows[0].entry.amount = 450
  rows[1].deleted = true
  rows.push({ entry: { ...ordinary('new-cost', -30), id: 'new-cost', entryType: '成本', direction: 'EXPENSE' }, checked: true, deleted: false })
  const entries = mergeReconciliation(baseline, rows, baseline)
  // All three operations must roll back together when deposit validation fails.
  const invalid = [...entries, { ...ordinary('bad-deposit', 20), entryType: '定金', linkedDeposit: { orderNo: '', date, depositAmount: 20 } }]
  assert.throws(() => saveAccountEntriesForDate(db, date, invalid, original.revision, 'invalid-batch', generation))
  assert.deepEqual(getAccountEntriesSnapshot(db, date).rows, original.rows)
  const saved = saveAccountEntriesForDate(db, date, entries, original.revision, 'sync-batch', generation)
  assert.equal(saved.rows.length, 2)
  assert.equal(saved.rows.find((row: AccountEntry) => row.syncKey === 'edit')?.amount, 450)
  assert.equal(saved.rows.find((row: AccountEntry) => row.syncKey === 'new-cost')?.entryType, '费用')
  assert.equal(saved.rows.find((row: AccountEntry) => row.syncKey === 'new-cost')?.expenseSubtype, 'COST')
  const retry = saveAccountEntriesForDate(db, date, entries, original.revision, 'sync-batch', generation)
  assert.equal(retry.idempotentReplay, true, '响应丢失后用同一命令重试不重复写入')
  assert.equal(getAccountEntriesSnapshot(db, date).rows.length, 2)
  assert.throws(() => saveAccountEntriesForDate(db, date, entries, original.revision, 'stale-revision', generation))
  assert.equal(getAccountEntriesSnapshot(db, date).revision, saved.revision)
  console.log('对账助手批量增改删事务回滚、版本冲突与幂等重试测试通过')
} finally {
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
}
