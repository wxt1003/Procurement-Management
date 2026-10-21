import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtTransaction,
  deleteDebtTransaction,
  getAccountPaymentReminders,
  getAccountEntriesSnapshot,
  getDatabaseGeneration,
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
  const halfClaimed = migrated.prepare(`
    SELECT d.status, d.version, t.deposit_id
    FROM deposit_records d JOIN debt_transactions t ON t.deposit_id = d.id
    WHERE d.order_no = 'MIGRATION-HALF-CLAIMED'
  `).get() as { status: string, version: number, deposit_id: number }
  assert.equal(halfClaimed.status, 'DEDUCTED', '欠款流水挂着的待抵扣定金应在升级时补成已抵扣')
  assert.equal(halfClaimed.version, 2)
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

// ── 手动录入的收款自动认领待办 ──────────────────────────────────────────────
// 用户不走待办快捷入口、自己翻到地址手录同一笔钱时，待办也要销掉；
// 认领只看「地址 + 金额 + 未被认领」，不看日期（隔天补账本是常态）。
const claimTempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-payment-reminder-claim-'))
const claimDb: AppDatabase = openAppDatabase(path.join(claimTempDir, 'claim.db'))
try {
  claimDb.prepare(`
    INSERT INTO debt_customers(type, name, phone, remark, status, created_at)
    VALUES ('INDIVIDUAL', '认领测试客户', '', '', 'ACTIVE', '2026-08-05 09:00:00')
  `).run()
  const insertLedger = claimDb.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, ?, '', '', 'ACTIVE', '2026-08-05 09:00:00', '')
  `)
  const ledgerA = Number(insertLedger.run('认领地址A').lastInsertRowid)
  const ledgerB = Number(insertLedger.run('认领地址B').lastInsertRowid)

  const entryDate = '2026-08-05'
  saveAccountEntriesForDate(claimDb, entryDate, [
    {
      syncKey: 'claim-a-30', date: entryDate, direction: 'INCOME', entryType: '欠款入账',
      subject: '认领地址A', paymentMethod: '现金', debtLedgerId: ledgerA, amount: 30, remark: '',
    },
    {
      syncKey: 'claim-b-70', date: entryDate, direction: 'INCOME', entryType: '欠款入账',
      subject: '认领地址B', paymentMethod: '转账', debtLedgerId: ledgerB, amount: 70, remark: '',
    },
  ], 0, 'claim-create', getDatabaseGeneration(claimDb))
  assert.equal(getAccountPaymentReminders(claimDb).length, 2)

  // 金额对不上 → 不认领，待办原样挂着
  const mismatched = createDebtTransaction(claimDb, {
    ledgerId: ledgerA, type: 'PAYMENT', amount: 29, date: entryDate, method: '现金',
  })
  assert.ok(!mismatched.sourceType)
  assert.equal(getAccountPaymentReminders(claimDb).length, 2)
  deleteDebtTransaction(claimDb, ledgerA, mismatched.id)

  // 金额对得上但地址是别人的 → 不认领
  const wrongLedger = createDebtTransaction(claimDb, {
    ledgerId: ledgerB, type: 'PAYMENT', amount: 30, date: entryDate, method: '现金',
  })
  assert.ok(!wrongLedger.sourceType)
  assert.equal(getAccountPaymentReminders(claimDb).length, 2)
  deleteDebtTransaction(claimDb, ledgerB, wrongLedger.id)

  // 地址 + 金额对得上，日期晚一天（用户隔天才补账本）→ 认领，待办消失
  const claimed = createDebtTransaction(claimDb, {
    ledgerId: ledgerA, type: 'PAYMENT', amount: 30, date: '2026-08-06', method: '现金',
  })
  assert.equal(claimed.sourceType, 'ACCOUNT_PAYMENT_REMINDER')
  assert.equal(claimed.sourceKey, 'claim-a-30')
  assert.equal(claimed.date, '2026-08-06')
  const afterClaim = getAccountPaymentReminders(claimDb)
  assert.equal(afterClaim.length, 1)
  assert.equal(afterClaim[0].syncKey, 'claim-b-70')

  // 认领是一对一的：删掉这笔，待办回来；再手录两笔，只销掉一笔
  deleteDebtTransaction(claimDb, ledgerA, claimed.id)
  assert.equal(getAccountPaymentReminders(claimDb).length, 2)

  saveAccountEntriesForDate(claimDb, '2026-08-07', [{
    syncKey: 'claim-a-30-again', date: '2026-08-07', direction: 'INCOME', entryType: '欠款入账',
    subject: '认领地址A', paymentMethod: '现金', debtLedgerId: ledgerA, amount: 30, remark: '',
  }], 0, 'claim-create-again', getDatabaseGeneration(claimDb))
  assert.equal(getAccountPaymentReminders(claimDb).filter(r => r.ledgerId === ledgerA).length, 2)

  const firstOfPair = createDebtTransaction(claimDb, {
    ledgerId: ledgerA, type: 'PAYMENT', amount: 30, date: '2026-08-07', method: '现金',
  })
  // 日期撞上 2026-08-07 的那条优先被认领
  assert.equal(firstOfPair.sourceKey, 'claim-a-30-again')
  assert.equal(getAccountPaymentReminders(claimDb).filter(r => r.ledgerId === ledgerA).length, 1)

  const secondOfPair = createDebtTransaction(claimDb, {
    ledgerId: ledgerA, type: 'PAYMENT', amount: 30, date: '2026-08-09', method: '现金',
  })
  assert.equal(secondOfPair.sourceKey, 'claim-a-30')
  assert.equal(getAccountPaymentReminders(claimDb).filter(r => r.ledgerId === ledgerA).length, 0)

  // 定金抵扣不参与认领：那是定金核销，不是资金流水里的现金到账
  const depositId = Number(claimDb.prepare(`
    INSERT INTO deposit_records(
      date, order_no, deposit_amount_cents, payment_method, status, origin, version, created_at, updated_at, deleted_at
    ) VALUES ('2026-08-05', 'CLAIM-DEPOSIT', 7000, '现金', 'PENDING_DEDUCTION', 'MANUAL', 1, '2026-08-05 09:00:00', '2026-08-05 09:00:00', '')
  `).run().lastInsertRowid)
  const depositPayment = createDebtTransaction(claimDb, {
    ledgerId: ledgerB, type: 'PAYMENT', amount: 70, date: entryDate, method: '定金抵扣',
    depositId, expectedDepositVersion: 1,
  })
  assert.ok(!depositPayment.sourceType)
  assert.equal(getAccountPaymentReminders(claimDb).length, 1)

  console.log('手动录入收款自动认领待办测试通过')
} finally {
  claimDb.close()
  fs.rmSync(claimTempDir, { recursive: true, force: true })
}

// ── 待办「忽略」 ────────────────────────────────────────────────────────────
// 找得到账本里那笔 → 接上（不是藏起来）；找不到 → 必须 force 才准静音。
const ignoreTempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-payment-reminder-ignore-'))
const ignoreDb: AppDatabase = openAppDatabase(path.join(ignoreTempDir, 'ignore.db'))
try {
  ignoreDb.prepare(`
    INSERT INTO debt_customers(type, name, phone, remark, status, created_at)
    VALUES ('INDIVIDUAL', '忽略测试客户', '', '', 'ACTIVE', '2026-08-05 09:00:00')
  `).run()
  const ledgerId = Number(ignoreDb.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '忽略测试地址', '', '', 'ACTIVE', '2026-08-05 09:00:00', '')
  `).run().lastInsertRowid)

  const saveEntry = (syncKey: string, date: string, amount: number, revision: number) =>
    saveAccountEntriesForDate(ignoreDb, date, [{
      syncKey, date, direction: 'INCOME', entryType: '欠款入账',
      subject: '忽略测试地址', paymentMethod: '现金', debtLedgerId: ledgerId, amount, remark: '',
    }], revision, `ignore-${syncKey}-${revision}`, getDatabaseGeneration(ignoreDb))

  // ⓪ 账本里先有一笔手录收款（日期早 3 天），再录资金流水 → 保存流水时就自动接上，不留待办
  const recordedFirst = createDebtTransaction(ignoreDb, {
    ledgerId, type: 'PAYMENT', amount: 60, date: '2026-07-29', method: '现金', remark: '先记账本',
  })
  assert.ok(!recordedFirst.sourceType)
  saveEntry('ledger-first', '2026-08-01', 60, 0)
  assert.equal(getAccountPaymentReminders(ignoreDb).length, 0)
  const autoLinkedRow = ignoreDb.prepare('SELECT source_type, source_key FROM debt_transactions WHERE id = ?')
    .get(recordedFirst.id) as { source_type: string, source_key: string }
  assert.equal(autoLinkedRow.source_type, 'ACCOUNT_PAYMENT_REMINDER')
  assert.equal(autoLinkedRow.source_key, 'ledger-first')

  // ① 自动关联没赶上的（账本那笔后来才改成同金额）→ 提醒带出「疑似已有」，「忽略」时接上
  const existingTx = createDebtTransaction(ignoreDb, {
    ledgerId, type: 'PAYMENT', amount: 75, date: '2026-08-02', method: '现金', remark: '客户现金还款',
  })
  assert.ok(!existingTx.sourceType)
  saveEntry('ignore-with-match', '2026-08-05', 80, 0)
  updateDebtTransaction(ignoreDb, existingTx.id, {
    ledgerId, type: 'PAYMENT', amount: 80, date: '2026-08-02', method: '现金', remark: '客户现金还款',
  })

  const [withMatch] = getAccountPaymentReminders(ignoreDb)
  assert.equal(withMatch.syncKey, 'ignore-with-match')
  assert.equal(withMatch.likelyMatch?.transactionId, existingTx.id)
  assert.equal(withMatch.likelyMatch?.date, '2026-08-02')

  // 有证据 → 不需要 force，直接接上；提醒消失，而且是靠真实关联消失的
  const linked = ignoreAccountPaymentReminder(ignoreDb, 'ignore-with-match', false)
  assert.equal(linked.resolution, 'LINKED')
  assert.equal(linked.match?.transactionId, existingTx.id)
  assert.equal(getAccountPaymentReminders(ignoreDb).length, 0)
  const linkedRow = ignoreDb.prepare('SELECT source_type, source_key FROM debt_transactions WHERE id = ?')
    .get(existingTx.id) as { source_type: string, source_key: string }
  assert.equal(linkedRow.source_type, 'ACCOUNT_PAYMENT_REMINDER')
  assert.equal(linkedRow.source_key, 'ignore-with-match')
  // 接上之后删掉资金流水 → 变成「账本这笔该清掉」的反向待办，链路是通的
  const afterSourceDelete = getAccountEntriesSnapshot(ignoreDb, '2026-08-05')
  saveAccountEntriesForDate(ignoreDb, '2026-08-05', [], afterSourceDelete.revision,
    'ignore-drop-source', afterSourceDelete.databaseGeneration)
  const [orphan] = getAccountPaymentReminders(ignoreDb)
  assert.equal(orphan.action, 'DELETE_PAYMENT')
  assert.equal(orphan.transactionId, existingTx.id)
  deleteDebtTransaction(ignoreDb, ledgerId, existingTx.id)
  assert.equal(getAccountPaymentReminders(ignoreDb).length, 0)

  // ② 账本里只有一笔差了 8 天的同额收款 → 超出 ±7 天窗口，不算证据。
  //    （必须先建流水再录入账：反过来的话正向认领当场就把它认走了，
  //     正向认领按约定不看日期，压根轮不到这里的窗口判断。）
  const tooOld = createDebtTransaction(ignoreDb, {
    ledgerId, type: 'PAYMENT', amount: 45, date: '2026-09-02', method: '现金',
  })
  assert.ok(!tooOld.sourceType)
  saveEntry('ignore-no-match', '2026-09-10', 45, 0)
  const [withoutMatch] = getAccountPaymentReminders(ignoreDb)
  assert.equal(withoutMatch.syncKey, 'ignore-no-match')
  assert.equal(withoutMatch.likelyMatch, undefined)
  assert.throws(
    () => ignoreAccountPaymentReminder(ignoreDb, 'ignore-no-match', false),
    error => (error as { code?: string }).code === 'ACCOUNT_PAYMENT_REMINDER_NO_MATCH',
  )
  assert.equal(getAccountPaymentReminders(ignoreDb).filter(r => !r.ignoredAt).length, 1)
  deleteDebtTransaction(ignoreDb, ledgerId, tooOld.id)

  // ③ force 才能静音：待办仍在列表里但带 ignoredAt，供前端收进「已忽略」
  const ignored = ignoreAccountPaymentReminder(ignoreDb, 'ignore-no-match', true)
  assert.equal(ignored.resolution, 'IGNORED')
  const afterIgnore = getAccountPaymentReminders(ignoreDb)
  assert.equal(afterIgnore.length, 1)
  assert.ok(afterIgnore[0].ignoredAt)

  // ④ 改金额 → 那句「已经记过了」不再成立，标记作废，待办重新冒头
  const snapshot = getAccountEntriesSnapshot(ignoreDb, '2026-09-10')
  saveAccountEntriesForDate(ignoreDb, '2026-09-10', [{
    ...(snapshot.rows[0] as Record<string, unknown>),
    amount: 46,
  }], snapshot.revision, 'ignore-amount-change', snapshot.databaseGeneration)
  const afterEdit = getAccountPaymentReminders(ignoreDb)
  assert.equal(afterEdit.length, 1)
  assert.equal(afterEdit[0].ignoredAt, undefined)
  assert.equal(afterEdit[0].amount, 46)

  // ⑤ 忽略之后又手动恢复
  ignoreAccountPaymentReminder(ignoreDb, 'ignore-no-match', true)
  assert.ok(getAccountPaymentReminders(ignoreDb)[0].ignoredAt)
  restoreAccountPaymentReminder(ignoreDb, 'ignore-no-match')
  assert.equal(getAccountPaymentReminders(ignoreDb)[0].ignoredAt, undefined)

  // ⑥ 忽略后真的把收款记进账本 → 认领的同时把陈年标记清掉，
  //    否则日后这笔收款被删，待办会被旧标记一直压着不冒头
  ignoreAccountPaymentReminder(ignoreDb, 'ignore-no-match', true)
  const lateRecord = createDebtTransaction(ignoreDb, {
    ledgerId, type: 'PAYMENT', amount: 46, date: '2026-09-11', method: '现金',
  })
  assert.equal(lateRecord.sourceKey, 'ignore-no-match')
  assert.equal(
    String((ignoreDb.prepare('SELECT payment_reminder_ignored_at AS flag FROM account_entries WHERE sync_key = ?')
      .get('ignore-no-match') as { flag: string }).flag),
    '',
  )
  deleteDebtTransaction(ignoreDb, ledgerId, lateRecord.id)
  const revived = getAccountPaymentReminders(ignoreDb)
  assert.equal(revived.length, 1)
  assert.equal(revived[0].ignoredAt, undefined)

  // ⑧ 非欠款入账的流水没有待办可忽略
  saveAccountEntriesForDate(ignoreDb, '2026-09-20', [{
    syncKey: 'ignore-not-debt', date: '2026-09-20', direction: 'EXPENSE', entryType: '费用',
    subject: '运费', paymentMethod: '现金', amount: -30, remark: '',
  }], 0, 'ignore-not-debt-create', getDatabaseGeneration(ignoreDb))
  assert.throws(
    () => ignoreAccountPaymentReminder(ignoreDb, 'ignore-not-debt', true),
    error => (error as { code?: string }).code === 'VALIDATION_ERROR',
  )

  console.log('收款待办忽略与恢复测试通过')
} finally {
  ignoreDb.close()
  fs.rmSync(ignoreTempDir, { recursive: true, force: true })
}
