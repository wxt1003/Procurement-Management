/**
 * M6：进销存汇总、出库成本、呆滞预警、库存一致性对账。
 *
 * 守住的约束：
 * · 汇总表恒等式：期初 + 建账 + 采购入 − 采购退 − 销售出 + 销售退 + 盘盈亏 + 红冲 = 期末，
 *   而且期末等于截止日的流水合计（不读 stock_balances）
 * · 红冲单的流水归「红冲」列，不折进原单那一列
 * · 销售额、毛利与销售业务页同一口径：被红冲的原单和冲销单都不计；缺成本的行不进毛利
 * · 盘盈亏金额 = 流水数量 × 流水单位成本；盘亏落到金额上
 * · 出库、退货、盘点流水都写单位成本；批次加权平均只认采购入库，不会自己算自己
 * · 呆滞 = 结存为正、超过设定天数没有销售出库；从没卖过的从第一笔流水算
 * · 对账脚本：干净的库 0 项失败；结存漂移、漏过账、流水被改都能抓到；负库存级别随策略变
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  createStockCountOrder,
  getBatchAverageCostCents,
  getDefaultWarehouseId,
  getSalesStats,
  getStockBalances,
  getStockStats,
  getStockSummaryReport,
  openAppDatabase,
  postSalesOrder,
  postStockCountOrder,
  postStockMovement,
  reverseSalesOrder,
  setStockNegativePolicy,
  setStockAlertRules,
  type AppDatabase,
  type StockSummaryFigures,
} from './db'
import { buildStockConsistencyReport, formatStockConsistencyReportMarkdown } from './stock-consistency-report'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-report-'))
let db: AppDatabase | null = null

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function shiftDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
}

/** 恒等式：每一行、合计行都要成立 */
function assertIdentity(figures: StockSummaryFigures, label: string) {
  const expected = figures.openingQty + figures.buildQty + figures.purchaseInQty - figures.purchaseReturnQty
    - figures.salesOutQty + figures.salesReturnQty + figures.adjustQty + figures.reversalQty
  assert.ok(Math.abs(expected - figures.closingQty) < 1e-6, `${label}：期初 + 入 − 出 应等于期末`)
}

function movementCost(database: AppDatabase, type: string, goodsId: number) {
  return database.prepare('SELECT cost_cents FROM stock_movements WHERE type = ? AND goods_id = ? ORDER BY id DESC LIMIT 1')
    .get(type, goodsId) as { cost_cents: number } | undefined
}

