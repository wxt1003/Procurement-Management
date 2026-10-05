/**
 * 单据明细的编号 / 规格 / 单位一律取商品档案。
 * 以前直接存客户端传的值：传错（或被改）之后，单据上印的编号和实际扣库存的商品对不上。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createSalesOrder,
  createStockCountOrder,
  getDefaultWarehouseId,
  openAppDatabase,
  type AppDatabase,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-item-master-'))
let db: AppDatabase | null = null
try {
  db = openAppDatabase(path.join(tempDir, 'items.db'))
  const warehouseId = getDefaultWarehouseId(db)
  const goods = createGoods(db, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  const customer = createDebtCustomer(db, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(db, { customerId: customer.id, address: '城东工地' })

  const order = createSalesOrder(db, {
    ledgerId: ledger.id, warehouseId,
    items: [{ goodsId: goods.id, code: 'FAKE-999', spec: '伪造规格', unit: '吨', qty: 2, priceCents: 500 }],
  } as any)
  assert.equal(order.items![0].code, '84301')
  assert.equal(order.items![0].spec, '400*800 路易多拉', '规格栏与开单界面一致：规格 + 品牌')
  assert.equal(order.items![0].unit, '片')

  const count = createStockCountOrder(db, {
    warehouseId,
    items: [{ goodsId: goods.id, code: 'FAKE-999', spec: '伪造规格', unit: '吨', actualQty: 3 }],
  } as any)
  assert.equal(count.items![0].code, '84301')
  assert.equal(count.items![0].spec, '400*800')
  assert.equal(count.items![0].unit, '片')
  console.log('✅ item master data tests passed')
} catch (error) {
  console.error('❌ item master data tests failed:', error)
  process.exitCode = 1
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
