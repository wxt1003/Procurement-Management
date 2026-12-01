/**
 * M3 测试：销售出库单 + 取价链。
 *
 * 和 M1 一样，重点不是「能不能跑通」，而是几条后续里程碑容易悄悄破坏的约束：
 * · 草稿不占单号，号在过账那一刻才分配（否则废弃草稿会在号段里留坑）
 * · 出库走 postStockMovement，所以负库存策略/幂等自动生效，不需要单独实现
 * · 已过账的单不能改不能删（库存已经动了）
 * · 取价四层链的优先级与落层条件
 * · 指定价位客户的成交价不得污染散客的全局最近成交价
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addPaymentMethod,
  backfillVoidOrderNos,
  archiveDebtLedger,
  deletePaymentMethod,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createPriceTier,
  createSalesOrder,
  deletePriceTier,
  deleteSalesOrder,
  getDefaultWarehouseId,
  getGoodsPrices,
  getPriceTiers,
  getSalesOrder,
  getSalesOrders,
  getSalesStats,
  getStockBalanceQty,
  getStockMovements,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  resolvePrice,
  searchSalesGoods,
  setGoodsPrices,
  setStockNegativePolicy,
  updateDebtCustomer,
  updatePriceTier,
  updateSalesOrder,
  voidSalesOrder,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string, message?: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), message ?? `期望错误包含「${fragment}」，实际是「${error.message}」`)
    return true
  })
}

try {
  console.log('--- M3 销售出库单与取价测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)

  const tileA = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  const tileB = createGoods(database, { code: '48006', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })

  // 先铺库存，否则出库全被负库存策略拦下
  postStockMovement(database, {
    date: '2026-09-10', type: 'PURCHASE_IN', goodsId: tileA.id,
    colorCode: '2605', qty: 500, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 9001,
  })
  postStockMovement(database, {
    date: '2026-09-10', type: 'PURCHASE_IN', goodsId: tileB.id,
    qty: 200, costCents: 380, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 9002,
  })

  const tangCustomer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const tangLedger = createDebtLedger(database, { customerId: tangCustomer.id, address: '城东工地 3 号楼', recipient: '唐老师', recipientPhone: '13800000001' })
  const liCustomer = createDebtCustomer(database, { name: '李工', type: 'COMPANY' })
  const liLedger = createDebtLedger(database, { customerId: liCustomer.id, address: '西环路仓库' })

  /* ── 1. 价位表：档数是行数据，加一档不动表结构 ────────────── */
  const tiers = getPriceTiers(database)
  assert.deepEqual(tiers.map(t => t.code), ['A', 'B'], '应预置两个默认价位')
  assert.equal(tiers[0].label, '单价A')

  const wholesale = createPriceTier(database, { code: 'c', label: '经销价', sortOrder: 3 })
  assert.equal(wholesale.code, 'C', '价位码应归一为大写')
  assert.equal(getPriceTiers(database).length, 3, '加一档只是插一行数据')

  updatePriceTier(database, 'A', { label: '零售价' })
  assert.equal(getPriceTiers(database).find(t => t.code === 'A')?.label, '零售价')

  /* ── 2. 商品价格：空/零/负都删行，不落 0 ─────────────────── */
  setGoodsPrices(database, tileA.id, [
    { tier: 'A', price: 5.2 },
    { tier: 'B', price: 4.8 },
    { tier: 'C', price: '' },
  ])
  const pricesA = getGoodsPrices(database, tileA.id)
  assert.equal(pricesA.filter(p => p.price > 0).length, 2, '留空的档位不该落成 0 元')

  /* ── 3. 取价链 ① 客户指定价位 ────────────────────────────── */
  // 未指定价位、也没有成交记录 → 四层全落空
  assert.equal(resolvePrice(database, tangCustomer.id, tileA.id).priceCents, null)
  assert.equal(resolvePrice(database, tangCustomer.id, tileA.id).source, 'MANUAL')

  updateDebtCustomer(database, liCustomer.id, { name: '李工', type: 'COMPANY', priceTier: 'B' })
  const liPrice = resolvePrice(database, liCustomer.id, tileA.id)
  assert.equal(liPrice.priceCents, 480, '指定了 B 档就取 B 档的价')
  assert.equal(liPrice.source, 'TIER')
  assert.equal(liPrice.note, '单价B')

  expectError(() => updateDebtCustomer(database, liCustomer.id, { name: '李工', priceTier: 'ZZZ' }), '不存在',
    '不存在的价位码必须拒绝——否则取价会静默落层，用户查不出原因')

  // 不传 priceTier = 不改动。客户档案还有别的编辑入口（改手机号等）不带这个字段，
  // 兜底成空串就会让改一次手机号把价位悄悄抹掉
  updateDebtCustomer(database, liCustomer.id, { name: '李工', type: 'COMPANY', phone: '13900000000' })
  assert.equal(resolvePrice(database, liCustomer.id, tileA.id).source, 'TIER',
    '没传 priceTier 的编辑不该清掉客户已指定的价位')
  // 传空串才是显式清除
  updateDebtCustomer(database, liCustomer.id, { name: '李工', type: 'COMPANY', priceTier: '' })
  assert.equal(resolvePrice(database, liCustomer.id, tileA.id).source, 'MANUAL', '传空串应清除价位')
  updateDebtCustomer(database, liCustomer.id, { name: '李工', type: 'COMPANY', priceTier: 'B' })

  // 该商品没维护 B 档价 → 往下落，不是返回 0
  assert.equal(resolvePrice(database, liCustomer.id, tileB.id).source, 'MANUAL', '该档未维护价格应往下落层')

  /* ── 4. 建单：客户由账本反查，不信前端传的 ────────────────── */
  const draft = createSalesOrder(database, {
    date: '2026-09-22',
    ledgerId: tangLedger.id,
    operatorId: 1,
    items: [
      { goodsId: tileA.id, colorCode: '2605', qty: 120, priceCents: 520, priceSource: 'TIER' },
      { goodsId: tileB.id, qty: 30, price: 4.5 },
    ],
  })
  assert.equal(draft.status, 'DRAFT')
  assert.equal(draft.orderNo, '', '草稿不占单号')
  assert.equal(draft.customerId, tangCustomer.id, '客户应由账本反查')
  assert.equal(draft.customerName, '唐老师')
  assert.equal(draft.address, '城东工地 3 号楼')
  assert.equal(draft.totalCents, 120 * 520 + 30 * 450)
  assert.equal(draft.totalQty, 150)
  assert.equal(draft.items?.[1].colorCode, 'DF', '色号留空应归一到哨兵批次')
  assert.equal(draft.items?.[0].availableQty, 500, '草稿应带出当前可用库存')
  // 折合按档案规格匹配尺寸：spec 是「规格 + 品牌」，goodsSpec 才是不含品牌的那个
  const detail = getSalesOrder(database, draft.id)
  assert.equal(detail.items?.[0].spec, '400*800 路易多拉', '明细 spec 是规格 + 品牌')
  assert.equal(detail.items?.[0].goodsSpec, '400*800', '详情带出不含品牌的档案规格')
  assert.equal(detail.items?.[0].specId, 0, '没绑规格 = 跟随尺寸默认')

  expectError(() => createSalesOrder(database, {
    ledgerId: tangLedger.id, customerId: liCustomer.id, items: [{ goodsId: tileA.id, qty: 1 }],
  }), '不属于该客户', '账本与客户对不上必须拒绝，否则欠款会记到别人头上')

  expectError(() => createSalesOrder(database, { items: [{ goodsId: tileA.id, qty: 1 }] }), '送货地址')

  /* 已归档账本必须在**建单**就拦下。
     createDebtTransaction 拒绝给已归档账本记账，如果建单放行，就会出现
     「库存已经扣了、欠款却记不进去」的死局——出库不可撤销。 */
  const archivedLedger = createDebtLedger(database, { customerId: tangCustomer.id, address: '已完工的老工地' })
  archiveDebtLedger(database, archivedLedger.id)
  expectError(() => createSalesOrder(database, {
    ledgerId: archivedLedger.id, items: [{ goodsId: tileA.id, colorCode: '2605', qty: 1, priceCents: 500 }],
  }), '已归档', '已归档账本不能开销售单——记不了欠款，出库后必然对不上账')
  expectError(() => createSalesOrder(database, {
    ledgerId: tangLedger.id, items: [{ goodsId: tileA.id, qty: 0 }],
  }), '数量必须大于 0')
  // 同一商品可以开几行，不并成一行（2026-10-25）
  const twice = createSalesOrder(database, {
    ledgerId: tangLedger.id,
    items: [{ goodsId: tileA.id, colorCode: '2605', qty: 1 }, { goodsId: tileA.id, colorCode: '2605', qty: 2 }],
  })
  assert.deepEqual(twice.items!.map(i => [i.colorCode, i.qty]), [['2605', 1], ['2605', 2]], '同编号同色号的两行各存各的')
  deleteSalesOrder(database, twice.id)

  /* ── 4b. 收银台付款方式：只收系统设置里有的；不传 = 不改，空串 = 改回未付款 ── */
  assert.equal(draft.paymentMethod, '', '没选付款方式 = 未付款')
  addPaymentMethod(database, '微信')
  const paidDraft = createSalesOrder(database, {
    ledgerId: tangLedger.id, paymentMethod: '微信', items: [{ goodsId: tileA.id, colorCode: '2605', qty: 1, priceCents: 500 }],
  })
  assert.equal(paidDraft.paymentMethod, '微信')
  assert.equal(updateSalesOrder(database, paidDraft.id, { remark: '只改备注' }).paymentMethod, '微信', '不传付款方式不该清掉')
  assert.equal(updateSalesOrder(database, paidDraft.id, { paymentMethod: '' }).paymentMethod, '', '传空串 = 改回未付款')
  expectError(() => updateSalesOrder(database, paidDraft.id, { paymentMethod: '花呗' }), '不存在',
    '系统设置里没有的付款方式必须拒绝')
  updateSalesOrder(database, paidDraft.id, { paymentMethod: '微信' })
  expectError(() => deletePaymentMethod(database, '微信'), '销售单收退款', '销售单还在用的付款方式不能删')
  deleteSalesOrder(database, paidDraft.id)

  /* ── 5. 改单：整体替换明细，汇总现算 ─────────────────────── */
  const edited = updateSalesOrder(database, draft.id, {
    ledgerId: tangLedger.id,
    remark: '周五送',
    items: [{ goodsId: tileA.id, colorCode: '2605', qty: 100, priceCents: 520 }],
  })
  assert.equal(edited.items?.length, 1)
  assert.equal(edited.totalCents, 52000)
  assert.equal(edited.totalQty, 100)
  assert.equal(edited.remark, '周五送')

  /* ── 6. 过账：扣库存 + 分配单号 ──────────────────────────── */
  const posted = postSalesOrder(database, edited.id, 7)
  assert.equal(posted.order.status, 'POSTED')
  assert.equal(posted.order.orderNo, 'XSCKD-20260922-0001', '单号在过账时才分配')
  assert.equal(posted.order.postedBy, 7)
  assert.equal(posted.negativeLines.length, 0)
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 400, '出库应扣减结存')

  const outMoves = getStockMovements(database, { goodsId: tileA.id, type: 'SALES_OUT' }) as unknown[]
  assert.equal(outMoves.length, 1)
  assert.equal((outMoves[0] as { qty: number }).qty, -100, '出库流水的数量应为负')

  /* ── 7. 已过账的单不可改、不可删、不可再过账 ──────────────── */
  expectError(() => updateSalesOrder(database, edited.id, { ledgerId: tangLedger.id }), '已过账')
  expectError(() => deleteSalesOrder(database, edited.id), '已过账')
  expectError(() => postSalesOrder(database, edited.id, 7), '已过账')

  /* ── 8. 取价链 ② 该客户最近成交价 ────────────────────────── */
  const tangPrice = resolvePrice(database, tangCustomer.id, tileA.id)
  assert.equal(tangPrice.priceCents, 520)
  assert.equal(tangPrice.source, 'LAST_CUSTOMER')
  assert.match(tangPrice.note, /唐老师/)

  /* ── 9. 取价链 ③ 全局最近成交价，排除指定价位的客户 ───────── */
  // 未指定价位的新客户，能看到唐老师的成交价
  const zhaoCustomer = createDebtCustomer(database, { name: '赵姐' })
  const zhaoLedger = createDebtLedger(database, { customerId: zhaoCustomer.id, address: '南山别墅' })
  const globalPrice = resolvePrice(database, zhaoCustomer.id, tileA.id)
  assert.equal(globalPrice.priceCents, 520)
  assert.equal(globalPrice.source, 'LAST_GLOBAL')

  // 李工（B 档客户）以一个离谱的价成交
  const liOrder = createSalesOrder(database, {
    date: '2026-09-23', ledgerId: liLedger.id,
    items: [{ goodsId: tileB.id, qty: 10, priceCents: 9900 }],
  })
  postSalesOrder(database, liOrder.id, 7)
  // 48006 此前无人成交过，散客看到的应当是「没有」，而不是李工那 99 元
  assert.equal(resolvePrice(database, zhaoCustomer.id, tileB.id).source, 'MANUAL',
    '指定价位客户的成交价不得渗进散客的全局取价池')
  // 但对李工自己仍然算数
  assert.equal(resolvePrice(database, liCustomer.id, tileB.id).priceCents, 9900)

  /* ── 10. 停用的档位不再参与取价，但已有数据保持可查 ───────── */
  updatePriceTier(database, 'B', { isActive: false })
  assert.equal(resolvePrice(database, liCustomer.id, tileA.id).source, 'LAST_GLOBAL',
    '停用的档位应退出取价链')
  assert.equal(getGoodsPrices(database, tileA.id).some(p => p.tier === 'B'), true, '停用不删数据')
  updatePriceTier(database, 'B', { isActive: true })

  // 被客户引用的档位不能删，只能停用——删了客户会挂在一个不存在的码上
  expectError(() => deletePriceTier(database, 'B'), '停用')
  deletePriceTier(database, 'C')
  assert.equal(getPriceTiers(database).length, 2, '没人引用的档位可以删')

  /* ── 11. 负库存策略：出库自动继承，不需要单独实现 ─────────── */
  setStockNegativePolicy(database, 'FORBID')
  const overdraft = createSalesOrder(database, {
    date: '2026-09-24', ledgerId: zhaoLedger.id,
    items: [{ goodsId: tileA.id, colorCode: '2605', qty: 9999, priceCents: 500 }],
  })
  expectError(() => postSalesOrder(database, overdraft.id, 7), '库存不足')
  assert.equal(getSalesOrder(database, overdraft.id).status, 'DRAFT', '过账失败应整单回滚，不留半张单')
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 400, '失败的过账不该动结存')

  setStockNegativePolicy(database, 'WARN')
  const warned = postSalesOrder(database, overdraft.id, 7)
  assert.equal(warned.negativeLines.length, 1, '警告放行时应把转负的行报给界面')
  assert.equal(warned.negativeLines[0].balanceQty, 400 - 9999)
  setStockNegativePolicy(database, 'FORBID')

  /* ── 12. 单号连续：草稿废弃不留坑 ─────────────────────────── */
  const throwaway = createSalesOrder(database, {
    date: '2026-09-24', ledgerId: zhaoLedger.id,
    items: [{ goodsId: tileB.id, qty: 1, priceCents: 100 }],
  })
  deleteSalesOrder(database, throwaway.id)
  const next = createSalesOrder(database, {
    date: '2026-09-24', ledgerId: zhaoLedger.id,
    items: [{ goodsId: tileB.id, qty: 1, priceCents: 100 }],
  })
  const nextPosted = postSalesOrder(database, next.id, 7)
  assert.equal(nextPosted.order.orderNo, 'XSCKD-20260924-0002',
    '删掉的草稿从未占号，所以这里应接在 0001 之后')

  /* ── 13. 作废只能作废草稿 ─────────────────────────────────── */
  const toVoid = createSalesOrder(database, {
    date: '2026-09-25', ledgerId: zhaoLedger.id,
    items: [{ goodsId: tileB.id, qty: 1, priceCents: 100 }],
  })
  const voided = voidSalesOrder(database, toVoid.id)
  assert.equal(voided.status, 'VOID')
  expectError(() => voidSalesOrder(database, toVoid.id), '已作废')

  /* 作废的草稿有独立号段的单号（不再是空的「草稿 · 未分配」），且不占正式号段 */
  assert.equal(voided.orderNo, 'XSZF-20260925-0001', '出库单作废号：XSZF-日期-序号')
  // 以下放在 8 月：多过账一张单，不能影响后面「9 月已过账 N 单」的统计断言
  const earlyVoid = createSalesOrder(database, {
    date: '2026-08-20', ledgerId: zhaoLedger.id,
    items: [{ goodsId: tileB.id, qty: 1, priceCents: 100 }],
  })
  assert.equal(voidSalesOrder(database, earlyVoid.id).orderNo, 'XSZF-20260820-0001')
  const toVoid2 = createSalesOrder(database, {
    date: '2026-08-20', ledgerId: zhaoLedger.id,
    items: [{ goodsId: tileB.id, qty: 1, priceCents: 100 }],
  })
  assert.equal(voidSalesOrder(database, toVoid2.id).orderNo, 'XSZF-20260820-0002', '同一天作废序号递增')
  // 退货草稿用退货的作废号段（这里直接把草稿改成退货类型，只验证前缀映射）
  const toVoid3 = createSalesOrder(database, {
    date: '2026-08-20', ledgerId: zhaoLedger.id,
    items: [{ goodsId: tileB.id, qty: 1, priceCents: 100 }],
  })
  database.prepare("UPDATE sales_orders SET doc_type = 'RETURN' WHERE id = ?").run(toVoid3.id)
  assert.equal(voidSalesOrder(database, toVoid3.id).orderNo, 'XSTZF-20260820-0001', '退货单作废号：XSTZF-日期-序号')
  const afterVoid = createSalesOrder(database, {
    date: '2026-08-20', ledgerId: zhaoLedger.id,
    items: [{ goodsId: tileB.id, qty: 1, priceCents: 100 }],
  })
  assert.equal(postSalesOrder(database, afterVoid.id, 7).order.orderNo, 'XSCKD-20260820-0001',
    '作废单不占正式号段：当天（8 月，不干扰后面 9 月的统计）第一张过账的单仍是 0001，不会断号')

  // 老数据：改动之前作废的草稿没有单号，启动时补；只补空号，重复执行无害
  database.prepare("UPDATE sales_orders SET order_no = '' WHERE id = ?").run(toVoid.id)
  backfillVoidOrderNos(database)
  const backfilled = getSalesOrder(database, toVoid.id).orderNo
  assert.match(backfilled, /^XSZF-20260925-\d{4}$/, '补上了作废号')
  backfillVoidOrderNos(database)
  assert.equal(getSalesOrder(database, toVoid.id).orderNo, backfilled, '重复执行不再改动')

  /* ── 14. 列表与统计 ──────────────────────────────────────── */
  const byCustomer = getSalesOrders(database, { customerId: tangCustomer.id }) as unknown[]
  assert.equal(byCustomer.length, 1)

  const searched = getSalesOrders(database, { search: '城东' }) as unknown[]
  assert.equal(searched.length, 1, '地址应能搜到')
  const byCode = getSalesOrders(database, { search: '48006' }) as unknown[]
  assert.equal(byCode.length > 0, true, '明细编号应能搜到')

  // 默认排序：草稿置顶，同一天按单号大→小（不是建单先后）；作废单排在当天最后
  const sortDay = '2026-08-21'
  const draftOf = () => createSalesOrder(database, { date: sortDay, ledgerId: zhaoLedger.id, items: [{ goodsId: tileB.id, qty: 1, priceCents: 100 }] })
  const builtFirst = draftOf()
  const builtSecond = draftOf()
  const voidedDraft = draftOf()
  const stillDraft = draftOf()
  postSalesOrder(database, builtSecond.id) // 后建的先过账：0001
  postSalesOrder(database, builtFirst.id) // 先建的后过账：0002
  voidSalesOrder(database, voidedDraft.id)
  const dayOrder = (getSalesOrders(database, { sort: 'recent', docType: 'OUT', dateFrom: sortDay, dateTo: sortDay }) as Array<{ id: number }>)
    .map(order => order.id)
  assert.deepEqual(dayOrder, [stillDraft.id, builtFirst.id, builtSecond.id, voidedDraft.id], '草稿置顶、单号大的在前、作废单最后')
  deleteSalesOrder(database, stillDraft.id) // 后面的统计断言要求没有草稿

  const paged = getSalesOrders(database, { page: 1, pageSize: 2 }) as { rows: Array<{ itemCount: number; itemSummaries?: Array<{ code: string; colorCode: string; qty: number; unit: string }> }>; total: number }
  assert.equal(paged.rows.length, 2)
  assert.equal(paged.total >= 4, true)
  assert.equal(paged.rows[0].itemSummaries?.length, paged.rows[0].itemCount, '列表应返回与行数一致的商品摘要明细')
  assert.ok(paged.rows[0].itemSummaries?.[0]?.code, '商品摘要应包含商品编号')

  const stats = getSalesStats(database, '2026-09') // 单据日期写死在 9 月，统计也钉在 9 月，不随运行日期漂
  assert.equal(stats.monthOrders, 4, '9 月已过账 4 单')
  assert.equal(stats.draftCount, 0)
  // 按仓库看（前端固定传顶栏的当前仓库）：单据都在默认仓库，换一个空仓库就什么都没有
  const emptyWh = Number(database.prepare(
    "INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES ('测试二仓', 0, 1, '2026-10-05 00:00:00')",
  ).run().lastInsertRowid)
  assert.equal(getSalesStats(database, '2026-09', warehouseId).monthOrders, 4, '按本仓库统计不变')
  const emptyStats = getSalesStats(database, '2026-09', emptyWh)
  assert.deepEqual([emptyStats.monthOrders, emptyStats.monthSalesCents, emptyStats.draftCount], [0, 0, 0], '别的仓库统计为空')
  assert.equal((getSalesOrders(database, { docType: 'ALL', warehouseId: emptyWh }) as unknown[]).length, 0, '销售列表按仓库筛')
  assert.ok((getSalesOrders(database, { docType: 'ALL', warehouseId }) as unknown[]).length >= 4)

  /* ── 15. 开单商品搜索：零结存也返回，但标出来 ─────────────── */
  const options = searchSalesGoods(database, '84301', liCustomer.id, warehouseId)
  assert.equal(options.length >= 1, true)
  assert.equal(options[0].code, '84301')
  assert.equal(options[0].priceSource, 'TIER', '搜索结果应带上取价来源')
  assert.equal(options[0].specId, 0, '搜索结果带上绑定的规格 id（开单时显示折合）')
  assert.equal(searchSalesGoods(database, '', liCustomer.id).length, 0, '空关键字不该返回全表')
  // 高级搜索：不填编号也能按别的条件查；条件取交集；一个条件都没填仍不返回全表
  const bySpec = searchSalesGoods(database, '', liCustomer.id, warehouseId, { spec: options[0].spec })
  assert.ok(bySpec.some(o => o.code === '84301'), '只按规格也能查到')
  assert.equal(searchSalesGoods(database, '84301', liCustomer.id, warehouseId, { brand: '不存在的品牌' }).length, 0, '条件取交集')
  assert.ok(searchSalesGoods(database, '', liCustomer.id, warehouseId, { inStock: '1' }).every(o => o.availableQty > 0), '只看有库存')
  assert.equal(searchSalesGoods(database, '', liCustomer.id, warehouseId, {}).length, 0, '没填条件不返回全表')

  console.log('M3 销售出库单与取价测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
