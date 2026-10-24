/**
 * 按库位的流水（stock_location_movements，2026-10-24）。
 *
 * 守住的约束：
 * · 每笔库存流水按库位拆行，各行之和 = 那笔流水；一笔从两处扣的出库是两行
 * · 各库位累计 = 当前库位分布（getLocationSplits），台账上手工挪库位也记进来
 * · 流水页的结存按 编号 × 色号 × 库位 各自累计；汇总没筛库位时挪库位不算入出
 * · 老流水回填：只在一处的批次算那一处；分在几处的算未指定，再补库位调整对到现在的分布
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addStorageLocation,
  createGoods,
  createSupplier,
  getDefaultWarehouseId,
  getLocationSplits,
  getStockLocationMovements,
  moveBatchLocation,
  openAppDatabase,
  postStockMovement,
  type AppDatabase,
} from './db'
import { backfillLocationMovements } from './db/stockLocation'
import { NO_LOCATION_FILTER } from './db/stock'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-location-ledger-'))
let db: AppDatabase | null = null

try {
  db = openAppDatabase(path.join(tempDir, 'ledger.db'))
  const database = db
  const wh = getDefaultWarehouseId(database)
  const supplier = createSupplier(database, { name: '库位流水测试厂', type: '厂家' })
  const tile = createGoods(database, { code: 'LL-1', brand: '', spec: '600*1200', unit: '片', price: 50, supplierId: supplier.id })
  for (const name of ['A区', 'B区', 'C区']) addStorageLocation(database, name)

  let line = 0
  const move = (qty: number, location?: string, color = 'K1', date = '2026-10-24') => postStockMovement(database, {
    date, type: qty > 0 ? 'PURCHASE_IN' : 'SALES_OUT', goodsId: tile.id, colorCode: color,
    qty, warehouseId: wh, sourceType: 'test', sourceLineId: ++line, location,
  })
  const ledger = (filters: Record<string, unknown> = {}) => getStockLocationMovements(database, {
    goodsId: tile.id, colorCode: 'K1', warehouseId: wh, order: 'asc', withSummary: true, page: 1, pageSize: 200, ...filters,
  } as never) as ReturnType<typeof getStockLocationMovements> & { summary: { openingQty: number; inQty: number; outQty: number }; locations: string[] }
  /** 各库位累计（按库位的流水）必须等于当前库位分布 */
  const assertConsistent = (color = 'K1', message = '') => {
    const sums = new Map<string, number>()
    for (const row of database.prepare(`
      SELECT location, SUM(qty) AS qty FROM stock_location_movements WHERE goods_id = ? AND color_code = ? AND warehouse_id = ? GROUP BY location
    `).all(tile.id, color, wh) as Array<{ location: string; qty: number }>) {
      if (Math.round(row.qty * 10000) !== 0) sums.set(row.location, Math.round(row.qty * 10000) / 10000)
    }
    const expected = new Map(getLocationSplits(database, tile.id, color, wh).filter(s => s.qty !== 0).map(s => [s.location, s.qty]))
    assert.deepEqual(Object.fromEntries(sums), Object.fromEntries(expected), `库位累计对得上分布 ${message}`)
  }

  /* ── 入库按库位记；没选库位又从没记过的是未指定 ── */
  move(10)
  move(30, 'A区')
  move(20, 'B区')
  assertConsistent('K1', '入库后')

  /* ── 出库先扣未指定、再先进先出：一笔拆成两行 ── */
  const out = move(-15)
  const outRows = database.prepare('SELECT location, qty FROM stock_location_movements WHERE movement_id = ? ORDER BY id')
    .all(out.movementId)
  assert.deepEqual(outRows, [{ location: 'A区', qty: -5 }, { location: '', qty: -10 }], '一笔出库从两处扣，记两行')
  assertConsistent('K1', '出库后')

  /* ── 流水页：结存按库位各自累计 ── */
  let page = ledger()
  assert.equal(page.total, 5)
  assert.deepEqual(
    page.rows.map(r => [r.location, r.qty, r.balanceAfter]),
    [['', 10, 10], ['A区', 30, 30], ['B区', 20, 20], ['A区', -5, 25], ['', -10, 0]],
  )
  assert.deepEqual(page.locations, ['A区', 'B区', ''], '库位选项：未指定排最后')
  assert.deepEqual(page.summary, { openingQty: 0, inQty: 60, outQty: 15 }, '没筛库位：按整笔流水算入出')

  /* ── 筛某一处 / 未指定 ── */
  page = ledger({ location: 'A区' })
  assert.deepEqual(page.rows.map(r => r.balanceAfter), [30, 25])
  assert.deepEqual(page.summary, { openingQty: 0, inQty: 30, outQty: 5 })
  page = ledger({ location: NO_LOCATION_FILTER })
  assert.deepEqual(page.rows.map(r => r.qty), [10, -10])

  /* ── 台账手工挪库位：记成库位调整两行，结存总数不变 ── */
  moveBatchLocation(database, { goodsId: tile.id, colorCode: 'K1', warehouseId: wh, from: 'A区', to: 'C区', qty: 5, operatorId: 1 })
  assertConsistent('K1', '挪库位后')
  page = ledger()
  const moves = page.rows.filter(r => r.type === 'LOCATION_MOVE')
  assert.deepEqual(moves.map(r => [r.location, r.qty, r.movementId]), [['A区', -5, 0], ['C区', 5, 0]])
  assert.equal(moves[0].remark, 'A区 → C区')
  assert.deepEqual(page.summary, { openingQty: 0, inQty: 60, outQty: 15 }, '没筛库位时挪库位不算入出')
  assert.deepEqual(ledger({ location: 'C区' }).summary, { openingQty: 0, inQty: 5, outQty: 0 }, '筛了库位，挪进来算入')
  assert.deepEqual(ledger({ type: 'LOCATION_MOVE' }).rows.length, 2, '按类型筛库位调整')

  /* ── 卖超再补货：负库存也对得上 ── */
  move(-60)
  assertConsistent('K1', '卖超后')
  move(8)
  assertConsistent('K1', '补货后')
  /* ── 卖超后补货：负数挂在最近进货的那一处（库位分布的口径），按库位的流水照实记 ── */
  move(4, 'B区', 'K1', '2026-10-30')
  assertConsistent('K1', '负库存补货后')

  /* ── 期初：起始日之前、同一库位的累计 ── */
  move(5, 'A区', 'OPN', '2026-10-20')
  move(2, 'B区', 'OPN', '2026-10-21')
  move(4, 'A区', 'OPN', '2026-10-30')
  page = ledger({ colorCode: 'OPN', location: 'A区', dateFrom: '2026-10-30' })
  assert.deepEqual(page.rows.map(r => [r.qty, r.balanceAfter]), [[4, 9]])
  assert.deepEqual(page.summary, { openingQty: 5, inQty: 4, outQty: 0 })
  assertConsistent('OPN')

  /* ── 老流水回填 ── */
  // 只在一处的批次：老流水都算那一处
  move(12, 'C区', 'ONE')
  move(-2, undefined, 'ONE')
  // 分在几处的：算未指定，再补库位调整对齐
  move(7, 'A区', 'MULTI')
  move(3, 'B区', 'MULTI')
  database.prepare("DELETE FROM stock_location_movements WHERE color_code IN ('ONE', 'MULTI')").run()
  backfillLocationMovements(database)
  assert.deepEqual(
    database.prepare("SELECT location, qty, movement_id > 0 AS real FROM stock_location_movements WHERE color_code = 'ONE' ORDER BY id").all(),
    [{ location: 'C区', qty: 12, real: 1 }, { location: 'C区', qty: -2, real: 1 }],
    '只在一处：老流水都算那一处，不补调整',
  )
  assertConsistent('ONE', '回填（一处）')
  const multi = database.prepare("SELECT location, qty, movement_id > 0 AS real FROM stock_location_movements WHERE color_code = 'MULTI' ORDER BY id").all()
  assert.deepEqual(multi, [
    { location: '', qty: 7, real: 1 },
    { location: '', qty: 3, real: 1 },
    { location: '', qty: -10, real: 0 },
    { location: 'A区', qty: 7, real: 0 },
    { location: 'B区', qty: 3, real: 0 },
  ], '分在几处：老流水算未指定，补库位调整')
  assertConsistent('MULTI', '回填（多处）')
  const count = (database.prepare('SELECT COUNT(*) AS n FROM stock_location_movements').get() as { n: number }).n
  backfillLocationMovements(database)
  assert.equal((database.prepare('SELECT COUNT(*) AS n FROM stock_location_movements').get() as { n: number }).n, count, '再跑一次不动')

  console.log('stock-location-ledger tests passed')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
