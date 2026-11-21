import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createDebtCustomer, createDebtLedger, openAppDatabase } from './db'
import { getDailyRepayment } from './db/money/dailyRepayment'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'daily-repayment-'))
const db = openAppDatabase(path.join(tempDir, 'report.db'))
const DAY = '2027-03-10'
const PREV = '2027-03-09'
const customer = createDebtCustomer(db, { name: '回款核对客户', type: 'INDIVIDUAL' })
const ledgerA = createDebtLedger(db, { customerId: customer.id, address: '甲工地' })
const ledgerB = createDebtLedger(db, { customerId: customer.id, address: '乙工地' })

function account(key: string, cents: number, options: { date?: string; method?: string; ledgerId?: number | null; ignored?: boolean } = {}) {
  db.prepare(`INSERT INTO account_entries
    (sync_key, date, direction, entry_type, subject, payment_method, amount_cents, debt_ledger_id, created_at, updated_at, payment_reminder_ignored_at)
    VALUES (?, ?, ?, '欠款入账', '甲工地', ?, ?, ?, ?, ?, ?)`)
    .run(key, options.date ?? DAY, cents < 0 ? 'EXPENSE' : 'INCOME', options.method ?? '微信', cents,
      options.ledgerId === undefined ? ledgerA.id : options.ledgerId, DAY, DAY, options.ignored ? DAY : '')
}
function payment(cents: number, key = '', options: {
  date?: string; method?: string; ledgerId?: number; deleted?: boolean; ignored?: boolean
  sourceType?: string; reviewKey?: string; type?: string; depositId?: number; reason?: string; remark?: string
} = {}) {
  db.prepare(`INSERT INTO debt_transactions
    (ledger_id, type, amount_cents, date, method, source_type, source_key, receipt_review_key, created_at, deleted_at, reviewed_at, deposit_id, write_off_reason, remark)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(options.ledgerId ?? ledgerA.id, options.type ?? 'PAYMENT', cents, options.date ?? DAY, options.method ?? '微信',
      options.sourceType ?? (key ? 'LINKED_DEBT_RECEIPT' : ''), key, options.reviewKey ?? '', DAY, options.deleted ? DAY : '', options.ignored ? DAY : '', options.depositId ?? null,
      options.reason ?? '', options.remark ?? '')
}

try {
  const empty = getDailyRepayment(db, DAY)
  assert.equal(empty.amount, 0)
  assert.equal(empty.count, 0)
  assert.deepEqual(empty.reconciliation.differences, [])
  account('matched', 10000); payment(10000, 'matched')
  account('account-only', 20000)
  payment(30000)
  account('amount-diff', 40000); payment(35000, 'amount-diff')
  account('date-diff', 50000); payment(50000, 'date-diff', { date: PREV })
  account('method-diff', 60000); payment(60000, 'method-diff', { method: '现金' })
  account('address-diff', 70000); payment(70000, 'address-diff', { ledgerId: ledgerB.id })
  account('duplicate-link', 80000)
  payment(50000, 'duplicate-link')
  payment(30000, '', { reviewKey: 'duplicate-link' })
  // 相同地址、金额不是关联凭证，不能把两笔钱猜成同一笔。
  account('same-amount', 90000); payment(90000)
  payment(100000, 'missing-account')
  account('deleted-payment', 110000); payment(110000, 'deleted-payment', { deleted: true })
  account('ignored-account', 120000, { ignored: true })
  payment(130000, '', { ignored: true })
  account('refund', -5000)
  account('zero', 0)
  const depositId = Number(db.prepare(`INSERT INTO deposit_records
    (date, order_no, deposit_amount_cents, payment_method, status, created_at, updated_at)
    VALUES (?, 'DJ-REPORT', 1000, '微信', 'DEDUCTED', ?, ?)`).run(DAY, DAY, DAY).lastInsertRowid)
  payment(1000, '', { depositId })
  payment(2000, '', { method: '定金抵扣' })
  payment(3000, 'legacy:deposit', { sourceType: 'ACCOUNT_ENTRY' })
  payment(4000, '', { type: 'WRITE_OFF', reason: '抹零', remark: '结清尾款' })
  payment(5000, '', { method: '优惠' })
  payment(6000, 'legacy:writeoff', { sourceType: 'ACCOUNT_ENTRY' })
  payment(7000, '', { method: '定金抵扣', deleted: true })
  payment(8000, '', { type: 'WRITE_OFF', date: '2027-03-12' })
  payment(-9000, '', { method: '定金抵扣' })
  payment(-6000)
  const before = db.prepare('SELECT total_changes() AS n').get() as { n: number }
  const result = getDailyRepayment(db, DAY)
  const after = db.prepare('SELECT total_changes() AS n').get() as { n: number }
  assert.equal(after.n, before.n, '日报核对只读，不自动配对或补写账目')
  assert.equal(result.amount, 6710, '每日流水正数欠款入账加账本定金抵扣、减免；不含退款、删除和其他日期记录')
  assert.equal(result.count, 16)
  assert.deepEqual(result.nonCashRows, [
    { kind: '定金抵扣', detail: '甲工地', method: '定金抵扣', amount: 10 },
    { kind: '定金抵扣', detail: '甲工地', method: '定金抵扣', amount: 20 },
    { kind: '定金抵扣', detail: '甲工地', method: '定金抵扣', amount: 30 },
    { kind: '抹零', detail: '甲工地（结清尾款）', method: '抹零', amount: 40 },
    { kind: '优惠', detail: '甲工地', method: '优惠', amount: 50 },
    { kind: '减免', detail: '甲工地', method: '减免', amount: 60 },
  ], '支持定金关联、旧版付款方式与来源后缀，保留地址和备注且每笔只显示一次')
  const summary = result.reconciliation
  assert.deepEqual([summary.matchedAmount, summary.matchedCount], [100, 1])
  assert.deepEqual([summary.pendingLedgerAmount, summary.pendingLedgerCount], [3400, 4])
  assert.deepEqual([summary.pendingAccountAmount, summary.pendingAccountCount], [3500, 4])
  assert.deepEqual([summary.mismatchAmount, summary.mismatchCount], [3000, 5])
  assert.equal(summary.matchedAmount + summary.pendingLedgerAmount + summary.mismatchAmount + 210, result.amount)
  assert.equal(summary.refundAmount, 50)
  assert.equal(summary.depositOffsetAmount, 60)
  assert.equal(summary.differences.length, 13)
  const detail = (key: string) => summary.differences.find(row => row.accountId !== null && row.detail.includes(key))
  assert.ok(detail('金额不一致'))
  assert.ok(detail('日期不一致'))
  assert.ok(detail('付款方式不一致'))
  assert.ok(detail('地址不一致'))
  assert.ok(detail('多笔账本'))
  assert.equal(summary.differences.filter(row => row.ignored).length, 2, '忽略只关闭提醒，不掩盖报表差异')
  const priorDay = getDailyRepayment(db, PREV)
  assert.equal(priorDay.amount, 0)
  assert.equal(priorDay.reconciliation.mismatchCount, 1, '跨日已关联记录在两天都显示日期差异')
  assert.equal(priorDay.reconciliation.pendingAccountCount, 0, '跨日关联不是缺失记录')
  const nonCashOnly = getDailyRepayment(db, '2027-03-12')
  assert.equal(nonCashOnly.amount, 80, '只有账本减免、没有资金流水的日期也显示回款合计')
  assert.equal(nonCashOnly.count, 1)
  assert.deepEqual(nonCashOnly.reconciliation.differences, [], '减免无需补每日流水，不阻止日报输出')
  payment(20000, 'account-only')
  const linked = getDailyRepayment(db, DAY)
  assert.equal(linked.amount, result.amount, '账本补录关联后不会重复计算资金回款')
  assert.equal(linked.reconciliation.matchedAmount, 300)
  assert.equal(linked.reconciliation.pendingLedgerAmount, 3200)
  account('unassigned', 400, { date: '2027-03-11', ledgerId: null })
  const unassigned = getDailyRepayment(db, '2027-03-11')
  assert.equal(unassigned.amount, 4, '未指定地址的资金回款也不能被 JOIN 过滤掉')
  assert.equal(unassigned.reconciliation.pendingLedgerAmount, 4)
  assert.equal(unassigned.reconciliation.differences[0].ledgerId, 0)
  assert.match(unassigned.reconciliation.differences[0].detail, /未指定地址/)
  console.log('日报资金回款与双向差异核对测试通过')
} finally {
  db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
