/**
 * 数据分析看板（db/analytics.ts）与 lk361 销售汇总导入（db/lk361Sales.ts）。
 *
 * 守住的约束：
 * · 净销售额含单据费用；毛利只算货款，没有成本快照的行不进毛利；红冲的单和冲销单都不计
 * · lk361 停用日及以前取 lk361 汇总，之后取新系统；没设停用日时取导入数据的最后一天；
 *   停用日前新系统里的单据（测试单）不计
 * · lk361 导入只取 ifred = 0 的单据（红冲对子相抵），可反复导入
 * · 同比取去年同一日历日
 * · 库存：零头色号不算缺货；库龄按编号取最近一次出库
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  addSalesFeeName,
  createDebtCustomer,
  createDebtLedger,
  createDepositRecord,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  getAnalyticsOverview,
  getAnalyticsSales,
  getAnalyticsStock,
  getAnalyticsYoy,
  getDefaultWarehouseId,
  getLk361SalesStatus,
  getSalesSummary,
  importLk361Sales,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  reverseSalesOrder,
  setLk361Cutoff,
  shiftYear,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-analytics-'))
let db: AppDatabase | null = null

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
function shift(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
}

try {
  console.log('--- 数据分析看板测试 ---')
  db = openAppDatabase(path.join(tempDir, 'analytics.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()
  let lineId = 1
  const move = (date: string, type: 'PURCHASE_IN' | 'COUNT_ADJUST', goodsId: number, colorCode: string, qty: number, costCents = 0) =>
    postStockMovement(database, { date, type, goodsId, colorCode, qty, costCents, warehouseId, sourceType: 'test_item', sourceLineId: lineId++ })

  const tile = createGoods(database, { code: 'YM6001', spec: '600*1200', unit: '片', price: 50 })
  const noCost = createGoods(database, { code: 'QC0001', spec: '300*600', unit: '片', price: 10 })
  move(shift(today, -100), 'PURCHASE_IN', tile.id, 'A1', 200, 3000)
  move(shift(today, -100), 'PURCHASE_IN', tile.id, 'B2', 3, 3000)
  move(shift(today, -100), 'COUNT_ADJUST', noCost.id, 'DF', 50)

  const company = createDebtCustomer(database, { name: '鑫源装饰', type: 'COMPANY' })
  const ledger = createDebtLedger(database, { customerId: company.id, address: '城东 3 号楼' })
  addSalesFeeName(database, '运费')

  /* ── 1. 新系统口径：费用进净额、不进毛利；红冲不计；没成本的行单列 ── */
  const out = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [
      { goodsId: tile.id, colorCode: 'A1', qty: 40, priceCents: 5000 },
      { goodsId: noCost.id, colorCode: 'DF', qty: 10, priceCents: 1000 },
    ],
    fees: [{ name: '运费', amountCents: 5000 }],
  })
  postSalesOrder(database, out.id)
  const ret = createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: 'A1', qty: 4, priceCents: 5000 }],
  })
  postSalesOrder(database, ret.id)
  const wrong = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: 'A1', qty: 5, priceCents: 9900 }],
  })
  postSalesOrder(database, wrong.id)
  reverseSalesOrder(database, wrong.id, { reason: '开错' })

  let summary = getSalesSummary(database, { from: today, to: today })
  assert.equal(summary.outCents, 200000 + 10000 + 5000, '出库合计含运费')
  assert.equal(summary.refundCents, 20000)
  assert.equal(summary.netCents, 215000 - 20000)
  assert.equal(summary.orders, 1, '被红冲的出库单不计单数')
  assert.equal(summary.profitCents, (40 - 4) * (5000 - 3000), '毛利只算有成本的货款，不含运费')
  assert.equal(summary.marginRate, (36 * 2000) / (36 * 5000))
  assert.equal(summary.costMissingLines, 1, '没有成本快照的行单独数出来')
  assert.equal(summary.legacyDays, 0)

  /* ── 2. lk361 导入：只取 ifred = 0；可反复导入 ── */
  const archivePath = path.join(tempDir, 'lk361_archive.db')
  const archive = new Database(archivePath)
  archive.exec(`
    CREATE TABLE lk_bill (billid INTEGER PRIMARY KEY, billtype INTEGER, billdate TEXT, ifred INTEGER);
    CREATE TABLE lk_bill_line (billid INTEGER, goods_name TEXT, spec TEXT, qty REAL, total_money REAL, cost_money REAL);
  `)
  const lastYearDay = shiftYear(today, -1)
  const legacyDay = shift(today, -3)
  const bills: Array<[number, number, string, number]> = [
    [1, 601, lastYearDay, 0], [2, 602, lastYearDay, 0],
    [3, 601, legacyDay, 0],
    [4, 601, legacyDay, 1], [5, 601, legacyDay, 2], // 红冲对子：原单 + 冲销单
  ]
  for (const bill of bills) archive.prepare('INSERT INTO lk_bill VALUES (?, ?, ?, ?)').run(...bill)
  const lines: Array<[number, string, string, number, number, number]> = [
    [1, '18579', '600*600', 100, 1000.5, 700], [2, '18579', '600*600', 10, 100, 70],
    [3, '18579', '600*600', 50, 600, 400],
    [3, '加工费', '', 1, 30, 0], // 收费项目：算销售额、不算毛利、不进编号汇总
    [4, '18579', '600*600', 9, 999, 1], [5, '18579', '600*600', -9, -999, -1],
  ]
  for (const line of lines) archive.prepare('INSERT INTO lk_bill_line VALUES (?, ?, ?, ?, ?, ?)').run(...line)
  archive.close()

  let result = importLk361Sales(database, archivePath)
  assert.equal(result.days, 2)
  assert.equal(result.lastDate, legacyDay)
  result = importLk361Sales(database, archivePath)
  assert.equal(result.days, 2, '反复导入整表重写，不重复累加')
  const lyRow = database.prepare('SELECT * FROM lk361_sales_daily WHERE date = ?').get(lastYearDay) as Record<string, number>
  assert.equal(lyRow.out_cents, 100050, '金额换成整数分')
  assert.equal(lyRow.refund_cents, 10000)
  assert.equal(lyRow.out_orders, 1)
  const legacyRow = database.prepare('SELECT * FROM lk361_sales_daily WHERE date = ?').get(legacyDay) as Record<string, number>
  assert.equal(legacyRow.out_cents, 63000, '红冲对子不计；加工费算进销售额')
  assert.equal(legacyRow.fee_cents, 3000)
  assert.equal(
    (database.prepare("SELECT COUNT(*) AS n FROM lk361_sales_goods_day WHERE code = '加工费'").get() as { n: number }).n, 0,
    '费用行不进编号汇总',
  )
  assert.equal(legacyRow.out_orders, 1)

  /* ── 3. 停用日：没设时取导入的最后一天；停用日及以前取 lk361，之后取新系统 ── */
  let status = getLk361SalesStatus(database)
  assert.equal(status.effectiveCutoff, legacyDay)
  // 停用日当天新系统里有一张测试单：不计
  const testOrder = createSalesOrder(database, {
    date: legacyDay, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: 'A1', qty: 1, priceCents: 7777 }],
  })
  postSalesOrder(database, testOrder.id)
  summary = getSalesSummary(database, { from: legacyDay, to: today })
  assert.equal(summary.outCents, 63000 + 215000, '停用日前取 lk361，之后取新系统；停用日前的测试单不计')
  assert.equal(summary.legacyDays, 1)
  assert.equal(summary.profitCents, (60000 - 40000) + 36 * 2000, 'lk361 的加工费不算毛利')

  status = setLk361Cutoff(database, shift(legacyDay, -1))
  assert.equal(status.effectiveCutoff, shift(legacyDay, -1), '设置里填的停用日优先')
  summary = getSalesSummary(database, { from: legacyDay, to: legacyDay })
  assert.equal(summary.outCents, 7777, '停用日之后的日期取新系统')
  setLk361Cutoff(database, '')
  assert.throws(() => setLk361Cutoff(database, '10-15'), /格式/)

  /* ── 4. 总览：同比取去年同一日历日；按天序列补齐空日 ── */
  const overview = getAnalyticsOverview(database, { from: shift(today, -6), to: today }, { from: shift(today, -13), to: shift(today, -7) }, warehouseId)
  assert.equal(overview.cutoff, legacyDay)
  assert.equal(overview.lastYear.netCents, 100050 - 10000, '去年同期取 lk361')
  assert.equal(overview.daily.current.length, 7)
  assert.equal(overview.daily.lastYear.find(point => point.date === lastYearDay)?.netCents, 90050)
  assert.equal(overview.topGoods[0].code, 'YM6001')
  assert.ok(overview.topGoods.some(row => row.code === '18579'), 'lk361 的编号也进排行')

  /* ── 5. 客户只看停用日之后；沉睡需要累计 6 单；带地址与毛利润 ── */
  const sales = getAnalyticsSales(database, { from: shift(today, -6), to: today }, warehouseId)
  assert.equal(sales.customersSince, shift(legacyDay, 1))
  const row = sales.customers.find(item => item.id === company.id)
  assert.ok(row)
  assert.equal(row.type, 'COMPANY')
  assert.deepEqual(row.addresses, ['城东 3 号楼'], '客户排行带上本期下单地址')
  assert.equal(row.orders, 1, '停用日当天的测试单不算客户单数')
  assert.equal(row.profitCents, (40 - 4) * (5000 - 3000), '客户毛利润只算有成本的货款，不含运费')
  assert.equal(row.marginRate, (36 * 2000) / (36 * 5000))
  assert.equal(row.sleeping, false)

  /* ── 6. 库存：零头不算缺货，库龄按编号取最近一次出库 ── */
  const stock = getAnalyticsStock(database, warehouseId)
  assert.equal(stock.remnants.length, 1, 'B2 只剩 3 片、同编号 A1 还有货 → 零头')
  assert.equal(stock.remnants[0].colorCode, 'B2')
  assert.ok(!stock.lowCover.some(item => item.colorCode === 'B2'), '零头色号不算缺货')
  assert.equal(stock.age[0].goods, 2, '两个编号今天都卖过 → 0–30 天（YM6001 的 B2 虽然没卖过，编号不算老）')
  assert.equal(stock.age[3].goods, 0)
  assert.equal(stock.valueCents, (200 - 40 + 4 - 1 + 3) * 3000, '库存金额按批次加权平均成本；DF 没成本不计')
  assert.equal(stock.costMissingCells, 1)
  assert.equal(stock.flow.length, 13)

  /* ── 7. 往年同期：每年 1/1 至今天同一月日 ── */
  const yoy = getAnalyticsYoy(database, warehouseId)
  assert.equal(yoy.years[0].year, Number(today.slice(0, 4)))
  assert.equal(yoy.years[0].full, null, '今年还没过完')
  assert.equal(yoy.years[1].ytd.netCents, lastYearDay.slice(5) <= today.slice(5) ? 90050 : 0)
  const thisMonth = Number(today.slice(5, 7)) - 1
  assert.ok(yoy.years[0].monthlyNetCents[thisMonth] !== null)
  if (thisMonth < 11) assert.equal(yoy.years[0].monthlyNetCents[11], null, '未来的月份为 null')

  /* ── 8. 定金抵扣：单据合计扣了定金，销售额要按实际成交算（不扣定金） ── */
  const todayOnly = { from: today, to: today }
  const dayNet = () => getAnalyticsOverview(database, todayOnly, { from: shift(today, -1), to: shift(today, -1) }, warehouseId).daily.current[0].netCents
  const customerNet = () => getAnalyticsSales(database, todayOnly, warehouseId).customers.find(row => row.id === company.id)?.netCents ?? 0
  const before = getSalesSummary(database, todayOnly)
  const beforeDay = dayNet()
  const beforeCustomer = customerNet()
  const beforeYoy = getAnalyticsYoy(database, warehouseId).years[0].monthlyNetCents[thisMonth] ?? 0
  const deposit = createDepositRecord(database, {
    date: today, orderNo: 'DJ-A01', depositAmount: 300, paymentMethod: '微信',
    address: '城东 3 号楼', contact: '鑫源', contactPhone: '', remark: '', status: 'PENDING_DEDUCTION',
  })
  const withDeposit = createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: 'A1', qty: 20, priceCents: 5000 }], // 货款 1000 元
    fees: [{ name: '定金抵扣', amountCents: 0, depositId: deposit.id }],
  })
  postSalesOrder(database, withDeposit.id)
  assert.equal(withDeposit.totalCents, 100000 - 30000, '单据合计照旧扣定金（应收）')
  summary = getSalesSummary(database, todayOnly)
  assert.equal(summary.outCents - before.outCents, 100000, '出库合计不扣定金')
  assert.equal(summary.orders - before.orders, 1)
  assert.equal(dayNet() - beforeDay, 100000, '销售趋势当天不扣定金')
  assert.equal(customerNet() - beforeCustomer, 100000, '客户排行不扣定金')
  const afterYoy = getAnalyticsYoy(database, warehouseId).years[0].monthlyNetCents[thisMonth] ?? 0
  assert.equal(afterYoy - beforeYoy, 100000, '往年同期不扣定金')

  /* ── 9. 客户排行：多地址按本期净销售额降序；全部缺成本时毛利润为 null ── */
  const ledger2 = createDebtLedger(database, { customerId: company.id, address: '滨江壹号 1201' })
  const bigOrder = createSalesOrder(database, {
    date: today, ledgerId: ledger2.id,
    items: [{ goodsId: tile.id, colorCode: 'A1', qty: 80, priceCents: 5000 }], // 4000 元，高于城东 3 号楼（2950 元）
  })
  postSalesOrder(database, bigOrder.id)
  const noCostCust = createDebtCustomer(database, { name: '无成本测试客', type: 'RETAIL' })
  const noCostLedger = createDebtLedger(database, { customerId: noCostCust.id, address: '西苑 5 号' })
  const noCostOrder = createSalesOrder(database, {
    date: today, ledgerId: noCostLedger.id,
    items: [{ goodsId: noCost.id, colorCode: 'DF', qty: 5, priceCents: 1000 }],
  })
  postSalesOrder(database, noCostOrder.id)
  const multiSales = getAnalyticsSales(database, todayOnly, warehouseId)
  const multiCompany = multiSales.customers.find(item => item.id === company.id)
  assert.deepEqual(multiCompany?.addresses, ['滨江壹号 1201', '城东 3 号楼'], '多地址按本期净销售额从高到低排')
  assert.equal(multiCompany?.profitCents, (36 + 20 + 80) * 2000)
  const noCostRow = multiSales.customers.find(item => item.id === noCostCust.id)
  assert.deepEqual(noCostRow?.addresses, ['西苑 5 号'])
  assert.equal(noCostRow?.profitCents, null, '全部行缺成本快照时毛利润为 null')
  assert.equal(noCostRow?.marginRate, null)

  console.log('✅ analytics tests passed')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
