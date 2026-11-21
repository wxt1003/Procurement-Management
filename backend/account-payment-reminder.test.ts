import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { linkExistingDebtReceipt, recordAccountForDebtReceipt } from './db/money/debt'
import { migrateDebtReceipts, previewDebtReceiptMigration } from './db/money/debtReceiptMigration'
import {
  archiveDebtLedger,
  createDepositRecord,
  createDebtTransaction,
  deleteDebtTransaction,
  getAccountPaymentReminders,
  getAccountEntriesSnapshot,
  getDatabaseGeneration,
  getDebtLedgers,
  getDebtLedgerTransactions,
  patchAccountEntry,
  deleteAccountEntry,
  getDepositRecord,
  ignoreAccountPaymentReminder,
  openAppDatabase,
  restoreAccountPaymentReminder,
  saveAccountEntriesForDate,
  updateDebtTransaction,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-payment-reminder-'))
const dbPath = path.join(tempDir, 'reminder.db')
const db: AppDatabase = openAppDatabase(dbPath)

try {
  db.prepare(`
    INSERT INTO debt_customers(type, name, phone, remark, status, created_at)
    VALUES ('INDIVIDUAL', '待办测试客户', '', '', 'ACTIVE', '2026-08-05 09:00:00')
  `).run()
  const ledgerId = Number(db.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '待办测试地址', '', '', 'ACTIVE', '2026-08-05 09:00:00', '')
  `).run().lastInsertRowid)

  const date = '2026-08-05'
  const syncKey = 'payment-reminder-test-1'
  createDebtTransaction(db, { ledgerId, type: 'DEBT', date, amount: 30 })
  // Legacy daily entry imported before the two write paths shared a transaction.
  db.prepare(`
    INSERT INTO account_entries (sync_key, date, direction, entry_type, subject, payment_method,
      debt_ledger_id, amount_cents, remark, created_at, updated_at)
    VALUES (?, ?, 'INCOME', '欠款入账', '待办测试地址', '现金', ?, 3000, '流水备注', ?, ?)
  `).run(syncKey, date, ledgerId, date, date)

  assert.equal(getAccountPaymentReminders(db).length, 1)
  assert.deepEqual(getAccountPaymentReminders(db)[0], {
    action: 'CREATE_PAYMENT',
    accountEntryId: getAccountPaymentReminders(db)[0].accountEntryId,
    version: 1,
    syncKey,
    date,
    ledgerId,
    ledgerAddress: '待办测试地址',
    customer: '待办测试客户',
    amount: 30,
    paymentMethod: '现金',
    remark: '流水备注',
    ledgerStatus: 'ACTIVE',
    ledgerMatches: [],
  })

  const paymentInput = {
    ledgerId,
    type: 'PAYMENT',
    amount: 30,
    date,
    method: '现金',
    sourceType: 'ACCOUNT_PAYMENT_REMINDER',
    sourceKey: syncKey,
  }
  const deposit = createDepositRecord(db, {
    date, orderNo: 'REMINDER-DEPOSIT', depositAmount: 30, paymentMethod: '现金', status: 'PENDING_DEDUCTION',
  })
  const depositInput = { depositId: deposit.id, expectedDepositVersion: deposit.version }
  assert.throws(() => createDebtTransaction(db, { ...paymentInput, ...depositInput }), /补录收款不能同时抵扣定金/)
  assert.equal(getAccountPaymentReminders(db).length, 1)
  assert.deepEqual(getDepositRecord(db, deposit.id), deposit)

  const payment = createDebtTransaction(db, paymentInput)
  assert.equal(getAccountPaymentReminders(db).length, 0)
  assert.throws(() => updateDebtTransaction(db, payment.id, {
    ledgerId, date, type: 'PAYMENT', amount: 30, method: '现金', ...depositInput,
  }), /不能改为定金抵扣/)
  assert.deepEqual(getDepositRecord(db, deposit.id), deposit)
  assert.equal(payment.sourceKey, syncKey)
  assert.equal(payment.remark, '流水备注')
  assert.throws(() => createDebtTransaction(db, paymentInput),
    (error: { code?: string }) => error.code === 'ACCOUNT_PAYMENT_REMINDER_ALREADY_HANDLED')

  assert.equal(archiveDebtLedger(db, ledgerId).status, 'ARCHIVED')
  const orphanedOptions = { orphanedAccountSource: true }
  assert.throws(() => deleteDebtTransaction(db, ledgerId, payment.id, undefined, orphanedOptions),
    (error: { code?: string }) => error.code === 'PAYMENT_SOURCE_CHANGED')

  // A legacy ledger-only payment remains accessible for an explicit reversal after archive.
  db.prepare("UPDATE debt_transactions SET source_type = '', source_key = '', receipt_review_key = ? WHERE id = ?").run(syncKey, payment.id)
  db.prepare('DELETE FROM account_entries WHERE sync_key = ?').run(syncKey)
  assert.equal(getAccountPaymentReminders(db)[0]?.transactionId, payment.id)
  assert.equal(getAccountPaymentReminders(db)[0]?.ledgerStatus, 'ARCHIVED')
  assert.equal(deleteDebtTransaction(db, ledgerId, payment.id, undefined, orphanedOptions).ledgerReopened, true)
  const ledger = getDebtLedgers(db).find(item => item.id === ledgerId)
  assert.equal(ledger?.status, 'ACTIVE')
  assert.equal(ledger?.total, 30)
  assert.equal(getAccountPaymentReminders(db).length, 0)

  console.log('欠款付款待办生命周期测试通过')
} finally {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}

const migrationTempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-payment-reminder-migration-'))
const migrationPath = path.join(migrationTempDir, 'migration.db')
const migrationSource = openAppDatabase(migrationPath)
try {
  migrationSource.prepare(`
    INSERT INTO debt_customers(type, name, phone, remark, status, created_at)
    VALUES ('INDIVIDUAL', '迁移客户', '', '', 'ACTIVE', '2026-08-05 09:00:00')
  `).run()
  const ledgerId = Number(migrationSource.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '迁移地址', '', '', 'ACTIVE', '2026-08-05 09:00:00', '')
  `).run().lastInsertRowid)
  const depositId = Number(migrationSource.prepare(`
    INSERT INTO deposit_records(
      date, order_no, deposit_amount_cents, payment_method, status, origin, version, created_at, updated_at, deleted_at
    ) VALUES ('2026-08-05', 'MIGRATION-DEPOSIT', 5000, '现金', 'DEDUCTED', 'MANUAL', 1, '2026-08-05 09:00:00', '2026-08-05 09:00:00', '')
  `).run().lastInsertRowid)
  migrationSource.prepare(`
    INSERT INTO account_entries(
      sync_key, date, direction, entry_type, subject, payment_method, debt_ledger_id,
      order_amount_cents, settlement_deposit_id, deposit_deduction_cents, write_off_amount_cents,
      amount_cents, version, sort_order, created_at, updated_at
    ) VALUES ('migration-reminder', '2026-08-05', 'INCOME', '欠款入账', '迁移地址', '现金', ?, 10000, ?, 5000, 700, 5000, 1, 0, '2026-08-05 09:00:00', '2026-08-05 09:00:00')
  `).run(ledgerId, depositId)
  migrationSource.prepare(`
    INSERT INTO debt_transactions(
      ledger_id, type, amount_cents, date, method, source_type, source_key, balance_cents, created_at, deleted_at
    ) VALUES (?, 'PAYMENT', 3000, '2026-08-05', '现金', 'ACCOUNT_ENTRY', 'migration-reminder', -3000, '2026-08-05 09:00:00', '')
  `).run(ledgerId)
  migrationSource.prepare(`
    INSERT INTO debt_transactions(
      ledger_id, type, amount_cents, date, method, source_type, source_key, balance_cents, created_at, deleted_at
    ) VALUES (?, 'PAYMENT', 700, '2026-08-05', '抹零', 'ACCOUNT_ENTRY', 'migration-reminder:writeoff', -8700, '2026-08-05 09:00:00', '')
  `).run(ledgerId)
  migrationSource.prepare(`
    INSERT INTO debt_transactions(
      ledger_id, type, amount_cents, date, method, deposit_id, balance_cents, remark, created_at, deleted_at
    ) VALUES (?, 'PAYMENT', 5000, '2026-08-05', '定金抵扣', ?, -5000, '历史已绑定', '2026-08-05 09:00:00', '')
  `).run(ledgerId, depositId)
  migrationSource.prepare(`
    INSERT INTO debt_transactions(
      ledger_id, type, amount_cents, date, method, balance_cents, remark, created_at, deleted_at
    ) VALUES (?, 'PAYMENT', 5000, '2026-08-05', '定金抵扣', -5000, '定金ID：1\\n定金抵扣：MIGRATION-DEPOSIT', '2026-08-05 09:00:00', '')
  `).run(ledgerId)
  migrationSource.prepare(`
    INSERT INTO debt_transactions(
      ledger_id, type, amount_cents, date, method, source_type, source_key, balance_cents, created_at, deleted_at
    ) VALUES (?, 'PAYMENT', 5000, '2026-08-05', '定金抵扣', 'ACCOUNT_ENTRY', 'migration-reminder:deposit', -8000, '2026-08-05 09:00:00', '')
  `).run(ledgerId)
  // 2026-08 旧版留下的半截抵扣：流水按备注挂上了定金，定金却还是待抵扣
  const halfClaimedDepositId = Number(migrationSource.prepare(`
    INSERT INTO deposit_records(
      date, order_no, deposit_amount_cents, payment_method, status, origin, version, created_at, updated_at, deleted_at
    ) VALUES ('2026-08-05', 'MIGRATION-HALF-CLAIMED', 6000, '现金', 'PENDING_DEDUCTION', 'MANUAL', 1, '2026-08-05 09:00:00', '2026-08-05 09:00:00', '')
  `).run().lastInsertRowid)
  migrationSource.prepare(`
    INSERT INTO debt_transactions(
      ledger_id, type, amount_cents, date, method, balance_cents, remark, created_at, deleted_at
    ) VALUES (?, 'PAYMENT', 6000, '2026-08-05', '定金抵扣', -6000, ?, '2026-08-05 09:00:00', '')
  `).run(ledgerId, `定金ID：${halfClaimedDepositId}
定金抵扣：MIGRATION-HALF-CLAIMED`)
  migrationSource.prepare("UPDATE app_settings SET value = '20260724' WHERE key = 'schema_version'").run()
} finally {
  migrationSource.close()
}

