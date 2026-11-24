import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createGoods,
  getDefaultWarehouseId,
  getStockBalances,
  getStockStats,
  openAppDatabase,
  postStockMovement,
  type AppDatabase,
} from './db'
import { shiftIsoDate, todayLocal } from './db/stock'
import { requestContextStore } from './requestContext'
import type { StockBalance } from '../src/types'

fs.mkdirSync(path.resolve('.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.resolve('.tmp', 'stock-stats-'))
let db: AppDatabase | null = null

try {
  db = openAppDatabase(path.join(tempDir, 'stats.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = todayLocal()
  const yesterday = shiftIsoDate(today, -1)

  const gMain = createGoods(database, { code: 'ST-A', spec: '800*800', unit: '片', price: 0 })
  const gFast = createGoods(database, { code: 'ST-B', spec: '600*1200', unit: '片', price: 0 })
  const gNoCost = createGoods(database, { code: 'ST-C', spec: '600*600', unit: '片', price: 0 })
  const gNeg = createGoods(database, { code: 'ST-NEG', spec: '600*600', unit: '片', price: 0 })

  let line = 0
  function move(
    date: string,
    type: Parameters<typeof postStockMovement>[1]['type'],
    goodsId: number,
    colorCode: string,
    qty: number,
    costCents = 0,
  ) {
    postStockMovement(database, {
      date,
      type,
      goodsId,
      colorCode,
      qty,
      costCents,
      warehouseId,
      sourceType: 'stock-stats-test',
      sourceLineId: ++line,
    })
  }

  // ST-A：A1 大货 20 片（单价 ¥10.00 = 1000 分），B2 零头 3 片（单价 ¥10.00）
  // B2 虽然昨天卖出 15 片（算起来可售 <7 天），但它是零头色号，不应计入快断货
  move(yesterday, 'PURCHASE_IN', gMain.id, 'A1', 20, 1000)
  move(yesterday, 'PURCHASE_IN', gMain.id, 'B2', 18, 1000)
  move(yesterday, 'SALES_OUT', gMain.id, 'B2', -15, 1000)

  // ST-B：F1 昨天入 100 片（¥20.00），今日销售出 90 片 → 剩 10 片，近30天日均净出库 3 片 → 可售 3.3 天 → 快断货
  move(yesterday, 'PURCHASE_IN', gFast.id, 'F1', 100, 2000)
  move(today, 'SALES_OUT', gFast.id, 'F1', -90, 2000)

  // ST-C：无成本 4 片（没有同编号大货色号，不算零头），今日采购入库 + 盘点调整
  move(today, 'PURCHASE_IN', gNoCost.id, 'C1', 3, 0)
  move(today, 'COUNT_ADJUST', gNoCost.id, 'C1', 1, 0)

  // ST-NEG：负库存 -2 片（不应抵减「在库货值」正库存估值）
  move(yesterday, 'PURCHASE_IN', gNeg.id, 'N1', 1, 5000)
  move(today, 'SALES_OUT', gNeg.id, 'N1', -3, 5000)

  // 今日编号合并流水（不应计入今日实体出入库变动）
  move(today, 'MERGE_OUT', gMain.id, 'A1', -1, 1000)
  move(today, 'MERGE_IN', gMain.id, 'A1', 1, 1000)

  const stats = getStockStats(database, warehouseId)

  // 1. 全仓正库存总货值：ST-A(A1: 20*1000 + B2: 3*1000) + ST-B(F1: 10*2000) = 43000 分；ST-C 缺成本 1 格；ST-NEG 不抵减
  assert.equal(stats.positiveValueCents, 43000)
  assert.equal(stats.positiveCostedRows, 3)
  assert.equal(stats.positiveCostMissingRows, 1)

  // 2. 今日变动：2 笔增加（PURCHASE_IN + COUNT_ADJUST），2 笔减少（2x SALES_OUT）；排除 MERGE_IN/MERGE_OUT
  assert.equal(stats.todayDate, today)
  assert.equal(stats.todayInCount, 2)
  assert.equal(stats.todayOutCount, 2)
  assert.equal(stats.todayPurchaseInCount, 1)
  assert.equal(stats.todaySalesOutCount, 2)
  assert.equal(stats.todayReturnCount, 0)
  assert.equal(stats.todayAdjustCount, 1)

  // 3. 快断货：只有 ST-B · F1（B2 是零头，不计入快断货）
  assert.equal(stats.lowCoverDays, 7)
  assert.equal(stats.lowCoverRows, 1)
  assert.equal(stats.lowCoverPreview.length, 1)
  assert.equal(stats.lowCoverPreview[0].code, 'ST-B')
  assert.equal(stats.lowCoverPreview[0].colorCode, 'F1')
  assert.equal(stats.lowCoverPreview[0].coverDays, 3.3)

  const lowCoverBalances = getStockBalances(database, { warehouseId, onlyLowCover: true }) as StockBalance[]
  assert.equal(lowCoverBalances.length, 1)
  assert.equal(lowCoverBalances[0].code, 'ST-B')
  assert.equal(lowCoverBalances[0].colorCode, 'F1')

  // 4. 零头色号：只有 ST-A · B2（ST-C · C1 虽剩 4 片，但同编号没有大货色号，不算零头）
  assert.equal(stats.remnantQty, 5)
  assert.equal(stats.remnantRows, 1)
  assert.equal(stats.remnantPreview.length, 1)
  assert.equal(stats.remnantPreview[0].code, 'ST-A')
  assert.equal(stats.remnantPreview[0].colorCode, 'B2')

  const remnantBalances = getStockBalances(database, { warehouseId, onlyRemnant: true }) as StockBalance[]
  assert.equal(remnantBalances.length, 1)
  assert.equal(remnantBalances[0].code, 'ST-A')
  assert.equal(remnantBalances[0].colorCode, 'B2')

  // 5. 负库存
  assert.equal(stats.negativeRows, 1)

  // 6. 无查看成本权限时，正库存货值与缺成本数脱敏
  const maskedStats = requestContextStore.run(
    { currentUser: { id: 99, username: 'clerk', displayName: '库管', isSystemAdmin: false } },
    () => getStockStats(database, warehouseId),
  )
  assert.equal(maskedStats.positiveValueCents, null)
  assert.equal(maskedStats.positiveCostedRows, 0)
  assert.equal(maskedStats.positiveCostMissingRows, 0)
  assert.equal(maskedStats.lowCoverRows, 1, '非成本指标照常可见')
  assert.equal(maskedStats.remnantRows, 1, '非成本指标照常可见')

  console.log('库存台账顶部统计指标（在库货值 / 今日变动 / 快断货 / 零头色号 / 负库存）测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
