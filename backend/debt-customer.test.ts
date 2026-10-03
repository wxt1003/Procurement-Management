/**
 * 客户一次建档（快速建档 / 详细建档页 / 开单现场建档共用）。
 *
 * 守住的约束：
 * · 客户 + 首个地址一个事务；失败不留下半截档案
 * · 电话必填，且不能与已有客户重复（避免同一客户的欠款拆在几个档案里）；报错带上已有客户
 * · 改电话时才查重，存量里的重复老档案不影响改其它资料
 * · 同一客户名下不能有相同地址
 * · 类型缺省个人，零售客户要显式选；不认识的类型拒绝
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtCustomer,
  createDebtCustomerWithLedger,
  createDebtLedger,
  createDebtTransaction,
  getDebtCustomers,
  getDebtLedgersByCustomer,
  openAppDatabase,
  updateDebtCustomer,
  updateDebtLedger,
  type AppDatabase,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-debt-customer-'))
let db: AppDatabase | null = null

function expectError(fn: () => unknown, check: (error: any) => boolean, label: string) {
  assert.throws(fn, error => check(error), label)
}

try {
  console.log('--- 客户一次建档测试 ---')
  db = openAppDatabase(path.join(tempDir, 'debt-customer.db'))
  const database = db

  /* ── 1. 正常建档 ─────────────────────────────────────────── */
  const first = createDebtCustomerWithLedger(database, {
    name: ' 王师傅 ', phone: ' 13900000001 ', address: ' 南湖路 8 号 ',
    recipient: '王工', recipientPhone: '13900000002', remark: '老客户介绍', ledgerRemark: '月底结账',
  })
  assert.equal(first.customer.name, '王师傅')
  assert.equal(first.customer.phone, '13900000001')
  assert.equal(first.customer.type, 'INDIVIDUAL', '类型缺省个人')
  assert.equal(first.customer.remark, '老客户介绍')
  assert.equal(first.customer.activeLedgers, 1)
  assert.equal(first.ledger?.address, '南湖路 8 号')
  assert.equal(first.ledger?.recipient, '王工')
  assert.equal(first.ledger?.remark, '月底结账', '备注写到账本备注')

  const retail = createDebtCustomerWithLedger(database, { type: 'RETAIL', name: '李姐', phone: '13900000003', address: '西街 1 号' })
  assert.equal(retail.customer.type, 'RETAIL', '零售客户可以显式选')

  const noAddress = createDebtCustomerWithLedger(database, { name: '只建客户', phone: '13900000004' })
  assert.equal(noAddress.ledger, null, '没传地址就只建客户')
  assert.equal(noAddress.customer.activeLedgers, 0)

  /* ── 2. 校验 ─────────────────────────────────────────────── */
  const countBefore = getDebtCustomers(database, { includeInactive: true }).length
  expectError(() => createDebtCustomerWithLedger(database, { name: '', phone: '13900000005', address: 'x' }),
    e => /名称/.test(e.message), '缺名称')
  expectError(() => createDebtCustomerWithLedger(database, { name: '没电话', address: 'x' }),
    e => /电话/.test(e.message) && e.statusCode === 422, '缺电话')
  expectError(() => createDebtCustomerWithLedger(database, { type: 'VIP', name: '怪类型', phone: '13900000006', address: 'x' }),
    e => /客户类型/.test(e.message), '类型不认识')
  assert.equal(getDebtCustomers(database, { includeInactive: true }).length, countBefore, '校验失败不建档')

  /* ── 3. 电话查重 ─────────────────────────────────────────── */
  expectError(() => createDebtCustomerWithLedger(database, { name: '另一个王', phone: '13900000001', address: '别处' }),
    e => e.statusCode === 409 && e.code === 'CUSTOMER_PHONE_DUPLICATE'
      && e.details.customerId === first.customer.id && e.details.customerName === '王师傅',
    '电话重复 → 409，带上已有客户')
  assert.equal(getDebtCustomers(database, { includeInactive: true }).length, countBefore, '重复时不留半截档案')
  expectError(() => createDebtCustomer(database, { name: '直接建', phone: '13900000001' }),
    e => e.code === 'CUSTOMER_PHONE_DUPLICATE', '普通建客户接口同样查重')

  /* ── 4. 改电话才查重 ─────────────────────────────────────── */
  updateDebtCustomer(database, first.customer.id, { name: '王师傅', type: 'INDIVIDUAL', phone: '13900000001', remark: '改备注' })
  expectError(() => updateDebtCustomer(database, first.customer.id, { name: '王师傅', type: 'INDIVIDUAL', phone: '13900000003' }),
    e => e.code === 'CUSTOMER_PHONE_DUPLICATE' && e.details.customerName === '李姐', '改成别人的电话被拦')
  updateDebtCustomer(database, first.customer.id, { name: '王师傅', type: 'INDIVIDUAL', phone: '13900000099' })

  // 存量里已有的重复老档案：只改备注不能被拦
  database.prepare("UPDATE debt_customers SET phone = '13900000003' WHERE id = ?").run(noAddress.customer.id)
  updateDebtCustomer(database, noAddress.customer.id, { name: '只建客户', type: 'INDIVIDUAL', phone: '13900000003', remark: '只改备注' })

  /* ── 5. 地址查重 ─────────────────────────────────────────── */
  expectError(() => createDebtLedger(database, { customerId: first.customer.id, address: '南湖路 8 号' }),
    e => e.code === 'LEDGER_ADDRESS_DUPLICATE', '同客户同地址')
  const second = createDebtLedger(database, { customerId: first.customer.id, address: '东环路仓库' })
  assert.equal(getDebtLedgersByCustomer(database, first.customer.id).length, 2)
  createDebtLedger(database, { customerId: retail.customer.id, address: '南湖路 8 号' }) // 不同客户可以同址
  expectError(() => updateDebtLedger(database, second.id, { customerId: first.customer.id, address: '南湖路 8 号' }),
    e => e.code === 'LEDGER_ADDRESS_DUPLICATE', '改成已有地址')
  updateDebtLedger(database, second.id, { customerId: first.customer.id, address: '东环路仓库', recipient: '只改收货人' })

  /* ── 6. 列表上的「最近欠款」= 最近一笔欠款流水的日期（收款不算） ── */
  const ledgerId = first.ledger!.id
  createDebtTransaction(database, { ledgerId, type: 'DEBT', amount: 100, date: '2026-09-01', orderNo: 'XSCKD-T-1' })
  createDebtTransaction(database, { ledgerId, type: 'DEBT', amount: 50, date: '2026-09-20', orderNo: 'XSCKD-T-2' })
  createDebtTransaction(database, { ledgerId, type: 'PAYMENT', amount: 30, date: '2026-09-28' })
  const listed = getDebtCustomers(database).find(c => c.id === first.customer.id)
  assert.equal(listed?.debtSince, '2026-09-01', '首次欠款不变（账龄的起点）')
  assert.equal(listed?.lastDebtDate, '2026-09-20', '最近欠款取最近一笔欠款，晚于它的收款不算')
  assert.equal(getDebtCustomers(database).find(c => c.id === retail.customer.id)?.lastDebtDate, undefined, '没有欠款流水时为空')

  console.log('客户一次建档测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
