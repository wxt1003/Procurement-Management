import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createGoods, createSupplier, getDefaultWarehouseId, getStockBalances,
  openAppDatabase, postStockMovement, type AppDatabase,
} from './db'
import type { StockBalance, StockBalancePage, StockBalanceFilters } from '../src/types'

fs.mkdirSync(path.resolve('.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.resolve('.tmp', 'stock-valuation-'))
let db: AppDatabase | null = null

try {
  db = openAppDatabase(path.join(tempDir, 'value.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const supplier = createSupplier(database, { name: '估值测试供货商', type: '厂家' })
  const tile = createGoods(database, { code: 'VALUE-A', spec: '600*600', unit: '片', price: 0, supplierId: supplier.id })
  const missing = createGoods(database, { code: 'VALUE-B', spec: '800*800', unit: '片', price: 0 })
  const other = createGoods(database, { code: 'VALUE-C', spec: '600*1200', unit: '片', price: 0 })
  let line = 0
  function move(goodsId: number, colorCode: string, qty: number, costCents = 0, location = '', wh = warehouseId) {
    postStockMovement(database, {
      date: '2026-01-01', type: qty > 0 ? 'PURCHASE_IN' : 'SALES_OUT', goodsId, colorCode,
      qty, costCents, warehouseId: wh, location, sourceType: 'valuation-test', sourceLineId: ++line,
    })
  }
  const rows = (filters: StockBalanceFilters = {}) => getStockBalances(database, { includeValue: true, warehouseId, ...filters }) as StockBalance[]
  const page = (filters: StockBalanceFilters = {}) => getStockBalances(database, {
    includeValue: true, warehouseId, page: 1, pageSize: 1, groupBy: 'goods', ...filters,
  }) as StockBalancePage

  move(tile.id, 'A1', 2, 100, 'A区')
  move(tile.id, 'A1', 1, 101, 'B区')
  move(tile.id, 'A1', -1)
  move(tile.id, 'NEG', 1, 101)
  move(tile.id, 'NEG', -1.5)
  move(tile.id, 'DF', 2, 200)
  move(tile.id, 'SOLD', 1, 1000)
  move(tile.id, 'SOLD', -1)
  move(tile.id, 'ZERO-NO-COST', 1)
  move(tile.id, 'ZERO-NO-COST', -1)
  move(missing.id, 'M1', 1, 0, 'A区')
  move(missing.id, 'M1', 2, 0, 'B区')
  move(other.id, 'C1', 1, 555)

  const a1 = rows({ colorCode: 'A1' })[0]
  assert.equal(a1.qty, 2)
  assert.equal(a1.lastCostCents, 101)
  assert.ok(Math.abs(a1.averageUnitCostCents! - 301 / 3) < 0.000001, '单位成本保留小数分，不能用取整后的金额反推')
  assert.equal(rows({ colorCode: 'M1' })[0].averageUnitCostCents, null)
  assert.equal(a1.valueCents, 201, '金额使用加权平均，不能按最近进价算成 202')
  assert.equal(a1.locations.length, 2)
  assert.deepEqual(a1.locationValues, [{ location: 'A区', valueCents: 100 }, { location: 'B区', valueCents: 101 }])
  assert.equal(a1.locationValues!.reduce((sum, cell) => sum + cell.valueCents!, 0), a1.valueCents, '库位尾差必须守恒')
  assert.equal(rows({ onlyNegative: true })[0].valueCents, -51, '负半分与正半分一样向绝对值较大方向取整')

  const first = page()
  assert.equal(first.total, 3)
  assert.equal(first.rows.length, 3, '按编号分页须带齐命中的所有色号')
  assert.deepEqual(first.summary, { valueCents: 1105, costMissingRows: 1, costedRows: 4, negativeRows: 1 })
  const second = page({ page: 2 })
  assert.equal(second.rows[0].goodsId, missing.id)
  assert.deepEqual(second.summary, first.summary, '跨页金额必须是全部匹配结果')
  assert.deepEqual(page({ pageSize: 2, sort: 'qty_asc' }).summary, first.summary, '页大小和排序不改变合计')
  assert.equal(rows().filter(row => row.valueCents != null).reduce((sum, row) => sum + row.valueCents!, 0), first.summary!.valueCents)

  assert.deepEqual(page({ search: 'A1' }).summary, { valueCents: 201, costMissingRows: 0, costedRows: 1, negativeRows: 0 })
  assert.equal(page({ search: 'A1' }).rows.length, 1, '搜色号只能纳入命中的格子，不能把整个编号算进去')
  assert.equal(page({ search: '估值测试供货商' }).summary!.valueCents, 550)
  assert.equal(page({ colorScope: 'df' }).summary!.valueCents, 400)
  assert.equal(page({ onlyNegative: true }).summary!.valueCents, -51)
  assert.equal(page({ onlyStale: true }).summary!.valueCents, 1156, '仅呆滞只纳入匹配的正库存')
  assert.deepEqual(page({ search: 'VALUE-B' }).summary, { valueCents: null, costMissingRows: 1, costedRows: 0, negativeRows: 0 }, '全部缺成本不能显示为零')
  assert.deepEqual(page({ search: 'not-found' }).summary, { valueCents: 0, costMissingRows: 0, costedRows: 0, negativeRows: 0 })
  assert.equal(rows({ soldOut: 'all', colorCode: 'SOLD' })[0].valueCents, 0)
  assert.equal(rows({ soldOut: 'all', colorCode: 'ZERO-NO-COST' })[0].valueCents, 0, '零库存无需成本即可确定金额为零')
  assert.equal(page({ soldOut: 'all' }).summary!.costMissingRows, 1, '零库存缺成本不能增加缺成本计数')
  assert.equal(page({ soldOut: 'all' }).summary!.valueCents, first.summary!.valueCents)

  const wh2 = Number(database.prepare("INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES ('估值第二仓', 0, 1, datetime('now'))").run().lastInsertRowid)
  move(tile.id, 'A1', 2, 300, '', wh2)
  assert.equal(page({ colorCode: 'A1' }).summary!.valueCents, 360, '成本按批次跨仓计算，不应被仓库筛选截断')
  assert.equal(page({ colorCode: 'A1', warehouseId: wh2 }).summary!.valueCents, 360, '数量只统计所选仓库')
  assert.equal(page({ colorCode: 'A1', warehouseId: undefined }).summary!.valueCents, 720, '分仓金额先取整再汇总，与行金额一致')

  const legacy = getStockBalances(database, { warehouseId }) as StockBalance[]
  assert.ok(Array.isArray(legacy), '非分页接口仍返回数组')
  assert.equal(legacy[0].valueCents, undefined, '未请求金额的选货接口不额外计算')
  assert.equal(legacy[0].averageUnitCostCents, undefined)
  console.log('库存行金额 / 筛选合计 / 分页 / 负库存 / 库位尾差测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
