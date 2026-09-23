/**
 * M4 测试：销售退货 + 红冲。
 *
 * 重点不是「能不能跑通」，而是退货与红冲最容易被搞混、搞混了就再也算不清的几条：
 *
 * · **退货按地址开**，一张退货单跨多张原单；系统按「最近的先退」分摊，每片按原价退
 * · 退货量 ≤ 该地址累计卖出 − 已退，色号必须是卖出过的批次；退货原因选填
 * · 过账时按最新数据重算分摊——两张草稿抢同一批货、原单中途被红冲都要拦下
 * · 退货后结存回到原值；多次部分退货累计不能超额
 * · 红冲只能整单冲、不能重复冲、已退过货的单不能再冲（会重复入账）
 * · 原单不物理删除，两张单互相指向
 * · **退货计入销售统计（负数），红冲不计入**——这是两者最重要的业务差别
 * · 红冲后原单永久只读
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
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

  /* ── 3. 退货按地址开；只能退这个地址卖出过的批次 ─────────── */
  expectError(() => createSalesReturn(database, { lines: [] }), '请先选择送货地址')
  expectError(
    () => createSalesReturn(database, { ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: '9999', qty: 1 }] }),
    '没有卖出过',
    '色号必须是当初发出去的批次',
  )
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
  const returnDraft = createSalesReturn(database, {
    date: '2026-09-20',
    ledgerId: ledger.id,
    reason: '色差',
    lines: [{ goodsId: tileA.id, colorCode: '2605', qty: 26 }],
  })
  assert.equal(returnDraft.docType, 'RETURN')
  assert.equal(returnDraft.orderNo, '', '退货草稿同样不占单号')
  assert.equal(returnDraft.reason, '色差')
  assert.equal(returnDraft.customerName, '宋老师', '客户由地址账本带出')
  assert.equal(returnDraft.ledgerId, ledger.id)
  assert.equal(returnDraft.items?.length, 1, '退货量为 0 的行不该落进明细')
  assert.equal(returnDraft.items?.[0].colorCode, '2605', '色号必须退回原批次')
  assert.equal(returnDraft.items?.[0].priceCents, 900, '单价沿用原单价，不重新取价')
  assert.equal(returnDraft.items?.[0].allocations?.length, 1)
  assert.equal(returnDraft.items?.[0].allocations?.[0].orderNo, sale.orderNo, '分摊明细要指回原单')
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

  expectError(() => createSalesReturn(database, {
    ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: '2605', qty: 75 }],
  }), '最多还能退 74', '退货量不能超过累计卖出减已退')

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
  expectError(() => createSalesReturn(database, {
    ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: '2605', qty: 1 }],
  }), '最多还能退 0')

  /* ── 6. 退货草稿不能用出库单的方式改（会把分摊记录冲掉） ─── */
  const returnToEdit = createSalesReturn(database, {
    ledgerId: ledger.id, lines: [{ goodsId: tileB.id, qty: 1 }],
  })
  expectError(() => updateSalesOrder(database, returnToEdit.id, { ledgerId: ledger.id }), '退货单草稿不能修改')
  deleteSalesOrder(database, returnToEdit.id)

  /* ── 7. 退货过的单不能再红冲（会重复入账）────────────────── */
  expectError(() => previewSalesReversal(database, sale.id), '不能再整单红冲',
    '退货已经把货加回库里，再整单红冲会重复入账')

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
  const stats = getSalesStats(database)
  assert.equal(stats.monthQty, 130 - 26 - 74 + 2, '退货按负数计入，红冲及被冲的原单都不计入')
  assert.equal(
    stats.monthAmountCents,
    100 * 900 + 30 * 500 - 26 * 900 - 74 * 900 + 2 * 500,
    '金额口径同理',
  )
  assert.equal(stats.monthOrders, 4, '计入统计的单据数：1 出库 + 2 退货 + 1 出库')

  /* ── 13b. 按地址退货：一张退货单跨多张原单 ────────────────
     实际业务：一个工地开了很多张销售单，完工后余料一起退回。退货员只填
     编号和数量，出自哪几张原单由系统按「最近的先退」分摊，每片按原价退。 */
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
    '来源按「最近的在前」排——分摊就按这个顺序先退',
  )
  // 地址之间互相隔离：前一个地址卖的不该出现在这里
  assert.equal(siteList.lines.some(l => l.colorCode === '2605'), false, '别的地址卖出的货不该出现在可退清单里')

  // 一次退回两个编号，其中 84301 跨了两张单
  const multi = createSalesReturn(database, {
    date: '2026-09-25', ledgerId: site.id, reason: '完工退货',
    lines: [
      { goodsId: tileA.id, colorCode: '7777', qty: 35 },
      { goodsId: tileB.id, qty: 4 },
    ],
  })
  const multiA = multi.items!.find(i => i.code === '84301')!
  assert.deepEqual(
    multiA.allocations!.map(a => [a.orderNo, a.qty, a.priceCents]),
    [[s3.orderNo, 20, 900], [s2.orderNo, 15, 850]],
    '先退最近的 s3 全部 20 片，剩下 15 片从 s2 退，各按原单价',
  )
  assert.equal(multiA.amountCents, 20 * 900 + 15 * 850, '金额按分摊逐笔相加')
  assert.equal(multiA.priceSourceNote, '混合单价 · 按原单逐笔')
  assert.equal(multi.totalCents, 20 * 900 + 15 * 850 + 4 * 500)
  assert.equal(multi.items!.length, 2, '一次退货只出一张单，不按原单拆')
  assert.deepEqual(multi.returnSourceNos, [s2.orderNo, s3.orderNo].sort(), '涉及的原单号要列得出来')

  postSalesOrder(database, multi.id, 7)
  const afterMulti = prepareLedgerReturn(database, site.id).lines.find(l => l.colorCode === '7777')!
  assert.deepEqual(
    afterMulti.sources.map(src => [src.orderNo, src.returnableQty]),
    [[s3.orderNo, 0], [s2.orderNo, 15], [s1.orderNo, 30]],
    '已退量要逐张原单扣对',
  )

  // 两张草稿同时占用同一批可退量：第二张过账时必须被拦下
  const raceA = createSalesReturn(database, { ledgerId: site.id, lines: [{ goodsId: tileA.id, colorCode: '7777', qty: 40 }] })
  const raceB = createSalesReturn(database, { ledgerId: site.id, lines: [{ goodsId: tileA.id, colorCode: '7777', qty: 40 }] })
  postSalesOrder(database, raceA.id, 7)
  expectError(() => postSalesOrder(database, raceB.id, 7), '已经有别的退货单过账退过了',
    '草稿建的时候可退量还够，过账时必须按最新数据重算')
  deleteSalesOrder(database, raceB.id)

  // 退过货的原单不能再红冲——现在要从分摊表反查，退货单头上已经不挂原单了
  expectError(() => previewSalesReversal(database, s1.id), '不能再整单红冲')

  // 草稿放着的时候，它分摊到的原单被红冲了：过账时必须被拦下
  const s4 = sellAt('2026-09-26', [{ goodsId: tileB.id, qty: 10, priceCents: 520 }])
  const staleReturn = createSalesReturn(database, { ledgerId: site.id, lines: [{ goodsId: tileB.id, qty: 3 }] })
  assert.equal(staleReturn.items![0].allocations![0].orderNo, s4.orderNo, '最近的 s4 先退')
  reverseSalesOrder(database, s4.id, { reason: '开错客户' }, 9)
  expectError(() => postSalesOrder(database, staleReturn.id, 7), '已被红冲')
  deleteSalesOrder(database, staleReturn.id)

  // 旧版（按单退货）留下的数据要迁进分摊表，否则那些老退货就像没发生过
  const legacyItem = database.prepare(`
    SELECT ri.id, a.source_item_id FROM sales_order_items ri
    JOIN sales_return_allocations a ON a.return_item_id = ri.id
    JOIN sales_orders r ON r.id = ri.order_id
    WHERE r.order_no = 'XSTHD-20260920-0001'
  `).get() as { id: number; source_item_id: number }
  database.prepare('DELETE FROM sales_return_allocations WHERE return_item_id = ?').run(legacyItem.id)
  database.prepare('UPDATE sales_order_items SET source_item_id = ? WHERE id = ?')
    .run(legacyItem.source_item_id, legacyItem.id)
  assert.equal(prepareLedgerReturn(database, ledger.id).lines.find(l => l.code === '84301')!.returnableQty, 26,
    '（前置）分摊记录被删后，那 26 片看起来又能退了')
  database.close()
  db = openAppDatabase(dbFile)
  database = db
  assert.equal(prepareLedgerReturn(database, ledger.id).lines.find(l => l.code === '84301')!.returnableQty, 0,
    '启动时应把旧版退货迁进分摊表')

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

  /* ── 19. 结存恒等于流水 SUM（退货与红冲都不例外）─────────── */
  assert.deepEqual(
    auditStockBalanceConsistency(database), [],
    '退货与红冲之后，结存仍必须严格等于流水 SUM',
  )

  console.log('M4 退货与红冲测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
