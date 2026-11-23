import assert from 'node:assert/strict'
import { createDebtCustomer, createDebtLedger, getAccountPaymentReminders, openAppDatabase } from './db'
import { linkExactDebtReceiptBatch, previewDebtReceiptBatchReview } from './db/money/debtReceiptBatchReview'

const db = openAppDatabase(':memory:')
try {
  const customer = createDebtCustomer(db, { name: '收款批量复核测试' })
  const ledger = createDebtLedger(db, { customerId: customer.id, address: '测试地址' })
  const date = '2026-11-21'
  const entry = db.prepare(`
    INSERT INTO account_entries(sync_key, date, direction, entry_type, debt_ledger_id, amount_cents, payment_method, remark, created_at, updated_at)
    VALUES (?, ?, 'INCOME', '欠款入账', ?, ?, '微信', ?, ?, ?)
  `)
  const payment = db.prepare(`
    INSERT INTO debt_transactions(ledger_id, type, date, amount_cents, method, receipt_review_key, remark, balance_cents, created_at)
    VALUES (?, 'PAYMENT', ?, ?, '微信', ?, ?, -50000, ?)
  `)
  const addAccount = (key: string, cents: number, remark = '') => entry.run(key, date, ledger.id, cents, remark, date, date)
  const addPayment = (cents: number, key = '', remark = '', payDate = date) =>
    Number(payment.run(ledger.id, payDate, cents, key, remark, date).lastInsertRowid)
  addAccount('historical', 12000, '流水备注')
  const historical = addPayment(12000, 'historical', '旧账本备注')
  addAccount('unlinked', 15000)
  const unlinked = addPayment(15000)
  addAccount('duplicate-a', 3000)
  addAccount('duplicate-b', 3000)
  addPayment(3000)
  addAccount('wrong-source', 4000)
  addPayment(4000, 'other-source')
  addAccount('wrong-date', 5000)
  addPayment(5000, 'wrong-date', '', '2026-11-20')
  addAccount('different-remark', 6000, '转账一')
  addPayment(6000, '', '转账二')

  const ledgerAmounts = () => db.prepare('SELECT id, amount_cents, date, method, balance_cents, remark FROM debt_transactions ORDER BY id').all()
  const before = ledgerAmounts()
  const preview = previewDebtReceiptBatchReview(db)
  assert.deepEqual(preview.eligible.map(row => row.transactionId), [historical, unlinked])
  assert.equal(preview.manual.filter(row => row.reason.includes('多笔')).length, 2)
  assert.equal(preview.manual.length, 5)
  assert.deepEqual(preview.manual.find(row => row.syncKey === 'wrong-date')?.ledgerCandidates[0].differences, ['日期'])
  assert.throws(() => linkExactDebtReceiptBatch(db, [
    preview.eligible[0], { ...preview.eligible[1], transactionVersion: 100 },
  ]), /已变更/)
  assert.deepEqual(previewDebtReceiptBatchReview(db), preview, '任一版本不符时整批回滚')
  linkExactDebtReceiptBatch(db, preview.eligible)
  assert.deepEqual(ledgerAmounts(), before)
  assert.equal(previewDebtReceiptBatchReview(db).eligible.length, 0)
  assert.equal(getAccountPaymentReminders(db).filter(row => row.action === 'CREATE_PAYMENT').length, 5)
  console.log('批量收款复核的唯一匹配、原账保留与整批回滚测试通过')
} finally {
  db.close()
}
