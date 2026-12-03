/**
 * 销售出库单的定金抵扣（db/salesDeposit.ts）。
 *
 * 守住的约束：
 * · 整笔抵扣：金额以定金记录为准，定金比单据金额大就存不进去
 * · 存草稿时就占用（已抵扣），去掉这一行 / 删除草稿 / 作废草稿时释放回待抵扣
 * · 同一笔定金不能被两张单、或被销售单和每日流水同时占用
 * · 红冲已过账的单时释放；冲销单照抄金额但不带定金关联
 * · 退货单不能挂定金；「定金抵扣」不能加进费用名称字典
 * · 一致性审计把销售单算作定金的合法占用方
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { buildAccountConsistencyReport } from './account-consistency-report'
import {
  addSalesFeeName,
  createDebtCustomer,
  createDebtLedger,
  createDepositRecord,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  deleteSalesOrder,
  getDefaultWarehouseId,
  getDepositRecord,
  getSalesOrder,
  getSalesOrders,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  reverseSalesOrder,
  updateSalesOrder,
  voidSalesOrder,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-deposit-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), `期望错误包含「${fragment}」，实际是「${error.message}」`)
    return true
  })
}

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

try {
  console.log('--- 销售单定金抵扣测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales-deposit.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: today, type: 'PURCHASE_IN', goodsId: tile.id,
    colorCode: '2605', qty: 500, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 9101,
  })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
  const newDeposit = (orderNo: string, amount: number) => createDepositRecord(database, {
    date: today, orderNo, depositAmount: amount, paymentMethod: '微信',
    address: '城东工地 3 号楼', contact: '唐老师', contactPhone: '', remark: '', status: 'PENDING_DEDUCTION',
  })
  const statusOf = (id: number) => getDepositRecord(database, id).status
  const items = [{ goodsId: tile.id, colorCode: '2605', qty: 100, priceCents: 500 }] // 货款 500

  /* ── 1. 存草稿即占用，金额以定金为准 ─────────────────────── */
  const d1 = newDeposit('DJ-001', 200)
  const draft = createSalesOrder(database, {
    date: today, ledgerId: ledger.id, items,
    fees: [{ name: '随便写', amountCents: -1, depositId: d1.id }],
  })
  assert.equal(draft.totalCents, 30000, '货款 500 − 定金 200')
  assert.deepEqual(draft.fees, [{ name: '定金抵扣', amountCents: -20000, depositId: d1.id, depositOrderNo: 'DJ-001', depositAddress: '城东工地 3 号楼' }],
    '名称、金额以定金记录为准，不信前端传的')
  assert.equal(statusOf(d1.id), 'DEDUCTED', '存草稿时就占用')
  const listWithDeposit = getSalesOrders(database, { page: 1, pageSize: 25 })
  assert.ok(!Array.isArray(listWithDeposit))
  assert.deepEqual(listWithDeposit.rows.find(row => row.id === draft.id)?.fees, [{ name: '定金抵扣', amountCents: -20000 }], '列表携带定金抵扣名称及金额')

  // 别的单不能再用
  expectError(() => createSalesOrder(database, {
    date: today, ledgerId: ledger.id, items, fees: [{ name: '定金抵扣', amountCents: -20000, depositId: d1.id }],
  }), '已被')
  expectError(() => updateSalesOrder(database, draft.id, {
    fees: [{ name: '定金抵扣', amountCents: -20000, depositId: d1.id }, { name: '定金抵扣', amountCents: -20000, depositId: d1.id }],
  }), '不能抵扣两次')

  // 不传 fees 不动；去掉这一行就释放
  updateSalesOrder(database, draft.id, { remark: '改备注' })
  assert.equal(statusOf(d1.id), 'DEDUCTED')
  updateSalesOrder(database, draft.id, { fees: [] })
  assert.equal(statusOf(d1.id), 'PENDING_DEDUCTION', '从草稿里去掉定金抵扣即释放')

  /* ── 2. 定金比单据金额大：整笔抵扣，存不进去，也不会占用 ───── */
  const big = newDeposit('DJ-BIG', 800)
  expectError(() => updateSalesOrder(database, draft.id, {
    fees: [{ name: '定金抵扣', amountCents: -80000, depositId: big.id }],
  }), '超过了本单金额')
  assert.equal(statusOf(big.id), 'PENDING_DEDUCTION', '校验失败整个事务回滚，定金没被占用')

  /* ── 3. 换一笔：旧的释放、新的占用 ────────────────────────── */
  const d2 = newDeposit('DJ-002', 100)
  updateSalesOrder(database, draft.id, { fees: [{ name: '定金抵扣', amountCents: -20000, depositId: d1.id }] })
  updateSalesOrder(database, draft.id, { fees: [{ name: '定金抵扣', amountCents: -10000, depositId: d2.id }] })
  assert.equal(statusOf(d1.id), 'PENDING_DEDUCTION')
  assert.equal(statusOf(d2.id), 'DEDUCTED')

  /* ── 4. 删除 / 作废草稿释放 ──────────────────────────────── */
  deleteSalesOrder(database, draft.id)
  assert.equal(statusOf(d2.id), 'PENDING_DEDUCTION', '删除草稿释放')
  const toVoid = createSalesOrder(database, { date: today, ledgerId: ledger.id, items, fees: [{ name: '定金抵扣', amountCents: 0, depositId: d2.id }] })
  assert.equal(statusOf(d2.id), 'DEDUCTED')
  voidSalesOrder(database, toVoid.id)
  assert.equal(statusOf(d2.id), 'PENDING_DEDUCTION', '作废草稿释放')

  /* ── 5. 过账后保持占用；审计认销售单这个占用方 ─────────────── */
  const sale = createSalesOrder(database, { date: today, ledgerId: ledger.id, items, fees: [{ name: '定金抵扣', amountCents: 0, depositId: d1.id }] })
  const posted = postSalesOrder(database, sale.id).order
  assert.equal(posted.totalCents, 30000)
  assert.equal(statusOf(d1.id), 'DEDUCTED')
  const report = buildAccountConsistencyReport(database)
  assert.equal(report.summary.deductedDepositTraceability.salesOrder, 1)
  assert.equal(report.summary.deductedDepositTraceability.untraceable, 0)

  /* ── 6. 红冲释放；冲销单照抄金额、不带定金 ────────────────── */
  const { reversal } = reverseSalesOrder(database, sale.id, { reason: '开错客户' })
  assert.equal(reversal.totalCents, 30000)
  assert.deepEqual(getSalesOrder(database, reversal.id).fees, [{ name: '定金抵扣', amountCents: -20000 }])
  assert.equal(statusOf(d1.id), 'PENDING_DEDUCTION', '红冲后定金回到待抵扣')
  // 放回去之后能再被别的单用（原单的费用行留着 deposit_id 作历史，不算占用）
  const again = createSalesOrder(database, { date: today, ledgerId: ledger.id, items, fees: [{ name: '定金抵扣', amountCents: 0, depositId: d1.id }] })
  assert.equal(statusOf(d1.id), 'DEDUCTED')
  deleteSalesOrder(database, again.id)

  /* ── 6.5 定金全额抵扣使应付金额为 0：过账后付款状态为已付清 ───── */
  const fullDeposit = newDeposit('DJ-FULL', 500)
  const fullDraft = createSalesOrder(database, {
    date: today, ledgerId: ledger.id, items,
    fees: [{ name: '定金抵扣', amountCents: 0, depositId: fullDeposit.id }],
  })
  assert.equal(fullDraft.totalCents, 0)
  assert.equal(fullDraft.debtState, 'na', '定金全额抵扣的草稿未过账时仍为 na')
  const fullPosted = postSalesOrder(database, fullDraft.id).order
  assert.equal(fullPosted.totalCents, 0)
  assert.equal(fullPosted.depositCents, 50000)
  assert.equal(fullPosted.debtState, 'paid', '定金全额抵扣致应付金额为 0 的已过账销售单状态为 paid（已付清）')

  /* ── 7. 退货单不能挂定金；保留名不能进字典 ─────────────────── */
  postSalesOrder(database, createSalesOrder(database, { date: today, ledgerId: ledger.id, items }).id)
  expectError(() => createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 500 }],
    fees: [{ name: '定金抵扣', amountCents: -10000, depositId: d2.id }],
  }), '只有销售出库单')
  expectError(() => addSalesFeeName(database, '定金抵扣'), '内置')

  console.log('销售单定金抵扣测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
