/**
 * 数据库重建：必须把全部业务数据清干净，又不能动账号、系统设置和仓库。
 *
 * 回归点：以前是手写的清表清单，进销存上线后没更新——
 * · 有报价单时 quote_items 的外键挡住 DELETE FROM goods，整个重建失败；
 * · 没有报价单时重建「成功」，却留下引用已删商品的库存结存、流水、销售单。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createQuote,
  createSalesOrder,
  getDefaultWarehouseId,
  getPaymentMethods,
  getPriceTiers,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  rebuildDatabase,
  setDatabaseRebuildPassword,
  setupInitialAdmin,
  type AppDatabase,
} from './db'
import { hashPassword } from './auth'
import { listRebuildTables } from './db/backup'
import { getSetting } from './db/core'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-rebuild-'))
let db: AppDatabase | null = null

function count(database: AppDatabase, table: string) {
  return (database.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n
}

try {
  db = openAppDatabase(path.join(tempDir, 'rebuild.db'))
  const database = db
  const admin = setupInitialAdmin(database, { username: 'admin', displayName: '管理员' }, hashPassword('AdminPassword123'))
  const warehouseId = getDefaultWarehouseId(database)
  setDatabaseRebuildPassword(database, 'rebuild-123')

  // 商品 + 报价单（quote_items → goods 没有级联）+ 库存 + 已过账的销售单
  const goods = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  createQuote(database, {
    customerName: '张三',
    quoteDate: '2026-10-01',
    validUntil: '2026-10-31',
    items: [{ goodsId: goods.id, brand: '路易多拉', model: '84301', qty: 10, unitPrice: 5 }],
  } as any)
  assert.equal(count(database, 'quote_items'), 1, '前置：报价明细应已写入')
  postStockMovement(database, {
    date: '2026-10-01', type: 'PURCHASE_IN', goodsId: goods.id,
    qty: 100, costCents: 400, warehouseId, sourceType: 'inbound_item', sourceLineId: 1,
  })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
  const order = createSalesOrder(database, {
    ledgerId: ledger.id, date: '2026-10-02', warehouseId,
    items: [{ goodsId: goods.id, qty: 5, priceCents: 600 }],
  } as any)
  postSalesOrder(database, order.id, admin.id)
  assert.ok(count(database, 'stock_movements') >= 2 && count(database, 'sales_orders') === 1, '前置：库存与销售数据应已写入')

  // 错误密码不能重建，数据原样保留
  assert.throws(() => rebuildDatabase(database, 'wrong'), /密码错误/)
  assert.equal(count(database, 'goods'), 1)

  rebuildDatabase(database, 'rebuild-123')

  // 业务表全部清空（seed 会补回的字典除外）
  const reseeded = new Set(['payment_methods', 'price_tiers', 'operation_logs'])
  for (const table of listRebuildTables(database)) {
    if (reseeded.has(table)) continue
    assert.equal(count(database, table), 0, `${table} 应已清空`)
  }
  for (const table of ['goods', 'quotes', 'quote_items', 'sales_orders', 'sales_order_items', 'stock_movements', 'stock_balances', 'debt_customers']) {
    assert.ok(listRebuildTables(database).includes(table), `${table} 应在重建清表范围内`)
  }

  // 字典回到默认，账号、设置、仓库保留
  assert.ok(getPaymentMethods(database).length > 0, '付款方式应恢复默认')
  assert.deepEqual(getPriceTiers(database).map(tier => tier.code), ['A', 'B'], '价位应恢复默认两档')
  assert.equal(count(database, 'users'), 1, '账号不能被清')
  assert.ok(getSetting(database, 'database_rebuild_password'), '重建密码设置要保留')
  assert.equal(getDefaultWarehouseId(database), warehouseId, '仓库保留')
  assert.deepEqual(database.pragma('foreign_key_check'), [], '重建后不能有悬空外键')

  // 重建后能正常重新建档
  createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  console.log('✅ database rebuild tests passed')
} catch (error) {
  console.error('❌ database rebuild tests failed:', error)
  process.exitCode = 1
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
