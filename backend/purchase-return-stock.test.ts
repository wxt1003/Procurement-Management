import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createGoods, createPurchase, getDefaultWarehouseId, openAppDatabase, postStockMovement, setStockNegativePolicy } from './db'
import type { PurchaseInput } from './models'

const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'purchase-return-stock-'))
const db = openAppDatabase(path.join(dir, 'test.db'))
try {
  const goods = createGoods(db, { code: 'RETURN-CHECK', spec: '600*600', unit: '片', price: 8 })
  const other = createGoods(db, { code: 'OTHER-CODE', spec: '600*600', unit: '片', price: 8 })
  const warehouseId = getDefaultWarehouseId(db)
  const otherWarehouseId = Number(db.prepare("INSERT INTO warehouses(name, is_default, is_active, created_at) VALUES ('其他仓库', 0, 1, '2026-11-16')").run().lastInsertRowid)
  const stock = (goodsId: number, colorCode: string, qty: number, warehouse: number = warehouseId) => postStockMovement(db, {
    date: '2026-11-16', type: 'MANUAL_ADJUST', goodsId, colorCode, warehouseId: warehouse, qty,
  })
  stock(goods.id, 'A1', 3)
  stock(goods.id, 'A2', 2)
  stock(goods.id, 'A1', 100, otherWarehouseId)
  stock(other.id, 'A1', 100)
  const make = (qty: number, extra: PurchaseInput = {}) => createPurchase(db, {
    date: '2026-11-16', goodsId: goods.id, code: goods.code, spec: goods.spec, unit: goods.unit,
    supplierName: '测试供货商', price: 8, qty, warehouseId, ...extra,
  })
  const count = () => (db.prepare('SELECT count(*) AS n FROM purchase_records').get() as { n: number }).n
  const balance = () => (db.prepare('SELECT SUM(qty) AS n FROM stock_balances WHERE goods_id = ? AND warehouse_id = ?').get(goods.id, warehouseId) as { n: number }).n
  const expectError = (qty: number, code: string, extra: PurchaseInput = {}) => {
    const before = count()
    assert.throws(() => make(qty, extra), (error: any) => {
      assert.equal(error.code, code)
      assert.equal(error.details.availableQty, 5)
      assert.equal(error.details.returnQty, Math.abs(qty))
      assert.equal(error.details.warehouseId, warehouseId)
      assert.match(error.message, /库存不足/)
      return true
    })
    assert.equal(count(), before, '被阻止的记录不能先写入再提示')
  }

  setStockNegativePolicy(db, 'FORBID')
  expectError(-6, 'PURCHASE_RETURN_STOCK_INSUFFICIENT')
  expectError(-6, 'PURCHASE_RETURN_STOCK_INSUFFICIENT', { confirmStockShortage: true })
  assert.equal(make(-5).qty, -5, '库存刚好够退时允许保存，按数量绝对值比较')
  assert.equal(make(-4, { colorCode: 'A1' }).qty, -4, '录入时比较编号合计，批次在审核时扣减')
  assert.equal(make(500).qty, 500, '正数进货不做退货库存校验')

  setStockNegativePolicy(db, 'WARN')
  expectError(-6, 'PURCHASE_RETURN_STOCK_CONFIRM_REQUIRED')
  expectError(-6, 'PURCHASE_RETURN_STOCK_CONFIRM_REQUIRED', { confirmStockShortage: 'true' })
  assert.equal(make(-6, { confirmStockShortage: true }).qty, -6)
  assert.equal(balance(), 5, '保存退货记录不提前扣库存')
  // After the warning is shown, changing the global rule to FORBID must still block the retry.
  setStockNegativePolicy(db, 'FORBID')
  expectError(-6, 'PURCHASE_RETURN_STOCK_INSUFFICIENT', { confirmStockShortage: true })
  setStockNegativePolicy(db, 'OFF')
  assert.equal(make(-1000).qty, -1000, '关闭校验维持原有行为')

  const empty = createGoods(db, { code: 'EMPTY-RETURN', spec: '600*600', unit: '片', price: 8 })
  setStockNegativePolicy(db, 'FORBID')
  assert.throws(() => make(-1, { goodsId: empty.id, code: empty.code }), (error: any) => error.details.availableQty === 0)
  assert.equal(make(-100, { warehouseId: otherWarehouseId }).qty, -100, '指定仓库使用自己的库存')

  const fractional = createGoods(db, { code: 'DECIMAL-RETURN', spec: '600*600', unit: '片', price: 8 })
  stock(fractional.id, 'A1', 0.1)
  stock(fractional.id, 'A2', 0.2)
  assert.equal(make(-0.3, { goodsId: fractional.id, code: fractional.code }).qty, -0.3, '小数库存相等时不能误拦')
  console.log('✅ 调货退货库存校验：严格禁止、警告确认、关闭、仓库隔离、跨色号合计及边界数量通过')
} finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }) }
