import assert from 'node:assert/strict'
import { isDepositDeductionTx, debtTransactionMetaText, resolveActiveSalesOrderDeleteTarget } from './ledgerPresentation'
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

// Case 4: Active (non-reversed) sales order / return deletion prompt detection
assert.deepEqual(
  resolveActiveSalesOrderDeleteTarget(
    { ...debtTx1, salesOrderId: 101, salesOrderDocType: 'OUT', salesOrderActive: true },
    {
      found: true,
      order: { id: 101, orderNo: 'XSCKD-20260801-0001', docType: 'OUT', ledgerId: 10, status: 'POSTED', reversedById: 0 },
    },
  ),
  { orderId: 101, orderNo: 'XSCKD-20260801-0001', docType: 'OUT' },
  '已过账未红冲的销售出库单命中提示',
)
const returnDebtTx: DebtTransaction = {
  ...debtTx1,
  amount: -200,
  orderNo: 'XSTHD-20260801-0001',
  salesOrderId: 102,
  salesOrderDocType: 'RETURN',
  salesOrderActive: true,
}
assert.deepEqual(
  resolveActiveSalesOrderDeleteTarget(
    returnDebtTx,
    {
      found: true,
      order: { id: 102, orderNo: 'XSTHD-20260801-0001', docType: 'RETURN', ledgerId: 10, status: 'POSTED', reversedById: 0 },
    },
  ),
  { orderId: 102, orderNo: 'XSTHD-20260801-0001', docType: 'RETURN' },
  '已过账未红冲的销售退货单命中提示',
)
assert.equal(
  resolveActiveSalesOrderDeleteTarget(
    { ...debtTx1, salesOrderId: 101, salesOrderDocType: 'OUT', salesOrderActive: true },
    {
      found: true,
      order: { id: 101, orderNo: 'XSCKD-20260801-0001', docType: 'OUT', ledgerId: 10, status: 'POSTED', reversedById: 205 },
    },
  ),
  null,
  '已红冲的销售单不触发正常单提示（即使旧缓存标过 active）',
)
assert.equal(
  resolveActiveSalesOrderDeleteTarget(debtTx1, { found: false }),
  null,
  '老系统外部单号查不到本系统销售单时不触发提示',
)
assert.equal(
  resolveActiveSalesOrderDeleteTarget(
    { ...debtTx1, orderNo: '[运费]' },
    {
      found: true,
      order: { id: 101, orderNo: '[运费]', docType: 'OUT', ledgerId: 10, status: 'POSTED', reversedById: 0 },
    },
  ),
  null,
  '费用类型欠款不触发提示',
)
assert.equal(
  resolveActiveSalesOrderDeleteTarget(paymentTx1, null),
  null,
  '收款流水不触发提示',
)
assert.deepEqual(
  resolveActiveSalesOrderDeleteTarget(
    { ...debtTx1, salesOrderId: 101, salesOrderDocType: 'OUT', salesOrderActive: true },
    null,
  ),
  { orderId: 101, orderNo: 'XSCKD-20260801-0001', docType: 'OUT' },
  '实时查询失败时回退到流水自带的关联状态',
)

console.log('欠款账本流水明细定金抵扣文案展示规则测试通过')