try {
  console.log('--- M6 进销存汇总 / 成本 / 呆滞 / 对账测试 ---')
  db = openAppDatabase(path.join(tempDir, 'stock-report.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()
  // 期间放在过去，冲销单（记今天）一定落在期间之外，便于验证「红冲记在发生那天」
  const d = (offset: number) => shiftDays(today, offset)
  const periodFrom = d(-30)
  const periodTo = d(-1)

  let inboundLine = 1
  const purchaseIn = (goodsId: number, colorCode: string, qty: number, costCents: number, date: string) =>
    postStockMovement(database, {
      date, type: 'PURCHASE_IN', goodsId, colorCode, qty, costCents, warehouseId,
      sourceType: '', sourceLineId: inboundLine++,
    })

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  // slab 档案没填进价：期初建账没有成本可记，这批货卖出去就是「找不到成本」的场景
  const slab = createGoods(database, { code: '126M05', brand: '陶壹馬', spec: '600*1200', unit: '片', price: 0 })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })

  /* ── 1. 造一段业务 ─────────────────────────────────────────── */
  // 期间之前：期初建账 slab 100 片（没有成本）、tile 采购 200 片 @ ¥4.00
  const opening = createStockCountOrder(database, {
    date: d(-60), countType: 'OPENING', warehouseId,
    items: [{ goodsId: slab.id, colorCode: 'DF', actualQty: 100 }],
  })
  postStockCountOrder(database, opening.id)
  purchaseIn(tile.id, '2605', 200, 400, d(-45))

  // 期间内：tile 再进 100 @ ¥5.00（加权平均 → 4.333…）、卖 60、退 10、另一张卖 5 后被红冲
  purchaseIn(tile.id, '2605', 100, 500, d(-20))
  const out = createSalesOrder(database, {
    date: d(-15), ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 60, priceCents: 600 }],
  })
  postSalesOrder(database, out.id)
  const ret = createSalesReturn(database, {
    date: d(-10), ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 600 }],
  })
  postSalesOrder(database, ret.id)
  const wrong = createSalesOrder(database, {
    date: d(-8), ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 5, priceCents: 1000 }],
  })
  postSalesOrder(database, wrong.id)
  reverseSalesOrder(database, wrong.id, { reason: '开错客户' }) // 冲销单记今天，在期间之外

  // slab：卖 18（没有成本快照），再盘亏 41
  const blind = createSalesOrder(database, {
    date: d(-12), ledgerId: ledger.id,
    items: [{ goodsId: slab.id, colorCode: 'DF', qty: 18, priceCents: 460 }],
  })
  postSalesOrder(database, blind.id)
  purchaseIn(slab.id, 'DF', 10, 3000, d(-6)) // 补一笔带成本的入库，盘亏才有成本可记
  const count = createStockCountOrder(database, {
    date: d(-5), countType: 'ROUTINE', warehouseId,
    items: [{ goodsId: slab.id, colorCode: 'DF', actualQty: 51 }], // 账面 100 − 18 + 10 = 92，盘亏 41
  })
  postStockCountOrder(database, count.id)

  /* ── 2. T6.4 流水单位成本 ─────────────────────────────────── */
  // 卖出时 tile 加权平均 = (200×400 + 100×500) / 300 = 433.33…，60 片整行成本 26000
  assert.equal(movementCost(database, 'SALES_OUT', tile.id)?.cost_cents, 433, '销售出库流水记单位成本（整行快照 ÷ 数量）')
  const returnMovement = database.prepare(`
    SELECT m.cost_cents FROM stock_movements m
    JOIN sales_order_items i ON i.id = m.source_line_id AND m.source_type = 'sales_order_item'
    WHERE i.order_id = ?
  `).get(ret.id) as { cost_cents: number }
  assert.equal(returnMovement.cost_cents, 433, '销售退货流水同样记成本')
  assert.equal(movementCost(database, 'COUNT_ADJUST', slab.id)?.cost_cents, 3000, '盘点流水记批次加权平均成本')
  assert.equal(movementCost(database, 'OPENING', slab.id)?.cost_cents, 0, '期初没填成本、档案也没进价，成本记 0（不进加权平均）')
  assert.ok(
    Math.abs((getBatchAverageCostCents(database, tile.id, '2605') ?? 0) - 130000 / 300) < 1e-9,
    '退货回库的流水虽带成本，也不该进加权平均——只认采购入库和期初建账',
  )

  /* ── 3. T6.1 汇总表：按编号 ───────────────────────────────── */
  const report = getStockSummaryReport(database, { dateFrom: periodFrom, dateTo: periodTo })
  assert.equal(report.groupBy, 'goods')
  assert.deepEqual(report.rows.map(row => row.code), ['126M05', '84301'], '按编号排序')
  const tileRow = report.rows.find(row => row.goodsId === tile.id)!
  const slabRow = report.rows.find(row => row.goodsId === slab.id)!
  for (const row of report.rows) assertIdentity(row, row.code)
  assertIdentity(report.totals, '合计行')

  assert.equal(tileRow.openingQty, 200, '期间之前的流水落进期初')
  assert.equal(tileRow.purchaseInQty, 100)
  assert.equal(tileRow.salesOutQty, 65, '销售出含后来被红冲的那张——它确实出过库')
  assert.equal(tileRow.salesReturnQty, 10)
  assert.equal(tileRow.reversalQty, 0, '冲销单记在今天，不在期间内')
  assert.equal(tileRow.closingQty, 245)
  assert.equal(tileRow.salesCents, 36000 - 6000, '销售额 = 出库 − 退货，被红冲的单不计')
  assert.equal(tileRow.grossProfitCents, (36000 - 26000) - (6000 - 4333), '毛利按成本快照')
  assert.equal(tileRow.costMissingLines, 0)

  assert.equal(slabRow.openingQty, 100)
  assert.equal(slabRow.buildQty, 0, '期初建账在期间之前，算进期初而不是建账列')
  assert.equal(slabRow.purchaseInQty, 10)
  assert.equal(slabRow.salesOutQty, 18)
  assert.equal(slabRow.adjustQty, -41)
  assert.equal(slabRow.closingQty, 51)
  assert.equal(slabRow.salesCents, 18 * 460)
  assert.equal(slabRow.grossProfitCents, 0, '没有成本快照的行整行不进毛利')
  assert.equal(slabRow.costMissingLines, 1, '缺成本的行单独数出来')
  assert.equal(slabRow.adjustValueCents, -41 * 3000, '盘亏落到金额上')
  assert.equal(slabRow.adjustCostMissing, 0)

  // 与销售业务页同一口径：本期间的销售额、毛利应与按月统计的一致（两者都按单据日期、都排除红冲）
  const stats = getSalesStats(database)
  if (periodFrom.slice(0, 7) === periodTo.slice(0, 7) && periodTo.slice(0, 7) === today.slice(0, 7)) {
    assert.equal(report.totals.grossProfitCents, stats.monthGrossProfitCents)
  }

  // 期末 = 截止日的流水合计，不读结存冗余
  database.prepare('UPDATE stock_balances SET qty = qty + 999 WHERE goods_id = ?').run(tile.id)
  const untouched = getStockSummaryReport(database, { dateFrom: periodFrom, dateTo: periodTo })
  assert.equal(untouched.rows.find(row => row.goodsId === tile.id)!.closingQty, 245, '汇总表不读 stock_balances')
  database.prepare('UPDATE stock_balances SET qty = qty - 999 WHERE goods_id = ?').run(tile.id)

  /* ── 4. 红冲列、按批次、隐藏无变动、搜索 ──────────────────── */
  const withToday = getStockSummaryReport(database, { dateFrom: periodFrom, dateTo: today, groupBy: 'batch' })
  const tileBatch = withToday.rows.find(row => row.goodsId === tile.id)!
  assert.equal(tileBatch.colorCode, '2605')
  assert.equal(tileBatch.reversalQty, 5, '冲销单的流水归红冲列（货回库为正）')
  assert.equal(tileBatch.salesReturnQty, 10, '红冲不混进销售退货')
  assert.equal(tileBatch.closingQty, 250)
  assertIdentity(tileBatch, '含红冲')

  const batchFilters = { dateFrom: periodFrom, dateTo: today, groupBy: 'batch', warehouseId }
  const fullWarehouse = getStockSummaryReport(database, batchFilters)
  const firstPage = getStockSummaryReport(database, { ...batchFilters, pageSize: 1 })
  const lastPage = getStockSummaryReport(database, { ...batchFilters, page: 999, pageSize: 1 })
  assert.deepEqual(fullWarehouse.rows, withToday.rows, '指定仓库时保持汇总口径')
  assert.deepEqual(firstPage.rows, withToday.rows.slice(0, 1))
  assert.equal(firstPage.rows[0].reversalQty, 0, '红冲行在另一页')
  assert.equal(firstPage.columns.reversal, true, '红冲列的显隐取决于全部结果')
  assert.deepEqual(firstPage.totals, withToday.totals, '翻页不改变整表合计')
  assert.equal(firstPage.total, withToday.rows.length)
  assert.equal(lastPage.page, firstPage.total, '结果变少时回到最后一页')
  assert.deepEqual(lastPage.rows, withToday.rows.slice(-1))

  const later = getStockSummaryReport(database, { dateFrom: d(-4), dateTo: d(-2) })
  assert.equal(later.rows.length, 2, '期间内没动过、但有结存的编号照样列出')
  assert.ok(later.rows.every(row => row.openingQty === row.closingQty))
  assert.equal(getStockSummaryReport(database, { dateFrom: d(-4), dateTo: d(-2), hideIdle: true }).rows.length, 0, '隐藏无变动')
  assert.equal(getStockSummaryReport(database, { dateFrom: periodFrom, dateTo: periodTo, search: '陶壹' }).rows.length, 1, '按品牌搜')
  const early = getStockSummaryReport(database, { dateFrom: d(-90), dateTo: d(-70) })
  assert.equal(early.rows.length, 0, '期间结束前还没有任何流水的编号不列出')

  assert.throws(() => getStockSummaryReport(database, { dateFrom: today, dateTo: d(-1) }), /起始日期不能晚于结束日期/)
  assert.throws(() => getStockSummaryReport(database, { dateFrom: '2026/09/01' }), /格式/)
  const defaults = getStockSummaryReport(database)
  assert.equal(defaults.dateTo, today, '默认截止到今天')
  assert.equal(defaults.dateFrom, `${today.slice(0, 7)}-01`, '默认从本月 1 号起')

  /* ── 5. T6.3 呆滞库存 ─────────────────────────────────────── */
  const idle = createGoods(database, { code: '21568', brand: '耐斯威尔', spec: '800*800', unit: '片', price: 5 })
  purchaseIn(idle.id, 'DF', 248, 2480, d(-186))       // 从没卖过，186 天
  purchaseIn(idle.id, 'A1', 96, 4250, d(-200))
  const oldSale = createSalesOrder(database, {
    date: d(-152), ledgerId: ledger.id,
    items: [{ goodsId: idle.id, colorCode: 'A1', qty: 6, priceCents: 6000 }],
  })
  postSalesOrder(database, oldSale.id)                 // 最近一次出库 152 天前

  setStockAlertRules(database, { staleDays: 90 })
  let stockStats = getStockStats(database)
  assert.equal(stockStats.staleDays, 90)
  assert.equal(stockStats.staleRows, 2, 'tile / slab 近期卖过，不算呆滞')
  assert.equal(stockStats.staleQty, 248 + 90)
  assert.equal(stockStats.staleValueCents, 248 * 2480 + 90 * 4250, '占用资金 = 结存 × 批次加权平均成本')
  assert.equal(stockStats.staleCostMissingRows, 0)

  const staleRows = getStockBalances(database, { onlyStale: true }) as Array<{ colorCode: string; idleDays: number | null }>
  assert.deepEqual(staleRows.map(row => [row.colorCode, row.idleDays]), [['A1', 152], ['DF', 186]], '起算：最近一次销售出库；从没卖过的从第一笔流水')

  setStockAlertRules(database, { staleDays: 160 })
  stockStats = getStockStats(database)
  assert.equal(stockStats.staleRows, 1, '改天数立刻生效')
  assert.throws(() => setStockAlertRules(database, { staleDays: 0 }), /1 ~ 3650/)
  assert.throws(() => setStockAlertRules(database, { staleDays: 1.5 }), /1 ~ 3650/)

  /* ── 6. T6.2 对账 ─────────────────────────────────────────── */
  // 本测试的采购入库是直接过账的（没有入库单），只会触发「无来源流水」提醒
  let audit = buildStockConsistencyReport(database, { sourceDatabase: 'test.db' })
  assert.equal(audit.summary.failureCount, 0, `干净的库不应有失败项：${JSON.stringify(audit.checks.filter(c => c.issueCount > 0))}`)
  assert.equal(audit.checks.find(check => check.code === 'noUnsourcedMovements')!.severity, 'WARNING')
  assert.equal(audit.checks.find(check => check.code === 'salesCostSnapshot')!.issueCount, 1, 'slab 那一行没有成本快照')

  // 结存漂移
  database.prepare('UPDATE stock_balances SET qty = qty + 1 WHERE goods_id = ?').run(tile.id)
  audit = buildStockConsistencyReport(database, { sourceDatabase: 'test.db' })
  assert.equal(audit.checks.find(check => check.code === 'balanceMatchesMovements')!.issueCount, 1)
  assert.ok(audit.summary.failureCount > 0)
  database.prepare('UPDATE stock_balances SET qty = qty - 1 WHERE goods_id = ?').run(tile.id)

  // 流水被改：数量和单据对不上
  database.prepare(`
    UPDATE stock_movements SET qty = -59
    WHERE source_type = 'sales_order_item' AND source_line_id = (SELECT id FROM sales_order_items WHERE order_id = ?)
  `).run(out.id)
  audit = buildStockConsistencyReport(database, { sourceDatabase: 'test.db' })
  assert.equal(audit.checks.find(check => check.code === 'movementMatchesLine')!.issueCount, 1)

  // 已过账单据少了流水 → 单据与流水不配平，结存也随之漂移
  database.prepare(`
    DELETE FROM stock_movements
    WHERE source_type = 'sales_order_item' AND source_line_id = (SELECT id FROM sales_order_items WHERE order_id = ?)
  `).run(out.id)
  audit = buildStockConsistencyReport(database, { sourceDatabase: 'test.db' })
  assert.equal(audit.checks.find(check => check.code === 'postedLinesHaveMovement')!.issueCount, 1)
  assert.ok(audit.checks.find(check => check.code === 'balanceMatchesMovements')!.issueCount > 0)

  // 负库存：警告放行时是提醒，不允许负库存时是失败
  const minus = createGoods(database, { code: '18563', brand: '', spec: '800*800', unit: '片', price: 5 })
  const oversell = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: minus.id, colorCode: 'DF', qty: 12, priceCents: 2000 }],
  })
  setStockNegativePolicy(database, 'WARN')
  postSalesOrder(database, oversell.id)
  audit = buildStockConsistencyReport(database, { sourceDatabase: 'test.db' })
  let negative = audit.checks.find(check => check.code === 'noNegativeBalance')!
  assert.equal(negative.severity, 'WARNING')
  assert.equal(negative.issueCount, 1)
  setStockNegativePolicy(database, 'FORBID')
  negative = buildStockConsistencyReport(database, { sourceDatabase: 'test.db' }).checks.find(check => check.code === 'noNegativeBalance')!
  assert.equal(negative.severity, 'FAILURE', '严格模式下出现负数说明拦截被绕过')

  const markdown = formatStockConsistencyReportMarkdown(audit)
  assert.match(markdown, /# 库存一致性对账报告/)
  assert.match(markdown, /## 单据与流水配平（1）/)

  console.log('M6 进销存汇总 / 成本 / 呆滞 / 对账测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
