/**
 * M4 测试：销售退货 + 红冲。
 *
 * 重点不是「能不能跑通」，而是退货与红冲最容易被搞混、搞混了就再也算不清的几条：
 *
 * · **退货按地址开、不分摊到出库单**：可退量按「地址 × 编号 × 色号」汇总；
 *   单价默认取这个地址最近一次出货价，可改；每行记来源原单快照，只用于追溯
 * · 退货量 ≤ 该地址累计卖出 − 已退，色号必须是卖出过的批次；退货原因选填
 * · 过账时按地址重算可退量——两张草稿抢同一批货、原出库单中途被红冲都要拦下
 * · 退货草稿可以改数量和单价，改的时候同样校验可退量
 * · 退货后结存回到原值；多次部分退货累计不能超额
 * · 红冲只能整单冲、不能重复冲；红冲后地址不能变成「退的比卖的多」（会重复入账）
 * · 列表的欠款状态、状态 / 欠款筛选、出库行库位快照
 * · 原单不物理删除，两张单互相指向
 * · **退货计入销售统计（负数），红冲不计入**——这是两者最重要的业务差别
 * · 红冲后原单永久只读
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addPaymentMethod,
  approveInbound,
  auditStockBalanceConsistency,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createPurchase,
  createPurchaseReturn,
  createSalesOrder,
  createSalesReturn,
  createSupplier,
  createUser,
  createDebtTransaction,
  getSalesOrder,
  searchSalesGoods,
  addStorageLocation,
  getLocationSplits,
  moveBatchLocation,
  updateSalesReturn,
  deleteSalesOrder,
  getDefaultWarehouseId,
  getInboundOrder,
  getInboundOrders,
  ensureDefaultOrganization,
  setUserPermissions,
  preparePurchaseReturn,
  previewInboundReversal,
  reverseInboundOrder,
  getSalesOrders,
  getSalesStats,
  getStockBalanceQty,
  getStockMovements,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  prepareLedgerReturn,
  previewSalesReversal,
  reverseSalesOrder,
  setStockNegativePolicy,
  updateSalesOrder,
  type AppDatabase,
} from './db'
import { auditLocationLedger, reconcileLocationLedger } from './db/stockLocation'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-return-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string, message?: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), message ?? `期望错误包含「${fragment}」，实际是「${error.message}」`)
    return true
  })
}

try {
  console.log('--- M4 退货与红冲测试 ---')
  const dbFile = path.join(tempDir, 'return.db')
  db = openAppDatabase(dbFile)
  let database = db
  const warehouseId = getDefaultWarehouseId(database)
  setStockNegativePolicy(database, 'WARN')

  const tileA = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  const tileB = createGoods(database, { code: '48006', spec: '400*800', unit: '片', price: 4.6 })

  postStockMovement(database, {
    date: '2026-09-10', type: 'PURCHASE_IN', goodsId: tileA.id,
    colorCode: '2605', qty: 500, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 7001,
  })
  postStockMovement(database, {
    date: '2026-09-10', type: 'PURCHASE_IN', goodsId: tileB.id,
    qty: 200, costCents: 380, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 7002,
  })

  const customer = createDebtCustomer(database, { name: '宋老师' })
  const ledger = createDebtLedger(database, {
    customerId: customer.id, address: '郭家沱山涧水岸8号楼10-5', recipient: '宋老师',
  })

  /* ── 1. 先开一张出库单并过账 ─────────────────────────────── */
  const draft = createSalesOrder(database, {
    date: '2026-09-19', ledgerId: ledger.id,
    items: [
      { goodsId: tileA.id, colorCode: '2605', qty: 100, priceCents: 900 },
      { goodsId: tileB.id, qty: 30, priceCents: 500 },
    ],
  })
  const sale = postSalesOrder(database, draft.id, 7).order
  assert.equal(sale.orderNo, 'XSCKD-20260919-0001')
  assert.equal(sale.docType, 'OUT')
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 400)
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), 170)

  /* ── 2. 可退清单按地址汇总：初始 = 累计卖出量 ─────────────── */
  const prepared = prepareLedgerReturn(database, ledger.id)
  assert.equal(prepared.lines.length, 2)
  assert.equal(prepared.totalReturnableQty, 130)
  const lineA = prepared.lines.find(l => l.code === '84301')!
  assert.equal(lineA.colorCode, '2605')
  assert.equal(lineA.soldQty, 100)
  assert.equal(lineA.returnedQty, 0)
  assert.equal(lineA.returnableQty, 100)
  assert.equal(lineA.sources.length, 1)
  assert.equal(lineA.sources[0].orderNo, sale.orderNo)
  // 规格、品牌分开取档案：出库单上存的是「400*800 路易多拉」，这里不能再带一遍品牌
  assert.equal(lineA.spec, '400*800')
  assert.equal(lineA.brand, '路易多拉')
  // 出库后才给档案补品牌：出库单上存的规格没有品牌，可退清单要按档案当前值显示出来
  database.prepare('UPDATE goods SET brand = ? WHERE id = ?').run('东鹏', tileB.id)
  const lineBLater = prepareLedgerReturn(database, ledger.id).lines.find(l => l.code === '48006')!
  assert.equal(lineBLater.spec, '400*800')
  assert.equal(lineBLater.brand, '东鹏')
  database.prepare("UPDATE goods SET brand = '' WHERE id = ?").run(tileB.id)

  /* ── 3. 退货按地址开；这个地址没卖过的批次也能退，记成无出货记录（2026-10-24） ── */
  expectError(() => createSalesReturn(database, { lines: [] }), '请先选择送货地址')
  const neverSoldColor = createSalesReturn(database, { ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: '9999', qty: 1 }] })
  assert.equal(neverSoldColor.items![0].untrackedQty, 1, '没卖过的色号整行都是无出货记录')
  assert.equal(neverSoldColor.untrackedQty, 1, '单头汇总无出货记录数量')
  assert.deepEqual(neverSoldColor.items![0].sources, [], '无出货记录的行没有来源原单')
  deleteSalesOrder(database, neverSoldColor.id)
  expectError(() => createSalesReturn(database, { ledgerId: ledger.id, lines: [] }), '没有填任何退货量')

  // 没过账的出库单货没出去过，不算进可退量
  const unposted = createSalesOrder(database, {
    date: '2026-09-19', ledgerId: ledger.id,
    items: [{ goodsId: tileB.id, qty: 5, priceCents: 500 }],
  })
  assert.equal(
    prepareLedgerReturn(database, ledger.id).lines.find(l => l.code === '48006')!.soldQty, 30,
    '草稿出库单不该算进可退量',
  )
  deleteSalesOrder(database, unposted.id)

  /* ── 4. 部分退货 ────────────────────────────────────────── */
  addPaymentMethod(database, '现金')
  const returnDraft = createSalesReturn(database, {
    date: '2026-09-20',
    ledgerId: ledger.id,
    reason: '色差',
    paymentMethod: '现金',
    lines: [{ goodsId: tileA.id, colorCode: '2605', qty: 26 }],
  })
  assert.equal(returnDraft.paymentMethod, '现金', '收银台退款方式随退货单保存')
  assert.equal(updateSalesReturn(database, returnDraft.id, { remark: '只改备注' }).paymentMethod, '现金', '不传不该清掉')
  expectError(() => updateSalesReturn(database, returnDraft.id, { paymentMethod: '花呗' }), '不存在')
  assert.equal(returnDraft.docType, 'RETURN')
  assert.equal(returnDraft.orderNo, '', '退货草稿同样不占单号')
  assert.equal(returnDraft.reason, '色差')
  assert.equal(returnDraft.customerName, '宋老师', '客户由地址账本带出')
  assert.equal(returnDraft.ledgerId, ledger.id)
  assert.equal(returnDraft.items?.length, 1, '退货量为 0 的行不该落进明细')
  assert.equal(returnDraft.items?.[0].colorCode, '2605', '色号必须退回原批次')
  assert.equal(returnDraft.items?.[0].priceCents, 900, '单价默认取这个地址上次出货价')
  assert.equal(returnDraft.items?.[0].priceSource, 'LAST_CUSTOMER')
  assert.match(returnDraft.items?.[0].priceSourceNote ?? '', new RegExp(sale.orderNo), '备注写出取的是哪张单的价')
  assert.deepEqual(
    returnDraft.items?.[0].sources?.map(src => src.orderNo), [sale.orderNo],
    '来源原单快照要指回卖出这批货的出库单',
  )
  assert.equal(returnDraft.totalCents, 26 * 900)
  assert.deepEqual(returnDraft.returnSourceNos, [sale.orderNo])

  const returned = postSalesOrder(database, returnDraft.id, 7)
  assert.equal(returned.order.orderNo, 'XSTHD-20260920-0001', '退货单走 XSTHD 号段')
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 426, '退货应回补库存')

  const inMoves = getStockMovements(database, { goodsId: tileA.id, type: 'SALES_RETURN_IN' }) as unknown[]
  assert.equal(inMoves.length, 1)
  assert.equal((inMoves[0] as { qty: number }).qty, 26, '退货流水为正')

  /* ── 5. 已退量累计，超额被拒；退货原因选填 ────────────────── */
  const lineA2 = prepareLedgerReturn(database, ledger.id).lines.find(l => l.code === '84301')!
  assert.equal(lineA2.returnedQty, 26)
  assert.equal(lineA2.returnableQty, 74)

  // 超出可退量不再拦：74 对得上出货记录，多出来的 1 记成无出货记录
  const overReturn = createSalesReturn(database, {
    ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: '2605', qty: 75 }],
  })
  assert.deepEqual([overReturn.items![0].qty, overReturn.items![0].untrackedQty], [75, 1])
  assert.equal(overReturn.items![0].priceCents, 900, '有出货记录的行单价仍取上次出货价')
  deleteSalesOrder(database, overReturn.id)

  // 剩下的 74 全退掉，不填原因——原因是选填的
  const rest = createSalesReturn(database, {
    date: '2026-09-21', ledgerId: ledger.id,
    lines: [{ goodsId: tileA.id, colorCode: '2605', qty: 74 }],
  })
  assert.equal(rest.reason, '', '退货原因选填')
  postSalesOrder(database, rest.id, 7)
  assert.equal(
    getStockBalanceQty(database, tileA.id, '2605', warehouseId), 500,
    '全额退货后结存应回到出库前的原值',
  )
  assert.equal(prepareLedgerReturn(database, ledger.id).lines.find(l => l.code === '84301')!.returnableQty, 0)
  const afterAll = createSalesReturn(database, {
    ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: '2605', qty: 1 }],
  })
  assert.equal(afterAll.items![0].untrackedQty, 1, '已经退完的批次再退，整行都是无出货记录')
  deleteSalesOrder(database, afterAll.id)

  /* ── 6. 退货草稿可以改数量和单价，但不能走出库单的修改接口、不能换地址 ── */
  const returnToEdit = createSalesReturn(database, {
    ledgerId: ledger.id, lines: [{ goodsId: tileB.id, qty: 1 }],
  })
  assert.equal(returnToEdit.items![0].priceCents, 500, '默认单价 = 上次出货价')
  expectError(() => updateSalesOrder(database, returnToEdit.id, { ledgerId: ledger.id }), '请在退货单里修改')
  const edited = updateSalesReturn(database, returnToEdit.id, {
    reason: '破损', lines: [{ goodsId: tileB.id, qty: 3, priceCents: 450 }],
  })
  assert.equal(edited.reason, '破损')
  assert.equal(edited.items!.length, 1)
  assert.equal(edited.items![0].qty, 3)
  assert.equal(edited.items![0].priceCents, 450, '单价按退货员改的记')
  assert.equal(edited.items![0].priceSource, 'MANUAL', '改过的单价记为手填')
  assert.equal(edited.totalCents, 3 * 450)
  assert.deepEqual(edited.items![0].sources?.map(src => src.orderNo), [sale.orderNo], '改明细后来源快照重新生成')
  assert.equal(updateSalesReturn(database, returnToEdit.id, {
    lines: [{ goodsId: tileB.id, qty: 31 }],
  }).items![0].untrackedQty, 1, '改草稿时同样重算：超出可退量的 1 记成无出货记录')
  expectError(() => updateSalesReturn(database, returnToEdit.id, {
    lines: [{ goodsId: tileB.id, qty: 1, priceCents: -1 }],
  }), '不能为负')
  const otherLedger = createDebtLedger(database, { customerId: customer.id, address: '别的地址' })
  expectError(() => updateSalesReturn(database, returnToEdit.id, { ledgerId: otherLedger.id }), '地址不能修改')
  deleteSalesOrder(database, returnToEdit.id)

  /* ── 7. 红冲后地址不能变成「退的比卖的多」（会重复入账）────── */
  expectError(() => previewSalesReversal(database, sale.id), '退的比卖的多',
    '84301 已经全退回来了，再整单红冲会重复入账')

  /* ── 8. 红冲一张干净的出库单 ─────────────────────────────── */
  const draft2 = createSalesOrder(database, {
    date: '2026-09-22', ledgerId: ledger.id,
    items: [{ goodsId: tileB.id, qty: 40, priceCents: 500 }],
  })
  const sale2 = postSalesOrder(database, draft2.id, 7).order
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), 130)

  const preview = previewSalesReversal(database, sale2.id)
  assert.equal(preview.order.id, sale2.id)
  assert.equal(preview.stockLines.length, 1)
  assert.equal(preview.stockLines[0].qty, 40, '预检要把回补量摆出来')
  assert.deepEqual(preview.linkedDebts, [], '这张单没记过欠款')

  const reversed = reverseSalesOrder(database, sale2.id, { reason: '开错客户', date: '2026-09-23' }, 9)
  assert.equal(reversed.reversal.docType, 'REVERSAL')
  assert.equal(reversed.reversal.orderNo, `${sale2.orderNo}-R`, '冲销单号 = 原单号 + -R')
  assert.equal(reversed.reversal.status, 'POSTED', '红冲是一步到位，不留草稿')
  assert.equal(reversed.reversal.sourceOrderId, sale2.id)
  assert.equal(reversed.original.reversedById, reversed.reversal.id, '两张单要互相指向')
  assert.equal(reversed.original.reversedByNo, reversed.reversal.orderNo)
  assert.equal(reversed.original.status, 'POSTED', '原单不物理删除，状态仍是已过账')
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), 170, '红冲应回补库存')

  /* ── 9. 红冲后原单永久只读 ───────────────────────────────── */
  expectError(() => reverseSalesOrder(database, sale2.id, { reason: '重复开单' }, 9), '已经被',
    '不能重复红冲')
  assert.equal(
    prepareLedgerReturn(database, ledger.id).lines.find(l => l.code === '48006')!.soldQty, 30,
    '红冲掉的单等于没发生，不该算进可退量',
  )
  expectError(() => updateSalesOrder(database, sale2.id, { ledgerId: ledger.id }), '已过账')
  expectError(() => deleteSalesOrder(database, sale2.id), '已过账')

  /* ── 10. 草稿不该走红冲 ──────────────────────────────────── */
  const draft3 = createSalesOrder(database, {
    date: '2026-09-23', ledgerId: ledger.id,
    items: [{ goodsId: tileB.id, qty: 1, priceCents: 500 }],
  })
  expectError(() => previewSalesReversal(database, draft3.id), '只有已过账的单才需要红冲')
  deleteSalesOrder(database, draft3.id)

  /* ── 11. 红冲原因必填（退货原因选填，见第 5 组）───────────────────────────────────── */
  const draft4 = createSalesOrder(database, {
    date: '2026-09-23', ledgerId: ledger.id,
    items: [{ goodsId: tileB.id, qty: 2, priceCents: 500 }],
  })
  const sale4 = postSalesOrder(database, draft4.id, 7).order
  expectError(() => reverseSalesOrder(database, sale4.id, {}, 9), '请选择红冲原因')

  /* ── 12. 列表按单据类型分流 ──────────────────────────────── */
  const outList = getSalesOrders(database, {}) as unknown[]
  assert.equal(
    outList.every(o => (o as { docType: string }).docType === 'OUT'), true,
    '缺省只列出库单',
  )
  const returnList = getSalesOrders(database, { docType: 'RETURN' }) as unknown[]
  assert.equal(returnList.length, 2, '两张退货单')
  const reversalList = getSalesOrders(database, { docType: 'REVERSAL' }) as unknown[]
  assert.equal(reversalList.length, 1)
  const allList = getSalesOrders(database, { docType: 'ALL' }) as unknown[]
  assert.equal(allList.length, outList.length + 3)

  /* ── 13. 统计口径：退货计入（负数），红冲不计入 ───────────── */
  //
  // 9 月已过账：
  //   XSCKD-0919-0001  出库 130 件 / ¥1,140  ← 计入
  //   XSTHD-0920-0001  退货  26 件 / ¥234    ← 计入（负）
  //   XSTHD-0921-0001  退货  74 件 / ¥666    ← 计入（负）
  //   XSCKD-0922-xxxx  出库  40 件 / ¥200    ← 已被红冲，不计入
  //   XSCKD-0922-xxxx-R 冲销 40 件           ← 红冲单，不计入
  //   XSCKD-0923-xxxx  出库   2 件 / ¥10     ← 计入
  const stats = getSalesStats(database, '2026-09')
  assert.equal(stats.monthQty, 130 - 26 - 74 + 2, '退货按负数计入，红冲及被冲的原单都不计入')
  assert.equal(
    stats.monthAmountCents,
    100 * 900 + 30 * 500 - 26 * 900 - 74 * 900 + 2 * 500,
    '金额口径同理',
  )
  assert.equal(stats.monthOrders, 4, '计入统计的单据数：1 出库 + 2 退货 + 1 出库')

  /* ── 13b. 按地址退货：跨多张原单，不分摊 ─────────────────
     实际业务：一个工地开了很多张销售单，完工后余料一起退回。退货员只填
     编号、数量，核对单价（默认上次出货价）；不追究出自哪一张原单。 */
  const site = createDebtLedger(database, { customerId: customer.id, address: '南岸区弹子石工地' })
  postStockMovement(database, {
    date: '2026-09-01', type: 'PURCHASE_IN', goodsId: tileA.id,
    colorCode: '7777', qty: 200, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 7100,
  })
  const sellAt = (date: string, lines: Array<{ goodsId: number; colorCode?: string; qty: number; priceCents: number }>) => {
    const d = createSalesOrder(database, { date, ledgerId: site.id, items: lines })
    return postSalesOrder(database, d.id, 7).order
  }
  const s1 = sellAt('2026-09-10', [{ goodsId: tileA.id, colorCode: '7777', qty: 30, priceCents: 800 }])
  const s2 = sellAt('2026-09-15', [{ goodsId: tileA.id, colorCode: '7777', qty: 30, priceCents: 850 }])
  const s3 = sellAt('2026-09-18', [
    { goodsId: tileA.id, colorCode: '7777', qty: 20, priceCents: 900 },
    { goodsId: tileB.id, qty: 10, priceCents: 500 },
  ])

  const siteList = prepareLedgerReturn(database, site.id)
  const site7777 = siteList.lines.find(l => l.code === '84301' && l.colorCode === '7777')!
  assert.equal(site7777.soldQty, 80, '三张单累计卖出 80')
  assert.deepEqual(
    site7777.sources.map(src => src.orderNo), [s3.orderNo, s2.orderNo, s1.orderNo],
    '来源原单按「最近的在前」排',
  )
  assert.equal(site7777.lastPriceCents, 900, '默认单价取最近一次出货（s3）的价')
  assert.equal(site7777.lastOrderNo, s3.orderNo)
  // 地址之间互相隔离：前一个地址卖的不该出现在这里
  assert.equal(siteList.lines.some(l => l.colorCode === '2605'), false, '别的地址卖出的货不该出现在可退清单里')

  // 一次退回两个编号：84301 按默认单价，48006 退货员改了单价
  const multi = createSalesReturn(database, {
    date: '2026-09-25', ledgerId: site.id, reason: '完工退货',
    lines: [
      { goodsId: tileA.id, colorCode: '7777', qty: 35 },
      { goodsId: tileB.id, qty: 4, priceCents: 480 },
    ],
  })
  const multiA = multi.items!.find(i => i.code === '84301')!
  const multiB = multi.items!.find(i => i.code === '48006')!
  assert.equal(multiA.priceCents, 900, '不分摊：整行按一个单价退，不再逐笔混合')
  assert.equal(multiA.amountCents, 35 * 900)
  assert.deepEqual(multiA.sources!.map(src => src.orderNo), [s3.orderNo, s2.orderNo, s1.orderNo],
    '来源快照 = 这个地址卖出过该编号色号的全部出库单')
  assert.equal(multiB.priceCents, 480)
  assert.equal(multiB.priceSource, 'MANUAL')
  assert.equal(multi.totalCents, 35 * 900 + 4 * 480)
  assert.equal(multi.items!.length, 2, '一次退货只出一张单，不按原单拆')
  assert.deepEqual(multi.returnSourceNos, [s1.orderNo, s2.orderNo, s3.orderNo].sort(), '来源原单号要列得出来')

  const multiPosted = postSalesOrder(database, multi.id, 7).order
  const afterMulti = prepareLedgerReturn(database, site.id).lines.find(l => l.colorCode === '7777')!
  assert.equal(afterMulti.returnedQty, 35)
  assert.equal(afterMulti.returnableQty, 45, '已退量按地址汇总扣减')
  assert.deepEqual(
    getSalesOrder(database, s1.id).referencingReturns?.map(r => r.orderNo), [multiPosted.orderNo],
    '出库单要能反查到把它记为来源的退货单',
  )

  // 两张草稿同时占用同一批可退量：第二张过账时必须被拦下
  const raceA = createSalesReturn(database, { ledgerId: site.id, lines: [{ goodsId: tileA.id, colorCode: '7777', qty: 40 }] })
  const raceB = createSalesReturn(database, { ledgerId: site.id, lines: [{ goodsId: tileA.id, colorCode: '7777', qty: 40 }] })
  postSalesOrder(database, raceA.id, 7)
  expectError(() => postSalesOrder(database, raceB.id, 7), '有别的退货单过账了',
    '草稿建的时候可退量还够，过账时必须按最新数据重算')
  deleteSalesOrder(database, raceB.id)

  // 红冲 s1 后 7777 只剩 50 出库，已经退了 75——退的比卖的多，要拦下
  expectError(() => previewSalesReversal(database, s1.id), '退的比卖的多')

  // 草稿放着的时候，原出库单被红冲、可退量变少：过账时必须被拦下
  const s4 = sellAt('2026-09-26', [{ goodsId: tileB.id, qty: 10, priceCents: 520 }])
  const staleReturn = createSalesReturn(database, { ledgerId: site.id, lines: [{ goodsId: tileB.id, qty: 8 }] })
  assert.equal(staleReturn.items![0].priceCents, 520, '最近一次出货是 s4')
  assert.equal(staleReturn.items![0].sources![0].orderNo, s4.orderNo)
  reverseSalesOrder(database, s4.id, { reason: '开错客户' }, 9)
  expectError(() => postSalesOrder(database, staleReturn.id, 7), '原出库单被红冲了',
    's4 红冲后 48006 只剩 10 − 4 = 6 可退，草稿要退 8')
  deleteSalesOrder(database, staleReturn.id)

  /* ── 13c. 欠款状态、状态 / 欠款筛选、排序、库位快照 ───────────── */
  // 库位：草稿现取批次当前库位，过账时快照；之后批次挪了位置，过账的单不跟着变
  database.prepare(`
    INSERT INTO stock_location_balances (goods_id, color_code, warehouse_id, location, qty, since, updated_at)
    SELECT goods_id, color_code, warehouse_id, 'B-03', qty, '2026-09-27 10:00:00', '2026-09-27 10:00:00'
    FROM stock_balances WHERE goods_id = ? AND color_code = 'DF' AND warehouse_id = ?
  `).run(tileB.id, warehouseId)
  // 上面直接改了库位分布表，按库位的流水跟着对齐（下同）
  const syncLedger = () => reconcileLocationLedger(database, tileB.id, 'DF', warehouseId, '测试直接改库位分布')
  syncLedger()
  const locDraft = createSalesOrder(database, {
    date: '2026-09-27', ledgerId: ledger.id, items: [{ goodsId: tileB.id, qty: 1, priceCents: 500 }],
  })
  const draftItem = getSalesOrder(database, locDraft.id).items![0]
  assert.equal(draftItem.location, '', '没选库位的草稿：库位留空，过账按先进先出扣')
  assert.equal(draftItem.locationSummary, 'B-03', '草稿带出这批货现在放在哪，只展示')
  const locSale = postSalesOrder(database, locDraft.id, 7).order
  database.prepare("UPDATE stock_location_balances SET location = 'Z-99' WHERE goods_id = ? AND color_code = 'DF'")
    .run(tileB.id)
  syncLedger()
  assert.equal(getSalesOrder(database, locSale.id).items![0].pickedLocation, 'B-03', '过账的单看配货位置快照，不跟批次走')
  assert.equal(getSalesOrder(database, locSale.id).items![0].location, '', '开单时选的库位不被快照改写')
  assert.equal(
    searchSalesGoods(database, '48006', customer.id).find(o => o.colorCode === 'DF')?.location, 'Z-99',
    '开单搜编号时带出批次当前库位',
  )

  // 同一批货分放两处：开单时按 编号 × 库位 × 色号 分别列出，选哪一处就从哪一处扣（2026-10-23）
  addStorageLocation(database, 'Z-99')
  addStorageLocation(database, 'C-05')
  const dfTotal = getStockBalanceQty(database, tileB.id, 'DF', warehouseId)
  database.prepare(`UPDATE stock_location_balances SET qty = ? WHERE goods_id = ? AND color_code = 'DF'`).run(dfTotal - 2, tileB.id)
  database.prepare(`
    INSERT INTO stock_location_balances (goods_id, color_code, warehouse_id, location, qty, since, updated_at)
    VALUES (?, 'DF', ?, 'C-05', 2, '2026-09-28 10:00:00', '2026-09-28 10:00:00')
  `).run(tileB.id, warehouseId)
  syncLedger()
  const dfOptions =searchSalesGoods(database, '48006', customer.id).filter(o => o.goodsId === tileB.id && o.colorCode === 'DF')
  assert.deepEqual(
    dfOptions.map(o => [o.location, o.availableQty]), [['Z-99', dfTotal - 2], ['C-05', 2]],
    '同色号两处各列一行，可用量是那一处的',
  )
  expectError(() => createSalesOrder(database, {
    date: '2026-09-28', ledgerId: ledger.id, items: [{ goodsId: tileB.id, qty: 1, priceCents: 500, location: '没这个库位' }],
  }), '库位「没这个库位」不存在')
  // 一个色号仍只占一行：选了 C-05 却要 3 片，C-05 只有 2 片，不够的从别处补
  const fromC05 = createSalesOrder(database, {
    date: '2026-09-28', ledgerId: ledger.id, items: [{ goodsId: tileB.id, qty: 3, priceCents: 500, location: 'C-05' }],
  })
  const draftByPlace = getSalesOrder(database, fromC05.id).items![0]
  assert.deepEqual([draftByPlace.location, draftByPlace.availableQty], ['C-05', 2], '草稿记着选的那一处，可用量看那一处')
  postSalesOrder(database, fromC05.id, 7)
  assert.deepEqual(
    getLocationSplits(database, tileB.id, 'DF', warehouseId), [{ location: 'Z-99', qty: dfTotal - 3 }],
    '先扣选的 C-05，不够的 1 片从 Z-99 补',
  )
  const pickedC05 = getSalesOrder(database, fromC05.id).items![0]
  assert.equal(pickedC05.pickedLocation, 'C-05(2)、Z-99(1)', '配货位置快照写明各从哪儿拿')
  assert.equal(pickedC05.location, 'C-05', '开单时选的库位留着（唯一约束、复制单据都靠它）')
  assert.deepEqual(pickedC05.pickedLocations, [{ location: 'C-05', qty: 2 }, { location: 'Z-99', qty: 1 }])

  // 同色号按库位分几行开：A 库位不够、要出 B 库位的货，各开一行各扣各的，不会先进先出扣到别处
  moveBatchLocation(database, { goodsId: tileB.id, colorCode: 'DF', warehouseId, from: 'Z-99', to: 'C-05', qty: 2 })
  // 同色号同库位也可以开两行（2026-10-25）：过账各扣各的，同一处够就都从那儿扣
  const sameLoc = createSalesOrder(database, {
    date: '2026-09-28', ledgerId: ledger.id, items: [
      { goodsId: tileB.id, qty: 1, priceCents: 500, location: 'C-05' },
      { goodsId: tileB.id, qty: 1, priceCents: 600, location: 'C-05' },
    ],
  })
  const sameLocPosted = postSalesOrder(database, sameLoc.id, 7).order
  assert.deepEqual(sameLocPosted.items!.map(i => [i.location, i.pickedLocation, i.priceCents]), [['C-05', 'C-05', 500], ['C-05', 'C-05', 600]])
  reverseSalesOrder(database, sameLoc.id, { reason: '开错客户' }, 9)
  assert.equal(getLocationSplits(database, tileB.id, 'DF', warehouseId).find(item => item.location === 'C-05')?.qty, 2, '红冲两行都放回 C-05')
  const split = createSalesOrder(database, {
    date: '2026-09-28', ledgerId: ledger.id, items: [
      { goodsId: tileB.id, qty: 2, priceCents: 500, location: 'C-05' },
      { goodsId: tileB.id, qty: 1, priceCents: 500, location: 'Z-99' },
    ],
  })
  postSalesOrder(database, split.id, 7)
  assert.deepEqual(
    getLocationSplits(database, tileB.id, 'DF', warehouseId), [{ location: 'Z-99', qty: dfTotal - 6 }],
    'C-05 扣 2、Z-99 扣 1',
  )
  assert.deepEqual(getSalesOrder(database, split.id).items!.map(i => i.pickedLocation), ['C-05', 'Z-99'], '各行记各自的配货位置')
  reverseSalesOrder(database, split.id, { reason: '开错客户' }, 9)
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), dfTotal - 3, '红冲两行一起冲回')
  const afterReversal = getLocationSplits(database, tileB.id, 'DF', warehouseId)
  assert.equal(afterReversal.find(item => item.location === 'C-05')?.qty, 2, '红冲把 2 片放回原来扣的 C-05')
  assert.equal(afterReversal.find(item => item.location === 'Z-99')?.qty, dfTotal - 5, '1 片放回 Z-99')

  // 同色号一行选了库位、一行不指定，两行都从同一处扣：配货位置一样也能过账（以前快照写进 location 会撞唯一约束）
  const sameSpot = createSalesOrder(database, {
    date: '2026-09-28', ledgerId: ledger.id, items: [
      { goodsId: tileB.id, qty: 1, priceCents: 500, location: 'Z-99' },
      { goodsId: tileB.id, qty: 1, priceCents: 500 },
    ],
  })
  const sameSpotPosted = postSalesOrder(database, sameSpot.id, 7).order
  assert.deepEqual(sameSpotPosted.items!.map(i => [i.location, i.pickedLocation]), [['Z-99', 'Z-99'], ['', 'Z-99']])

  // 「红冲并复制」照原单明细开新单：明细带的是开单时选的库位，不是配货快照文字
  reverseSalesOrder(database, fromC05.id, { reason: '开错客户' }, 9)
  const copied = createSalesOrder(database, {
    date: '2026-09-28', ledgerId: ledger.id,
    items: getSalesOrder(database, fromC05.id).items!.map(i => ({
      goodsId: i.goodsId, colorCode: i.colorCode, qty: i.qty, priceCents: i.priceCents, location: i.location,
    })),
  })
  assert.equal(getSalesOrder(database, copied.id).items![0].location, 'C-05')
  deleteSalesOrder(database, copied.id)

  // 退货同样可以按库位分几行：同色号退回两处，各放回各的库位；可退量按几行合计核
  const sold = createSalesOrder(database, {
    date: '2026-09-28', ledgerId: ledger.id, items: [{ goodsId: tileB.id, qty: 3, priceCents: 500, location: 'Z-99' }],
  })
  postSalesOrder(database, sold.id, 7)
  const returnable = prepareLedgerReturn(database, ledger.id).lines
    .find(line => line.goodsId === tileB.id && line.colorCode === 'DF')!.returnableQty
  // 同色号同库位也可以退两行（2026-10-25）：可退量照样按行的先后分
  const sameLocReturn = createSalesReturn(database, {
    ledgerId: ledger.id, lines: [
      { goodsId: tileB.id, colorCode: 'DF', qty: returnable, location: 'C-05' },
      { goodsId: tileB.id, colorCode: 'DF', qty: 1, location: 'C-05' },
    ],
  })
  assert.deepEqual(sameLocReturn.items!.map(i => [i.location, i.qty, i.untrackedQty]), [['C-05', returnable, 0], ['C-05', 1, 1]])
  // 过账两行都放回 C-05；红冲两行都从 C-05 扣回，冲销单也是两行，退货不再算「已退」
  const cBeforeSameLoc = getLocationSplits(database, tileB.id, 'DF', warehouseId).find(item => item.location === 'C-05')?.qty ?? 0
  const sameLocReturnPosted = postSalesOrder(database, sameLocReturn.id, 7).order
  assert.deepEqual(sameLocReturnPosted.items!.map(i => i.pickedLocation), ['C-05', 'C-05'])
  assert.equal(getLocationSplits(database, tileB.id, 'DF', warehouseId).find(item => item.location === 'C-05')?.qty, Math.round((cBeforeSameLoc + returnable + 1) * 10000) / 10000)
  const sameLocReversed = reverseSalesOrder(database, sameLocReturn.id, { reason: '开错客户' }, 9)
  assert.deepEqual(sameLocReversed.reversal.items!.map(i => [i.location, i.qty]), [['C-05', returnable], ['C-05', 1]], '冲销单照抄两行')
  assert.equal(getLocationSplits(database, tileB.id, 'DF', warehouseId).find(item => item.location === 'C-05')?.qty, cBeforeSameLoc, '红冲后 C-05 回到退货前')
  assert.equal(prepareLedgerReturn(database, ledger.id).lines
    .find(line => line.goodsId === tileB.id && line.colorCode === 'DF')!.returnableQty, returnable, '被冲的退货不占可退量')
  // 几个库位行合计超出可退量：可退量按行的先后分，后面那一行分不到的记成无出货记录
  const overSplit = createSalesReturn(database, {
    ledgerId: ledger.id, lines: [
      { goodsId: tileB.id, colorCode: 'DF', qty: returnable, location: 'C-05' },
      { goodsId: tileB.id, colorCode: 'DF', qty: 1, location: 'Z-99' },
    ],
  })
  assert.deepEqual(overSplit.items!.map(i => [i.location, i.untrackedQty]), [['C-05', 0], ['Z-99', 1]])
  deleteSalesOrder(database, overSplit.id)
  const before = getLocationSplits(database, tileB.id, 'DF', warehouseId)
  const zBefore = before.find(item => item.location === 'Z-99')?.qty ?? 0
  const cBefore = before.find(item => item.location === 'C-05')?.qty ?? 0
  const splitReturn = createSalesReturn(database, {
    ledgerId: ledger.id, lines: [
      { goodsId: tileB.id, colorCode: 'DF', qty: 2, location: 'C-05' },
      { goodsId: tileB.id, colorCode: 'DF', qty: 1, location: 'Z-99' },
    ],
  })
  assert.deepEqual(getSalesOrder(database, splitReturn.id).items!.map(i => [i.location, i.qty]), [['C-05', 2], ['Z-99', 1]], '草稿按库位存两行')
  postSalesOrder(database, splitReturn.id, 7)
  const after = getLocationSplits(database, tileB.id, 'DF', warehouseId)
  assert.equal(after.find(item => item.location === 'C-05')?.qty, cBefore + 2, '2 片放回 C-05')
  assert.equal(after.find(item => item.location === 'Z-99')?.qty, zBefore + 1, '1 片放回 Z-99')
  // 红冲退货单：从当初放回的那一处扣回去，不按先进先出扣到别处
  reverseSalesOrder(database, splitReturn.id, { reason: '开错单' }, 9)
  const undone = getLocationSplits(database, tileB.id, 'DF', warehouseId)
  assert.equal(undone.find(item => item.location === 'C-05')?.qty ?? 0, cBefore, 'C-05 的 2 片扣回')
  assert.equal(undone.find(item => item.location === 'Z-99')?.qty ?? 0, zBefore, 'Z-99 的 1 片扣回')

  // 欠款状态只陈述事实：未记账 / 已记账 / 红冲后欠款还挂着 / 退货欠款记反
  assert.equal(getSalesOrder(database, locSale.id).debtState, 'none', '没记欠款的出库单 = 未记账，不算待办')
  createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 5, date: '2026-09-27', orderNo: locSale.orderNo })
  assert.equal(getSalesOrder(database, locSale.id).debtState, 'done')
  assert.equal(getSalesOrder(database, locSale.id).debtCents, 500)
  // 已红冲的出库单禁止事后再新增欠款；已存在的历史欠款在红冲后标为 hanging 需人工处理
  expectError(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 200, date: '2026-09-22', orderNo: sale2.orderNo }),
    '已被红冲',
    '已红冲的出库单不能事后补记欠款',
  )
  database.prepare(`
    INSERT INTO debt_transactions (ledger_id, type, amount_cents, date, order_no, balance_cents, created_at)
    VALUES (?, 'DEBT', 20000, '2026-09-22', ?, 0, '2026-09-22 10:00:00')
  `).run(ledger.id, sale2.orderNo)
  assert.equal(getSalesOrder(database, sale2.id).debtState, 'hanging', '原单已红冲、欠款流水还在 → 要人工处理')
  // 这张退货单开单时在收银台选了「现金」：没有欠款流水 = 已退款，单独一个筛选项，不混进「未冲减」
  assert.equal(getSalesOrder(database, returned.order.id).debtState, 'paid', '收银台已退款 = paid')
  const returnTab = (debt: string) => (getSalesOrders(database, { docType: 'RETURN', debt }) as Array<{ id: number }>).map(o => o.id)
  assert.equal(returnTab('paid').includes(returned.order.id), true, '「已退款」筛选要列出它')
  assert.equal(returnTab('none').includes(returned.order.id), false, '「未冲减」筛选不该再列出已退款的单')
  expectError(
    () => createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 234, date: '2026-09-20', orderNo: returned.order.orderNo }),
    '销售退货单',
    '退货单不能记成正数欠款',
  )
  database.prepare(`
    INSERT INTO debt_transactions (ledger_id, type, amount_cents, date, order_no, balance_cents, created_at)
    VALUES (?, 'DEBT', 23400, '2026-09-20', ?, 0, '2026-09-20 10:00:00')
  `).run(ledger.id, returned.order.orderNo)
  assert.equal(getSalesOrder(database, returned.order.id).debtState, 'wrong', '有欠款流水就按流水算：退货单关联了正数欠款 = 记反了')
  createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: -666, date: '2026-09-21', orderNo: getSalesOrder(database, rest.id).orderNo })
  assert.equal(getSalesOrder(database, rest.id).debtState, 'done', '退货冲减欠款记负数 = 已冲减')
  assert.equal(getSalesOrder(database, getSalesOrder(database, s4.id).reversedById).debtState, 'na', '红冲单不涉及欠款')

  const stats2 = getSalesStats(database)
  assert.equal(stats2.debtAttentionCount, 2, '需人工处理：1 张红冲后挂账 + 1 张退货记反')
  assert.equal(stats2.debtAttentionOutCount, 1, '红冲后挂账在出库页签')
  assert.equal(stats2.debtAttentionReturnCount, 1, '退货记反在退货页签')
  assert.equal(stats2.outDraftCount, 0)
  assert.equal(stats2.returnDraftCount, 0)

  type Row = { id: number; docType: string; reversedById: number; debtState: string; totalCents: number; status: string }
  const outTab = (extra: Record<string, unknown> = {}) =>
    getSalesOrders(database, { docType: 'OUT,REVERSAL', ...extra }) as Row[]
  assert.equal(outTab().some(o => o.docType === 'REVERSAL'), true, '出库页签把红冲单一起列出来')
  assert.equal(outTab().some(o => o.docType === 'RETURN'), false)
  assert.deepEqual(outTab({ debt: 'attention' }).map(o => o.id), [sale2.id])
  assert.deepEqual(
    (getSalesOrders(database, { docType: 'RETURN', debt: 'attention' }) as Row[]).map(o => o.id), [returned.order.id],
  )
  assert.equal(outTab({ status: 'REVERSAL' }).every(o => o.docType === 'REVERSAL'), true)
  assert.equal(outTab({ status: 'REVERSED' }).every(o => o.reversedById > 0), true)
  assert.equal(
    outTab({ status: 'POSTED' }).every(o => o.reversedById === 0 && o.docType === 'OUT'), true,
    '「已过账」不含已红冲的原单和红冲单',
  )
  const byAmount = outTab({ sort: 'amount' })
  assert.equal(byAmount[0].totalCents, Math.max(...byAmount.map(o => o.totalCents)), '按金额从高到低')
  const paged = getSalesOrders(database, { docType: 'OUT,REVERSAL', debt: 'none', page: 1, pageSize: 2 }) as
    { rows: Row[]; total: number }
  assert.equal(paged.total, outTab({ debt: 'none' }).length, '带欠款筛选时分页总数也要按筛选后算')
  assert.equal(paged.rows.every(o => o.debtState === 'none'), true)
  expectError(() => getSalesOrders(database, { debt: 'bogus' }), '未知的欠款筛选')

  // 旧数据迁移：最老的按单退货（source_item_id）→ 分摊表 → 来源原单快照，启动时一路迁过来
  const legacyItem = database.prepare(`
    SELECT ri.id FROM sales_order_items ri
    JOIN sales_orders r ON r.id = ri.order_id
    WHERE r.order_no = 'XSTHD-20260920-0001'
  `).get() as { id: number }
  const saleItemA = getSalesOrder(database, sale.id).items!.find(i => i.code === '84301')!
  database.prepare('DELETE FROM sales_return_sources WHERE return_item_id = ?').run(legacyItem.id)
  database.prepare('UPDATE sales_order_items SET source_item_id = ? WHERE id = ?').run(saleItemA.id, legacyItem.id)
  assert.deepEqual(getSalesOrder(database, returned.order.id).items![0].sources, [], '（前置）快照被删')
  database.close()
  db = openAppDatabase(dbFile)
  database = db
  assert.deepEqual(
    getSalesOrder(database, returned.order.id).items![0].sources?.map(src => src.orderNo), [sale.orderNo],
    '启动时应把旧版退货迁成来源原单快照',
  )
  assert.equal(
    (database.prepare('SELECT COUNT(*) AS n FROM sales_return_allocations').get() as { n: number }).n, 1,
    '分摊表只读保留：新退货不再写入，只有迁移进来的那一条',
  )
  assert.equal(prepareLedgerReturn(database, ledger.id).lines.find(l => l.code === '84301')!.returnableQty, 0,
    '可退量按地址汇总，与来源快照无关')

  /* ══════════ 采购侧：退货 + 红冲入库单 ══════════ */

  const org = ensureDefaultOrganization(database)
  const supplier = createSupplier(database, { name: '路易多拉厂', type: 'manufacturer' })
  const approver = createUser(database, {
    username: 'shen', displayName: '沈审核', organizationId: org.id, isSystemAdmin: false,
  }, 'scrypt$fake$hash')
  setUserPermissions(database, approver.id, ['stock.inbound.approve'])

  /** 造一条进货记录（自动进入待审核）→ 审核过账，拿到一张入库单 */
  function makeInbound(goodsId: number, code: string, colorCode: string, qty: number, price: number) {
    const record = createPurchase(database, {
      date: '2026-09-15', goodsId, code, spec: '400*800', unit: '片',
      supplierId: supplier.id, supplierName: supplier.name,
      colorCode, qty, price,
    })
    return approveInbound(database, {
      warehouseId,
      lines: [{ recordId: record.id, receivedQty: qty, colorCode }],
    }, approver.id)
  }

  /* ── 14. 采购退货：引用原入库单，逐行限额 ────────────────── */
  const inbound = makeInbound(tileA.id, '84301', '3301', 200, 4.2)
  const inboundOrder = getInboundOrder(database, inbound.id)
  assert.equal(inboundOrder.docType, 'IN')
  assert.equal(getStockBalanceQty(database, tileA.id, '3301', warehouseId), 200)

  const pPrepared = preparePurchaseReturn(database, inboundOrder.id)
  assert.equal(pPrepared.lines.length, 1)
  assert.equal(pPrepared.lines[0].returnableQty, 200)
  assert.equal(pPrepared.lines[0].balanceQty, 200, '可退明细要带出当前结存')

  expectError(() => createPurchaseReturn(database, {
    sourceOrderId: inboundOrder.id, reason: '质量问题',
    lines: [{ sourceItemId: pPrepared.lines[0].id, qty: 201 }],
  }, approver.id), '最多还能退 200')

  const pReturn = createPurchaseReturn(database, {
    date: '2026-09-16', sourceOrderId: inboundOrder.id, reason: '质量问题',
    lines: [{ sourceItemId: pPrepared.lines[0].id, qty: 50 }],
  }, approver.id)
  assert.equal(pReturn.order.docType, 'RETURN')
  assert.match(pReturn.order.orderNo, /^CGTHD-20260916-0001$/, '采购退货走 CGTHD 号段')
  assert.equal(pReturn.order.reason, '质量问题')
  assert.equal(pReturn.order.sourceOrderId, inboundOrder.id)
  assert.equal(pReturn.negativeLines.length, 0)
  assert.equal(
    getStockBalanceQty(database, tileA.id, '3301', warehouseId), 150,
    '采购退货应扣减库存',
  )

  const outMoves = getStockMovements(database, {
    goodsId: tileA.id, colorCode: '3301', type: 'PURCHASE_RETURN_OUT',
  }) as unknown[]
  assert.equal(outMoves.length, 1)
  assert.equal((outMoves[0] as { qty: number }).qty, -50, '采购退货流水为负')

  // 已退量累计
  const pPrepared2 = preparePurchaseReturn(database, inboundOrder.id)
  assert.equal(pPrepared2.lines[0].returnedQty, 50)
  assert.equal(pPrepared2.lines[0].returnableQty, 150)

  /* ── 15. 退过货的入库单不能再红冲 ────────────────────────── */
  expectError(() => previewInboundReversal(database, inboundOrder.id), '不能再红冲')

  /* ── 16. T4.3b 红冲入库单：货已卖出后冲销必然打负 ─────────── */
  //
  // plan §D9 点名这是「最易被忽略」的负库存场景。拦截不在 purchaseReturn.ts 里，
  // 而是由 postStockMovement() 统一校验自动覆盖（T1.3b）——这里正是验证那一点。
  const inbound2 = makeInbound(tileB.id, '48006', '9901', 120, 3.8)
  const order2 = getInboundOrder(database, inbound2.id)
  assert.equal(getStockBalanceQty(database, tileB.id, '9901', warehouseId), 120)

  // 把这批货卖掉 100 片，只剩 20
  const saleOut = createSalesOrder(database, {
    date: '2026-09-17', ledgerId: ledger.id,
    items: [{ goodsId: tileB.id, colorCode: '9901', qty: 100, priceCents: 600 }],
  })
  postSalesOrder(database, saleOut.id, 7)
  assert.equal(getStockBalanceQty(database, tileB.id, '9901', warehouseId), 20)

  // 预检必须把「会转负」摆出来，而不是只说「将回退 120 件」
  const rPreview = previewInboundReversal(database, order2.id)
  assert.equal(rPreview.stockLines.length, 1)
  assert.equal(rPreview.stockLines[0].qty, 120)
  assert.equal(rPreview.stockLines[0].balanceQty, 20)
  assert.equal(rPreview.stockLines[0].willGoNegative, true)
  assert.equal(rPreview.negativeLineCount, 1, '预检要数出会转负的行数')

  // 严格禁止时，红冲被 postStockMovement 拦下，且整单回滚
  setStockNegativePolicy(database, 'FORBID')
  expectError(
    () => reverseInboundOrder(database, order2.id, { reason: '重复入库' }, approver.id),
    '库存不足',
    '货已卖出后红冲入库单，严格模式下必须被拦——这条拦截来自 postStockMovement 的统一校验',
  )
  assert.equal(
    getStockBalanceQty(database, tileB.id, '9901', warehouseId), 20,
    '被拒的红冲不该留下任何痕迹',
  )
  assert.equal(getInboundOrder(database, order2.id).reversedById, 0, '整单回滚，原单不该被标记')
  assert.equal(
    (getInboundOrders(database, { docType: 'REVERSAL' }) as unknown[]).length, 0,
    '回滚后不该留下半张冲销单',
  )

  // 警告放行时能冲成功，并把转负的行报回来
  setStockNegativePolicy(database, 'WARN')
  const reversedIn = reverseInboundOrder(database, order2.id, { reason: '重复入库' }, approver.id)
  assert.equal(reversedIn.reversal.docType, 'REVERSAL')
  assert.equal(reversedIn.reversal.orderNo, `${order2.orderNo}-R`)
  assert.equal(reversedIn.original.reversedById, reversedIn.reversal.id, '两张单互相指向')
  assert.equal(reversedIn.negativeLines.length, 1, '转负的行要报给界面')
  assert.equal(reversedIn.negativeLines[0].balanceQty, -100)
  assert.equal(getStockBalanceQty(database, tileB.id, '9901', warehouseId), -100)
  setStockNegativePolicy(database, 'FORBID')

  /* ── 17. 红冲后的入库单永久只读 ──────────────────────────── */
  expectError(() => reverseInboundOrder(database, order2.id, { reason: '重复入库' }, approver.id), '已经被')
  expectError(() => preparePurchaseReturn(database, order2.id), '已被红冲')

  /* ── 18. 入库列表按单据类型分流 ──────────────────────────── */
  const inList = getInboundOrders(database, {}) as unknown[]
  assert.equal(inList.length, 2, '缺省只列入库单')
  assert.equal((getInboundOrders(database, { docType: 'RETURN' }) as unknown[]).length, 1)
  assert.equal((getInboundOrders(database, { docType: 'REVERSAL' }) as unknown[]).length, 1)
  assert.equal((getInboundOrders(database, { docType: 'ALL' }) as unknown[]).length, 4)

  /* ── 18b. 红冲退货单：退回的货扣回库存，地址的「已退」跟着撤销 ── */
  const rvLedger = createDebtLedger(database, { customerId: customer.id, address: '红冲退货测试地址' })
  const otherSite = createDebtLedger(database, { customerId: customer.id, address: '红冲退货测试-别处' })
  postStockMovement(database, {
    date: '2026-09-01', type: 'PURCHASE_IN', goodsId: tileA.id,
    colorCode: '5501', qty: 100, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 7200,
  })
  const rvSale = postSalesOrder(database, createSalesOrder(database, {
    date: '2026-09-28', ledgerId: rvLedger.id, items: [{ goodsId: tileA.id, colorCode: '5501', qty: 60, priceCents: 900 }],
  }).id, 7).order
  const rvReturn = postSalesOrder(database, createSalesReturn(database, {
    date: '2026-09-28', ledgerId: rvLedger.id, lines: [{ goodsId: tileA.id, colorCode: '5501', qty: 20 }],
  }).id, 7).order
  assert.equal(getStockBalanceQty(database, tileA.id, '5501', warehouseId), 60)
  expectError(() => previewSalesReversal(database, rvSale.id), '退的比卖的多', '（前置）退过货的出库单整单红冲会重复入账')

  const rvPreview = previewSalesReversal(database, rvReturn.id)
  assert.equal(rvPreview.stockLines[0].qty, 20)
  assert.equal(rvPreview.stockLines[0].balanceQty, 60, '冲退货单是扣库存，预检要带出当前结存')
  assert.equal(rvPreview.stockLines[0].willGoNegative, false)
  assert.equal(rvPreview.negativeLineCount, 0)

  createDebtTransaction(database, { ledgerId: rvLedger.id, type: 'DEBT', amount: -180, date: '2026-09-28', orderNo: rvReturn.orderNo })
  const statsBeforeRv = getSalesStats(database, '2026-09')
  const rvReversed = reverseSalesOrder(database, rvReturn.id, { reason: '重复开单' }, 9)
  assert.equal(rvReversed.reversal.orderNo, `${rvReturn.orderNo}-R`)
  assert.equal(rvReversed.reversal.sourceDocType, 'RETURN', '红冲单要看得出冲的是退货单')
  assert.equal(rvReversed.original.reversedById, rvReversed.reversal.id)
  assert.equal(getStockBalanceQty(database, tileA.id, '5501', warehouseId), 40, '冲退货单要把退回的货扣回去')
  const rvMoves = getStockMovements(database, { goodsId: tileA.id, colorCode: '5501', type: 'SALES_OUT' }) as Array<{ qty: number }>
  assert.deepEqual(rvMoves.map(m => m.qty).sort((a, b) => a - b), [-60, -20], '冲退货单记一笔出库流水')
  assert.equal(getSalesStats(database, '2026-09').monthQty, statsBeforeRv.monthQty + 20, '被冲的退货单不再计入销售统计')
  assert.equal(rvReversed.deletedDebtCount, 1)
  assert.equal(getSalesOrder(database, rvReturn.id).debtState, 'na', '退货单红冲后同步撤销原冲减欠款')
  assert.equal(getSalesOrder(database, rvReversed.reversal.id).debtState, 'na')

  const rvLine = prepareLedgerReturn(database, rvLedger.id).lines.find(l => l.colorCode === '5501')!
  assert.equal(rvLine.returnedQty, 0, '被冲的退货单不算「已退」')
  assert.equal(rvLine.returnableQty, 60)
  assert.deepEqual(getSalesOrder(database, rvSale.id).referencingReturns, [], '被冲的退货单不再列为引用了出库单')
  expectError(() => reverseSalesOrder(database, rvReturn.id, { reason: '重复开单' }, 9), '已经被', '不能重复红冲')
  const listIds = (docType: string) => (getSalesOrders(database, { docType }) as Array<{ id: number }>).map(o => o.id)
  assert.equal(listIds('RETURN,REVERSAL_RETURN').includes(rvReversed.reversal.id), true, '冲退货单的红冲单列在退货页签')
  assert.equal(listIds('OUT,REVERSAL_OUT').includes(rvReversed.reversal.id), false, '不该出现在出库页签')
  assert.equal(listIds('OUT,REVERSAL_OUT').includes(getSalesOrder(database, sale2.id).reversedById), true, '冲出库单的红冲单仍在出库页签')
  assert.equal(listIds('RETURN,REVERSAL_RETURN').includes(getSalesOrder(database, sale2.id).reversedById), false)
  assert.equal(listIds('REVERSAL').includes(rvReversed.reversal.id), true, 'REVERSAL 仍是全部红冲单')
  assert.equal(previewSalesReversal(database, rvSale.id).order.id, rvSale.id, '退货被冲掉后，出库单又可以整单红冲')

  // 退回的货又卖掉了：冲退货单会打负，预检要摆出来；严格禁止时整单回滚
  const rvReturn2 = postSalesOrder(database, createSalesReturn(database, {
    date: '2026-09-29', ledgerId: rvLedger.id, lines: [{ goodsId: tileA.id, colorCode: '5501', qty: 10 }],
  }).id, 7).order
  postSalesOrder(database, createSalesOrder(database, {
    date: '2026-09-29', ledgerId: otherSite.id, items: [{ goodsId: tileA.id, colorCode: '5501', qty: 50, priceCents: 900 }],
  }).id, 7)
  assert.equal(getStockBalanceQty(database, tileA.id, '5501', warehouseId), 0)
  const rvPreview2 = previewSalesReversal(database, rvReturn2.id)
  assert.equal(rvPreview2.stockLines[0].willGoNegative, true)
  assert.equal(rvPreview2.negativeLineCount, 1)
  createDebtTransaction(database, { ledgerId: rvLedger.id, type: 'DEBT', amount: -rvReturn2.totalCents / 100, date: rvReturn2.date, orderNo: rvReturn2.orderNo })
  expectError(() => reverseSalesOrder(database, rvReturn2.id, { reason: '重复开单' }, 9), '库存不足')
  assert.equal(getSalesOrder(database, rvReturn2.id).debtState, 'done', '红冲过账失败，撤销欠款也回滚')
  assert.equal(getSalesOrder(database, rvReturn2.id).reversedById, 0, '被拒的红冲整单回滚')
  assert.equal(getStockBalanceQty(database, tileA.id, '5501', warehouseId), 0)

  // 同色号两行：结存 4，两行各扣 3——单看每行都够，合起来不够，第二行要标出会打负
  const rvReturn3 = postSalesOrder(database, createSalesReturn(database, {
    date: '2026-09-29', ledgerId: rvLedger.id, lines: [
      { goodsId: tileA.id, colorCode: '5501', qty: 3 },
      { goodsId: tileA.id, colorCode: '5501', qty: 3 },
    ],
  }).id, 7).order
  postSalesOrder(database, createSalesOrder(database, {
    date: '2026-09-29', ledgerId: otherSite.id, items: [{ goodsId: tileA.id, colorCode: '5501', qty: 2, priceCents: 900 }],
  }).id, 7)
  assert.equal(getStockBalanceQty(database, tileA.id, '5501', warehouseId), 4)
  const rvPreview3 = previewSalesReversal(database, rvReturn3.id)
  assert.deepEqual(rvPreview3.stockLines.map(line => [line.balanceQty, line.willGoNegative]), [[4, false], [1, true]], '按行累计扣')
  assert.equal(rvPreview3.negativeLineCount, 1)
  expectError(() => reverseSalesOrder(database, rvReturn3.id, { reason: '重复开单' }, 9), '库存不足')
  assert.equal(getStockBalanceQty(database, tileA.id, '5501', warehouseId), 4, '被拒的红冲整单回滚，第一行也没扣')

  /* ── 18b. 退货明细行备注：新建与编辑草稿都能落库 ─────────── */
  const remarkDraft = createSalesReturn(database, {
    date: '2026-09-29',
    ledgerId: rvLedger.id,
    lines: [{ goodsId: tileA.id, colorCode: '5501', qty: 1, remark: '  破损两片  ' }],
  })
  assert.equal(remarkDraft.items?.[0]?.remark, '破损两片', '新建退货草稿保存行备注并去首尾空格')
  const remarkEdited = updateSalesReturn(database, remarkDraft.id, {
    lines: [{ goodsId: tileA.id, colorCode: '5501', qty: 1, remark: '外箱潮湿' }],
  })
  assert.equal(remarkEdited.items?.[0]?.remark, '外箱潮湿', '修改退货草稿可更新行备注')
  deleteSalesOrder(database, remarkDraft.id)

  /* ── 19. 结存恒等于流水 SUM（退货与红冲都不例外）─────────── */
  assert.deepEqual(
    auditStockBalanceConsistency(database), [],
    '退货与红冲之后，结存仍必须严格等于流水 SUM',
  )

  assert.deepEqual(auditLocationLedger(database), [], '按库位的流水各库位累计对得上库位分布')
  console.log('M4 退货与红冲测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
