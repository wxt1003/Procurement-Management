/**
 * 老客户退货（2026-10-24）：新系统接替老进销存，老客户在新系统里没有出货记录，以前开不了退货单。
 *
 * 现在所有客户都能退任何商品、不限数量。每行拆成两部分：
 * · 对得上这个地址新系统出货记录的——照旧算「已退」，占可退量；
 * · 对不上的（老系统时期卖的货、超出可退量的部分）记成无出货记录（untracked_qty）——
 *   照常回补库存、退款 / 冲欠款、计入销售统计，但不算进地址的「已退」：不占新系统出货的可退量、不挡出库单红冲。
 *
 * 全流程：老客户只有老系统欠款 → 开退货单（没卖过的商品，单价取客户现在的售价）→ 过账回补库存 →
 * 冲欠款 → 统计 / 列表筛选 → 之后在新系统买货，可退量不被老货占用、出库单照常红冲 →
 * 一行里一部分有记录一部分没有 → 过账前出货记录变了要重新保存 → 红冲退货单 → 有记录部分的保护照旧。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  auditStockBalanceConsistency,
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  getDefaultWarehouseId,
  getSalesOrder,
  getSalesOrders,
  getSalesStats,
  getStockBalanceQty,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  prepareLedgerReturn,
  previewSalesReversal,
  reverseSalesOrder,
  setGoodsPrices,
  updateDebtCustomer,
  updateSalesReturn,
  type AppDatabase,
} from './db'
import { nowLocal } from './db/core'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-legacy-return-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string, message?: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), message ?? `期望错误包含「${fragment}」，实际是「${error.message}」`)
    return true
  })
}

try {
  db = openAppDatabase(path.join(tempDir, 'legacy-return.db'))
  const database = db
  const today = nowLocal().slice(0, 10)
  const warehouseId = getDefaultWarehouseId(database)

  // 老系统迁过来的只有结存：期初建账
  const tileA = createGoods(database, { code: 'OLD-100', spec: '600*1200', unit: '片', price: 9 })
  const tileB = createGoods(database, { code: 'OLD-200', spec: '300*600', unit: '片', price: 5 })
  let line = 0
  const opening = (goodsId: number, colorCode: string, qty: number) => postStockMovement(database, {
    date: today, type: 'OPENING', goodsId, colorCode, qty, costCents: 800, warehouseId,
    sourceType: 'test_opening', sourceLineId: ++line,
  })
  opening(tileA.id, 'K1', 100)
  opening(tileB.id, 'DF', 50)

  // 老客户：指定了价位（客户现在的售价 = A 档），老系统欠款手工记进来，新系统里一张出库单都没有
  const customer = createDebtCustomer(database, { name: '老王' })
  updateDebtCustomer(database, customer.id, { name: '老王', priceTier: 'A' })
  setGoodsPrices(database, tileA.id, [{ tier: 'A', price: 12.5 }])
  setGoodsPrices(database, tileB.id, [{ tier: 'A', price: 8 }])
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '江北嘴 3 栋 1201' })
  createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 1000, date: today, remark: '老系统欠款' })
  const ledgerBalance = () => Number((database.prepare(`
    SELECT COALESCE(SUM(CASE WHEN type = 'DEBT' THEN amount_cents ELSE -amount_cents END), 0) AS n
    FROM debt_transactions WHERE ledger_id = ? AND deleted_at = ''
  `).get(ledger.id) as { n: number }).n)
  const returnableOf = (goodsId: number, colorCode: string) =>
    prepareLedgerReturn(database, ledger.id).lines.find(l => l.goodsId === goodsId && l.colorCode === colorCode)

  /* ── 1. 老客户在新系统里没有出货记录：以前就卡在这一步 ── */
  assert.equal(prepareLedgerReturn(database, ledger.id).lines.length, 0, '新系统里没有出货记录')

  /* ── 2. 照样能开退货单：没卖过的商品整行记成无出货记录，单价默认取客户现在的售价 ── */
  const legacy = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, reason: '完工退货',
    lines: [
      { goodsId: tileA.id, colorCode: 'K1', qty: 6 },
      { goodsId: tileB.id, colorCode: 'DF', qty: 4, priceCents: 700 },
    ],
  })
  const [legacyA, legacyB] = legacy.items!
  assert.deepEqual([legacyA.qty, legacyA.untrackedQty], [6, 6], '没卖过的整行都是无出货记录')
  assert.equal(legacyA.priceCents, 1250, '单价默认取客户现在的售价（A 档）')
  assert.equal(legacyA.priceSource, 'TIER', '单价来源照实记：客户价位')
  assert.deepEqual(legacyA.sources, [], '没有来源原单')
  assert.deepEqual([legacyB.untrackedQty, legacyB.priceCents, legacyB.priceSource], [4, 700, 'MANUAL'], '改过的单价记手填')
  assert.equal(legacy.untrackedQty, 10, '单头汇总无出货记录数量')
  assert.equal(legacy.totalCents, 6 * 1250 + 4 * 700)

  /* ── 3. 过账：库存照常回补，库存账对得上 ── */
  const legacyPosted = postSalesOrder(database, legacy.id, 1).order
  assert.equal(legacyPosted.status, 'POSTED')
  assert.equal(getStockBalanceQty(database, tileA.id, 'K1', warehouseId), 106)
  assert.equal(getStockBalanceQty(database, tileB.id, 'DF', warehouseId), 54)
  assert.deepEqual(auditStockBalanceConsistency(database), [], '结存仍等于流水合计')

  /* ── 4. 冲欠款照常：退货金额冲减老系统欠款 ── */
  createDebtTransaction(database, {
    ledgerId: ledger.id, type: 'DEBT', amount: -(legacy.totalCents / 100), date: today, orderNo: legacyPosted.orderNo,
  })
  assert.equal(getSalesOrder(database, legacy.id).debtState, 'done', '退货已冲减')
  assert.equal(ledgerBalance(), 100000 - legacy.totalCents, '老系统欠款被冲减')

  /* ── 5. 计入销售统计（负数）；列表能单独筛出含无出货记录的退货单 ── */
  const stats = getSalesStats(database, today.slice(0, 7))
  assert.equal(stats.monthReturnCount, 1)
  assert.equal(stats.monthRefundCents, legacy.totalCents, '退货金额照常计入退款')
  const untrackedIds = (getSalesOrders(database, { docType: 'RETURN', untracked: '1' }) as Array<{ id: number; untrackedQty: number }>)
  assert.deepEqual(untrackedIds.map(o => [o.id, o.untrackedQty]), [[legacy.id, 10]])
  assert.equal(prepareLedgerReturn(database, ledger.id).lines.length, 0, '无出货记录的退货不会凭空造出可退记录')

  /* ── 6. 之后在新系统买货：可退量不被老货的退货占用，出库单照常红冲 ── */
  const sell = (qty: number, priceCents: number) => postSalesOrder(database, createSalesOrder(database, {
    date: today, ledgerId: ledger.id, items: [{ goodsId: tileA.id, colorCode: 'K1', qty, priceCents }],
  }).id, 1).order
  const wrongSale = sell(10, 1300)
  assert.deepEqual(
    [returnableOf(tileA.id, 'K1')?.soldQty, returnableOf(tileA.id, 'K1')?.returnedQty, returnableOf(tileA.id, 'K1')?.returnableQty],
    [10, 0, 10], '先前退的 6 片是老系统的货，不占这张新单的可退量',
  )
  reverseSalesOrder(database, wrongSale.id, { reason: '开错单' }, 1)
  assert.equal(returnableOf(tileA.id, 'K1'), undefined, '红冲没被老货的退货挡住（以前会报「退的比卖的多」）')

  const sale = sell(10, 1300)
  assert.equal(getStockBalanceQty(database, tileA.id, 'K1', warehouseId), 96)

  /* ── 7. 一行里一部分有出货记录、一部分没有：可退量先用满，多出来的记无出货记录 ── */
  const mixed = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: 'K1', qty: 13 }],
  })
  assert.deepEqual([mixed.items![0].qty, mixed.items![0].untrackedQty], [13, 3], '可退 10，多出来的 3 记无出货记录')
  assert.equal(mixed.items![0].priceCents, 1300, '有出货记录的行单价取上次出货价')
  assert.equal(mixed.items![0].priceSource, 'LAST_CUSTOMER')
  assert.deepEqual(mixed.items![0].sources?.map(s => s.orderNo), [sale.orderNo])

  /* ── 8. 草稿放着的时候出货记录变了：过账拦下，重新保存后多出来的部分记无出货记录 ── */
  const other = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, lines: [{ goodsId: tileA.id, colorCode: 'K1', qty: 4 }],
  })
  assert.equal(other.items![0].untrackedQty, 0)
  postSalesOrder(database, other.id, 1)
  expectError(() => postSalesOrder(database, mixed.id, 1), '重新保存', '可退量只剩 6，草稿按出货记录退 10')
  const resaved = updateSalesReturn(database, mixed.id, { lines: [{ goodsId: tileA.id, colorCode: 'K1', qty: 13 }] })
  assert.equal(resaved.items![0].untrackedQty, 7, '重新保存后按最新可退量重算：6 有记录、7 无记录')
  postSalesOrder(database, mixed.id, 1)
  assert.equal(getStockBalanceQty(database, tileA.id, 'K1', warehouseId), 96 + 4 + 13, '两张退货都回补了库存')
  assert.deepEqual(
    [returnableOf(tileA.id, 'K1')?.returnedQty, returnableOf(tileA.id, 'K1')?.returnableQty], [10, 0],
    '已退只算有记录的 4 + 6',
  )

  /* ── 9. 红冲退货单：库存扣回，可退量恢复 ── */
  reverseSalesOrder(database, mixed.id, { reason: '开错单' }, 1)
  assert.equal(getStockBalanceQty(database, tileA.id, 'K1', warehouseId), 96 + 4)
  assert.equal(returnableOf(tileA.id, 'K1')?.returnableQty, 6, '红冲后有记录的 6 片又能退了')
  assert.deepEqual(auditStockBalanceConsistency(database), [])

  /* ── 10. 有出货记录部分的保护照旧：按记录退过的，出库单不能再整单红冲（会重复入账） ── */
  expectError(() => previewSalesReversal(database, sale.id), '退的比卖的多', '已经按这张单退了 4 片')

  /* ── 11. 「红冲并复制」：照原退货单的明细重开，按当时的出货记录重算 ── */
  reverseSalesOrder(database, legacy.id, { reason: '开错单' }, 1)
  const copied = createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: legacy.items!.map(item => ({ goodsId: item.goodsId, colorCode: item.colorCode, qty: item.qty, priceCents: item.priceCents, location: item.location })),
  })
  assert.deepEqual(copied.items!.map(item => [item.code, item.untrackedQty]), [['OLD-100', 0], ['OLD-200', 4]],
    'OLD-100 现在有 6 片可退（新系统卖过），整行对得上；OLD-200 仍然没有记录')

  console.log('老客户退货（无出货记录）全流程测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
