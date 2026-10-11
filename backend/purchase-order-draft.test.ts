import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addPurchaseFeeName,
  createPurchaseOrder,
  createPurchasePickupBatch,
  deletePurchaseFeeName,
  deletePurchaseOrder,
  deletePurchasePickupBatch,
  getPurchaseFeeNameUsageMap,
  getPurchaseFeeNames,
  getPurchaseOrder,
  getPurchaseOrderItemsForExport,
  getPurchaseOrderStats,
  getPurchaseOrders,
  openAppDatabase,
  openPurchaseOrder,
  payPurchaseOrder,
  updatePurchaseOrder,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-purchase-draft-'))
const dbPath = path.join(tempDir, 'test.db')
let db: AppDatabase | null = null

function expectValidationError(action: () => unknown, fragment: string) {
  assert.throws(action, error => {
    assert.match((error as Error).message, new RegExp(fragment))
    return true
  })
}

try {
  db = openAppDatabase(dbPath)
  const supplierId = Number(db.prepare(
    "INSERT INTO suppliers (name) VALUES ('宏达陶瓷')",
  ).run().lastInsertRowid)

  // ── 费用名称字典：上线时灌入四个旧预设 ─────────────────────────────────
  assert.deepEqual(getPurchaseFeeNames(db), ['送货费', '卸车费', '打包费', '过路费'])
  addPurchaseFeeName(db, '抹零')
  expectValidationError(() => addPurchaseFeeName(db!, '抹零'), '已存在')

  // ── 草稿：只要求选了供货商，数量单价可以先空着 ─────────────────────────
  const draftInput = {
    draft: true,
    date: '2026-10-11',
    supplierId,
    supplierName: '宏达陶瓷',
    remark: '等老板确认数量',
    items: [
      { goodsId: 0, code: 'HD8801', spec: '800x800', unit: '片', qty: 300, price: 42, feeRate: 0.5 },
      { goodsId: 0, code: 'HD3001', spec: '300x600', unit: '箱', qty: '', price: 68 },
    ],
    fees: [{ name: '送货费', amount: 200 }],
  }
  expectValidationError(() => createPurchaseOrder(db!, { ...draftInput, supplierId: 0 }), '请先选择供货商')
  expectValidationError(
    () => createPurchaseOrder(db!, { ...draftInput, fees: [{ name: '随便写的', amount: 10 }] }),
    '费用名称「随便写的」不存在',
  )
  const draft = createPurchaseOrder(db, draftInput)
  assert.equal(draft.status, 'DRAFT')
  assert.equal(draft.orderNo, '', '草稿不分配单号')
  assert.equal(draft.items.length, 2)
  assert.equal(draft.items[0].id, 0, '草稿明细不进 purchase_records')
  assert.equal(draft.items[1].qty, 0)
  assert.equal(draft.itemCount, 2)
  assert.equal(draft.totalQty, 300)
  assert.equal(draft.totalAmount, 300 * 42)
  assert.equal(draft.itemFeeAmount, 150)
  assert.equal(draft.payableAmount, 300 * 42 + 150 + 200)
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS c FROM purchase_records').get() as { c: number }).c, 0,
    '草稿明细不能写进 purchase_records（直发、入库待审等处都在直接查它）',
  )

  // 草稿不进指标、不能付款，列表里能看到
  assert.equal(getPurchaseOrderStats(db).totalOrders, 0)
  assert.equal(getPurchaseOrders(db).total, 1)
  assert.equal(getPurchaseOrders(db, { status: 'DRAFT' }).total, 1)
  assert.equal(getPurchaseOrders(db, { status: 'OPEN' }).total, 0)
  assert.equal(getPurchaseOrders(db, { pickState: 'done' }).total, 0, '草稿开单量是 0，不能算成已提完')
  assert.equal(getPurchaseOrders(db, { search: 'HD3001' }).total, 1, '按编号能搜到草稿')
  expectValidationError(() => payPurchaseOrder(db!, draft.id, { amount: 100, date: '2026-10-11', method: '现金' }), '草稿还没开单')

  // 改草稿：整份替换
  const edited = updatePurchaseOrder(db, draft.id, { ...draftInput, remark: '改过', items: [...draftInput.items, { code: 'HD6601', unit: '片', qty: 0, price: 0 }] })
  assert.equal(edited.status, 'DRAFT')
  assert.equal(edited.remark, '改过')
  assert.equal(edited.items.length, 3)

  // ── 确认开单：按正式规则校验 ──────────────────────────────────────────
  expectValidationError(() => openPurchaseOrder(db!, draft.id), '开单数量必须大于 0')
  updatePurchaseOrder(db, draft.id, {
    ...draftInput,
    items: [
      { goodsId: 0, code: 'HD8801', spec: '800x800', unit: '片', qty: 300, price: 42, feeRate: 0.5 },
      { goodsId: 0, code: 'HD3001', spec: '300x600', unit: '箱', qty: 80, price: 68 },
    ],
  })
  const opened = openPurchaseOrder(db, draft.id)
  assert.equal(opened.status, 'OPEN')
  assert.match(opened.orderNo, /^CG-\d{8}-01$/)
  assert.ok(opened.openedAt, '记下开单时间')
  assert.equal(opened.items.length, 2)
  assert.ok(opened.items.every(item => item.id > 0), '开单后明细写进 purchase_records')
  assert.equal(opened.totalQty, 380)
  assert.equal(opened.payableAmount, 300 * 42 + 80 * 68 + 150 + 200)
  assert.equal(opened.fees.length, 1)
  assert.equal(getPurchaseOrderStats(db).totalOrders, 1)
  assert.equal(getPurchaseOrderStats(db).pendingQty, 380)
  expectValidationError(() => openPurchaseOrder(db!, draft.id), '已经开过单')

  // ── 批量提货：一个事务，同一个 batch_key ───────────────────────────────
  const [lineA, lineB] = opened.items
  expectValidationError(
    () => createPurchasePickupBatch(db!, opened.id, {
      date: '2026-10-11', remark: '粤E·3K721',
      lines: [{ recordId: lineA.id, qty: 100 }, { recordId: lineB.id, qty: 81 }],
    }),
    '只剩 80 未提',
  )
  assert.equal(getPurchaseOrder(db, opened.id).pickedQty, 0, '任一行超出，整批都不保存')
  expectValidationError(
    () => createPurchasePickupBatch(db!, opened.id, {
      date: '2026-10-11', lines: [{ recordId: lineA.id, qty: 1 }, { recordId: lineA.id, qty: 1 }],
    }),
    '只能出现一次',
  )
  const afterBatch = createPurchasePickupBatch(db, opened.id, {
    date: '2026-10-11', remark: '粤E·3K721 老陈',
    lines: [{ recordId: lineA.id, qty: 100 }, { recordId: lineB.id, qty: 80 }, { recordId: lineA.id, qty: 0 }],
  })
  assert.equal(afterBatch.pickedQty, 180)
  assert.equal(afterBatch.pickups.length, 2)
  assert.equal(afterBatch.pickups[0].batchKey, afterBatch.pickups[1].batchKey, '同一次提交同一批')
  assert.equal(afterBatch.pickups[0].remark, '粤E·3K721 老陈')
  // 行内只提一个编号：也走批量接口，自成一批
  const single = createPurchasePickupBatch(db, opened.id, { date: '2026-10-12', lines: [{ recordId: lineA.id, qty: 50 }] })
  assert.equal(single.pickedQty, 230)
  const keys = new Set(single.pickups.map(pickup => pickup.batchKey))
  assert.equal(keys.size, 2)

  // 草稿不能提货
  const draft2 = createPurchaseOrder(db, { ...draftInput, fees: [] })
  expectValidationError(() => createPurchasePickupBatch(db!, draft2.id, { date: '2026-10-11', lines: [{ recordId: lineA.id, qty: 1 }] }), '草稿还没开单')
  // 别的单的明细行不能混进来
  const opened2 = openPurchaseOrder(db, updatePurchaseOrder(db, draft2.id, {
    ...draftInput, fees: [], items: [{ code: 'X1', unit: '片', qty: 10, price: 1 }],
  }).id)
  expectValidationError(() => createPurchasePickupBatch(db!, opened2.id, { date: '2026-10-11', lines: [{ recordId: lineA.id, qty: 1 }] }), '不属于这张采购单')

  // ── 整批撤销 ─────────────────────────────────────────────────────────
  const truckKey = afterBatch.pickups[0].batchKey
  // HD8801 已入库 200：撤掉这一车（HD8801 100）后已提只剩 150，少于已入库，整批不撤
  db.prepare('UPDATE purchase_records SET received_qty = 200 WHERE id = ?').run(lineA.id)
  expectValidationError(() => deletePurchasePickupBatch(db!, truckKey), '会少于已入库量')
  assert.equal(getPurchaseOrder(db, opened.id).pickedQty, 230)
  db.prepare('UPDATE purchase_records SET received_qty = 0 WHERE id = ?').run(lineA.id)
  const undone = deletePurchasePickupBatch(db, truckKey)!
  assert.equal(undone.pickedQty, 50)
  assert.equal(undone.pickups.length, 1)
  expectValidationError(() => deletePurchasePickupBatch(db!, truckKey), '已经撤销过')

  // ── 导出明细：按筛选取已开单的明细行，草稿不导出 ────────────────────────
  createPurchaseOrder(db, { ...draftInput, fees: [] })
  const exported = getPurchaseOrderItemsForExport(db, { supplierId })
  assert.equal(exported.truncated, false)
  assert.equal(exported.rows.length, 3, '两张已开单共 3 行，草稿不算')
  const exportedA = exported.rows.find(row => row.code === 'HD8801')!
  assert.equal(exportedA.orderNo, opened.orderNo)
  assert.equal(exportedA.pickedQty, 50)
  assert.equal(exportedA.remainingQty, 250)
  assert.equal(getPurchaseOrderItemsForExport(db, { search: 'X1' }).rows.length, 1)

  // ── 删除草稿 ─────────────────────────────────────────────────────────
  const draftCount = getPurchaseOrders(db, { status: 'DRAFT' }).total
  const lastDraft = getPurchaseOrders(db, { status: 'DRAFT' }).rows[0]
  deletePurchaseOrder(db, lastDraft.id)
  assert.equal(getPurchaseOrders(db, { status: 'DRAFT' }).total, draftCount - 1)

  // ── 用过的费用名称不能删 ──────────────────────────────────────────────
  assert.equal(getPurchaseFeeNameUsageMap(db)['送货费'].inUse, true)
  assert.throws(() => deletePurchaseFeeName(db!, '送货费'), /已被使用/)
  deletePurchaseFeeName(db, '过路费')
  assert.ok(!getPurchaseFeeNames(db).includes('过路费'))

  db.close()
  db = null
  // 重新打开不会把删掉的名称再灌回来
  db = openAppDatabase(dbPath)
  assert.ok(!getPurchaseFeeNames(db).includes('过路费'), '字典只在上线时灌一次')

  console.log('采购单草稿、开单、批量提货与导出测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
