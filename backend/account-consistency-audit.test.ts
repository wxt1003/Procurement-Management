import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  buildAccountConsistencyReport,
  formatAccountConsistencyReportMarkdown,
} from './account-consistency-report'
import { openAppDatabase, type AppDatabase } from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-account-audit-'))
const dbPath = path.join(tempDir, 'audit-test.db')
let db: AppDatabase | null = null

try {
  db = openAppDatabase(dbPath)
  const now = '2026-07-21 10:00:00'
  const insertDeposit = db.prepare(`
    INSERT INTO deposit_records(
      date, order_no, deposit_amount_cents, payment_method, address, contact, contact_phone,
      remark, status, origin, version, created_at, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, '', '', '', 'DEDUCTED', 'MANUAL', 1, ?, ?, '')
  `)
  const manualReviewDepositId = Number(insertDeposit.run(
    '2026-07-01', 'MANUAL-REVIEW-1', 8000, '现金', '人工核验地址', now, now,
  ).lastInsertRowid)
  const crossModuleDepositId = Number(insertDeposit.run(
    '2026-07-02', 'CROSS-MODULE-1', 5000, '农业银行', '重复使用地址', now, now,
  ).lastInsertRowid)

  const accountEntryId = Number(db.prepare(`
    INSERT INTO account_entries(
      sync_key, date, direction, entry_type, subject, payment_method,
      order_amount_cents, settlement_deposit_id, deposit_deduction_cents, write_off_amount_cents,
      amount_cents, remark, created_at, updated_at
    ) VALUES (
      'audit-account-entry', '2026-07-03', 'INCOME', '销售单', '审计结算流水', '农业银行',
      10000, ?, 5000, 0, 5000, '', ?, ?
    )
  `).run(crossModuleDepositId, now, now).lastInsertRowid)

  db.prepare(`
    INSERT INTO debt_customers(type, name, phone, remark, status, created_at)
    VALUES ('INDIVIDUAL', '审计客户', '', '', 'ACTIVE', ?)
  `).run(now)
  const ledgerId = Number(db.prepare(`
    INSERT INTO debt_ledgers(customer_id, address, recipient, recipient_phone, status, created_at, remark)
    VALUES (1, '审计欠款地址', '', '', 'ACTIVE', ?, '')
  `).run(now).lastInsertRowid)
  const legacyCandidateId = Number(db.prepare(`
    INSERT INTO debt_transactions(
      ledger_id, type, amount_cents, date, order_no, method, deposit_order_no, deposit_id,
      source_type, source_key, remark, balance_cents, created_at, deleted_at
    ) VALUES (?, 'PAYMENT', 8000, '2026-07-04', NULL, '现金', 'MANUAL-REVIEW-1', NULL,
      '', '', '旧版定金抵扣候选', 0, ?, '')
  `).run(ledgerId, now).lastInsertRowid)
  const linkedDebtTransactionId = Number(db.prepare(`
    INSERT INTO debt_transactions(
      ledger_id, type, amount_cents, date, order_no, method, deposit_order_no, deposit_id,
      source_type, source_key, remark, balance_cents, created_at, deleted_at
    ) VALUES (?, 'PAYMENT', 5000, '2026-07-05', NULL, '农业银行', 'CROSS-MODULE-1', ?,
      '', '', '正式定金抵扣', 0, ?, '')
  `).run(ledgerId, crossModuleDepositId, now).lastInsertRowid)

  const report = buildAccountConsistencyReport(db, {
    generatedAt: '2026-07-21T10:00:00.000Z',
    sourceDatabase: 'audit-test.db',
  })
  assert.equal(report.consistency.crossModuleDepositApplications, 1)
  assert.equal(report.summary.deterministicIssueCount, 1)
  assert.equal(report.summary.untraceableDeductedDepositCount, 1)
  assert.deepEqual(report.summary.manualReviewBreakdown, {
    withLegacyDebtCandidates: 1,
    withoutLegacyDebtCandidates: 0,
  })
  assert.deepEqual(report.summary.deductedDepositTraceability, {
    total: 2,
    accountSettlement: 0,
    debtTransaction: 0,
    salesOrder: 0,
    crossModule: 1,
    untraceable: 1,
  })
  assert.equal(report.summary.constraintMigrationStatus, 'BLOCKED_BY_DATA')
  assert.equal(report.execution.sourceModified, false)
  assert.equal(report.migrationExecution.status, 'NOT_RUN')

  const crossModuleIssue = report.deterministicIssues.find(issue => issue.code === 'crossModuleDepositApplications')
  assert.ok(crossModuleIssue)
  assert.deepEqual(crossModuleIssue.recordRefs.accountEntryIds, [accountEntryId])
  assert.deepEqual(crossModuleIssue.recordRefs.depositIds, [crossModuleDepositId])
  assert.deepEqual(crossModuleIssue.recordRefs.debtTransactionIds, [linkedDebtTransactionId])

  const reviewItem = report.manualReview.untraceableDeductedDeposits[0]
  assert.equal(reviewItem.deposit.id, manualReviewDepositId)
  assert.equal(reviewItem.settlementEntries.length, 0)
  assert.equal(reviewItem.debtTransactions.length, 0)
  assert.deepEqual(reviewItem.legacyDebtCandidates.map(item => item.id), [legacyCandidateId])
  assert.match(reviewItem.reviewReason, /缺少 deposit_id/)

  const markdown = formatAccountConsistencyReportMarkdown(report)
  assert.match(markdown, /账户流水与定金一致性审计报告/)
  assert.match(markdown, new RegExp(`\\| ${manualReviewDepositId} \\|`))
  assert.match(markdown, new RegExp(`旧欠款候选 ID`))
  assert.match(markdown, /当前数据库创建时已使用整数分结构/)

  console.log('账户一致性审计明细与人工核验报告测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
