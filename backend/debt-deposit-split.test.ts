import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import {
  openAppDatabase, createDebtCustomer, createDebtLedger, createDepositRecord,
  createDebtTransaction, updateDebtTransaction, deleteDebtTransaction, getDepositRecord,
  getDebtLedgerTransactions, getAccountEntriesSnapshot, getDatabaseGeneration,
  saveAccountEntriesForDate, updateDepositRecord, deleteDepositRecord,
  createGoods, createSalesOrder, auditAccountDepositConsistency, type AppDatabase,
  getDailyReport,
} from './db'
import { buildAccountConsistencyReport } from './account-consistency-report'
import { CREATE_DEPOSIT_RECORDS_TABLE_SQL } from './schema'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'debt-deposit-split-'))
const dbPath = path.join(tempDir, 'split.db')
let db: AppDatabase | null = null
const date = '2026-11-08'

try {
  db = openAppDatabase(dbPath)
  const database = db
  const customer = createDebtCustomer(database, { name: '分次抵扣测试客户', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '一号工地' })
  const otherLedger = createDebtLedger(database, { customerId: customer.id, address: '二号工地' })
  const deposit = createDepositRecord(database, {
    date, orderNo: 'SPLIT-1000', depositAmount: 1000, paymentMethod: '现金', status: 'PENDING_DEDUCTION',
  })
  const input = (amount: number, version = getDepositRecord(database, deposit.id).version) => ({
    ledgerId: ledger.id, type: 'PAYMENT', amount, date, method: '现金', depositId: deposit.id, expectedDepositVersion: version,
  })
  const check = (used: number, remaining: number, status: string) => {
    const current = getDepositRecord(database, deposit.id)
    assert.equal(current.depositAmount, 1000)
    assert.equal(current.deductedAmount, used)
    assert.equal(current.remainingAmount, remaining)
    assert.equal(current.status, status)
    assert.equal(Object.values(auditAccountDepositConsistency(database)).every(n => n === 0), true)
    assert.equal(buildAccountConsistencyReport(database).deterministicIssues.length, 0)
  }

  const first = createDebtTransaction(database, input(300))
  check(300, 700, 'PARTIALLY_DEDUCTED')
  assert.equal(getDailyReport(database, date).pendingDepositTotal, 700, '日报的待抵扣金额只统计剩余余额')
  // 审计仍须发现超额抵扣和错误状态，不能简单删除原有的防重复检查。
  database.prepare('UPDATE debt_transactions SET amount_cents = 100001 WHERE id = ?').run(first.id)
  const invalidReport = buildAccountConsistencyReport(database)
  assert.ok(invalidReport.deterministicIssues.some(issue => issue.code === 'duplicateDebtDepositApplications'))
  assert.ok(invalidReport.deterministicIssues.some(issue => issue.code === 'debtDepositStatusMismatches'))
  database.prepare('UPDATE debt_transactions SET amount_cents = 30000 WHERE id = ?').run(first.id)
  check(300, 700, 'PARTIALLY_DEDUCTED')
  assert.equal(first.missingAccountEntry, false, '抵扣不提示补记资金收入')
  assert.equal(getAccountEntriesSnapshot(database, date).rows.length, 0, '抵扣不会重复产生资金流水')
  const beforeConflict = getDepositRecord(database, deposit.id)
  assert.throws(() => createDebtTransaction(database, input(100, deposit.version)), /已被修改/)
  assert.throws(() => createDebtTransaction(database, input(701)), /可用余额/)
  assert.throws(() => createDebtTransaction(database, input(0)), /金额/)
  assert.deepEqual(getDepositRecord(database, deposit.id), beforeConflict, '失败不得扣减余额或更新版本')

  const second = createDebtTransaction(database, { ...input(200), ledgerId: otherLedger.id })
  check(500, 500, 'PARTIALLY_DEDUCTED')
  const forEdit = getDebtLedgerTransactions(database, ledger.id).find(tx => tx.id === first.id)!
  assert.equal(forEdit.depositAmount, 1000)
  assert.equal(forEdit.depositRemainingAmount, 500)
  updateDebtTransaction(database, first.id, input(600))
  check(800, 200, 'PARTIALLY_DEDUCTED')
  assert.throws(() => updateDebtTransaction(database, first.id, input(801)), /可用余额/)
  check(800, 200, 'PARTIALLY_DEDUCTED')

  // 不能手改原定金或让销售/每日流水整笔抢走剩余定金。
  assert.throws(() => updateDepositRecord(database, deposit.id, { ...deposit, expectedVersion: getDepositRecord(database, deposit.id).version }), /只有待抵扣/)
  assert.throws(() => deleteDepositRecord(database, deposit.id, getDepositRecord(database, deposit.id).version), /只有待抵扣/)
  const goods = createGoods(database, { code: 'SPLIT-TILE', brand: '测试', spec: '600*600', unit: '片', price: 20 })
  assert.throws(() => createSalesOrder(database, {
    date, ledgerId: ledger.id, items: [{ goodsId: goods.id, colorCode: 'DF', qty: 100, priceCents: 2000 }],
    fees: [{ name: '定金抵扣', amountCents: -100000, depositId: deposit.id }],
  }), /已被|状态/)
  assert.throws(() => saveAccountEntriesForDate(database, date, [{
    syncKey: 'split-cross-module', date, direction: 'INCOME', entryType: '销售单', subject: '跨模块测试',
    amount: 1000, paymentMethod: '现金', orderAmount: 2000, settlementDepositId: deposit.id, depositDeduction: 1000,
  }], 0, 'split-cross-module', getDatabaseGeneration(database)), /定金|销售单/)
  check(800, 200, 'PARTIALLY_DEDUCTED')

  const third = createDebtTransaction(database, input(200))
  check(1000, 0, 'DEDUCTED')
  updateDebtTransaction(database, first.id, input(500))
  check(900, 100, 'PARTIALLY_DEDUCTED')
  deleteDebtTransaction(database, otherLedger.id, second.id)
  check(700, 300, 'PARTIALLY_DEDUCTED')

  // 更换失败应同时回滚旧定金的释放；更换成功只释放这一条明细。
  const replacement = createDepositRecord(database, {
    date, orderNo: 'REPLACEMENT', depositAmount: 80, paymentMethod: '微信', status: 'PENDING_DEDUCTION',
  })
  assert.throws(() => updateDebtTransaction(database, first.id, {
    ...input(90), depositId: replacement.id, expectedDepositVersion: replacement.version, method: '微信',
  }), /可用余额/)
  check(700, 300, 'PARTIALLY_DEDUCTED')
  updateDebtTransaction(database, first.id, {
    ...input(50), depositId: replacement.id, expectedDepositVersion: replacement.version, method: '微信',
  })
  check(200, 800, 'PARTIALLY_DEDUCTED')
  assert.equal(getDepositRecord(database, replacement.id).remainingAmount, 30)
  deleteDebtTransaction(database, ledger.id, third.id)
  check(0, 1000, 'PENDING_DEDUCTION')

  const centsDeposit = createDepositRecord(database, {
    date, orderNo: 'CENTS', depositAmount: 0.3, paymentMethod: '现金', status: 'PENDING_DEDUCTION',
  })
  for (const amount of [0.1, 0.2]) createDebtTransaction(database, {
    ...input(amount), depositId: centsDeposit.id, expectedDepositVersion: getDepositRecord(database, centsDeposit.id).version,
  })
  assert.equal(getDepositRecord(database, centsDeposit.id).remainingAmount, 0)
  assert.equal(getDepositRecord(database, centsDeposit.id).status, 'DEDUCTED')

  // 来源流水的原额保持不变；部分抵扣后仍能无变更重存当日流水。
  const sourceSnapshot = saveAccountEntriesForDate(database, date, [{
    syncKey: 'split-deposit-source', date, entryType: '定金', amount: 80, paymentMethod: '现金',
    linkedDeposit: { date, orderNo: 'SOURCE-80', depositAmount: 80, paymentMethod: '现金', status: 'PENDING_DEDUCTION' },
  }], 0, 'create-split-source', getDatabaseGeneration(database))
  const sourceDeposit = getDepositRecord(database, sourceSnapshot.rows[0].depositId!)
  createDebtTransaction(database, { ...input(30), depositId: sourceDeposit.id, expectedDepositVersion: sourceDeposit.version })
  const partialSource = getDepositRecord(database, sourceDeposit.id)
  saveAccountEntriesForDate(database, date, [{
    ...sourceSnapshot.rows[0], linkedDeposit: { ...partialSource, expectedVersion: partialSource.version },
  }], sourceSnapshot.revision, 'resave-split-source', getDatabaseGeneration(database))
  assert.equal(getDepositRecord(database, sourceDeposit.id).remainingAmount, 50)
  assert.equal(getAccountEntriesSnapshot(database, date).rows[0].amount, 80)
  assert.throws(() => createDepositRecord(database, { ...partialSource, orderNo: 'FAKE-PARTIAL' }), /不能手工设置/)

  db.close()
  db = openAppDatabase(dbPath)
  assert.equal(getDepositRecord(db, replacement.id).remainingAmount, 30, '重启保留合法拆分和余额')
  assert.equal(buildAccountConsistencyReport(db).summary.deterministicIssueCount, 0)
  db.close()

  // 模拟现有带状态 CHECK 和唯一索引的旧库，验证真实升级及再次打开。
  const legacyPath = path.join(tempDir, 'legacy.db')
  db = openAppDatabase(legacyPath)
  const legacyCustomer = createDebtCustomer(db, { name: '旧客户', type: 'INDIVIDUAL' })
  const legacyLedger = createDebtLedger(db, { customerId: legacyCustomer.id, address: '旧地址' })
  const legacyDeposit = createDepositRecord(db, { date, orderNo: 'LEGACY', depositAmount: 40, paymentMethod: '现金', status: 'PENDING_DEDUCTION' })
  const legacyTx = createDebtTransaction(db, { ledgerId: legacyLedger.id, type: 'PAYMENT', amount: 40, date, method: '现金', depositId: legacyDeposit.id, expectedDepositVersion: legacyDeposit.version })
  db.close()
  const raw = new Database(legacyPath)
  raw.pragma('foreign_keys = OFF')
  raw.transaction(() => {
    raw.exec(CREATE_DEPOSIT_RECORDS_TABLE_SQL.replace('deposit_records (', 'old_deposits (').replace("'PARTIALLY_DEDUCTED', ", ''))
    raw.exec(`INSERT INTO old_deposits SELECT * FROM deposit_records;
      DROP TABLE deposit_records; ALTER TABLE old_deposits RENAME TO deposit_records;
      DROP INDEX idx_debt_transactions_deposit_id;
      CREATE UNIQUE INDEX idx_debt_transactions_deposit_id ON debt_transactions(deposit_id)
        WHERE deposit_id IS NOT NULL AND COALESCE(deleted_at, '') = '';
      UPDATE app_settings SET value = '20261024' WHERE key = 'schema_version';`)
  })()
  raw.close()
  db = openAppDatabase(legacyPath)
  assert.equal(getDepositRecord(db, legacyDeposit.id).remainingAmount, 0)
  assert.equal(getDepositRecord(db, legacyDeposit.id).depositAmount, 40)
  assert.equal(getDebtLedgerTransactions(db, legacyLedger.id)[0].id, legacyTx.id)
  assert.deepEqual(db.pragma('foreign_key_check'), [])
  updateDebtTransaction(db, legacyTx.id, {
    ledgerId: legacyLedger.id, type: 'PAYMENT', amount: 10, date, method: '现金', depositId: legacyDeposit.id,
    expectedDepositVersion: getDepositRecord(db, legacyDeposit.id).version,
  })
  createDebtTransaction(db, {
    ledgerId: legacyLedger.id, type: 'PAYMENT', amount: 30, date, method: '现金', depositId: legacyDeposit.id,
    expectedDepositVersion: getDepositRecord(db, legacyDeposit.id).version,
  })
  assert.equal(getDepositRecord(db, legacyDeposit.id).status, 'DEDUCTED')
  db.close()
  db = openAppDatabase(legacyPath)
  assert.equal(getDebtLedgerTransactions(db, legacyLedger.id).length, 2)
  assert.equal(buildAccountConsistencyReport(db).summary.deterministicIssueCount, 0)
  console.log('定金分次抵扣、余额恢复、并发校验与旧库迁移测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
