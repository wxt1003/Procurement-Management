/**
 * 销售统计分项 + 毛利（过账时的成本快照）。
 *
 * 守住的约束：
 * · 成本 = 过账那一刻批次的加权平均入库成本；之后再进货、价格不同，已卖出的成本不变
 * · 毛利 = (出库货款 − 退货货款) − (出库成本 − 退回货的成本)，单据费用不计
 * · 红冲单和被红冲的原单都不计入金额和毛利；单量按类型分开数，出库单含已被红冲的
 * · 找不到入库成本的行不当成 0，整行不进毛利，单独数出来
 * · 老单据（快照上线前过账的）启动时按当时的加权平均成本补快照
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addSalesFeeName,
  backfillSalesItemCosts,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  getBatchAverageCostCents,
  getDefaultWarehouseId,
  getSalesStats,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  reverseSalesOrder,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-stats-'))
let db: AppDatabase | null = null

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

try {
  console.log('--- 销售统计分项与毛利测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales-stats.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()
  let lineId = 1
  const inbound = (goodsId: number, colorCode: string, qty: number, costCents: number) => postStockMovement(database, {
    date: today, type: 'PURCHASE_IN', goodsId, colorCode, qty, costCents, warehouseId,
    sourceType: 'inbound_item', sourceLineId: lineId++,
  })

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  const noCost = createGoods(database, { code: '99999', brand: '期初', spec: '600*600', unit: '片', price: 3 })
  // 两次入库：100 片 × ¥4.00 + 100 片 × ¥5.00 → 加权平均 ¥4.50
  inbound(tile.id, '2605', 100, 400)
  inbound(tile.id, '2605', 100, 500)
  assert.equal(getBatchAverageCostCents(database, tile.id, '2605'), 450)
  // 没有带成本的入库（比如盘点进来）：成本未知
  postStockMovement(database, {
    date: today, type: 'COUNT_ADJUST', goodsId: noCost.id, colorCode: 'DF', qty: 50, warehouseId,
    sourceType: 'count_item', sourceLineId: 1,
  })
  assert.equal(getBatchAverageCostCents(database, noCost.id, 'DF'), null)

  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
  addSalesFeeName(database, '运费')

  /* ── 1. 出库：成本按过账那一刻快照，费用不进毛利 ───────────── */
  const out = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 40, priceCents: 600 }],
    fees: [{ name: '运费', amountCents: 5000 }],
  })
  postSalesOrder(database, out.id)
  let stats = getSalesStats(database)
  assert.equal(stats.monthSalesCents, 29000, '销售金额含单据费用：240 + 50')
  assert.equal(stats.monthGrossProfitCents, 24000 - 18000, '毛利只算货款：40 × (6.00 − 4.50)')
  assert.equal(stats.monthCostMissingLines, 0)

  // 之后同批次再进一批贵的，已卖出的成本不变
  inbound(tile.id, '2605', 100, 900)
  assert.equal(getSalesStats(database).monthGrossProfitCents, 6000, '再进货不改写已过账单据的成本')

  /* ── 2. 退货冲减：退回来的货按退货过账时的加权平均成本冲 ───── */
  // 此时加权平均 = (400×100 + 500×100 + 900×100) / 300 = 600
  const ret = createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 600 }],
  })
  postSalesOrder(database, ret.id)
  stats = getSalesStats(database)
  assert.equal(stats.monthRefundCents, 6000)
  assert.equal(stats.monthGrossProfitCents, 6000 - (6000 - 6000), '退货货款 60、退回成本 60，毛利不变')

  /* ── 3. 红冲：原单和冲销单都不计金额和毛利，单量分开数 ─────── */
  const wrong = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 5, priceCents: 1000 }],
  })
  postSalesOrder(database, wrong.id)
  reverseSalesOrder(database, wrong.id, { reason: '开错客户' })
  stats = getSalesStats(database)
  assert.equal(stats.monthSalesCents, 29000, '被红冲的原单不计销售金额')
  assert.equal(stats.monthGrossProfitCents, 6000, '红冲前后毛利不变')
  assert.equal(stats.monthOutCount, 2, '出库单含已被红冲的')
  assert.equal(stats.monthOutReversedCount, 1)
  assert.equal(stats.monthReturnCount, 1)
  assert.equal(stats.monthReversalCount, 1)

  /* ── 4. 找不到成本的行：不当成 0，单独数出来 ──────────────── */
  const blind = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: noCost.id, colorCode: 'DF', qty: 10, priceCents: 500 }],
  })
  postSalesOrder(database, blind.id)
  stats = getSalesStats(database)
  assert.equal(stats.monthSalesCents, 29000 + 5000, '没有成本也照样计入销售金额')
  assert.equal(stats.monthGrossProfitCents, 6000, '没有成本的行整行不进毛利')
  assert.equal(stats.monthCostMissingLines, 1)

  /* ── 5. 老单据补快照：后来补上了入库成本，启动时补进去 ─────── */
  inbound(noCost.id, 'DF', 10, 300)
  backfillSalesItemCosts(database)
  stats = getSalesStats(database)
  assert.equal(stats.monthCostMissingLines, 0)
  assert.equal(stats.monthGrossProfitCents, 6000 + (5000 - 3000))
  // 重复执行无害：已有快照的行不动
  inbound(noCost.id, 'DF', 10, 900)
  backfillSalesItemCosts(database)
  assert.equal(getSalesStats(database).monthGrossProfitCents, 8000)

  console.log('销售统计分项与毛利测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
