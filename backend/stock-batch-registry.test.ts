/**
 * 登记新色号（2026-10-25）：给现有编号先建一个库存为 0 的色号。
 *
 * · 默认参考进价取其他批次最近一笔入库成本；库位由人指定，记成「记住的库位」
 * · 台账默认「在库」不显示，「含已出完」里有，标新色号；入库批次、盘点、开单搜索、色号写法对齐都认它
 * · 货没到先卖：销售成本按参考进价兜底
 * · 没有任何进出时可以改库位、参考进价，可以删；有了进出就不行
 * · 编号合并：被合并编号登记的新色号跟着档案删，新色号不能撞上保留编号登记过的
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addStorageLocation,
  approveInbound,
  auditStockBalanceConsistency,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createPurchase,
  createSalesOrder,
  createUser,
  deleteRegisteredBatch,
  ensureDefaultOrganization,
  getBatchesByGoods,
  getDefaultWarehouseId,
  getLocationSplits,
  getNewBatchDefaults,
  getStockBalances,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  registerBatch,
  resolveBatchColorCode,
  searchSalesGoods,
  setStockNegativePolicy,
  setUserPermissions,
  updateRegisteredBatch,
  type AppDatabase,
} from './db'
import { mergeGoods } from './db/goodsMerge'
import { ROUTE_DEFINITIONS } from './server'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-batch-registry-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string, message?: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), message ?? `期望包含「${fragment}」，实际「${error.message}」`)
    return true
  })
}

try {
  console.log('--- 登记新色号测试 ---')
  db = openAppDatabase(path.join(tempDir, 'registry.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  setStockNegativePolicy(database, 'WARN')
  addStorageLocation(database, 'A区')
  addStorageLocation(database, 'B区')
  const org = ensureDefaultOrganization(database)
  const bob = createUser(database, { username: 'bob', displayName: '审核员', organizationId: org.id, isSystemAdmin: false }, 'scrypt$fake$hash')
  setUserPermissions(database, bob.id, ['stock.inbound.approve', 'stock.adjust'])

  const tile = createGoods(database, { code: '84301', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: '2026-10-01', type: 'PURCHASE_IN', goodsId: tile.id, colorCode: 'K1', qty: 100, costCents: 520,
    warehouseId, sourceType: 'test', sourceLineId: 1, location: 'B区',
  })

  /* ── 1. 默认参考进价、重复与 DF ── */
  const defaults = getNewBatchDefaults(database, { goodsId: tile.id, warehouseId })
  assert.equal(defaults.refCostCents, 520, '默认取其他批次最近一笔入库成本')
  assert.deepEqual(defaults.colors, ['K1'])
  const bare = createGoods(database, { code: '99001', spec: '600*600', unit: '片', price: 3.2 })
  assert.equal(getNewBatchDefaults(database, { goodsId: bare.id, warehouseId }).refCostCents, 320, '从没入过库的编号用档案进价')

  const added = registerBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'N9', location: 'A区' }, bob.id)
  assert.deepEqual([added.colorCode, added.location, added.refCostCents], ['N9', 'A区', 520])
  expectError(() => registerBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'n9' }, bob.id), '已经有色号', '不分大小写不能重复')
  expectError(() => registerBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'k1' }, bob.id), '已经有色号', '不能和已有批次重复')
  expectError(() => registerBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'DF' }, bob.id), '不用登记')
  expectError(() => registerBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'Z1', location: '不存在' }, bob.id), '不存在')
  expectError(() => registerBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'Z1', refCostCents: -1 }, bob.id), '不能为负数')

  /* ── 2. 台账：默认在库不显示，含已出完里有、标新色号，最近进价显示参考进价 ── */
  const inStock = getStockBalances(database, { goodsId: tile.id, warehouseId }) as Array<{ colorCode: string }>
  assert.deepEqual(inStock.map(row => row.colorCode), ['K1'], '默认「在库」不显示 0 库存的新色号')
  const all = getStockBalances(database, { goodsId: tile.id, warehouseId, soldOut: 'all' }) as Array<{ colorCode: string; qty: number; isNew: boolean; lastCostCents: number | null; location: string }>
  const n9 = all.find(row => row.colorCode === 'N9')!
  assert.deepEqual([n9.qty, n9.isNew, n9.lastCostCents, n9.location], [0, true, 520, 'A区'])
  assert.equal(all.find(row => row.colorCode === 'K1')!.isNew, false)

  /* ── 3. 入库批次选择、写法对齐、开单搜索都认它 ── */
  const batches = getBatchesByGoods(database, [tile.id], warehouseId).get(tile.id)!
  assert.ok(batches.some(batch => batch.colorCode === 'N9' && batch.location === 'A区' && batch.isNew), '入库批次选择列出新色号，带「新色号」标记')
  assert.equal(batches.find(batch => batch.colorCode === 'K1')!.isNew, false)
  assert.equal(resolveBatchColorCode(database, tile.id, warehouseId, 'n9'), 'N9', '入库录成小写也并进登记的色号')
  const options = searchSalesGoods(database, '84301', undefined, warehouseId)
  const n9Option = options.find(option => option.colorCode === 'N9')
  assert.ok(n9Option, '开单搜索列出新色号')
  assert.deepEqual([n9Option.availableQty, n9Option.location], [0, 'A区'])
  // 只有登记色号的编号：开单只出这个色号，不再冒一行「未指定色号」
  registerBatch(database, { goodsId: bare.id, warehouseId, colorCode: 'M1' }, bob.id)
  assert.deepEqual(searchSalesGoods(database, '99001', undefined, warehouseId).map(option => option.colorCode), ['M1'])

  /* ── 4. 改库位、参考进价 ── */
  const edited = updateRegisteredBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'N9', location: 'B区', refCostCents: 600 })
  assert.deepEqual([edited.location, edited.refCostCents], ['B区', 600])
  updateRegisteredBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'N9', location: 'A区', refCostCents: 600 })

  /* ── 5. 货没到先卖：成本按参考进价兜底；有了进出就不能再改、删 ── */
  const customer = createDebtCustomer(database, { name: '宋老师' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '测试工地' })
  const sale = createSalesOrder(database, {
    date: '2026-10-20', ledgerId: ledger.id, items: [{ goodsId: tile.id, colorCode: 'N9', qty: 3, priceCents: 900 }],
  })
  postSalesOrder(database, sale.id, bob.id)
  const soldItem = (database.prepare('SELECT cost_amount_cents FROM sales_order_items WHERE order_id = ?').get(sale.id) as { cost_amount_cents: number | null })
  assert.equal(soldItem.cost_amount_cents, 1800, '3 片 × 参考进价 6.00')
  expectError(() => updateRegisteredBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'N9', location: 'B区' }), '已经有进出记录')
  expectError(() => deleteRegisteredBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'N9' }), '已经有进出记录')
  const afterSale = (getStockBalances(database, { goodsId: tile.id, warehouseId, soldOut: 'all' }) as Array<{ colorCode: string; qty: number; isNew: boolean }>)
    .find(row => row.colorCode === 'N9')!
  assert.deepEqual([afterSale.qty, afterSale.isNew], [-3, false], '有了进出就不再是新色号')

  // 补货入库不选库位：货放进登记的那一处；有了真实入库成本后成本按它算
  const record = createPurchase(database, {
    date: '2026-10-21', goodsId: tile.id, code: tile.code, spec: tile.spec, unit: '片',
    qty: 10, supplierId: 1, supplierName: '测试供货商', price: 5, address: '仓库',
  })
  approveInbound(database, { warehouseId, lines: [{ recordId: record.id, receivedQty: 10, colorCode: 'n9', costPrice: 5 }] }, bob.id)
  assert.deepEqual(getLocationSplits(database, tile.id, 'N9', warehouseId), [{ location: 'A区', qty: 7 }], '没选库位就放进登记的库位')
  const sale2 = createSalesOrder(database, {
    date: '2026-10-22', ledgerId: ledger.id, items: [{ goodsId: tile.id, colorCode: 'N9', qty: 2, priceCents: 900 }],
  })
  postSalesOrder(database, sale2.id, bob.id)
  assert.equal((database.prepare('SELECT cost_amount_cents FROM sales_order_items WHERE order_id = ?').get(sale2.id) as { cost_amount_cents: number }).cost_amount_cents,
    1000, '有了带成本的入库就按入库成本，参考进价不再参与')

  /* ── 6. 删掉登记错的（没有进出） ── */
  registerBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'X0', location: 'B区' }, bob.id)
  deleteRegisteredBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'X0' })
  assert.ok(!(getStockBalances(database, { goodsId: tile.id, warehouseId, soldOut: 'all' }) as Array<{ colorCode: string }>).some(row => row.colorCode === 'X0'))
  assert.deepEqual(getLocationSplits(database, tile.id, 'X0', warehouseId), [], '记住的库位一起删')
  expectError(() => deleteRegisteredBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'K1' }), '不是登记的新色号', '普通批次不能当登记的删')

  /* ── 7. 编号合并：被合并编号登记的新色号跟着删；新色号不能撞上保留编号登记过的 ── */
  const twin = createGoods(database, { code: '84301-B', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: '2026-10-01', type: 'PURCHASE_IN', goodsId: twin.id, colorCode: 'K1', qty: 5, costCents: 520,
    warehouseId, sourceType: 'test', sourceLineId: 2,
  })
  registerBatch(database, { goodsId: twin.id, warehouseId, colorCode: 'T7' }, bob.id)
  registerBatch(database, { goodsId: tile.id, warehouseId, colorCode: 'Q5' }, bob.id)
  expectError(() => mergeGoods(database, {
    goodsIds: [tile.id, twin.id], targetId: tile.id,
    choices: [{ goodsId: twin.id, colorCode: 'K1', mode: 'new', newColor: 'q5' }],
  }, bob.id), '已存在')
  mergeGoods(database, { goodsIds: [tile.id, twin.id], targetId: tile.id }, bob.id)
  assert.equal(Number((database.prepare('SELECT COUNT(*) AS n FROM stock_batch_registry WHERE goods_id = ?').get(twin.id) as { n: number }).n), 0)

  assert.deepEqual(auditStockBalanceConsistency(database), [], '结存仍等于流水合计')

  /* ── 8. 四个接口都要「库存调整」权限 ── */
  for (const key of ['GET /api/stock/new-batch-defaults', 'POST /api/stock/registered-batches', 'PUT /api/stock/registered-batches', 'POST /api/stock/registered-batches/delete']) {
    const route = ROUTE_DEFINITIONS.find(item => `${item.method} ${item.path}` === key)
    assert.deepEqual(route?.auth, { permission: 'stock.adjust' }, `${key} 要「库存调整」权限`)
  }
  console.log('登记新色号测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
