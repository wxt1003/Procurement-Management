/**
 * 费用分摊记录（2026-10-14）：
 * · 采用时存，金额由后端按进货记录重算（前端只给比例依据和单独费用）
 * · 审核入库时自动挂上入库单和实际入库单价，状态 未入库 → 部分入库 → 已入库
 * · 同一批货采用两次：只挂最新那条，旧的一直未入库
 * · 备注能改；有货入库的记录不能删
 * · 待审核队列带上最新一次分摊的每单位分摊：A 算分摊、B 审核，B 打开就是分摊后的单价
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  approveInbound,
  createFreightAllocation,
  createGoods,
  createPurchase,
  createPurchaseOrder,
  createPurchasePickup,
  createUser,
  deleteFreightAllocation,
  ensureDefaultOrganization,
  getDefaultWarehouseId,
  getFreightAllocation,
  getFreightAllocations,
  getPendingInbound,
  openAppDatabase,
  reverseInboundOrder,
  setUserPermissions,
  updateFreightAllocationNote,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-freight-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), `期望包含「${fragment}」，实际「${error.message}」`)
    return true
  })
}

try {
  console.log('--- 费用分摊记录测试 ---')
  db = openAppDatabase(path.join(tempDir, 'freight.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const org = ensureDefaultOrganization(database)
  const bob = createUser(database, { username: 'bob', displayName: '审核员', organizationId: org.id, isSystemAdmin: false }, 'scrypt$fake$hash')

  const tileA = createGoods(database, { code: 'A801', spec: '800*800', unit: '片', price: 4.6 })
  const tileB = createGoods(database, { code: 'B612', spec: '600*1200', unit: '片', price: 9.8 })
  const tileC = createGoods(database, { code: 'C660', spec: '600*600', unit: '片', price: 5.2 })
  const mk = (goods: { id: number; code: string; spec: string }, qty: number, price: number, supplierId: number, supplierName: string) =>
    createPurchase(database, {
      date: '2026-10-13', goodsId: goods.id, code: goods.code, spec: goods.spec, unit: '片',
      qty, supplierId, supplierName, price, address: '测试地址',
    })
  const rA = mk(tileA, 700, 4.6, 1, '佛山宏达陶瓷')
  const rB = mk(tileB, 600, 9.8, 1, '佛山宏达陶瓷')
  const rC = mk(tileC, 600, 5.2, 2, '佛山美景建材')

  const input = {
    warehouseId, basis: 'weight', note: '粤E·8K312',
    fees: [{ name: '运费', amount: 1000 }, { name: '', amount: '' }],
    lines: [
      { recordId: rA.id, basisValue: 4000, boxes: 175, boxUnit: '件', weightKg: 4000, ownMode: 'none', ownValue: '' },
      { recordId: rB.id, basisValue: 4000, boxes: 300, boxUnit: '件', weightKg: 4000, ownMode: 'fixed', ownValue: 50 },
      { recordId: rC.id, basisValue: 2000, boxes: 150, boxUnit: '件', weightKg: 2000, ownMode: 'rate', ownValue: 2 },
    ],
  }

  /* ── 1. 采用时存，金额后端重算 ── */
  const first = createFreightAllocation(database, input, bob.id)
  assert.equal(first.status, 'pending', '刚存的记录是未入库')
  assert.equal(first.pool, 1000)
  assert.equal(first.ownTotal, 350, '单独费用：固定 50 + 每件 2 × 150 件')
  assert.equal(first.total, 1350)
  assert.equal(first.createdByName, '审核员')
  assert.deepEqual(first.fees, [{ name: '运费', amount: 1000 }], '空的费用行不存')
  const lineA = first.lines.find(line => line.recordId === rA.id)!
  assert.equal(lineA.share, 400, '按重量 4000 / 10000 分到 400')
  assert.equal(lineA.unitFee, 0.57, '400 ÷ 700 到分')
  assert.equal(lineA.calcCostPrice, 5.17, '分摊算出单价 = 进价 4.6 + 0.57')
  assert.equal(lineA.supplierName, '佛山宏达陶瓷')
  assert.equal(lineA.inboundCostPrice, null)

  expectError(() => createFreightAllocation(database, { ...input, basis: 'xx' }, bob.id), '分摊依据无效')
  expectError(() => createFreightAllocation(database, { ...input, fees: [{ name: '优惠', amount: -10 }] }, bob.id), '不能是负数')
  expectError(
    () => createFreightAllocation(database, { ...input, lines: [{ ...input.lines[0], basisValue: '' }, ...input.lines.slice(1)] }, bob.id),
    '缺比例依据',
  )

  /* ── 2. 同一批货再采用一次：两条都留，审核只挂最新那条 ── */
  const second = createFreightAllocation(database, { ...input, note: '重算' }, bob.id)
  assert.equal(getFreightAllocations(database, { warehouseId }).length, 2)

  /* ── 2b. 待审核队列带上分摊结果（取最新那条），数量变了就作废 ── */
  const pendingLine = (recordId: number) => getPendingInbound(database, { warehouseId }).flatMap(g => g.lines).find(l => l.recordId === recordId)!
  assert.equal(pendingLine(rA.id).allocatedUnitFee, 0.57, '队列里带上每单位分摊，前端按 进价 + 它 预填')
  assert.equal(pendingLine(rA.id).freightAllocationId, second.id, '取最新那条分摊记录')
  database.prepare('UPDATE purchase_records SET qty = 500 WHERE id = ?').run(rC.id)
  assert.equal(pendingLine(rC.id).allocatedUnitFee, null, '分摊后数量变了，每单位分摊作废')
  database.prepare('UPDATE purchase_records SET qty = 600 WHERE id = ?').run(rC.id)
  assert.equal(pendingLine(rC.id).allocatedUnitFee, 0.83, '数量改回来又对得上：(公共 200 + 每件 2 × 150) ÷ 600 片')

  /* ── 3. 审核入库：宏达那一车（A、B），A 入库时手改了单价 ── */
  const order = approveInbound(database, {
    warehouseId,
    lines: [
      { recordId: rA.id, receivedQty: 700, costPrice: 5.3 },
      { recordId: rB.id, receivedQty: 600, costPrice: second.lines.find(line => line.recordId === rB.id)!.calcCostPrice },
    ],
  }, bob.id)
  const afterFirstTruck = getFreightAllocation(database, second.id)
  assert.equal(afterFirstTruck.status, 'partial', '一部分货入库 = 部分入库')
  assert.equal(afterFirstTruck.inboundLineCount, 2)
  const linkedA = afterFirstTruck.lines.find(line => line.recordId === rA.id)!
  assert.equal(linkedA.inboundOrderNo, order.orderNo, '挂上入库单号')
  assert.equal(linkedA.inboundCostPrice, 5.3, '记下实际入库单价（手改过的）')
  assert.equal(linkedA.calcCostPrice, 5.17, '分摊算出的单价不变')
  assert.equal(getFreightAllocation(database, first.id).status, 'pending', '旧的那条不挂，一直未入库')

  approveInbound(database, { warehouseId, lines: [{ recordId: rC.id, receivedQty: 600 }] }, bob.id)
  assert.equal(getFreightAllocation(database, second.id).status, 'done', '全部入库 = 已入库')

  /* ── 4. 列表筛选、搜索 ── */
  assert.deepEqual(getFreightAllocations(database, { status: 'done' }).map(item => item.id), [second.id])
  assert.deepEqual(getFreightAllocations(database, { status: 'pending' }).map(item => item.id), [first.id])
  assert.equal(getFreightAllocations(database, { search: '粤E' }).length, 1, '按备注搜')
  assert.equal(getFreightAllocations(database, { search: 'C660' }).length, 2, '按编号搜')
  assert.equal(getFreightAllocations(database, { search: '美景' }).length, 2, '按供货商搜')
  assert.deepEqual(getFreightAllocations(database, { search: order.orderNo }).map(item => item.id), [second.id], '按入库单号搜')
  assert.deepEqual(getFreightAllocations(database, {})[0].suppliers.sort(), ['佛山宏达陶瓷', '佛山美景建材'].sort())

  /* ── 5. 备注能改，数字不变；有货入库的不能删，没入库的能删 ── */
  const renamed = updateFreightAllocationNote(database, second.id, '  王师傅  ')
  assert.equal(renamed.note, '王师傅')
  assert.equal(renamed.total, 1350)
  expectError(() => updateFreightAllocationNote(database, second.id, 'x'.repeat(201)), '备注最多')
  expectError(() => deleteFreightAllocation(database, second.id), '不能删')
  deleteFreightAllocation(database, first.id)
  expectError(() => getFreightAllocation(database, first.id), '不存在')
  assert.equal(
    Number((database.prepare('SELECT COUNT(*) AS n FROM freight_allocation_lines WHERE allocation_id = ?').get(first.id) as { n: number }).n),
    0, '明细跟着删',
  )

  /* ── 6. 已经入库的货不能再分摊 ── */
  expectError(() => createFreightAllocation(database, input, bob.id), '不在待入库队列')

  /* ── 7. 入库单红冲：挂在它上面的分摊解绑，卡片回到队列时运费照样预填（2026-10-25） ── */
  setUserPermissions(database, bob.id, ['stock.inbound.approve', 'stock.reverse'])
  reverseInboundOrder(database, order.id, { reason: '审错了' }, bob.id)
  const afterReversal = getFreightAllocation(database, second.id)
  assert.equal(afterReversal.status, 'partial', '宏达那一车解绑，美景那行还挂着 = 部分入库')
  const unlinkedA = afterReversal.lines.find(line => line.recordId === rA.id)!
  assert.equal(unlinkedA.inboundOrderNo, '', '解绑后不再挂入库单号')
  assert.equal(unlinkedA.inboundCostPrice, null, '实际入库单价也清掉')
  assert.equal(pendingLine(rA.id).allocatedUnitFee, 0.57, '卡片回到队列，每单位分摊照样带出来')
  assert.equal(pendingLine(rA.id).freightAllocationId, second.id)
  // 前端按 进价 + 每单位分摊 预填单价，这里照样传进去
  const reapproved = approveInbound(database, { warehouseId, lines: [{ recordId: rA.id, receivedQty: 700, costPrice: unlinkedA.calcCostPrice }] }, bob.id)
  const relinkedA = getFreightAllocation(database, second.id).lines.find(line => line.recordId === rA.id)!
  assert.equal(relinkedA.inboundOrderNo, reapproved.orderNo, '重新审核入库又挂回这条分摊')
  assert.equal(relinkedA.inboundCostPrice, 5.17)

  /* ── 8. 分批提货：第一批被替换掉的旧分摊，绝不能在第二批直接入库时被捞出来挂单 ── */
  const batchOrder = createPurchaseOrder(database, {
    date: '2026-10-14',
    supplierId: 1,
    supplierName: '佛山宏达陶瓷',
    warehouseId,
    items: [{ goodsId: tileA.id, code: tileA.code, spec: tileA.spec, unit: '片', qty: 100, price: 4.6 }],
  })
  const batchRecordId = batchOrder.items[0].id
  createPurchasePickup(database, { recordId: batchRecordId, date: '2026-10-14', qty: 40 })
  const staleAlloc = createFreightAllocation(database, {
    warehouseId,
    basis: 'qty',
    fees: [{ name: '旧试算运费', amount: 999 }],
    lines: [{ recordId: batchRecordId, basisValue: 40, boxes: 40, ownMode: 'none', ownValue: 0 }],
  }, bob.id)
  const activeAlloc = createFreightAllocation(database, {
    warehouseId,
    basis: 'qty',
    fees: [{ name: '确认运费', amount: 120 }],
    lines: [{ recordId: batchRecordId, basisValue: 40, boxes: 40, ownMode: 'none', ownValue: 0 }],
  }, bob.id)
  const batchIo1 = approveInbound(database, {
    warehouseId,
    lines: [{ recordId: batchRecordId, receivedQty: 40, colorCode: 'P1', costPrice: 7.6 }],
  }, bob.id)
  assert.equal(getFreightAllocation(database, activeAlloc.id).status, 'done', '第一批应挂上最新的 ¥120 分摊')
  assert.equal(getFreightAllocation(database, staleAlloc.id).status, 'pending', '旧的 ¥999 仍保持未入库')

  // 第二批提货 60 片，没有新分摊，直接入库：不得预填也不得挂上旧的 ¥999
  createPurchasePickup(database, { recordId: batchRecordId, date: '2026-10-15', qty: 60 })
  assert.equal(pendingLine(batchRecordId).freightAllocationId, 0, '第二批待审不应带出第一批被替换的旧分摊')
  assert.equal(pendingLine(batchRecordId).allocatedUnitFee, null)
  approveInbound(database, {
    warehouseId,
    lines: [{ recordId: batchRecordId, receivedQty: 60, colorCode: 'P1', costPrice: 4.6 }],
  }, bob.id)
  assert.equal(getFreightAllocation(database, staleAlloc.id).status, 'pending', '第二批直接入库后，旧的 ¥999 绝不能被重新挂单')

  // 第一批红冲后，只应恢复最新的 ¥120 分摊，不复活 ¥999
  reverseInboundOrder(database, batchIo1.id, { reason: '测试分批红冲' }, bob.id)
  assert.equal(pendingLine(batchRecordId).freightAllocationId, activeAlloc.id, '红冲第一批应恢复 ¥120 而非被替换的 ¥999')

  console.log('费用分摊记录测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