const migrated = openAppDatabase(migrationPath)
try {
  const accountRow = migrated.prepare(`
    SELECT order_amount_cents, settlement_deposit_id, deposit_deduction_cents, write_off_amount_cents
    FROM account_entries WHERE sync_key = 'migration-reminder'
  `).get() as Record<string, unknown>
  assert.equal(accountRow.order_amount_cents, 10000)
  assert.equal(accountRow.settlement_deposit_id, 1)
  assert.equal(accountRow.deposit_deduction_cents, 5000)
  assert.equal(accountRow.write_off_amount_cents, 700)
  const sourcePayment = migrated.prepare(`
    SELECT source_type, deleted_at FROM debt_transactions WHERE receipt_review_key = 'migration-reminder'
  `).get() as { source_type: string, deleted_at: string }
  assert.equal(sourcePayment.source_type, '')
  assert.equal(sourcePayment.deleted_at, '')
  const derivedPayment = migrated.prepare(`
    SELECT deleted_at FROM debt_transactions WHERE source_key = 'migration-reminder:deposit'
  `).get() as { deleted_at: string }
  assert.equal(derivedPayment.deleted_at, '')
  const writeOffPayment = migrated.prepare(`
    SELECT deleted_at FROM debt_transactions WHERE source_key = 'migration-reminder:writeoff'
  `).get() as { deleted_at: string }
  assert.equal(writeOffPayment.deleted_at, '')
  const conflictingBackfill = migrated.prepare(`
    SELECT deposit_id FROM debt_transactions WHERE remark LIKE '定金ID：1%'
  `).get() as { deposit_id: number | null }
  assert.equal(conflictingBackfill.deposit_id, null)
  const migratedDeposit = migrated.prepare("SELECT status FROM deposit_records WHERE order_no = 'MIGRATION-DEPOSIT'").get() as { status: string }
  assert.equal(migratedDeposit.status, 'DEDUCTED')
  const halfClaimed = migrated.prepare(`
    SELECT d.status, d.version, t.deposit_id
    FROM deposit_records d JOIN debt_transactions t ON t.deposit_id = d.id
    WHERE d.order_no = 'MIGRATION-HALF-CLAIMED'
  `).get() as { status: string, version: number, deposit_id: number }
  assert.equal(halfClaimed.status, 'DEDUCTED', '欠款流水挂着的待抵扣定金应在升级时补成已抵扣')
  assert.equal(halfClaimed.version, 2)
  assert.ok(getAccountPaymentReminders(migrated)[0].ledgerMatches?.some(match => match.previousLink))

  const snapshot = getAccountEntriesSnapshot(migrated, '2026-08-05')
  const historical = snapshot.rows[0] as Record<string, unknown>
  saveAccountEntriesForDate(migrated, '2026-08-05', [{
    ...historical,
    subject: '迁移地址（修改备注）',
    remark: historical.remark,
    orderAmount: null,
    settlementDepositId: null,
    depositDeduction: 0,
    writeOffAmount: 0,
  }], snapshot.revision, 'migration-preserve-settlement-edit', snapshot.databaseGeneration)
  const preservedAfterEdit = migrated.prepare(`
    SELECT order_amount_cents, settlement_deposit_id, deposit_deduction_cents, write_off_amount_cents
    FROM account_entries WHERE sync_key = 'migration-reminder'
  `).get() as Record<string, unknown>
  assert.equal(preservedAfterEdit.order_amount_cents, 10000)
  assert.equal(preservedAfterEdit.settlement_deposit_id, 1)
  assert.equal(preservedAfterEdit.deposit_deduction_cents, 5000)
  assert.equal(preservedAfterEdit.write_off_amount_cents, 700)
  const depositAfterEdit = migrated.prepare("SELECT status FROM deposit_records WHERE order_no = 'MIGRATION-DEPOSIT'").get() as { status: string }
  assert.equal(depositAfterEdit.status, 'DEDUCTED')
} finally {
  migrated.close()
  fs.rmSync(migrationTempDir, { recursive: true, force: true })
}

