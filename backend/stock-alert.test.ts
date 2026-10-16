/**
 * 库存预警页签（M6）。
 *
 * 守住的约束：
 * · 规则：默认值；逐项校验、不合法直接拒绝；只传一部分时其余沿用原值；存坏了读回默认
 * · 负库存：始终列出，带最近一次出库的日期与单号
 * · 呆滞：与台账「仅呆滞」同一口径；占用资金 = 结存 × 批次加权平均成本，缺成本的单独数；关闭后不出列表、不计角标
 * · DF：占比与台账指标一致，超阈值才 over；本月入库只算本月的采购入库
 * · 低库存：按编号合计、只看近 N 天卖过的、含卖空的；关闭时不出列表
 * · 角标 = 负库存 + 呆滞 + 低库存
 * · DF 显示名称：只改显示；录入时填显示名称存成 DF；不能和真实色号重名；提示文字里换成显示名称
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_STOCK_ALERT_RULES,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createSalesOrder,
  displayColorCode,
  getDefaultWarehouseId,
  getStockAlertRules,
  getStockAlerts,
  getStockStats,
  normalizeColorCode,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  setStockAlertRules,
  setStockNegativePolicy,
  type AppDatabase,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-alert-'))
let db: AppDatabase | null = null

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
function shiftDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
}

try {
  console.log('--- 库存预警测试 ---')
  db = openAppDatabase(path.join(tempDir, 'stock-alert.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()
  const d = (offset: number) => shiftDays(today, offset)

  /* ── 1. 规则 ─────────────────────────────────────────────── */
  assert.deepEqual(getStockAlertRules(database), DEFAULT_STOCK_ALERT_RULES, '没存过时用默认规则')
  assert.equal(DEFAULT_STOCK_ALERT_RULES.lowStockEnabled, false, '低库存默认关闭')

  const saved = setStockAlertRules(database, { dfThresholdPct: 30, lowStockEnabled: true })
  assert.equal(saved.dfThresholdPct, 30)
  assert.equal(saved.lowStockEnabled, true)
  assert.equal(saved.staleDays, 90, '没传的字段沿用原值')
  assert.equal(saved.dfEnabled, true)

  assert.throws(() => setStockAlertRules(database, { dfThresholdPct: 0 }), /1 ~ 100/)
  assert.throws(() => setStockAlertRules(database, { dfThresholdPct: 101 }), /1 ~ 100/)
  assert.throws(() => setStockAlertRules(database, { dfThresholdPct: 12.5 }), /1 ~ 100/)
  assert.throws(() => setStockAlertRules(database, { staleDays: 0 }), /1 ~ 3650/)
  assert.throws(() => setStockAlertRules(database, { lowStockQty: -1 }), /负数/)
  assert.throws(() => setStockAlertRules(database, { lowStockSalesDays: '' }), /1 ~ 3650/)
  assert.throws(() => setStockAlertRules(database, { lowStockEnabled: 'yes' }), /开关/)
  assert.equal(getStockAlertRules(database).dfThresholdPct, 30, '被拒的保存不改动任何字段')

  // 存坏了：读回默认，不让页面打不开
  database.prepare("UPDATE app_settings SET value = '{broken' WHERE key = 'stock_alert_rules'").run()
  assert.equal(getStockAlertRules(database).dfThresholdPct, DEFAULT_STOCK_ALERT_RULES.dfThresholdPct)
  setStockAlertRules(database, { dfThresholdPct: 30, lowStockEnabled: true, lowStockQty: 20, lowStockSalesDays: 90 })

  /* ── 2. 造数据 ───────────────────────────────────────────── */
  let line = 1
  const purchaseIn = (goodsId: number, colorCode: string, qty: number, costCents: number, date: string) =>
    postStockMovement(database, {
      date, type: 'PURCHASE_IN', goodsId, colorCode, qty, costCents, warehouseId, sourceType: '', sourceLineId: line++,
    })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
  const sell = (goodsId: number, colorCode: string, qty: number, date: string) => {
    const order = createSalesOrder(database, { date, ledgerId: ledger.id, items: [{ goodsId, colorCode, qty, priceCents: 1000 }] })
    return postSalesOrder(database, order.id).order
  }

  const fresh = createGoods(database, { code: '48200', brand: '路易多拉', spec: '400*800', unit: '片', price: 5 })
  const idle = createGoods(database, { code: '21568', brand: '', spec: '600*1200', unit: '片', price: 30 })
  const noCost = createGoods(database, { code: 'SG1533', brand: '', spec: '150*150', unit: '片', price: 2 })
  const soldOut = createGoods(database, { code: 'NT612D01', brand: '', spec: '600*1200', unit: '片', price: 30 })
  const oldSoldOut = createGoods(database, { code: '7559', brand: '', spec: '600*600', unit: '片', price: 30 })
  const oversold = createGoods(database, { code: '18563', brand: '', spec: '800*800', unit: '片', price: 20 })

  purchaseIn(fresh.id, '2', 200, 460, d(-10))
  sell(fresh.id, '2', 190, d(-3))                        // 卖剩 10：低库存
  purchaseIn(idle.id, 'A5', 120, 2560, d(-186))          // 从没卖过，186 天：呆滞
  purchaseIn(idle.id, 'DF', 50, 2000, d(-100))
  sell(idle.id, 'DF', 10, d(-95))                       // 最近卖出 95 天前：呆滞
  postStockMovement(database, {                          // 没有采购成本的期初货：呆滞，但占用资金算不出
    date: d(-120), type: 'OPENING', goodsId: noCost.id, colorCode: 'DF', qty: 120, warehouseId, sourceType: '', sourceLineId: 0,
  })
  purchaseIn(soldOut.id, '11', 48, 3000, d(-20))
  sell(soldOut.id, '11', 48, d(-1))                      // 卖空，近期卖过：低库存（结存 0）
  purchaseIn(oldSoldOut.id, 'DF', 30, 1000, d(-300))
  sell(oldSoldOut.id, 'DF', 30, d(-200))                 // 卖空但 200 天没卖：不算低库存
  setStockNegativePolicy(database, 'WARN')
  const oversell = sell(oversold.id, 'DF', 12, d(-2))    // 超卖：负库存

  /* ── 3. 负库存 ───────────────────────────────────────────── */
  let alerts = getStockAlerts(database)
  assert.equal(alerts.negative.length, 1)
  assert.equal(alerts.negative[0].code, '18563')
  assert.equal(alerts.negative[0].qty, -12)
  assert.equal(alerts.negative[0].lastOutDate, d(-2))
  assert.equal(alerts.negative[0].lastOutOrderNo, oversell.orderNo, '带出最近那笔出库的单号，好顺着查')
  assert.equal(alerts.negativePolicy, 'WARN')

  /* ── 4. 呆滞 ─────────────────────────────────────────────── */
  assert.deepEqual(
    alerts.stale.rows.map(row => [row.code, row.colorCode, row.idleDays]),
    [['21568', 'A5', 186], ['SG1533', 'DF', 120], ['21568', 'DF', 95]],
    '默认停得最久的在前',
  )
  const neverSold = alerts.stale.rows[0]
  assert.equal(neverSold.lastSaleDate, '', '从没卖过')
  assert.equal(neverSold.firstDate, d(-186))
  assert.equal(neverSold.valueCents, 120 * 2560)
  assert.equal(alerts.stale.rows[1].valueCents, null, '期初建账的货没有入库成本')
  assert.equal(alerts.stale.rows[2].lastSaleDate, d(-95))
  assert.equal(alerts.stale.valueCents, 120 * 2560 + 40 * 2000)
  assert.equal(alerts.stale.costMissingRows, 1)
  // 与台账指标同一口径
  const stats = getStockStats(database)
  assert.equal(stats.staleRows, alerts.stale.rows.length)
  assert.equal(stats.staleValueCents, alerts.stale.valueCents)
  assert.equal(stats.staleEnabled, true)

  /* ── 5. DF 混池 ──────────────────────────────────────────── */
  assert.equal(alerts.df.ratio, stats.dfRatio, '占比与台账指标一致')
  assert.equal(alerts.df.qty.df, 40 + 120 - 12)
  assert.equal(alerts.df.qty.batch, 10 + 120)
  assert.deepEqual(alerts.df.goods, { df: 2, batch: 2 }, '只数有正结存的编号')
  // 本月采购入库：只有日期落在本月的才算
  const monthStart = `${today.slice(0, 7)}-01`
  const expectedMonthIn = [[200, d(-10), 'batch'], [48, d(-20), 'batch']]
    .filter(([, date]) => String(date) >= monthStart)
    .reduce((sum, [qty]) => sum + Number(qty), 0)
  assert.equal(alerts.df.monthIn.batch, expectedMonthIn)
  assert.equal(alerts.df.monthIn.df, 0, 'DF 的采购入库都在很久以前')
  assert.equal(alerts.df.over, alerts.df.ratio * 100 > 30)
  setStockAlertRules(database, { dfThresholdPct: 1 })
  assert.equal(getStockAlerts(database).df.over, true, '超过阈值')
  setStockAlertRules(database, { dfEnabled: false })
  assert.equal(getStockAlerts(database).df.over, false, '关闭后不再算超阈值')
  setStockAlertRules(database, { dfEnabled: true, dfThresholdPct: 40 })

  /* ── 6. 低库存 ───────────────────────────────────────────── */
  assert.deepEqual(
    alerts.lowStock.map(row => [row.code, row.qty]),
    [['18563', -12], ['NT612D01', 0], ['48200', 10]],
    '编号合计结存从低到高；卖空的也在；200 天没卖的老款不在',
  )
  assert.equal(alerts.lowStock[1].lastSaleDate, d(-1))
  setStockAlertRules(database, { lowStockQty: 5 })
  assert.deepEqual(getStockAlerts(database).lowStock.map(row => row.code), ['18563', 'NT612D01'], '阈值是「低于」')
  setStockAlertRules(database, { lowStockSalesDays: 250 })
  assert.ok(getStockAlerts(database).lowStock.some(row => row.code === '7559'), '放宽到 250 天，老款进来')

  // 排除只走过调货的编号（默认开）：48200 只有调货记录 → 不预警；NT612D01 调过货也开过采购单 → 照常预警
  assert.equal(getStockAlertRules(database).lowStockExcludeDirect, true, '默认排除调货编号')
  const addRecord = (goodsId: number, code: string, orderId: number | null) => database.prepare(`
    INSERT INTO purchase_records (date, goods_id, code, qty, order_id, warehouse_id) VALUES (?, ?, ?, 10, ?, ?)
  `).run(d(-10), goodsId, code, orderId, warehouseId)
  const orderId = Number(database.prepare(`
    INSERT INTO purchase_orders (order_no, date, created_at, updated_at) VALUES ('CG-TEST-01', ?, ?, ?)
  `).run(d(-20), d(-20), d(-20)).lastInsertRowid)
  addRecord(fresh.id, '48200', null)
  addRecord(soldOut.id, 'NT612D01', null)
  addRecord(soldOut.id, 'NT612D01', orderId)
  setStockAlertRules(database, { lowStockQty: 20, lowStockSalesDays: 90 })
  assert.deepEqual(
    getStockAlerts(database).lowStock.map(row => row.code), ['18563', 'NT612D01'],
    '只走过调货的 48200 不在；调过货也备过货的 NT612D01 还在；没有进货记录的 18563 还在',
  )
  assert.deepEqual(
    getStockAlerts(database, warehouseId).lowStock.map(row => row.code), ['18563', 'NT612D01'], '按仓库看同样排除',
  )
  setStockAlertRules(database, { lowStockExcludeDirect: false })
  assert.ok(getStockAlerts(database).lowStock.some(row => row.code === '48200'), '关掉排除后调货编号回来')
  assert.throws(() => setStockAlertRules(database, { lowStockExcludeDirect: 'yes' }), /开关/)
  setStockAlertRules(database, { lowStockExcludeDirect: true, lowStockSalesDays: 250 })

  /* ── 7. 角标与关闭的规则 ────────────────────────────────── */
  alerts = getStockAlerts(database)
  assert.equal(alerts.badgeCount, alerts.negative.length + alerts.stale.rows.length + alerts.lowStock.length)
  setStockAlertRules(database, { staleEnabled: false, lowStockEnabled: false })
  alerts = getStockAlerts(database)
  assert.equal(alerts.stale.rows.length, 0, '呆滞关闭后不出列表')
  assert.equal(alerts.lowStock.length, 0, '低库存关闭后不出列表')
  assert.equal(alerts.badgeCount, 1, '只剩负库存：它没有开关')
  assert.equal(getStockStats(database).staleEnabled, false, '台账顶部据此不再提示呆滞')

  /* ── 8. DF 的显示名称（只改显示，库里仍存 DF） ──────────── */
  assert.equal(getStockAlertRules(database).dfLabel, 'DF', '没配过就是 DF 本身')
  assert.throws(() => setStockAlertRules(database, { dfLabel: '  ' }), /不能为空/)
  assert.throws(() => setStockAlertRules(database, { dfLabel: '一二三四五六七八九十一二三' }), /最多 12 个字/)
  assert.throws(() => setStockAlertRules(database, { dfLabel: 'a5' }), /已有的色号「A5」重名/, '不分大小写撞上真实色号要拒绝')
  assert.equal(setStockAlertRules(database, { dfLabel: ' 无色号 ' }).dfLabel, '无色号', '首尾空格去掉')
  assert.equal(displayColorCode(database, 'DF'), '无色号')
  assert.equal(displayColorCode(database, 'A5'), 'A5', '真实色号原样')

  // 照着界面填显示名称 = 填 DF，不会多出一个新批次
  assert.equal(normalizeColorCode('无色号', database), 'DF')
  assert.equal(normalizeColorCode('', database), 'DF')
  assert.equal(normalizeColorCode('A5', database), 'A5')
  assert.equal(normalizeColorCode('无色号'), '无色号', '不传 db 时只做空值归一（比较用，不落库）')
  const byLabel = createSalesOrder(database, {
    date: today, ledgerId: ledger.id, items: [{ goodsId: idle.id, colorCode: '无色号', qty: 1, priceCents: 1000 }],
  })
  assert.equal(byLabel.items?.[0]?.colorCode, 'DF', '销售明细按显示名称录入，存的是 DF')
  const dfBefore = getStockAlerts(database).df.qty.df
  postSalesOrder(database, byLabel.id)
  assert.equal(getStockAlerts(database).df.qty.df, dfBefore - 1, '扣的是 DF 那一格')
  assert.equal(
    (database.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE color_code = '无色号'").get() as { n: number }).n, 0,
    '库里没有以显示名称为色号的流水',
  )

  // 按仓库看：前端固定为顶栏的当前仓库。所有库存都在默认仓库，换一个空仓库四块都应是空的
  const emptyWarehouseId = Number(database.prepare(
    "INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES ('测试二仓', 0, 1, '2026-10-04 00:00:00')",
  ).run().lastInsertRowid)
  const all = getStockAlerts(database)
  const scoped = getStockAlerts(database, warehouseId)
  assert.deepEqual(
    [scoped.negative.length, scoped.stale.rows.length, scoped.lowStock.length, scoped.df.qty.df],
    [all.negative.length, all.stale.rows.length, all.lowStock.length, all.df.qty.df],
    '只有一个有库存的仓库时，按它过滤和不过滤结果一样',
  )
  const empty = getStockAlerts(database, emptyWarehouseId)
  assert.equal(empty.negative.length + empty.stale.rows.length + empty.lowStock.length, 0, '空仓库没有负库存 / 呆滞 / 低库存')
  assert.equal(empty.badgeCount, 0)
  assert.deepEqual([empty.df.qty.df, empty.df.qty.batch, empty.df.goods.df, empty.df.goods.batch], [0, 0, 0, 0], '空仓库没有 DF 库存')
  assert.equal(empty.df.monthIn.df + empty.df.monthIn.batch, 0, '本月入库也限定在这个仓库')

  // 提示文字里的 DF 换成显示名称
  setStockNegativePolicy(database, 'FORBID')
  const tooMuch = createSalesOrder(database, {
    date: today, ledgerId: ledger.id, items: [{ goodsId: noCost.id, colorCode: 'DF', qty: 9999, priceCents: 100 }],
  })
  assert.throws(() => postSalesOrder(database, tooMuch.id), /色号 无色号）/)
  setStockNegativePolicy(database, 'WARN')

  // 改回 DF 也可以（DF 本身不算撞名）
  assert.equal(setStockAlertRules(database, { dfLabel: 'DF' }).dfLabel, 'DF')

  console.log('库存预警测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
