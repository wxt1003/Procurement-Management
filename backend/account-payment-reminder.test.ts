import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtTransaction,
  deleteDebtTransaction,
  getAccountPaymentReminders,
  getAccountEntriesSnapshot,
  getDatabaseGeneration,
  openAppDatabase,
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
  saveAccountEntriesForDate(db, date, [{
    syncKey,
    date,
    direction: 'INCOME',
    entryType: '欠款入账',
    subject: '待办测试地址',
    paymentMethod: '现金',
    debtLedgerId: ledgerId,
    amount: 30,
    remark: '流水备注',
  }], 0, 'payment-reminder-create', getDatabaseGeneration(db))

  assert.equal(getAccountPaymentReminders(db).length, 1)
  assert.deepEqual(getAccountPaymentReminders(db)[0], {
    action: 'CREATE_PAYMENT',
    accountEntryId: getAccountPaymentReminders(db)[0].accountEntryId,
    syncKey,
    date,
    ledgerId,
    ledgerAddress: '待办测试地址',
    customer: '待办测试客户',
    amount: 30,
    paymentMethod: '现金',
    remark: '流水备注',
    ledgerStatus: 'ACTIVE',
  })

  const payment = createDebtTransaction(db, {
    ledgerId,
    type: 'PAYMENT',
    amount: 30,
    date,
    method: '现金',
    sourceType: 'ACCOUNT_PAYMENT_REMINDER',
    sourceKey: syncKey,
  })
  assert.equal(getAccountPaymentReminders(db).length, 0)

  assert.throws(
    () => updateDebtTransaction(db, payment.id, {
      ledgerId,
      type: 'PAYMENT',
      amount: 29,
      date,
      method: '现金',
    }),
    error => (error as { statusCode?: number, code?: string }).code === 'VALIDATION_ERROR',
  )

  assert.throws(
    () => createDebtTransaction(db, {
      ledgerId,
      type: 'PAYMENT',
      amount: 30,
      date,
      method: '现金',
      sourceType: 'ACCOUNT_PAYMENT_REMINDER',
      sourceKey: syncKey,
    }),
    error => (error as { statusCode?: number, code?: string }).code === 'ACCOUNT_PAYMENT_REMINDER_ALREADY_HANDLED',
  )

  deleteDebtTransaction(db, ledgerId, payment.id)
  assert.equal(getAccountPaymentReminders(db).length, 1)

  assert.throws(
    () => createDebtTransaction(db, {
      ledgerId,
      type: 'PAYMENT',
      amount: 29,
      date,
      method: '现金',
      sourceType: 'ACCOUNT_PAYMENT_REMINDER',
      sourceKey: syncKey,
    }),
    error => (error as { statusCode?: number, code?: string }).code === 'VALIDATION_ERROR',
  )

  const restoredPayment = createDebtTransaction(db, {
    ledgerId,
    type: 'PAYMENT',
    amount: 30,
    date,
    method: '现金',
    sourceType: 'ACCOUNT_PAYMENT_REMINDER',
    sourceKey: syncKey,
  })
  assert.equal(getAccountPaymentReminders(db).length, 0)

  const sourceSnapshot = getAccountEntriesSnapshot(db, date)
  saveAccountEntriesForDate(
    db,
    date,
    [],
    sourceSnapshot.revision,
    'payment-reminder-delete-source',
    sourceSnapshot.databaseGeneration,
  )
  assert.deepEqual(getAccountPaymentReminders(db), [{
    action: 'DELETE_PAYMENT',
    transactionId: restoredPayment.id,
    syncKey,
    date,
    ledgerId,
    ledgerAddress: '待办测试地址',
    customer: '待办测试客户',
    amount: 30,
    paymentMethod: '现金',
    remark: '',
    ledgerStatus: 'ACTIVE',
  }])

  deleteDebtTransaction(db, ledgerId, restoredPayment.id)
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
    SELECT source_type, deleted_at FROM debt_transactions WHERE source_key = 'migration-reminder'
  `).get() as { source_type: string, deleted_at: string }
  assert.equal(sourcePayment.source_type, 'ACCOUNT_ENTRY')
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
  assert.equal(getAccountPaymentReminders(migrated).length, 0)

  const snapshot = getAccountEntriesSnapshot(migrated, '2026-08-05')
  const historical = snapshot.rows[0] as Record<string, unknown>
  saveAccountEntriesForDate(migrated, '2026-08-05', [{
    ...historical,
    subject: '迁移地址（修改备注）',
    remark: '保留历史结算状态',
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
