/**
 * 销售单据费用：名称字典 + 出库 / 退货 / 红冲上的费用行。
 *
 * 守住的约束：
 * · 合计 = 货款 + 费用，费用可正可负，但合计不能被扣成负数
 * · 费用名称只能从字典里选；被单据用过的名称不能删
 * · 退货单的费用按退货方向计入退款合计；红冲整单照抄原单费用，两张单对得上
 * · 费用计入本月销售额（出库加、退货减）
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addSalesFeeName,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  deleteSalesFeeName,
  getDefaultWarehouseId,
  getSalesFeeNameUsageMap,
  getSalesFeeNames,
  getSalesOrder,
  getSalesOrders,
  getSalesStats,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  reorderSalesFeeNames,
  reverseSalesOrder,
  updateSalesOrder,
  updateSalesReturn,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-fee-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string, message?: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), message ?? `期望错误包含「${fragment}」，实际是「${error.message}」`)
    return true
  })
}

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

try {
  console.log('--- 销售单据费用测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales-fee.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()

  /* ── 1. 名称字典 ─────────────────────────────────────────── */
  assert.deepEqual(getSalesFeeNames(database), [], '不预置默认值')
  addSalesFeeName(database, '运费')
  addSalesFeeName(database, ' 搬运费 ')
  addSalesFeeName(database, '优惠')
  assert.deepEqual(getSalesFeeNames(database), ['运费', '搬运费', '优惠'], '名字去掉首尾空格')
  expectError(() => addSalesFeeName(database, '运费'), '已存在')
  expectError(() => addSalesFeeName(database, '  '), '不能为空')
  assert.deepEqual(reorderSalesFeeNames(database, ['优惠', '运费']), ['优惠', '运费', '搬运费'], '漏掉的补到末尾')

  /* ── 2. 出库单：合计 = 货款 + 费用 ─────────────────────────── */
  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: today, type: 'PURCHASE_IN', goodsId: tile.id,
    colorCode: '2605', qty: 500, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 9001,
  })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })

  const statsBefore = getSalesStats(database)
  const draft = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 100, priceCents: 500 }],
    fees: [{ name: '运费', amountCents: 8000 }, { name: '优惠', amountCents: -3000 }],
  })
  assert.equal(draft.feeCents, 5000)
  assert.equal(draft.totalCents, 55000, '货款 500 + 运费 80 − 优惠 30')
  assert.deepEqual(draft.fees, [{ name: '运费', amountCents: 8000 }, { name: '优惠', amountCents: -3000 }], '按录入顺序返回')
  const draftPage = getSalesOrders(database, { page: 1, pageSize: 25 })
  assert.ok(!Array.isArray(draftPage))
  assert.deepEqual(draftPage.rows.find(row => row.id === draft.id)?.fees, draft.fees, '分页列表带出逐项费用')
  updateSalesOrder(database, draft.id, { fees: [{ name: '运费', amountCents: 3000 }, { name: '优惠', amountCents: -3000 }] })
  const zeroFeeOrders = getSalesOrders(database)
  assert.ok(Array.isArray(zeroFeeOrders))
  assert.equal(zeroFeeOrders.find(row => row.id === draft.id)?.fees?.length, 2, '费用相抵为零仍保留明细')

  // 不传 fees = 不改；传空数组 = 清空
  const kept = updateSalesOrder(database, draft.id, { remark: '改个备注' })
  assert.equal(kept.fees?.length, 2, '不传 fees 不动已有费用')
  const cleared = updateSalesOrder(database, draft.id, { fees: [] })
  assert.equal(cleared.feeCents, 0)
  assert.equal(cleared.totalCents, 50000)
  const clearedList = getSalesOrders(database)
  assert.ok(Array.isArray(clearedList))
  assert.deepEqual(clearedList.find(row => row.id === draft.id)?.fees, [], '无费用返回空数组')

  expectError(() => updateSalesOrder(database, draft.id, { fees: [{ name: '上楼费', amountCents: 100 }] }), '不存在')
  expectError(() => updateSalesOrder(database, draft.id, { fees: [{ name: '运费', amountCents: 0 }] }), '不能为 0')
  expectError(() => updateSalesOrder(database, draft.id, { fees: [{ name: '', amountCents: 100 }] }), '请选择费用名称')
  expectError(
    () => updateSalesOrder(database, draft.id, { fees: [{ name: '优惠', amountCents: -60000 }] }),
    '负数',
    '费用扣减后合计不能为负',
  )
  assert.equal(getSalesOrder(database, draft.id).totalCents, 50000, '校验失败整个事务回滚')

  updateSalesOrder(database, draft.id, { fees: [{ name: '运费', amountCents: 8000 }] })
  const posted = postSalesOrder(database, draft.id).order
  assert.equal(posted.totalCents, 58000)
  assert.equal(getSalesStats(database).monthAmountCents - statsBefore.monthAmountCents, 58000, '费用计入本月销售额')

  /* ── 3. 被用过的名称不能删 ─────────────────────────────────── */
  const usage = getSalesFeeNameUsageMap(database)
  assert.equal(usage['运费'].inUse, true)
  assert.equal(usage['搬运费'].inUse, false)
  expectError(() => deleteSalesFeeName(database, '运费'), '已被使用')
  deleteSalesFeeName(database, '搬运费')
  assert.deepEqual(getSalesFeeNames(database), ['优惠', '运费'])

  /* ── 4. 退货单：费用按退货方向计入退款 ─────────────────────── */
  addSalesFeeName(database, '退货运费')
  const returnDraft = createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 500 }],
    fees: [{ name: '退货运费', amountCents: -1500 }],
  })
  assert.equal(returnDraft.feeCents, -1500)
  assert.equal(returnDraft.totalCents, 3500, '退款 50 − 退货运费 15')
  const returnPage = getSalesOrders(database, { docType: 'RETURN', page: 1, pageSize: 25 })
  assert.ok(!Array.isArray(returnPage))
  assert.deepEqual(returnPage.rows[0]?.fees, returnDraft.fees, '退货列表带出退款扣减费用')
  const returnKept = updateSalesReturn(database, returnDraft.id, {
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 20, priceCents: 500 }],
  })
  assert.equal(returnKept.totalCents, 8500, '只改明细时费用保留，合计重算')
  expectError(
    () => updateSalesReturn(database, returnDraft.id, { fees: [{ name: '退货运费', amountCents: -20000 }] }),
    '负数',
  )
  const statsBeforeReturn = getSalesStats(database)
  postSalesOrder(database, returnDraft.id)
  assert.equal(statsBeforeReturn.monthAmountCents - getSalesStats(database).monthAmountCents, 8500, '退货按含费用的退款减销售额')

  /* ── 5. 红冲整单照抄费用 ───────────────────────────────────── */
  const second = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 500 }],
    fees: [{ name: '运费', amountCents: 2000 }],
  })
  postSalesOrder(database, second.id)
  const { reversal } = reverseSalesOrder(database, second.id, { reason: '开错客户' })
  assert.equal(reversal.totalCents, 7000)
  assert.equal(reversal.feeCents, 2000)
  assert.deepEqual(getSalesOrder(database, reversal.id).fees, [{ name: '运费', amountCents: 2000 }])
  const reversalList = getSalesOrders(database, { docType: 'REVERSAL' })
  assert.ok(Array.isArray(reversalList))
  assert.deepEqual(reversalList.find(row => row.id === reversal.id)?.fees, [{ name: '运费', amountCents: 2000 }])

  console.log('销售单据费用测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