console.log('资金流水与欠款账本解耦迁移测试通过')

const receiptTempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-linked-receipts-'))
const receiptDb: AppDatabase = openAppDatabase(path.join(receiptTempDir, 'receipts.db'))
try {
  const customerId = Number(receiptDb.prepare("INSERT INTO debt_customers(name, created_at) VALUES ('测试客户', '')").run().lastInsertRowid)
  const ledgerId = Number(receiptDb.prepare("INSERT INTO debt_ledgers(customer_id, address, created_at) VALUES (?, '测试地址', '')")
    .run(customerId).lastInsertRowid)
  const historicDate = '2026-06-06'
  const date = '2026-08-05'
  const nextDate = '2026-08-06'
  const generation = getDatabaseGeneration(receiptDb)
  const ledgerTxs = () => getDebtLedgerTransactions(receiptDb, ledgerId)
  const historicalEntry = (key: string, entryDate: string, cents: number) => receiptDb.prepare(`
    INSERT INTO account_entries (sync_key, date, entry_type, direction, debt_ledger_id, amount_cents,
      payment_method, created_at, updated_at)
    VALUES (?, ?, '欠款入账', 'INCOME', ?, ?, '现金', ?, ?)
  `).run(key, entryDate, ledgerId, cents, entryDate, entryDate)
  const historicalPayment = (txDate: string, cents: number) => Number(receiptDb.prepare(`
    INSERT INTO debt_transactions (ledger_id, type, amount_cents, date, method, created_at)
    VALUES (?, 'PAYMENT', ?, ?, '现金', ?)
  `).run(ledgerId, cents, txDate, txDate).lastInsertRowid)

  createDebtTransaction(receiptDb, { ledgerId, type: 'DEBT', amount: 500, date })
  historicalEntry('historic-60-days', historicDate, 3000)
  const historicTx = historicalPayment(historicDate, 3000)
  const otherHistoricTx = historicalPayment(nextDate, 3000)
  const cash = { ledgerId, type: 'PAYMENT', amount: 30, date, method: '现金' }
  const first = createDebtTransaction(receiptDb, cash)
  const second = createDebtTransaction(receiptDb, cash)
  assert.ok(first.sourceKey && second.sourceKey)
  assert.notEqual(first.sourceKey, second.sourceKey)
  assert.equal(getAccountPaymentReminders(receiptDb)[0]?.syncKey, 'historic-60-days')
  assert.deepEqual(getAccountEntriesSnapshot(receiptDb, date).rows.map(r => r.linkedDebtTransactionId), [first.id, second.id])

  const rowInput = {
    syncKey: 'daily-new', entryType: '欠款入账', subject: '测试地址', debtLedgerId: ledgerId,
    amount: 30, paymentMethod: '现金', remark: '每日流水备注',
  }
  const day = getAccountEntriesSnapshot(receiptDb, nextDate)
  const save = () => saveAccountEntriesForDate(receiptDb, nextDate, [rowInput], day.revision, 'daily-save', generation)
  const saved = save()
  assert.ok(saved.rows[0].linkedDebtTransactionId)
  assert.notEqual(saved.rows[0].linkedDebtTransactionId, otherHistoricTx)
  assert.equal(save().rows[0].linkedDebtTransactionId, saved.rows[0].linkedDebtTransactionId)
  assert.equal(ledgerTxs().filter(tx => tx.sourceKey === rowInput.syncKey).length, 1)

  const daily = saved.rows[0]
  const edited = updateDebtTransaction(receiptDb, first.id, { ...cash, date: nextDate, amount: 45, method: '转账', remark: '改期' })
  assert.equal(edited.sourceKey, first.sourceKey)
  const moved = getAccountEntriesSnapshot(receiptDb, nextDate)
  assert.equal(moved.revision, saved.revision + 1)
  assert.equal(getAccountEntriesSnapshot(receiptDb, date).revision, 3)
  assert.deepEqual(moved.rows.map(r => [r.linkedDebtTransactionId, r.amount, r.paymentMethod, r.remark]), [
    [daily.linkedDebtTransactionId, 30, '现金', '每日流水备注'], [first.id, 45, '转账', '改期'],
  ])
  deleteDebtTransaction(receiptDb, ledgerId, first.id)
  assert.deepEqual(getAccountEntriesSnapshot(receiptDb, nextDate).rows.map(r => r.linkedDebtTransactionId), [daily.linkedDebtTransactionId])

  const candidates = getAccountPaymentReminders(receiptDb)[0]?.ledgerMatches
  assert.deepEqual(candidates?.map(candidate => candidate.transactionId), [historicTx, otherHistoricTx])
  assert.throws(() => ignoreAccountPaymentReminder(receiptDb, 'historic-60-days', false),
    (error: { code?: string }) => error.code === 'ACCOUNT_PAYMENT_REMINDER_NO_MATCH')
  assert.equal(ignoreAccountPaymentReminder(receiptDb, 'historic-60-days', true).resolution, 'IGNORED')
  assert.equal(ledgerTxs().find(tx => tx.id === historicTx)?.sourceKey, '')
  restoreAccountPaymentReminder(receiptDb, 'historic-60-days')
  const linked = linkExistingDebtReceipt(receiptDb, 'historic-60-days', otherHistoricTx)
  assert.equal(linked.id, otherHistoricTx)
  assert.equal(linked.date, historicDate)
  assert.equal(linkExistingDebtReceipt(receiptDb, 'historic-60-days', otherHistoricTx).id, otherHistoricTx)
  assert.throws(() => linkExistingDebtReceipt(receiptDb, 'historic-60-days', historicTx),
    (error: { code?: string }) => error.code === 'ACCOUNT_PAYMENT_REMINDER_ALREADY_HANDLED')
  const supplemental = recordAccountForDebtReceipt(receiptDb, historicTx)
  assert.ok(supplemental.sourceKey)
  assert.equal(getAccountEntriesSnapshot(receiptDb, historicDate).rows.length, 2)

  const beforeFailure = getAccountEntriesSnapshot(receiptDb, nextDate)
  assert.throws(() => saveAccountEntriesForDate(receiptDb, nextDate, [{ ...rowInput, amount: 900 }, {
    ...rowInput, syncKey: 'rollback-test', amount: 1,
  }], beforeFailure.revision, 'daily-fail', generation, {
    afterReconcile: () => { throw new Error('模拟提交失败') },
  }), /模拟提交失败/)
  assert.equal(ledgerTxs().find(tx => tx.id === daily.linkedDebtTransactionId)?.amount, 30)
  assert.equal(ledgerTxs().some(tx => tx.sourceKey === 'rollback-test'), false)
  assert.deepEqual(getAccountEntriesSnapshot(receiptDb, nextDate), beforeFailure)

  patchAccountEntry(receiptDb, daily.syncKey, nextDate, { ...rowInput, amount: 31 }, daily.version, 'receipt-row-edit', generation)
  const patchedRow = getAccountEntriesSnapshot(receiptDb, nextDate).rows[0]
  assert.equal(patchedRow.linkedDebtTransactionId, daily.linkedDebtTransactionId)
  assert.equal(ledgerTxs().find(tx => tx.id === daily.linkedDebtTransactionId)?.amount, 31)
  assert.throws(() => updateDebtTransaction(receiptDb, daily.linkedDebtTransactionId!, {
    ledgerId, type: 'PAYMENT', date: nextDate, method: '现金', amount: daily.amount, expectedVersion: 1,
  }), (error: { code?: string }) => error.code === 'DEBT_TRANSACTION_CHANGED')
  deleteAccountEntry(receiptDb, daily.syncKey, patchedRow.version, 'receipt-row-delete', generation)
  assert.ok(!ledgerTxs().some(tx => tx.id === daily.linkedDebtTransactionId))

  historicalEntry('legacy-confirmed', nextDate, 3400)
  historicalEntry('legacy-suspect', nextDate, 3500)
  const known = historicalPayment(nextDate, 3400)
  const suspect = historicalPayment(historicDate, 3200)
  const annotateLegacy = receiptDb.prepare('UPDATE debt_transactions SET source_type = ?, source_key = ? WHERE id = ?')
  annotateLegacy.run('ACCOUNT_ENTRY', 'legacy-confirmed', known)
  annotateLegacy.run('ACCOUNT_PAYMENT_REMINDER', 'legacy-suspect', suspect)
  const preview = previewDebtReceiptMigration(receiptDb)
  assert.deepEqual(preview.linked, [{ transactionId: known, syncKey: 'legacy-confirmed' }])
  assert.equal(preview.pending[0].reason, 'FIELDS_DIFFER')
  migrateDebtReceipts(receiptDb, 20261115)
  const migratedSnapshot = getAccountEntriesSnapshot(receiptDb, nextDate)
  const migratedAccount = migratedSnapshot.rows.find(row => row.syncKey === 'legacy-confirmed')!
  assert.equal(migratedAccount.linkedDebtTransactionId, known)
  const pending = getAccountPaymentReminders(receiptDb).find(item => item.syncKey === 'legacy-suspect')!
  const candidate = pending.ledgerMatches?.find(item => item.transactionId === suspect)!
  assert.equal(candidate.amount, 32, '迁移不更改历史账本金额')
  assert.equal(pending.amount, 35, '迁移不更改每日流水金额')
  assert.throws(() => recordAccountForDebtReceipt(receiptDb, suspect, candidate.version),
    (error: { code?: string }) => error.code === 'DEBT_RECEIPT_RECONCILIATION_REQUIRED')
  const corrected = linkExistingDebtReceipt(receiptDb, pending.syncKey, suspect, candidate.version, pending.version)
  assert.equal(corrected.amount, 35)
  assert.equal(corrected.date, nextDate)
  const knownVersion = ledgerTxs().find(tx => tx.id === known)?.version
  migrateDebtReceipts(receiptDb, 20261115)
  assert.equal(ledgerTxs().find(tx => tx.id === known)?.version, knownVersion, '重复迁移不修改已归类的记录')
  deleteAccountEntry(receiptDb, migratedAccount.syncKey, migratedAccount.version, 'legacy-cash-revoke', generation)
  assert.ok(!ledgerTxs().some(tx => tx.id === known), '旧数据升级后通过相同路径撤销')

  const settledLedger = Number(receiptDb.prepare("INSERT INTO debt_ledgers(customer_id, address, created_at) VALUES (?, '待核对归档地址', '')")
    .run(customerId).lastInsertRowid)
  receiptDb.prepare(`
    INSERT INTO account_entries(sync_key, date, direction, entry_type, payment_method, debt_ledger_id, amount_cents, created_at, updated_at)
    VALUES ('pending-archive', ?, 'INCOME', '欠款入账', '现金', ?, 2500, ?, ?)
  `).run(date, settledLedger, date, date)
  assert.throws(() => archiveDebtLedger(receiptDb, settledLedger), /每日流水收款待关联/)
  receiptDb.prepare("UPDATE debt_ledgers SET status = 'ARCHIVED' WHERE id = ?").run(settledLedger)
  const archivePending = getAccountPaymentReminders(receiptDb).find(item => item.ledgerId === settledLedger)!
  assert.equal(archivePending.ledgerStatus, 'ARCHIVED')
  createDebtTransaction(receiptDb, {
    ledgerId: settledLedger, type: 'PAYMENT', date, amount: 25, method: '现金',
    sourceType: 'ACCOUNT_PAYMENT_REMINDER', sourceKey: archivePending.syncKey, expectedAccountVersion: archivePending.version,
  })
  assert.equal(getDebtLedgers(receiptDb).find(item => item.id === settledLedger)?.status, 'ACTIVE')

  console.log('实际收款双向同步、独立记录及历史补记测试通过')
} finally {
  receiptDb.close()
  fs.rmSync(receiptTempDir, { recursive: true, force: true })
}
