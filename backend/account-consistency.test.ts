import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import {
  auditAccountDepositConsistency,
  createDepositRecord,
  createDebtTransaction,
  deleteDebtTransaction,
  deleteDepositRecord,
  getAccountEntriesSnapshot,
  getAccountPaymentReminders,
  getAccountMoneyMigrationReport,
  getDatabaseGeneration,
  getDepositRecord,
  openAppDatabase,
  saveAccountEntriesForDate,
  updateDebtTransaction,
  updateDepositRecord,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-account-db-'))
const dbPath = path.join(tempDir, 'test.db')
let db: AppDatabase | null = null

function expectBusinessError(action: () => unknown, statusCode: number, code: string) {
  assert.throws(action, error => {
    const value = error as Error & { statusCode?: number, code?: string }
    assert.equal(value.statusCode, statusCode)
    assert.equal(value.code, code)
    return true
  })
}

function ordinaryEntry(date: string, syncKey: string, amount = 88.88) {
  return {
    syncKey,
    date,
    direction: amount >= 0 ? 'INCOME' : 'EXPENSE',
    entryType: '费用',
    subject: '测试流水',
    paymentMethod: '现金',
    amount,
    remark: '',
  }
}

function linkedDepositEntry(date: string, syncKey: string, overrides: Record<string, unknown> = {}) {
  return {
    syncKey,
    date,
    direction: 'INCOME',
    entryType: '定金',
    subject: '定金草稿',
    paymentMethod: '农业银行',
    amount: 10.126,
    remark: '',
    linkedDeposit: {
      date,
      orderNo: 'TEST-001',
      depositAmount: 10.126,
      paymentMethod: '农业银行',
      address: '测试地址',
      contact: '',
      contactPhone: '',
      remark: '',
      status: 'PENDING_DEDUCTION',
    },
    ...overrides,
  }
}

function saveDay(
  date: string,
  entries: unknown[],
  revision: number,
  commandId: string,
  generation = getDatabaseGeneration(db!),
) {
  return saveAccountEntriesForDate(db!, date, entries, revision, commandId, generation)
}

try {
  db = openAppDatabase(dbPath)
  const firstGeneration = getDatabaseGeneration(db)
  assert.ok(firstGeneration.length >= 8)

  expectBusinessError(
    () => saveAccountEntriesForDate(db!, '2026-07-20', [], undefined, 'missing-revision', firstGeneration),
    422,
    'VALIDATION_ERROR',
  )
  expectBusinessError(
    () => saveAccountEntriesForDate(db!, '2026-07-20', [], 0, 'missing-generation', ''),
    422,
    'VALIDATION_ERROR',
  )
  expectBusinessError(
    () => saveDay('2026-07-20', [{ syncKey: 'blank-row', date: '2026-07-20', entryType: '费用' }], 0, 'blank-row-command'),
    422,
    'VALIDATION_ERROR',
  )

  const date = '2026-07-20'
  const sourceDraft = linkedDepositEntry(date, 'source-deposit-1')
  const created = saveDay(date, [sourceDraft], 0, 'create-source-deposit')
  assert.equal(created.revision, 1)
  assert.equal(created.rows.length, 1)
  assert.equal(created.rows[0].amount, 10.13)
  assert.ok(created.rows[0].depositId)
  const sourceDepositId = created.rows[0].depositId!
  assert.equal(getDepositRecord(db, sourceDepositId).origin, 'ACCOUNT_ENTRY')

  const replay = saveDay(date, [sourceDraft], 0, 'create-source-deposit')
  assert.equal(replay.idempotentReplay, true)
  assert.equal(replay.revision, 1)
  assert.equal((db.prepare("SELECT COUNT(*) AS count FROM deposit_records WHERE order_no = 'TEST-001'").get() as { count: number }).count, 1)

  expectBusinessError(
    () => saveDay(date, [ordinaryEntry(date, 'changed-command')], 1, 'create-source-deposit'),
    409,
    'COMMAND_ID_REUSED',
  )
  expectBusinessError(
    () => saveDay(date, [ordinaryEntry(date, 'stale-write')], 0, 'stale-day-write'),
    409,
    'EDIT_CONFLICT',
  )

  const badVersionDraft = linkedDepositEntry(date, 'source-deposit-1', {
    depositId: sourceDepositId,
    linkedDeposit: {
      ...(sourceDraft.linkedDeposit as Record<string, unknown>),
      id: sourceDepositId,
      expectedVersion: 999,
      depositAmount: 20,
    },
  })
  expectBusinessError(
    () => saveDay(date, [badVersionDraft, ordinaryEntry(date, 'must-rollback')], 1, 'rollback-on-deposit-conflict'),
    409,
    'DEPOSIT_EDIT_CONFLICT',
  )
  assert.equal(getAccountEntriesSnapshot(db, date).revision, 1)
  assert.equal(getAccountEntriesSnapshot(db, date).rows.length, 1)
  assert.equal(getDepositRecord(db, sourceDepositId).depositAmount, 10.13)

  const editDraft = linkedDepositEntry(date, 'source-deposit-1', {
    depositId: sourceDepositId,
    amount: 20,
    linkedDeposit: {
      ...(sourceDraft.linkedDeposit as Record<string, unknown>),
      id: sourceDepositId,
      expectedVersion: 1,
      depositAmount: 20,
    },
  })
  const edited = saveDay(date, [editDraft], 1, 'edit-source-deposit')
  assert.equal(edited.revision, 2)
  assert.equal(getDepositRecord(db, sourceDepositId).version, 2)

  const deletedSource = saveDay(date, [], 2, 'delete-source-deposit')
  assert.equal(deletedSource.revision, 3)
  assert.equal(getAccountEntriesSnapshot(db, date).rows.length, 0)
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM deposit_records WHERE id = ? AND deleted_at <> ?').get(sourceDepositId, '') as { count: number }).count, 1)

  const settlementDeposit = createDepositRecord(db, {
    date: '2026-07-21',
    orderNo: 'SETTLE-001',
    depositAmount: 50,
    paymentMethod: '微信',
    status: 'PENDING_DEDUCTION',
  })
  const settlementDate = '2026-07-21'
  const settlementEntry = {
    syncKey: 'settlement-1',
    date: settlementDate,
    entryType: '销售单',
    subject: 'XSCKD-TEST',
    paymentMethod: '微信',
    orderAmount: 150,
    settlementDepositId: settlementDeposit.id,
    depositDeduction: 50,
    writeOffAmount: 0,
    amount: 100,
    remark: '',
  }
  expectBusinessError(
    () => saveDay(settlementDate, [settlementEntry], 0, 'claim-settlement-deposit'),
    422,
    'VALIDATION_ERROR',
  )
  assert.equal(getDepositRecord(db, settlementDeposit.id).status, 'PENDING_DEDUCTION')
  assert.equal(getAccountEntriesSnapshot(db, '2026-07-22').rows.length, 0)
  assert.equal(getAccountEntriesSnapshot(db, '2026-07-22').revision, 0)

  db.prepare(`
    INSERT INTO debt_customers(type, name, phone, remark, status, created_at)
    VALUES ('INDIVIDUAL', '测试客户', '', '', 'ACTIVE', '2026-07-20 10:00:00')
  `).run()
  const ledgerId = Number(db.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '测试欠款地址', '', '', 'ACTIVE', '2026-07-20 10:00:00', '')
  `).run().lastInsertRowid)

  const accountDebtDate = '2026-07-27'
  const accountDebtEntry = {
    syncKey: 'account-debt-payment-1',
    date: accountDebtDate,
    direction: 'INCOME',
    entryType: '欠款入账',
    subject: '测试欠款入账',
    paymentMethod: '现金',
    debtLedgerId: ledgerId,
    amount: 25.55,
    remark: '',
  }
  saveDay(accountDebtDate, [accountDebtEntry], 0, 'create-account-debt-payment')
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM debt_transactions').get() as { count: number }).count, 0)
  assert.equal(getAccountPaymentReminders(db).length, 1)

  saveDay(accountDebtDate, [{ ...accountDebtEntry, amount: 30 }], 1, 'update-account-debt-payment')
  assert.equal(getAccountPaymentReminders(db)[0].amount, 30)
  const reminderPayment = createDebtTransaction(db, {
    ledgerId,
    type: 'PAYMENT',
    amount: 30,
    date: accountDebtDate,
    method: '现金',
    sourceType: 'ACCOUNT_PAYMENT_REMINDER',
    sourceKey: accountDebtEntry.syncKey,
  })
  assert.equal(getAccountPaymentReminders(db).length, 0)
  deleteDebtTransaction(db, ledgerId, reminderPayment.id)
  assert.equal(getAccountPaymentReminders(db).length, 1)

  saveDay(accountDebtDate, [], 2, 'delete-account-debt-payment')
  assert.equal(getAccountPaymentReminders(db).length, 0)
  assert.equal(getAccountEntriesSnapshot(db, accountDebtDate).revision, 3)

  const rollbackDate = '2026-07-28'
  const rollbackDeposit = linkedDepositEntry(rollbackDate, 'rollback-source-deposit', {
    amount: 77.77,
    linkedDeposit: {
      date: rollbackDate,
      orderNo: 'ROLLBACK-DEPOSIT-001',
      depositAmount: 77.77,
      paymentMethod: '农业银行',
      address: '',
      contact: '',
      contactPhone: '',
      remark: '',
      status: 'PENDING_DEDUCTION',
    },
  })
  const rollbackDebtEntry = {
    ...accountDebtEntry,
    syncKey: 'rollback-account-debt-payment',
    date: rollbackDate,
    amount: 18.88,
  }
  assert.throws(
    () => saveAccountEntriesForDate(
      db!,
      rollbackDate,
      [rollbackDeposit, rollbackDebtEntry],
      0,
      'rollback-after-reconcile',
      getDatabaseGeneration(db!),
      { afterReconcile: () => { throw new Error('模拟事务中断') } },
    ),
    /模拟事务中断/,
  )
  assert.equal(getAccountEntriesSnapshot(db, rollbackDate).revision, 0)
  assert.equal(getAccountEntriesSnapshot(db, rollbackDate).rows.length, 0)
  assert.equal((db.prepare(`
    SELECT COUNT(*) AS count FROM deposit_records WHERE order_no = 'ROLLBACK-DEPOSIT-001'
  `).get() as { count: number }).count, 0)
  assert.equal((db.prepare(`
    SELECT COUNT(*) AS count FROM debt_transactions
    WHERE source_key = 'rollback-account-debt-payment'
  `).get() as { count: number }).count, 0)
  assert.equal((db.prepare(`
    SELECT COUNT(*) AS count FROM command_receipts WHERE command_id = 'rollback-after-reconcile'
  `).get() as { count: number }).count, 0)

  const debtDeposit = createDepositRecord(db, {
    date: '2026-07-22',
    orderNo: 'DEBT-DEPOSIT-001',
    depositAmount: 40,
    paymentMethod: '支付宝',
    status: 'PENDING_DEDUCTION',
  })
  expectBusinessError(
    () => createDebtTransaction(db!, {
      ledgerId,
      type: 'PAYMENT',
      amount: 40,
      date: '2026-07-22',
      method: '支付宝',
      depositOrderNo: debtDeposit.orderNo,
      depositId: debtDeposit.id,
      expectedDepositVersion: 999,
    }),
    409,
    'DEPOSIT_ALREADY_USED',
  )
  assert.equal(getDepositRecord(db, debtDeposit.id).status, 'PENDING_DEDUCTION')
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM debt_transactions WHERE deposit_id = ?').get(debtDeposit.id) as { count: number }).count, 0)

  const debtPayment = createDebtTransaction(db, {
    ledgerId,
    type: 'PAYMENT',
    amount: 40,
    date: '2026-07-22',
    method: '支付宝',
    depositOrderNo: debtDeposit.orderNo,
    depositId: debtDeposit.id,
    expectedDepositVersion: debtDeposit.version,
  })
  assert.equal(debtPayment.depositId, debtDeposit.id)
  assert.equal(getDepositRecord(db, debtDeposit.id).status, 'DEDUCTED')
  expectBusinessError(
    () => updateDebtTransaction(db!, debtPayment.id, {
      ledgerId,
      type: 'PAYMENT',
      amount: 40,
      date: '2026-07-22',
      method: '微信',
      depositOrderNo: debtDeposit.orderNo,
      depositId: debtDeposit.id,
      expectedDepositVersion: getDepositRecord(db!, debtDeposit.id).version,
    }),
    422,
    'VALIDATION_ERROR',
  )
  expectBusinessError(
    () => saveDay('2026-07-22', [{ ...settlementEntry, date: '2026-07-22', syncKey: 'cross-module-claim', settlementDepositId: debtDeposit.id, depositDeduction: 40 }], 0, 'cross-module-claim'),
    422,
    'VALIDATION_ERROR',
  )
  const replacementDeposit = createDepositRecord(db, {
    date: '2026-07-22',
    orderNo: 'DEBT-DEPOSIT-002',
    depositAmount: 50,
    paymentMethod: '现金',
    status: 'PENDING_DEDUCTION',
  })
  const replacedPayment = updateDebtTransaction(db, debtPayment.id, {
    ledgerId,
    type: 'PAYMENT',
    amount: 50,
    date: '2026-07-22',
    method: '现金',
    depositOrderNo: replacementDeposit.orderNo,
    depositId: replacementDeposit.id,
    expectedDepositVersion: replacementDeposit.version,
  })
  assert.equal(replacedPayment.depositId, replacementDeposit.id)
  assert.equal(getDepositRecord(db, debtDeposit.id).status, 'PENDING_DEDUCTION')
  assert.equal(getDepositRecord(db, replacementDeposit.id).status, 'DEDUCTED')
  deleteDebtTransaction(db, ledgerId, debtPayment.id)
  assert.equal(getDepositRecord(db, replacementDeposit.id).status, 'PENDING_DEDUCTION')

  const moveDate = '2026-07-23'
  const moveResult = saveDay(moveDate, [linkedDepositEntry(moveDate, 'move-source')], 0, 'create-movable-source')
  const movingDeposit = getDepositRecord(db, moveResult.rows[0].depositId!)
  const moved = updateDepositRecord(db, movingDeposit.id, {
    ...movingDeposit,
    date: '2026-07-24',
    depositAmount: 66.666,
    expectedVersion: movingDeposit.version,
  })
  assert.equal(moved.depositAmount, 66.67)
  assert.equal(getAccountEntriesSnapshot(db, moveDate).rows.length, 0)
  assert.equal(getAccountEntriesSnapshot(db, '2026-07-24').rows[0].amount, 66.67)
  assert.equal(getAccountEntriesSnapshot(db, moveDate).revision, 2)
  assert.equal(getAccountEntriesSnapshot(db, '2026-07-24').revision, 1)

  expectBusinessError(
    () => deleteDepositRecord(db!, movingDeposit.id, movingDeposit.version),
    409,
    'DEPOSIT_EDIT_CONFLICT',
  )
  deleteDepositRecord(db, moved.id, moved.version)
  assert.equal(getAccountEntriesSnapshot(db, '2026-07-24').rows.length, 0)

  const audit = auditAccountDepositConsistency(db)
  assert.deepEqual(audit, {
    duplicateSourceDeposits: 0,
    duplicateSettlementDeposits: 0,
    orphanSourceDeposits: 0,
    orphanSettlementDeposits: 0,
    deletedSourceDeposits: 0,
    deletedSettlementDeposits: 0,
    invalidSourceRelations: 0,
    invalidSourceValues: 0,
    invalidSettlementFields: 0,
    invalidSettlementRelations: 0,
    negativeSettlementAmounts: 0,
    invalidDepositRecords: 0,
    duplicateDebtDepositApplications: 0,
    orphanDebtTransactionDeposits: 0,
    crossModuleDepositApplications: 0,
    debtDepositStatusMismatches: 0,
    foreignKeyViolations: 0,
  })
  assert.equal((db.pragma('foreign_key_check') as unknown[]).length, 0)

  db.close()
  db = openAppDatabase(dbPath)
  assert.notEqual(getDatabaseGeneration(db), firstGeneration)

  const legacyPath = path.join(tempDir, 'legacy.db')
  const legacy = new Database(legacyPath)
  legacy.exec(`
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
    INSERT INTO app_settings(key, value) VALUES ('schema_version', '20260720');
    CREATE TABLE deposit_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      order_no TEXT NOT NULL,
      deposit_amount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING_DEDUCTION',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE account_entries (
      id INTEGER PRIMARY KEY,
      sync_key TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL,
      direction TEXT NOT NULL DEFAULT 'EXPENSE',
      entry_type TEXT NOT NULL DEFAULT '费用',
      subject TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT '',
      deposit_id INTEGER,
      debt_ledger_id INTEGER,
      order_amount REAL,
      settlement_deposit_id INTEGER,
      deposit_deduction REAL NOT NULL DEFAULT 0,
      write_off_amount REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0,
      remark TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO deposit_records(
      id, date, order_no, deposit_amount, payment_method, created_at, updated_at
    ) VALUES (1, '2026-07-25', 'LEGACY-1', 30.126, '现金', '2026-07-25 10:00:00', '2026-07-25 10:00:00');
    INSERT INTO account_entries(
      id, sync_key, date, direction, entry_type, subject, payment_method, deposit_id,
      amount, created_at, updated_at
    ) VALUES (
      1, 'legacy-source-1', '2026-07-25', 'INCOME', '定金', '订单号：LEGACY-1', '现金', 1,
      30.126, '2026-07-25 10:00:00', '2026-07-25 10:00:00'
    );
  `)
  legacy.close()
  const migrated = openAppDatabase(legacyPath)
  const migratedForeignKeys = migrated.prepare('PRAGMA foreign_key_list(account_entries)').all() as Array<{ from?: string }>
  assert.ok(migratedForeignKeys.some(key => key.from === 'deposit_id'))
  assert.ok(migratedForeignKeys.some(key => key.from === 'settlement_deposit_id'))
  const migratedDebtForeignKeys = migrated.prepare('PRAGMA foreign_key_list(debt_transactions)').all() as Array<{ from?: string }>
  assert.ok(migratedDebtForeignKeys.some(key => key.from === 'deposit_id'))
  const accountMoneyColumns = migrated.prepare('PRAGMA table_info(account_entries)').all() as Array<{ name: string, type: string }>
  assert.equal(accountMoneyColumns.find(column => column.name === 'amount_cents')?.type, 'INTEGER')
  assert.equal(accountMoneyColumns.find(column => column.name === 'order_amount_cents')?.type, 'INTEGER')
  assert.ok(!accountMoneyColumns.some(column => ['amount', 'order_amount', 'deposit_deduction', 'write_off_amount'].includes(column.name)))
  const depositMoneyColumns = migrated.prepare('PRAGMA table_info(deposit_records)').all() as Array<{ name: string, type: string }>
  assert.equal(depositMoneyColumns.find(column => column.name === 'deposit_amount_cents')?.type, 'INTEGER')
  assert.ok(!depositMoneyColumns.some(column => column.name === 'deposit_amount'))
  const debtMoneyColumns = migrated.prepare('PRAGMA table_info(debt_transactions)').all() as Array<{ name: string, type: string }>
  assert.equal(debtMoneyColumns.find(column => column.name === 'amount_cents')?.type, 'INTEGER')
  assert.equal(debtMoneyColumns.find(column => column.name === 'balance_cents')?.type, 'INTEGER')
  assert.ok(!debtMoneyColumns.some(column => column.name === 'amount' || column.name === 'balance'))
  assert.equal(auditAccountDepositConsistency(migrated).foreignKeyViolations, 0)
  assert.equal(getDepositRecord(migrated, 1).origin, 'ACCOUNT_ENTRY')
  assert.equal(getDepositRecord(migrated, 1).depositAmount, 30.13)
  const migrationReport = getAccountMoneyMigrationReport(migrated)
  assert.equal(migrationReport?.status, 'SUCCESS')
  assert.equal(migrationReport?.rolledBack, false)
  assert.equal(migrationReport?.convertedRows.accountEntries, 1)
  assert.equal(migrationReport?.convertedRows.depositRecords, 1)
  assert.equal(migrationReport?.adjustments.length, 2)
  assert.ok(migrationReport?.adjustments.every(item => item.normalizedCents === 3013))
  assert.ok(migrationReport?.backupPath && fs.existsSync(migrationReport.backupPath))
  migrated.close()

  const invalidLegacyPath = path.join(tempDir, 'invalid-legacy.db')
  const invalidLegacy = new Database(invalidLegacyPath)
  invalidLegacy.exec(`
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
    INSERT INTO app_settings(key, value) VALUES ('schema_version', '20260720');
    CREATE TABLE deposit_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      order_no TEXT NOT NULL,
      deposit_amount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING_DEDUCTION',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE account_entries (
      id INTEGER PRIMARY KEY,
      sync_key TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL,
      direction TEXT NOT NULL DEFAULT 'EXPENSE',
      entry_type TEXT NOT NULL DEFAULT '费用',
      subject TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT '',
      deposit_id INTEGER,
      debt_ledger_id INTEGER,
      order_amount REAL,
      settlement_deposit_id INTEGER,
      deposit_deduction REAL NOT NULL DEFAULT 0,
      write_off_amount REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0,
      remark TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO deposit_records(
      id, date, order_no, deposit_amount, payment_method, created_at, updated_at
    ) VALUES (1, '2026-07-26', 'INVALID-1', 0, '现金', '2026-07-26 10:00:00', '2026-07-26 10:00:00');
  `)
  invalidLegacy.close()
  assert.throws(() => openAppDatabase(invalidLegacyPath), /定金 ID 1 不符合 M2 约束/)
  const rolledBack = new Database(invalidLegacyPath, { readonly: true, fileMustExist: true })
  const rolledBackColumns = rolledBack.prepare('PRAGMA table_info(deposit_records)').all() as Array<{ name: string }>
  assert.ok(rolledBackColumns.some(column => column.name === 'deposit_amount'))
  assert.ok(!rolledBackColumns.some(column => column.name === 'deposit_amount_cents'))
  assert.equal((rolledBack.prepare('SELECT deposit_amount FROM deposit_records WHERE id = 1').get() as { deposit_amount: number }).deposit_amount, 0)
  assert.equal((rolledBack.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name LIKE '%_m2'").get() as { count: number }).count, 0)
  rolledBack.close()
  const failedReportPath = fs.readdirSync(path.join(tempDir, 'backups'))
    .filter(name => name.endsWith('-failed.json'))
    .map(name => path.join(tempDir, 'backups', name))
    .find(filePath => JSON.parse(fs.readFileSync(filePath, 'utf8')).sourceDatabase === invalidLegacyPath)
  assert.ok(failedReportPath)
  const failedReport = JSON.parse(fs.readFileSync(failedReportPath, 'utf8')) as { status: string, rolledBack: boolean, backupPath?: string }
  assert.equal(failedReport.status, 'FAILED')
  assert.equal(failedReport.rolledBack, true)
  assert.ok(failedReport.backupPath && fs.existsSync(failedReport.backupPath))
  console.log('账户流水与定金一致性测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
