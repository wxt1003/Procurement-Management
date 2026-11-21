import assert from 'node:assert/strict'
import { isDepositDeductionTx, debtTransactionMetaText } from './ledgerPresentation'
import type { DebtTransaction } from '../types'

// Case 1: Normal DEBT transaction displays orderNo or '欠款记录'
const debtTx1: DebtTransaction = {
  id: 1,
  version: 1,
  ledgerId: 10,
  type: 'DEBT',
  amount: 500,
  date: '2026-08-01',
  orderNo: 'XSCKD-20260801-0001',
  balance: 500,
}
assert.equal(debtTransactionMetaText(debtTx1), 'XSCKD-20260801-0001')
assert.equal(isDepositDeductionTx(debtTx1), false)

const debtTx2: DebtTransaction = {
  id: 2,
  version: 1,
  ledgerId: 10,
  type: 'DEBT',
  amount: 200,
  date: '2026-08-02',
  balance: 700,
}
assert.equal(debtTransactionMetaText(debtTx2), '欠款记录')

// Case 2: Normal PAYMENT transaction displays payment method or '收款记录'
const paymentTx1: DebtTransaction = {
  id: 3,
  version: 1,
  ledgerId: 10,
  type: 'PAYMENT',
  amount: 300,
  date: '2026-08-03',
  method: '农业银行',
  balance: 400,
}
assert.equal(debtTransactionMetaText(paymentTx1), '农业银行')
assert.equal(isDepositDeductionTx(paymentTx1), false)

const paymentTx2: DebtTransaction = {
  id: 4,
  version: 1,
  ledgerId: 10,
  type: 'PAYMENT',
  amount: 100,
  date: '2026-08-04',
  balance: 300,
}
assert.equal(debtTransactionMetaText(paymentTx2), '收款记录')

// Case 3: Deposit deduction PAYMENT transaction (with depositId or depositOrderNo) displays '定金抵扣'
const depositDeductionTx1: DebtTransaction = {
  id: 5,
  version: 1,
  ledgerId: 10,
  type: 'PAYMENT',
  amount: 200,
  date: '2026-08-05',
  method: '农业银行', // Original payment method on deposit record
  depositId: 12,
  depositOrderNo: 'DJ20260801001',
  remark: '订单号：DJ20260801001',
  balance: 100,
}
assert.equal(isDepositDeductionTx(depositDeductionTx1), true)
assert.equal(debtTransactionMetaText(depositDeductionTx1), '定金抵扣')

const depositDeductionTx2: DebtTransaction = {
  id: 6,
  version: 1,
  ledgerId: 10,
  type: 'PAYMENT',
  amount: 100,
  date: '2026-08-06',
  method: '定金抵扣',
  balance: 0,
}
assert.equal(isDepositDeductionTx(depositDeductionTx2), true)
assert.equal(debtTransactionMetaText(depositDeductionTx2), '定金抵扣')

console.log('欠款账本流水明细定金抵扣文案展示规则测试通过')
