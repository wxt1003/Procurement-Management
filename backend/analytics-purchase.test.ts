/**
 * 数据分析 › 采购分析（db/analyticsPurchase.ts）测试。
 *
 * 验证口径：
 * · 合并调货记录 + 已开单采购单（含行级费用和整单费用）+ 已入库运费分摊；草稿和作废不计
 * · 调货退货与入库后采购退货均扣减，但调货退货生成的入库退货单（source_order_id = 0）不重复扣减
 * · 运费分摊只计已关联到未红冲入库单的分摊行；重复试算未挂单与已红冲的不计
 * · 实时存量（应付账款/超 30 天账龄/已付全款未提货/待退款/待审核）不受时间区间截断
 * · 进阶模块：供货商 Top 10、供货商类型结构、主力规格结构、跨期进价异动监控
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
  createPurchaseOrderDraft,
  createPurchasePickup,
  createPurchaseReturn,
  createSpecProfile,
  createSupplier,
  createUser,
  ensureDefaultOrganization,
  getAnalyticsPurchase,
  getDefaultWarehouseId,
  openAppDatabase,
  payPurchaseOrder,
  reverseInboundOrder,
  setUserPermissions,
  voidPurchaseOrder,
  type AppDatabase,
} from './db'
import { shiftIsoDate, todayLocal } from './db/stock'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-analytics-purchase-'))
let db: AppDatabase | null = null

try {
  console.log('--- 采购分析看板测试 ---')
  db = openAppDatabase(path.join(tempDir, 'analytics-purchase.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const org = ensureDefaultOrganization(database)
  const approver = createUser(database, {
    username: 'analytics_approver',
    displayName: '测试审核员',
    organizationId: org.id,
    isSystemAdmin: false,
  }, 'scrypt$fake$hash')
  setUserPermissions(database, approver.id, ['stock.inbound.approve'])
  const today = todayLocal()
  const prevDay = shiftIsoDate(today, -15)
  const oldDay = shiftIsoDate(today, -40)

  const supLocal = createSupplier(database, { name: '本地华宏', type: '本地批发商', phone: '13800000001' })
  const supFactory = createSupplier(database, { name: '广东陶壹', type: '广东厂家', phone: '13800000002' })

  const g600 = createGoods(database, { code: 'G600', spec: '600*1200', unit: '片', supplierId: supLocal.id, price: 40 })
  const g800 = createGoods(database, { code: 'G800', spec: '800*800', unit: '片', supplierId: supFactory.id, price: 50 })

  // 1. 40 天前的一笔未付调货（超 30 天老账，不在最近 10 天区间内，但必须进入实时应付存量；同时作为 G600 历史进价基准 ¥40）
  createPurchase(database, {
    date: oldDay,
    goodsId: g600.id,
    code: g600.code,
    spec: g600.spec,
    unit: g600.unit,
    qty: 10,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    price: 40,
    payStatus: 0,
    warehouseId,
  })

  // 2. 上期（15 天前）一笔已付调货，用于环比对比
  createPurchase(database, {
    date: prevDay,
    goodsId: g800.id,
    code: g800.code,
    spec: g800.spec,
    unit: g800.unit,
    qty: 20,
    supplierId: supFactory.id,
    supplierName: supFactory.name,
    price: 50,
    payStatus: 1,
    payAmount: 1000,
    payDate: prevDay,
    payMethod: '微信',
    warehouseId,
  })

  // 3. 本期（今天）调货：G600 涨价到 ¥44（+10% 进价异动），先分摊两次运费（旧的未挂单，新的入库挂单 ¥120）
  const directToday = createPurchase(database, {
    date: today,
    goodsId: g600.id,
    code: g600.code,
    spec: g600.spec,
    unit: g600.unit,
    qty: 100,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    price: 44,
    payStatus: 0,
    warehouseId,
  })
  // 试算一次旧分摊（¥999，但之后再采纳新分摊，审核入库只会挂最新一条，旧的不能重复计入）
  createFreightAllocation(database, {
    warehouseId,
    basis: 'qty',
    fees: [{ name: '运费', amount: 999 }],
    lines: [{ recordId: directToday.id, basisValue: 100, boxes: 100, ownMode: 'none', ownValue: 0 }],
  })
  // 真正生效的分摊（公共 ¥100 + 单独 ¥20 = ¥120）
  createFreightAllocation(database, {
    warehouseId,
    basis: 'qty',
    fees: [{ name: '运费', amount: 100 }],
    lines: [{ recordId: directToday.id, basisValue: 100, boxes: 100, ownMode: 'fixed', ownValue: 20 }],
  })
  approveInbound(database, {
    warehouseId,
    lines: [{ recordId: directToday.id, receivedQty: 100, colorCode: 'A1', costPrice: 45.2 }],
  }, approver.id)

  // 4. 本期调货退货（未退款 ¥440），并审核入库退货（会生成 source_order_id = 0 的 CGTHD，绝不能重复扣减）
  const directRet = createPurchase(database, {
    date: today,
    goodsId: g600.id,
    code: g600.code,
    spec: g600.spec,
    unit: g600.unit,
    qty: -10,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    price: 44,
    payStatus: 0,
    warehouseId,
  })
  approveInbound(database, {
    warehouseId,
    lines: [{ recordId: directRet.id, receivedQty: 10, colorCode: 'A1', costPrice: 44 }],
  }, approver.id)

  // 5. 本期还有一条未审核的调货（用于验证「待入库审核」积压 + 运费红冲排除）
  const directPending = createPurchase(database, {
    date: today,
    goodsId: g800.id,
    code: g800.code,
    spec: g800.spec,
    unit: g800.unit,
    qty: 10,
    supplierId: supFactory.id,
    supplierName: supFactory.name,
    price: 45, // G800 相比 15 天前 ¥50 降价 10%
    payStatus: 1,
    payAmount: 450,
    payDate: today,
    payMethod: '农业银行',
    warehouseId,
  })
  // 给 directPending 建一次运费并入库，然后红冲入库单：红冲后分摊解绑，不计入运费成本，记录回到待审核
  createFreightAllocation(database, {
    warehouseId,
    basis: 'qty',
    fees: [{ name: '测试运费', amount: 88 }],
    lines: [{ recordId: directPending.id, basisValue: 10, boxes: 10, ownMode: 'none', ownValue: 0 }],
  })
  const revTarget = approveInbound(database, {
    warehouseId,
    lines: [{ recordId: directPending.id, receivedQty: 10, colorCode: 'B1', costPrice: 53.8 }],
  }, approver.id)
  reverseInboundOrder(database, revTarget.id, { reason: '测试红冲', date: today }, approver.id)

  // 6. 本期备货型采购单：已付全款 ¥5,150（货款 100*50=5000 + 行级上车费 100*1=100 + 整单打包费 50），仅提 40，剩 60（¥3,000 压货！）
  const paidOrder = createPurchaseOrder(database, {
    date: today,
    supplierId: supFactory.id,
    supplierName: supFactory.name,
    warehouseId,
    items: [{ goodsId: g800.id, code: g800.code, spec: g800.spec, unit: g800.unit, qty: 100, price: 50, feeRate: 1 }],
    fees: [{ name: '打包费', amount: 50 }],
  })
  payPurchaseOrder(database, paidOrder.id, { amount: 5150, date: today, method: '微信' })
  const orderLineId = paidOrder.items[0].id
  createPurchasePickup(database, { recordId: orderLineId, qty: 40, date: today })
  const orderInbound = approveInbound(database, {
    warehouseId,
    lines: [{ recordId: orderLineId, receivedQty: 40, colorCode: 'B2', costPrice: 51 }],
  }, approver.id)
  const orderInboundItemId = orderInbound.items?.[0]?.id
  assert.ok(orderInboundItemId, '入库单应包含明细行')
  // 入库后再开一张采购退货单（source_order_id > 0）：退 4 片 * ¥50 = ¥200
  createPurchaseReturn(database, {
    sourceOrderId: orderInbound.id,
    date: today,
    reason: '发错货',
    lines: [{ sourceItemId: orderInboundItemId, qty: 4 }],
  }, approver.id)

  // 7. 草稿采购单 + 作废采购单：不计入任何采购金额，草稿只进 draftOrderCount
  createPurchaseOrderDraft(database, {
    date: today,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    warehouseId,
    items: [{ goodsId: g600.id, code: g600.code, spec: g600.spec, unit: g600.unit, qty: 50, price: 40 }],
  })
  const voidedOrder = createPurchaseOrder(database, {
    date: today,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    warehouseId,
    items: [{ goodsId: g600.id, code: g600.code, spec: g600.spec, unit: g600.unit, qty: 50, price: 40 }],
  })
  voidPurchaseOrder(database, voidedOrder.id)

  const range = { from: shiftIsoDate(today, -6), to: today }
  const prevRange = { from: shiftIsoDate(today, -20), to: shiftIsoDate(today, -7) }
  const report = getAnalyticsPurchase(database, range, prevRange, warehouseId)

  // ── 校验区间汇总（本期） ──
  // 调货进货：directToday (4400) + directPending (450) = 4850 元 = 485000 分
  assert.equal(report.current.directInCents, 485000)
  // 调货退货：directRet (440) = 44000 分（其对应的 source_order_id = 0 入库退货单不得重复计入）
  assert.equal(report.current.directReturnCents, 44000)
  // 入库后退货（source_order_id > 0）：4 * 50 = 200 元 = 20000 分
  assert.equal(report.current.inboundReturnCents, 20000)
  assert.equal(report.current.returnCents, 64000)
  // 采购单（已开单，排除草稿和作废）：货款 5000 + 费用 150 = 5150 元 = 515000 分
  assert.equal(report.current.orderGoodsCents, 500000)
  assert.equal(report.current.orderFeeCents, 15000)
  assert.equal(report.current.orderTotalCents, 515000)
  assert.equal(report.current.orderCount, 1)
  // 运费分摊：仅计 directToday 已关联未红冲的 ¥120 = 12000 分（旧试算 ¥999 和红冲 ¥88 均排除）
  assert.equal(report.current.freightCents, 12000)
  assert.equal(report.current.freightDirectCents, 12000)
  assert.equal(report.current.freightOrderCents, 0)
  // 净采购总成本 = 4850 + 5150 + 120 - 640 = 9480 元 = 948000 分
  assert.equal(report.current.netCostCents, 948000)
  // 上期：1000 元 = 100000 分
  assert.equal(report.previous.netCostCents, 100000)

  // ── 校验按天趋势之和 === 本期净采购总成本 ──
  const dailySum = report.daily.reduce((s, d) => s + d.directNetCents + d.orderNetCents + d.freightCents, 0)
  assert.equal(dailySum, report.current.netCostCents, '每日堆叠之和应严格等于本期净采购总成本')

  // ── 校验实时存量（不受近 7 天区间截断） ──
  // 未付：oldDay (400) + directToday (4400) = 4800 元 = 480000 分，其中超 30 天为 oldDay 400 元 = 40000 分
  assert.equal(report.snapshot.unpaidDirectCents, 480000)
  assert.equal(report.snapshot.unpaidOrderCents, 0)
  assert.equal(report.snapshot.unpaidTotalCents, 480000)
  assert.equal(report.snapshot.unpaidOver30Cents, 40000)
  assert.equal(report.snapshot.unpaidOver30Count, 1)
  // 退货待退款：directRet 440 元 = 44000 分
  assert.equal(report.snapshot.unrefundedCents, 44000)
  assert.equal(report.snapshot.unrefundedCount, 1)
  // 未提货压货：paidOrder 剩 60 * 50 = 3000 元 = 300000 分，且已付全款未提也是 300000 分
  assert.equal(report.snapshot.pendingPickupAmountCents, 300000)
  assert.equal(report.snapshot.pendingPickupPaidAmountCents, 300000)
  assert.equal(report.snapshot.pendingPickupPaidOrderCount, 1)
  // 待入库审核：oldDay (400) + prevDay (1000) + directPending (450，红冲后退回待审核) = 3 笔，1850 元
  assert.equal(report.snapshot.pendingInboundCount, 3)
  assert.equal(report.snapshot.pendingInboundCents, 185000)
  // 草稿采购单数
  assert.equal(report.snapshot.draftOrderCount, 1)

  // ── 校验供货商应付、渠道类型、Top 10、规格、进价异动 ──
  assert.equal(report.payables.length, 1)
  assert.equal(report.payables[0].supplierName, '本地华宏')
  assert.equal(report.payables[0].totalUnpaidCents, 480000)
  assert.equal(report.payables[0].unrefundedCents, 44000)
  assert.equal(report.payables[0].maxAgingDays, 40)

  assert.equal(report.supplierTypes.length, 2)
  assert.equal(report.topSuppliers.length, 2)
  assert.equal(report.specs.length, 2)

  // 进价异动：G600 (40 -> 44, +10%)，G800 (45 -> 50，采购单在 directPending 之后创建，所以最新为 50 vs 上次 45，+11.1%)
  const g600Alert = report.priceAlerts.find(item => item.code === 'G600')
  assert.ok(g600Alert, '应检出跨期涨价商品 G600')
  assert.equal(g600Alert.prevPriceCents, 4000)
  assert.equal(g600Alert.latestPriceCents, 4400)
  assert.equal(g600Alert.prevUnit, '片')
  assert.equal(g600Alert.latestUnit, '片')
  assert.equal(g600Alert.converted, false)
  assert.ok(Math.abs(g600Alert.changeRate - 0.1) < 1e-6)

  // ── 回归验证 1（P1）：分批提货采购单在第一批被替换掉的旧运费分摊，第二批直接入库不得再次挂单多算成本 ──
  // 给 paidOrder（还剩 60 未提）再分两批提：第 2 批提 20（先存 ¥999 再改存 ¥60 入库），第 3 批提 15 直接入库（无运费），留 10 已提未审核验证待入库队列
  createPurchasePickup(database, { recordId: orderLineId, qty: 20, date: today })
  createFreightAllocation(database, {
    warehouseId,
    basis: 'qty',
    fees: [{ name: '旧试算', amount: 999 }],
    lines: [{ recordId: orderLineId, basisValue: 20, boxes: 20, ownMode: 'none', ownValue: 0 }],
  })
  createFreightAllocation(database, {
    warehouseId,
    basis: 'qty',
    fees: [{ name: '实付运费', amount: 60 }],
    lines: [{ recordId: orderLineId, basisValue: 20, boxes: 20, ownMode: 'none', ownValue: 0 }],
  })
  approveInbound(database, {
    warehouseId,
    lines: [{ recordId: orderLineId, receivedQty: 20, colorCode: 'B2', costPrice: 54 }],
  }, approver.id)
  createPurchasePickup(database, { recordId: orderLineId, qty: 15, date: today })
  approveInbound(database, {
    warehouseId,
    lines: [{ recordId: orderLineId, receivedQty: 15, colorCode: 'B2', costPrice: 51 }],
  }, approver.id)

  // ── 回归验证 2（P2）：已提货未审核的采购单明细行必须计入「待入库审核」笔数与金额（按本次可审核量计） ──
  createPurchasePickup(database, { recordId: orderLineId, qty: 10, date: today })

  // ── 回归验证 3（P2）：调货入库后开采购退货单（source_order_id > 0，原单 order_id IS NULL）必须扣在调货而不是采购单 ──
  const supDirectOnly = createSupplier(database, { name: '纯调货欣阳', type: '四川厂家', phone: '13800000003' })
  const directForRet = createPurchase(database, {
    date: today,
    goodsId: g600.id,
    code: g600.code,
    spec: g600.spec,
    unit: g600.unit,
    qty: 10,
    supplierId: supDirectOnly.id,
    supplierName: supDirectOnly.name,
    price: 44,
    payStatus: 1,
    payAmount: 440,
    payDate: today,
    payMethod: '微信',
    warehouseId,
  })
  const directForRetIo = approveInbound(database, {
    warehouseId,
    lines: [{ recordId: directForRet.id, receivedQty: 10, colorCode: 'A1', costPrice: 44 }],
  }, approver.id)
  createPurchaseReturn(database, {
    sourceOrderId: directForRetIo.id,
    date: today,
    reason: '破损退货',
    lines: [{ sourceItemId: directForRetIo.items![0].id, qty: 2 }],
  }, approver.id)

  // ── 回归验证 4（P2）：进价异动换单位处理 ──
  // 4a. 未配换算规则的不同单位（条 vs 片）：不得误报涨跌价
  const gWood = createGoods(database, { code: 'AT122G1', spec: '200*1200', unit: '片', supplierId: supLocal.id, price: 14 })
  createPurchase(database, {
    date: prevDay,
    goodsId: gWood.id,
    code: gWood.code,
    spec: gWood.spec,
    unit: '条',
    qty: 20,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    price: 14.06,
    payStatus: 1,
    payAmount: 281.2,
    payDate: prevDay,
    warehouseId,
  })
  createPurchase(database, {
    date: today,
    goodsId: gWood.id,
    code: gWood.code,
    spec: gWood.spec,
    unit: '片',
    qty: 20,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    price: 13.16,
    payStatus: 1,
    payAmount: 263.2,
    payDate: today,
    warehouseId,
  })
  // 4b. 配置了明确规格换算规则（4 片 = 1 箱）：¥100/箱（折 ¥25/片）→ ¥28/片 应准确识别为涨价 +12%
  const convProfile = createSpecProfile(database, {
    sizeText: '600*600',
    subUnit: '片',
    baseUnit: '箱',
    subPerBase: 4,
    weightPerBase: 28,
    isDefault: true,
  })
  const gConv = createGoods(database, {
    code: 'CONV600',
    spec: '600*600',
    unit: '片',
    specId: convProfile.id,
    supplierId: supLocal.id,
    price: 25,
  })
  createPurchase(database, {
    date: prevDay,
    goodsId: gConv.id,
    code: gConv.code,
    spec: gConv.spec,
    unit: '箱',
    qty: 5,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    price: 100,
    payStatus: 1,
    payAmount: 500,
    payDate: prevDay,
    warehouseId,
  })
  createPurchase(database, {
    date: today,
    goodsId: gConv.id,
    code: gConv.code,
    spec: gConv.spec,
    unit: '片',
    qty: 20,
    supplierId: supLocal.id,
    supplierName: supLocal.name,
    price: 28,
    payStatus: 1,
    payAmount: 560,
    payDate: today,
    warehouseId,
  })

  const report2 = getAnalyticsPurchase(database, range, prevRange, warehouseId)

  // 回归 1：总运费只能是 120 + 60 = 180 元 = 18000 分（被替换的 ¥999 绝不能被第 3 批捞出来！）
  assert.equal(report2.current.freightCents, 18000)
  assert.equal(report2.current.freightOrderCents, 6000)

  // 回归 2：待入库审核应含刚才新提的 10 片采购单明细（10 * 50 = 500 元），且与实际队列行数完全一致
  // 原 3 笔调货（oldDay 400 + prevDay 1000 + directPending 450 = 1850）+ 新增 4 笔调货（gWood*2 + gConv*2 = 281.2+263.2+500+560 = 1604.4）+ 1 笔已提货采购单（500）= 8 笔，3954.4 元 = 395440 分
  assert.equal(report2.snapshot.pendingInboundCount, 8)
  assert.equal(report2.snapshot.pendingInboundCents, 395440)

  // 回归 3：「纯调货欣阳」退货 2 * 44 = ¥88 必须扣在调货（directCents = 440 - 88 = 352 元），orderCents 必须为 0
  const directOnlySup = report2.topSuppliers.find(s => s.supplierName === '纯调货欣阳')
  assert.ok(directOnlySup)
  assert.equal(directOnlySup.directCents, 35200)
  assert.equal(directOnlySup.orderCents, 0)
  assert.equal(report2.current.inboundDirectReturnCents, 8800)
  assert.equal(report2.current.inboundOrderReturnCents, 20000)
  // 渠道结构分项之和应与趋势分项之和完全一致
  const typeDirectSum = report2.supplierTypes.reduce((s, r) => s + r.directCents, 0)
  const typeOrderSum = report2.supplierTypes.reduce((s, r) => s + r.orderCents, 0)
  const dailyDirectSum = report2.daily.reduce((s, d) => s + d.directNetCents, 0)
  const dailyOrderSum = report2.daily.reduce((s, d) => s + d.orderNetCents, 0)
  assert.equal(typeDirectSum, dailyDirectSum, '渠道结构调货净额之和应与趋势完全一致')
  assert.equal(typeOrderSum, dailyOrderSum, '渠道结构采购单净额之和应与趋势完全一致')

  // 回归 4a：AT122G1（条 vs 片，无换算规则）不得触发误报
  assert.equal(report2.priceAlerts.find(item => item.code === 'AT122G1'), undefined, '无换算规则的不同单位不应误报涨跌价')

  // 回归 4b：CONV600（¥100/箱 折 ¥25/片 → ¥28/片）应检出 +12% 且标明 converted
  const convAlert = report2.priceAlerts.find(item => item.code === 'CONV600')
  assert.ok(convAlert, '配置明确换算规则的不同单位应统一换算后对比')
  assert.equal(convAlert.converted, true)
  assert.equal(convAlert.prevUnit, '箱')
  assert.equal(convAlert.latestUnit, '片')
  assert.equal(convAlert.unit, '片')
  assert.equal(convAlert.prevPriceCents, 10000)
  assert.equal(convAlert.prevNormPriceCents, 2500)
  assert.equal(convAlert.latestPriceCents, 2800)
  assert.equal(convAlert.latestNormPriceCents, 2800)
  assert.ok(Math.abs(convAlert.changeRate - 0.12) < 1e-6)

  console.log('✅ analytics-purchase: ok')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
