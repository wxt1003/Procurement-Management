/**
 * M1 测试：过账统一入口、负库存策略、盘点单生命周期、导入预检。
 *
 * 重点不是「能不能跑通」，而是几条容易在后续里程碑被悄悄破坏的约束：
 * · 结存永远等于流水 SUM（结存只是冗余）
 * · 同一来源明细行只能过账一次（幂等）
 * · 负库存策略只拦「让结存变负的出库」，不拦改善性入库
 * · 录入后账面变了，过账先拒绝（409）由人选：按当前结存重算，或仍按录入时的快照
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  auditStockBalanceConsistency,
  createGoods,
  createStockCountOrder,
  createSupplier,
  deleteStockCountOrder,
  getBatchAverageCostCents,
  getDefaultWarehouseId,
  getStockBalanceQty,
  getStockCountOrder,
  getStockCountOrders,
  getStockBalances,
  getStockMovements,
  getStockNegativePolicy,
  getStockStats,
  openAppDatabase,
  postStockCountOrder,
  postStockMovement,
  postStockMovements,
  previewStockCountImport,
  setStockNegativePolicy,
  updateStockCountOrder,
  voidStockCountOrder,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-count-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string, message?: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), message ?? `期望错误包含「${fragment}」，实际是「${error.message}」`)
    return true
  })
}

try {
  console.log('--- M1 过账入口与盘点单测试 ---')
  db = openAppDatabase(path.join(tempDir, 'stock-count.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)

  const tileA = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  const tileB = createGoods(database, { code: '48006', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  const tileC = createGoods(database, { code: 'R75154', spec: '750*1500', unit: '片', price: 70 })

  /* ── 1. 过账入口：基本写入与结存回写 ─────────────────────── */
  const first = postStockMovement(database, {
    date: '2026-09-08', type: 'PURCHASE_IN', goodsId: tileA.id,
    colorCode: '2605', qty: 700, costCents: 460, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 1,
  })
  assert.equal(first.balanceQty, 700)
  assert.equal(first.wentNegative, false)
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 700)

  // 商品快照写死在流水上，不 JOIN 现取
  const [mv] = getStockMovements(database, { goodsId: tileA.id }) as ReturnType<typeof getStockMovements> & unknown[]
  assert.equal((mv as { code: string }).code, '84301', '流水应带上下单当时的编号快照')
  assert.equal((mv as { spec: string }).spec, '400*800')
  assert.equal((mv as { unit: string }).unit, '片')

  // 色号留空归一到哨兵批次 DF
  postStockMovement(database, {
    date: '2026-09-08', type: 'PURCHASE_IN', goodsId: tileA.id, qty: 50, warehouseId,
  })
  assert.equal(getStockBalanceQty(database, tileA.id, 'DF', warehouseId), 50, '空色号应落到 DF')

  /* ── 2. 幂等：同一来源明细行只能过账一次 ─────────────────── */
  expectError(
    () => postStockMovement(database, {
      date: '2026-09-09', type: 'PURCHASE_IN', goodsId: tileA.id,
      colorCode: '2605', qty: 700, warehouseId,
      sourceType: 'inbound_item', sourceLineId: 1,
    }),
    '已经过账过了',
    '重复过账应给人话，而不是把 SQLITE_CONSTRAINT 抛到界面',
  )
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 700, '重复过账被拒后结存不应变化')

  // 无来源的手工流水不受幂等约束
  postStockMovement(database, { date: '2026-09-09', type: 'MANUAL_ADJUST', goodsId: tileB.id, qty: 5, warehouseId })
  postStockMovement(database, { date: '2026-09-09', type: 'MANUAL_ADJUST', goodsId: tileB.id, qty: 7, warehouseId })
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), 12)

  /* ── 3. 非法输入 ──────────────────────────────────────────── */
  expectError(
    () => postStockMovement(database, { date: '2026-09-09', type: 'SALES_OUT', goodsId: tileA.id, qty: 0, warehouseId }),
    '数量不能为 0',
  )
  expectError(
    () => postStockMovement(database, { date: '2026-09-09', type: 'SALES_OUT', goodsId: 999999, qty: -1, warehouseId }),
    '商品不存在',
  )

  /* ── 4. 负库存策略 ────────────────────────────────────────── */
  assert.equal(getStockNegativePolicy(database), 'WARN', '默认应为警告放行')

  // WARN：允许变负，但要如实报告
  const negative = postStockMovement(database, {
    date: '2026-09-10', type: 'SALES_OUT', goodsId: tileC.id, qty: -30, warehouseId,
  })
  assert.equal(negative.balanceQty, -30)
  assert.equal(negative.wentNegative, true, 'WARN 下放行，但必须把「变负了」报告给调用方')
  assert.equal(getStockStats(database).negativeRows, 1)

  // FORBID：拦截让结存变负的出库
  setStockNegativePolicy(database, 'FORBID')
  assert.equal(getStockNegativePolicy(database), 'FORBID')
  expectError(
    () => postStockMovement(database, {
      date: '2026-09-10', type: 'SALES_OUT', goodsId: tileA.id, colorCode: '2605', qty: -800, warehouseId,
    }),
    '库存不足',
  )
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 700, '被拦后结存不应变化')

  // 关键：已经是负数时，一笔让它变好的**入库**不该被拒——
  // 拒绝一笔改善只会让账永远补不平
  const recover = postStockMovement(database, {
    date: '2026-09-11', type: 'PURCHASE_IN', goodsId: tileC.id, qty: 10, warehouseId,
  })
  assert.equal(recover.balanceQty, -20, 'FORBID 下仍应允许改善性入库，即使结存依然是负的')

  // 恰好出到 0 不算负，应放行
  postStockMovement(database, {
    date: '2026-09-11', type: 'SALES_OUT', goodsId: tileB.id, qty: -12, warehouseId,
  })
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), 0, '出到 0 应放行')

  // OFF：完全不校验
  setStockNegativePolicy(database, 'OFF')
  postStockMovement(database, { date: '2026-09-11', type: 'SALES_OUT', goodsId: tileB.id, qty: -5, warehouseId })
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), -5)
  expectError(() => setStockNegativePolicy(database, 'MAYBE'), '策略无效')
  setStockNegativePolicy(database, 'WARN')

  /* ── 5. 零结存不留行 ──────────────────────────────────────── */
  postStockMovement(database, { date: '2026-09-11', type: 'PURCHASE_IN', goodsId: tileB.id, qty: 5, warehouseId })
  const zeroRow = database.prepare(
    'SELECT COUNT(*) AS c FROM stock_balances WHERE goods_id = ? AND color_code = ?',
  ).get(tileB.id, 'DF') as { c: number }
  assert.equal(zeroRow.c, 0, '结存归零后不应在 stock_balances 里留空行')

  /* ── 6. 结存 = 流水 SUM ───────────────────────────────────── */
  assert.deepEqual(auditStockBalanceConsistency(database), [], '结存应始终等于流水合计')

  /* ── 7. 整单过账：任一行失败整单回滚 ─────────────────────── */
  setStockNegativePolicy(database, 'FORBID')
  const beforeBatch = getStockBalanceQty(database, tileA.id, '2605', warehouseId)
  expectError(
    () => postStockMovements(database, [
      { date: '2026-09-12', type: 'SALES_OUT', goodsId: tileA.id, colorCode: '2605', qty: -100, warehouseId },
      { date: '2026-09-12', type: 'SALES_OUT', goodsId: tileA.id, colorCode: '2605', qty: -9999, warehouseId },
    ]),
    '库存不足',
  )
  assert.equal(
    getStockBalanceQty(database, tileA.id, '2605', warehouseId), beforeBatch,
    '整单里有一行失败，前面成功的行也必须回滚',
  )
  setStockNegativePolicy(database, 'WARN')

  /* ── 8. 盘点单：建单 → 改单 → 过账 ───────────────────────── */
  const order = createStockCountOrder(database, {
    date: '2026-09-20',
    countType: 'ROUTINE',
    warehouseId,
    remark: '月度盘点',
    items: [
      // 账面 700，实盘 695 → 盘亏 5
      { goodsId: tileA.id, colorCode: '2605', actualQty: 695 },
      // 账面 50，实盘 58 → 盘盈 8
      { goodsId: tileA.id, colorCode: 'DF', actualQty: 58 },
      // 差异为 0，过账时应被跳过
      { goodsId: tileB.id, colorCode: 'DF', actualQty: getStockBalanceQty(database, tileB.id, 'DF', warehouseId) },
    ],
  })
  assert.match(order.orderNo, /^PD-\d{8}-\d{4}$/, '盘点单号应为 PD-YYYYMMDD-NNNN')
  assert.equal(order.status, 'DRAFT')
  assert.equal(order.itemCount, 3)
  assert.equal(order.gainQty, 8)
  assert.equal(order.lossQty, -5)

  // 账面数在录入时定格
  const detail = getStockCountOrder(database, order.id)
  const lineA = detail.items?.find(item => item.colorCode === '2605')
  assert.equal(lineA?.bookQty, 700, '账面数应是录入当时的快照')
  assert.equal(lineA?.diffQty, -5)

  // 同一 (编号, 色号) 不允许重复
  expectError(
    () => updateStockCountOrder(database, order.id, {
      items: [
        { goodsId: tileA.id, colorCode: '2605', actualQty: 1 },
        { goodsId: tileA.id, colorCode: '2605', actualQty: 2 },
      ],
    }),
    '重复出现',
  )

  /* 明细必须挂到真实存在的商品上。
     前端有「回车识别」挡在前面（goodsId 只能来自后端匹配结果），
     但那只是体验层——这里是最后一道，改了前端也不能把野编号写进库。 */
  for (const [label, badId] of [
    ['不存在的 goodsId', 999999],
    ['goodsId = 0', 0],
    ['goodsId 缺失', undefined],
    ['goodsId 是字符串', 'abc'],
  ] as Array<[string, unknown]>) {
    expectError(
      () => createStockCountOrder(database, {
        date: '2026-09-20', warehouseId,
        items: [{ goodsId: badId, code: '手打的野编号', actualQty: 10 }],
      }),
      badId === 999999 ? '商品不存在' : '必须关联商品',
      `${label} 应当被拒绝`,
    )
  }
  // 光给 code 不给 goodsId 同样不行——code 只是快照，不是外键
  expectError(
    () => createStockCountOrder(database, {
      date: '2026-09-20', warehouseId,
      items: [{ code: '84301', actualQty: 10 }],
    }),
    '必须关联商品',
  )

  // 关键：录入后、过账前，别的单据动了库存。不再默默按快照落账，而是先拒绝、列出变化的行
  postStockMovement(database, {
    date: '2026-09-20', type: 'PURCHASE_IN', goodsId: tileA.id, colorCode: '2605', qty: 100, warehouseId,
  })
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 800)

  assert.throws(() => postStockCountOrder(database, order.id, 0), (error: any) => {
    assert.equal(error.statusCode, 409)
    assert.equal(error.code, 'STOCK_COUNT_BOOK_CHANGED')
    assert.deepEqual(error.details.drift.map((line: any) => [line.colorCode, line.bookQty, line.currentQty]), [['2605', 700, 800]])
    return true
  })
  assert.equal(getStockBalanceQty(database, tileA.id, '2605', warehouseId), 800, '被拒绝的过账不能动库存')

  // 人选「仍按录入时账面」：差异按快照算（旧行为）
  const posted = postStockCountOrder(database, order.id, 0, { bookMode: 'snapshot' })
  assert.equal(posted.order.status, 'POSTED')
  assert.equal(posted.postedLines, 2, '差异为 0 的行不写流水')
  assert.equal(posted.skippedLines, 1)
  assert.equal(
    getStockBalanceQty(database, tileA.id, '2605', warehouseId), 795,
    '盘点差额按快照的 -5 落账（800 - 5），不是按现值重算',
  )
  assert.equal(getStockBalanceQty(database, tileA.id, 'DF', warehouseId), 58)

  /* ── 9. 已过账的单不可改、不可删、不可再过账 ─────────────── */
  expectError(() => updateStockCountOrder(database, order.id, { remark: 'x' }), '已过账')
  expectError(() => deleteStockCountOrder(database, order.id), '已过账')
  expectError(() => postStockCountOrder(database, order.id, 0), '已过账')
  expectError(() => voidStockCountOrder(database, order.id), '已过账')

  assert.deepEqual(auditStockBalanceConsistency(database), [], '盘点过账后结存仍应等于流水合计')

  /* ── 10. 空明细不能过账；草稿可作废、可删除 ─────────────── */
  const empty = createStockCountOrder(database, { date: '2026-09-20', warehouseId, items: [] })
  expectError(() => postStockCountOrder(database, empty.id, 0), '没有明细')
  deleteStockCountOrder(database, empty.id)

  const voidable = createStockCountOrder(database, {
    date: '2026-09-20', warehouseId,
    items: [{ goodsId: tileC.id, actualQty: 3 }],
  })
  assert.equal(voidStockCountOrder(database, voidable.id).status, 'VOID')
  expectError(() => postStockCountOrder(database, voidable.id, 0), '已作废')

  /* ── 11. 期初建账走 OPENING 流水 ─────────────────────────── */
  const openingOrder = createStockCountOrder(database, {
    date: '2026-09-21', countType: 'OPENING', warehouseId,
    items: [{ goodsId: tileC.id, colorCode: 'A1', actualQty: 120 }],
  })
  postStockCountOrder(database, openingOrder.id, 0)
  const openingMv = getStockMovements(database, { goodsId: tileC.id, colorCode: 'A1' })
  assert.ok(Array.isArray(openingMv))
  assert.equal(openingMv[0].type, 'OPENING', '期初建账应写 OPENING 而不是 COUNT_ADJUST')
  // 没走过采购入库的批次没有入库均价，盘点流水的成本退而用商品档案进价（tileC.price = 70），
  // 否则台账的「最近进价」是空的
  assert.equal(openingMv[0].costCents, 7000, '无入库成本的批次，盘点流水成本应取档案进价')
  const openingCell = (getStockBalances(database, { goodsId: tileC.id, colorCode: 'A1' }) as Array<{ lastCostCents: number | null }>)[0]
  assert.equal(openingCell.lastCostCents, 7000, '台账最近进价不应为空')

  // 档案单价小于 1 元、小数位很多，编号从没有过流水，日常盘点盘盈：成本按分四舍五入，台账最近进价照样有值
  const tinyPrice = createGoods(database, { code: 'LM520-E43', spec: '50*200', unit: '平方', price: 0.8163333333 })
  const tinyCount = createStockCountOrder(database, {
    date: '2026-09-21', warehouseId, items: [{ goodsId: tinyPrice.id, actualQty: 4 }],
  })
  postStockCountOrder(database, tinyCount.id, 0)
  const tinyCell = (getStockBalances(database, { goodsId: tinyPrice.id }) as Array<{ qty: number; lastCostCents: number | null }>)[0]
  assert.equal(tinyCell.qty, 4)
  assert.equal(tinyCell.lastCostCents, 82, '单价 0.8163… 元 → 82 分，台账最近进价不应为空')

  /* ── 12. 列表筛选 ────────────────────────────────────────── */
  const postedOnly = getStockCountOrders(database, { status: 'POSTED' })
  assert.ok(Array.isArray(postedOnly))
  assert.ok(postedOnly.every(o => o.status === 'POSTED'))
  const openingOnly = getStockCountOrders(database, { countType: 'OPENING' })
  assert.ok(Array.isArray(openingOnly) && openingOnly.length === 1)

  /* ── 13. 导入预检：四类问题都要分开报告，不静默丢弃 ─────── */
  const preview = previewStockCountImport(database, [
    { code: '84301', colorCode: '2605', actualQty: '700' },   // 正常
    { code: '48006', colorCode: '', actualQty: '240' },        // 色号留空 → DF
    { code: '84301', colorCode: '2605', actualQty: '800' },    // 重复
    { code: '不存在的编号', colorCode: '', actualQty: '10' },   // 编号不存在
    { code: 'R75154', colorCode: 'A1', actualQty: '-5' },      // 负数
    { code: 'R75154', colorCode: 'A1', actualQty: 'abc' },     // 非数字
    { code: '', colorCode: '', actualQty: '1' },               // 空编号，直接忽略
  ], warehouseId)

  assert.equal(preview.matched.length, 2)
  assert.equal(preview.unknownCodes.length, 1)
  assert.equal(preview.unknownCodes[0].code, '不存在的编号')
  assert.equal(preview.duplicates.length, 1)
  assert.equal(preview.invalidQty.length, 2)
  assert.equal(preview.defaultedColorCount, 2, '色号留空的行数应被单独统计出来')

  const matchedA = preview.matched.find(row => row.code === '84301')
  assert.equal(matchedA?.colorCode, '2605')
  assert.equal(matchedA?.bookQty, 795, '预检的账面数应取当前结存')
  assert.equal(matchedA?.diffQty, -95)

  // 编号匹配不分大小写——实际文件里大小写混用是常态
  const caseInsensitive = previewStockCountImport(database, [{ code: 'r75154', actualQty: '1' }], warehouseId)
  assert.equal(caseInsensitive.matched.length, 1, '编号匹配应忽略大小写')

  expectError(() => previewStockCountImport(database, 'not-an-array' as unknown, warehouseId), '格式无效')

  // 编号重名：两家各有一件 Z900。靠「供货商」列区分，不填就报重名，绝不替用户猜
  const hongyu = createSupplier(database, { name: '佛山宏宇陶瓷', type: '瓷砖' })
  const huayi = createSupplier(database, { name: '大竹华亿陶', type: '瓷砖' })
  const twinA = createGoods(database, { code: 'Z900', spec: '600*600', unit: '片', price: 5, supplierId: hongyu.id })
  const twinB = createGoods(database, { code: 'Z900', spec: '600*600', unit: '片', price: 5, supplierId: huayi.id })
  const twins = previewStockCountImport(database, [
    { code: 'Z900', supplierName: '佛山宏宇陶瓷', colorCode: 'K1', actualQty: '10' },  // 全名
    { code: 'Z900', supplierName: '华亿', colorCode: 'K1', actualQty: '20' },          // 简称
    { code: 'Z900', supplierName: '', colorCode: 'K2', actualQty: '30' },              // 没填 → 重名
    { code: 'Z900', supplierName: '陶', colorCode: 'K3', actualQty: '40' },            // 简称两家都含 → 重名
    { code: 'Z900', supplierName: '别家', colorCode: 'K1', actualQty: '50' },          // 对不上 → 找不到
    { code: '48006', supplierName: '', colorCode: '', actualQty: '1' },                // 编号唯一，不填照常匹配
  ], warehouseId)
  assert.deepEqual(
    twins.matched.filter(r => r.code === 'Z900').map(r => [r.goodsId, r.actualQty]),
    [[twinA.id, 10], [twinB.id, 20]],
    '按供货商全名 / 简称各自对上自家的商品；同编号不同供货商不算重复',
  )
  assert.equal(twins.matched.find(r => r.code === 'Z900' && r.goodsId === twinB.id)?.supplierName, '大竹华亿陶')
  assert.ok(twins.matched.some(r => r.code === '48006'), '编号没重名时，供货商留空照常匹配')
  assert.equal(twins.ambiguous.length, 2)
  assert.deepEqual(twins.ambiguous[0].candidates.sort(), ['佛山宏宇陶瓷', '大竹华亿陶'].sort(), '重名要列出候选供货商')
  assert.equal(twins.unknownCodes.length, 1)
  assert.equal(twins.unknownCodes[0].supplierName, '别家')

  /* ── 14. 流水报表：逐行结存、期初汇总、来源单号 ───────────── */
  const tileD = createGoods(database, { code: 'L100', brand: '测试', spec: '600*600', unit: '片', price: 10 })
  const ledgerOpening = createStockCountOrder(database, {
    date: '2026-09-01', countType: 'OPENING', warehouseId,
    items: [{ goodsId: tileD.id, colorCode: 'X1', actualQty: 50 }],
  })
  postStockCountOrder(database, ledgerOpening.id, 0)
  postStockMovement(database, {
    date: '2026-09-05', type: 'MANUAL_ADJUST', goodsId: tileD.id, colorCode: 'X1', qty: -10, warehouseId,
  })
  postStockMovement(database, {
    date: '2026-09-10', type: 'PURCHASE_IN', goodsId: tileD.id, colorCode: 'X1', qty: 30, warehouseId,
    sourceType: 'ledger_test', sourceLineId: 1,
  })
  postStockMovement(database, {
    date: '2026-09-11', type: 'PURCHASE_IN', goodsId: tileD.id, colorCode: 'X2', qty: 5, warehouseId,
    sourceType: 'ledger_test', sourceLineId: 2,
  })

  const ledger = getStockMovements(database, {
    goodsId: tileD.id, colorCode: 'X1', dateFrom: '2026-09-03', order: 'asc', withSummary: true, page: 1, pageSize: 50,
  }) as { rows: Array<{ qty: number; balanceAfter: number }>; summary: { openingQty: number; inQty: number; outQty: number } }
  assert.deepEqual(ledger.rows.map(r => [r.qty, r.balanceAfter]), [[-10, 40], [30, 70]], '正序且逐行结存从期初往下累计')
  assert.deepEqual(ledger.summary, { openingQty: 50, inQty: 30, outQty: 10 })

  const typedLedger = getStockMovements(database, {
    goodsId: tileD.id, colorCode: 'X1', type: 'PURCHASE_IN', page: 1, pageSize: 50,
  }) as { rows: Array<{ balanceAfter: number }> }
  assert.equal(typedLedger.rows[0].balanceAfter, 70, '按类型筛掉前面的行，逐行结存不能跟着变')

  const allLedger = getStockMovements(database, { goodsId: tileD.id, colorCode: 'X1', order: 'asc' }) as Array<{ sourceOrderNo: string }>
  assert.equal(allLedger[0].sourceOrderNo, ledgerOpening.orderNo, '盘点流水应带出盘点单号')
  assert.equal(allLedger[1].sourceOrderNo, '', '无来源的流水单号为空')

  /* ── 15. 台账按编号分页：一个编号的格子不会被切开 ───────────── */
  const grouped = getStockBalances(database, { search: 'L100', groupBy: 'goods', page: 1, pageSize: 1 }) as {
    rows: Array<{ colorCode: string }>; total: number; cellTotal: number
  }
  assert.equal(grouped.total, 1, '按编号分页时 total 是编号数')
  assert.equal(grouped.cellTotal, 2)
  assert.deepEqual(grouped.rows.map(r => r.colorCode), ['X1', 'X2'])

  const firstPage = getStockBalances(database, { groupBy: 'goods', page: 1, pageSize: 2 }) as {
    rows: Array<{ goodsId: number }>; total: number
  }
  assert.equal(new Set(firstPage.rows.map(r => r.goodsId)).size, 2, '一页两个编号')

  // 按结存排序：比的是整个编号的合计；同一编号的格子挨在一起，分页、不分页（导出）顺序一致
  const goodsTotals = (rows: Array<{ goodsId: number; qty: number }>) => {
    const sums = new Map<number, number>()
    for (const r of rows) sums.set(r.goodsId, (sums.get(r.goodsId) ?? 0) + r.qty)
    return [...sums.values()]
  }
  type QtyRow = { goodsId: number; qty: number }
  const byQtyDesc = (getStockBalances(database, { groupBy: 'goods', sort: 'qty_desc', page: 1, pageSize: 100 }) as { rows: QtyRow[] }).rows
  const descTotals = goodsTotals(byQtyDesc)
  assert.ok(descTotals.length > 2, '要有几个编号才测得出顺序')
  assert.deepEqual(descTotals, [...descTotals].sort((a, b) => b - a), '从多到少按编号合计排')
  assert.equal(new Set(byQtyDesc.map(r => r.goodsId)).size,
    byQtyDesc.filter((r, i) => i === 0 || byQtyDesc[i - 1].goodsId !== r.goodsId).length, '同一编号的格子挨在一起')
  assert.deepEqual(goodsTotals(getStockBalances(database, { sort: 'qty_desc' }) as QtyRow[]), descTotals, '导出和台账同一个顺序')
  const smallest = (getStockBalances(database, { groupBy: 'goods', sort: 'qty_asc', page: 1, pageSize: 1 }) as { rows: QtyRow[] }).rows
  assert.equal(goodsTotals(smallest)[0], Math.min(...descTotals), '从少到多：第一页第一个是合计最少的编号')

  // 按最后变动时间倒序：比的是整个编号的最新变动时间；分页与导出顺序一致，同一编号下最新变动的色号在前
  const updA = createGoods(database, { code: 'UPD-A', spec: '600*600', unit: '片', price: 20 })
  const updB = createGoods(database, { code: 'UPD-B', spec: '600*600', unit: '片', price: 20 })
  const updC = createGoods(database, { code: 'UPD-C', spec: '600*600', unit: '片', price: 20 })
  postStockMovement(database, { date: '2026-09-12', type: 'MANUAL_ADJUST', goodsId: updA.id, colorCode: 'C1', qty: 5, warehouseId })
  postStockMovement(database, { date: '2026-09-12', type: 'MANUAL_ADJUST', goodsId: updB.id, colorCode: 'C1', qty: 5, warehouseId })
  postStockMovement(database, { date: '2026-09-12', type: 'MANUAL_ADJUST', goodsId: updB.id, colorCode: 'C2', qty: 5, warehouseId })
  postStockMovement(database, { date: '2026-09-12', type: 'MANUAL_ADJUST', goodsId: updC.id, colorCode: 'C1', qty: 5, warehouseId })
  const setUpdatedAt = database.prepare('UPDATE stock_balances SET updated_at = ? WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?')
  setUpdatedAt.run('2026-09-10 08:00:00', updA.id, 'C1', warehouseId)
  setUpdatedAt.run('2026-09-09 08:00:00', updB.id, 'C1', warehouseId)
  setUpdatedAt.run('2026-09-12 18:30:00', updB.id, 'C2', warehouseId) // updB 最新（取各色号最大值）
  setUpdatedAt.run('2026-09-11 12:00:00', updC.id, 'C1', warehouseId)
  type UpdRow = { goodsId: number; code: string; colorCode: string; updatedAt: string }
  const byUpdatedPaged = (getStockBalances(database, {
    search: 'UPD-', groupBy: 'goods', sort: 'updated_desc', page: 1, pageSize: 2,
  }) as { rows: UpdRow[] }).rows
  assert.deepEqual(
    byUpdatedPaged.map(r => `${r.code}:${r.colorCode}`),
    ['UPD-B:C2', 'UPD-B:C1', 'UPD-C:C1'],
    '第一页排前两个最新变动的编号（UPD-B > UPD-C），且同编号内最新变动的色号在前',
  )
  const byUpdatedPage2 = (getStockBalances(database, {
    search: 'UPD-', groupBy: 'goods', sort: 'updated_desc', page: 2, pageSize: 2,
  }) as { rows: UpdRow[] }).rows
  assert.deepEqual(byUpdatedPage2.map(r => `${r.code}:${r.colorCode}`), ['UPD-A:C1'], '第二页排最早变动的编号')
  const byUpdatedExport = getStockBalances(database, { search: 'UPD-', sort: 'updated_desc' }) as UpdRow[]
  assert.deepEqual(
    byUpdatedExport.map(r => `${r.code}:${r.colorCode}`),
    ['UPD-B:C2', 'UPD-B:C1', 'UPD-C:C1', 'UPD-A:C1'],
    '按最后变动倒序时导出与台账分页顺序一致',
  )

  const byColor = getStockBalances(database, { search: 'X2' }) as Array<{ colorCode: string }>
  assert.deepEqual(byColor.map(r => r.colorCode), ['X2'], '综合搜索应能按色号命中')

  /* ── 16. 已出完的色号：台账要留回查流水的入口 ─────────────── */
  // SO100：S1 在库 10，S2 进 5 出 5 已出完；SO200：唯一的色号 S3 也出完了
  const tileE = createGoods(database, { code: 'SO100', spec: '600*600', unit: '片', price: 30 })
  const tileF = createGoods(database, { code: 'SO200', spec: '600*600', unit: '片', price: 30 })
  postStockMovement(database, { date: '2026-09-12', type: 'MANUAL_ADJUST', goodsId: tileE.id, colorCode: 'S1', qty: 10, warehouseId })
  postStockMovement(database, { date: '2026-09-12', type: 'MANUAL_ADJUST', goodsId: tileE.id, colorCode: 'S2', qty: 5, warehouseId })
  postStockMovement(database, { date: '2026-09-13', type: 'SALES_OUT', goodsId: tileE.id, colorCode: 'S2', qty: -5, warehouseId })
  postStockMovement(database, { date: '2026-09-12', type: 'MANUAL_ADJUST', goodsId: tileF.id, colorCode: 'S3', qty: 3, warehouseId })
  postStockMovement(database, { date: '2026-09-13', type: 'SALES_OUT', goodsId: tileF.id, colorCode: 'S3', qty: -3, warehouseId })

  type Cell = { goodsId: number; colorCode: string; qty: number; idleDays: number | null; updatedAt: string }
  const cellsOf = (filters: Record<string, unknown>) =>
    (getStockBalances(database, { search: 'SO', ...filters }) as Cell[]).map(c => `${c.colorCode}:${c.qty}`)

  assert.deepEqual(cellsOf({}), ['S1:10'], '不传 soldOut 时口径不变：只有结存表里的格子')
  assert.deepEqual(cellsOf({ soldOut: 'cells' }), ['S1:10', 'S2:0'],
    '有结存的编号要带出已出完的色号，且排在有结存的后面；整个编号都出完的不出现')
  assert.deepEqual(cellsOf({ soldOut: 'all' }), ['S1:10', 'S2:0', 'S3:0'], "'all' 连整个编号都出完的也要")
  assert.deepEqual(cellsOf({ soldOut: 'cells', onlyNonZero: true }), ['S1:10', 'S2:0'], '传了 soldOut 时 onlyNonZero 不再生效')
  assert.deepEqual(cellsOf({ soldOut: 'cells', colorScope: 'df' }), [],
    '「有结存」也按色号范围算：SO100 的 DF 没有结存，不能因为别的色号有货就把它带出来')
  assert.deepEqual(
    (getStockBalances(database, { search: 'S2', soldOut: 'cells' }) as Cell[]).map(c => `${c.colorCode}:${c.qty}`),
    ['S2:0'], '按色号搜能直接搜到已出完的那一格——这就是回查入口')
  assert.deepEqual(cellsOf({ soldOut: 'all', onlyNegative: true }), [], '仅负库存照常按格子筛，零结存不算')

  const soldOutCell = (getStockBalances(database, { search: 'SO200', soldOut: 'all' }) as Cell[])[0]
  assert.equal(soldOutCell.idleDays, null, '零结存谈不上呆滞')
  assert.ok(soldOutCell.updatedAt, '已出完的格子最后变动取最后一笔流水的时间')

  const pagedSoldOut = getStockBalances(database, { search: 'SO', soldOut: 'all', groupBy: 'goods', page: 1, pageSize: 10 }) as {
    rows: Cell[]; total: number; cellTotal: number
  }
  assert.equal(pagedSoldOut.total, 2, '按编号分页的编号数要算上整个出完的编号')
  assert.equal(pagedSoldOut.cellTotal, 3)

  const zeroLeft = database.prepare('SELECT COUNT(*) AS c FROM stock_balances WHERE qty = 0').get() as { c: number }
  assert.equal(zeroLeft.c, 0, '只是查询多带零结存格子，结存表本身仍不留零行')
  assert.deepEqual(auditStockBalanceConsistency(database), [], '结存仍应等于流水合计')

  /* ── 17. 期初建账带成本（2026-10-11）：迁移旧系统库存时带进价，参与加权平均 ─── */
  const migrated = createGoods(database, { code: 'MIG01', spec: '600*600', unit: '片', price: 5 })
  const costedOpening = createStockCountOrder(database, {
    date: '2026-09-20', countType: 'OPENING', warehouseId,
    items: [
      { goodsId: migrated.id, colorCode: 'K7', actualQty: 100, costPrice: '3.2' },
      { goodsId: migrated.id, colorCode: 'K8', actualQty: 50 }, // 没填成本
    ],
  })
  assert.deepEqual(
    getStockCountOrder(database, costedOpening.id).items!.map(item => [item.colorCode, item.costPrice]),
    [['K7', 3.2], ['K8', null]],
    '期初成本按行保存，没填的是 null',
  )
  postStockCountOrder(database, costedOpening.id, 0)
  const costOf = (colorCode: string) => (getStockMovements(database, { goodsId: migrated.id, colorCode }) as Array<{ costCents: number }>)[0].costCents
  assert.equal(costOf('K7'), 320, '填了成本的期初行，流水成本就用它')
  assert.equal(costOf('K8'), 500, '没填成本的期初行照旧取档案进价')
  assert.equal(getBatchAverageCostCents(database, migrated.id, 'K7'), 320, '期初建账参与加权平均')
  assert.equal(getBatchAverageCostCents(database, migrated.id, 'K8'), 500)

  // 之后再采购：期初 100 @ 3.20 + 采购 100 @ 4.00 → 均价 3.60
  postStockMovement(database, {
    date: '2026-09-22', type: 'PURCHASE_IN', goodsId: migrated.id, colorCode: 'K7', qty: 100, costCents: 400,
    warehouseId, sourceType: 'inbound_item', sourceLineId: 9_000_001,
  })
  assert.equal(getBatchAverageCostCents(database, migrated.id, 'K7'), 360, '期初和采购一起按数量加权')

  // 日常盘点不收成本；期初草稿改成日常盘点，已填的成本清掉
  const routineWithCost = createStockCountOrder(database, {
    date: '2026-09-23', warehouseId, items: [{ goodsId: migrated.id, colorCode: 'K7', actualQty: 200, costPrice: 9 }],
  })
  assert.equal(getStockCountOrder(database, routineWithCost.id).items![0].costPrice, null, '日常盘点不存成本')
  deleteStockCountOrder(database, routineWithCost.id)
  const switched = createStockCountOrder(database, {
    date: '2026-09-23', countType: 'OPENING', warehouseId,
    items: [{ goodsId: migrated.id, colorCode: 'K9', actualQty: 10, costPrice: 2 }],
  })
  updateStockCountOrder(database, switched.id, { countType: 'ROUTINE' })
  assert.equal(getStockCountOrder(database, switched.id).items![0].costPrice, null, '改成日常盘点后期初成本清掉')
  deleteStockCountOrder(database, switched.id)

  expectError(() => createStockCountOrder(database, {
    date: '2026-09-23', countType: 'OPENING', warehouseId,
    items: [{ goodsId: migrated.id, colorCode: 'K9', actualQty: 10, costPrice: -1 }],
  }), '期初成本无效')

  // Excel 导入预检：可选「成本」列
  const costPreview = previewStockCountImport(database, [
    { code: 'MIG01', colorCode: 'C1', actualQty: '10', costPrice: '3.5' },
    { code: 'MIG01', colorCode: 'C2', actualQty: '10', costPrice: '' },
    { code: 'MIG01', colorCode: 'C3', actualQty: '10', costPrice: '-2' },
    { code: 'MIG01', colorCode: 'C4', actualQty: '10', costPrice: '三块' },
  ], warehouseId)
  assert.deepEqual(costPreview.matched.map(row => [row.colorCode, row.costPrice]), [['C1', 3.5], ['C2', null]])
  assert.deepEqual(costPreview.invalidCost.map(row => row.raw), ['-2', '三块'], '成本非法的行单独报出来，不导入')

  console.log('M1 过账入口与盘点单测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
