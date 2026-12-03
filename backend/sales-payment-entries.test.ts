/**
 * 收银台「已付款（已退款）」同步到每日流水（2026-10-15 用户定）。
 *
 * 守住的约束：
 * · 带付款过账、过账后补登付款，都按收款明细每种方式写一条「销售单」流水：
 *   日期 = 登记当天（补登选了更早的付款日期，备注写明），科目 = 单号，出库记收入、退货记支出；草稿、未付款不写
 * · 这些流水除备注外不许改（单行 patch、整日保存都拦），客户端也不能自己造这种行
 * · 删掉其中任意一条：同一张单的收款流水全删，单据退回「未付款」，可以重新登记
 * · 红冲：只能红冲当天过账、收款流水也记在当天的单；红冲时它的收款流水删掉、付款登记清掉
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  deleteAccountEntry,
  getAccountEntriesByDate,
  getAccountEntriesSnapshot,
  getDatabaseGeneration,
  getDefaultWarehouseId,
  getPaymentMethods,
  getSalesOrder,
  getWalkInLedger,
  markSalesOrderPaid,
  openAppDatabase,
  patchAccountEntry,
  postSalesOrder,
  postStockMovement,
  previewSalesReversal,
  reverseSalesOrder,
  saveAccountEntriesForDate,
  type AppDatabase,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-payment-entries-'))
let db: AppDatabase | null = null

function expectError(fn: () => unknown, pattern: string, label: string) {
  assert.throws(fn, error => (error instanceof Error ? error.message : String(error)).includes(pattern), label)
}

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

let commandSeq = 0
const nextCommand = () => `test-cmd-${++commandSeq}`

try {
  console.log('--- 收银台收款同步每日流水测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales-payment-entries.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()
  const [method, method2] = getPaymentMethods(database)
  const generation = () => getDatabaseGeneration(database)
  const salesRows = (date: string) => getAccountEntriesByDate(database, date).filter(row => row.syncKey.startsWith('sales-pay:'))

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: today, type: 'PURCHASE_IN', goodsId: tile.id, colorCode: '2605', qty: 1000, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 1,
  })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
  const draft = (extra: Record<string, unknown> = {}) => createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 100, priceCents: 600 }], // ¥600.00
    ...extra,
  })

  /* ── 1. 带付款过账：组合支付每种方式一条 ───────────────────── */
  const comboDraft = draft({ payments: [{ method, amountCents: 30000 }, { method: method2, amountCents: 29950 }], roundOffCents: 50 })
  assert.equal(salesRows(today).length, 0, '草稿登记了付款也不写流水')
  const combo = postSalesOrder(database, comboDraft.id).order
  const comboRows = salesRows(today)
  assert.equal(comboRows.length, 2, '组合支付：每种方式一条')
  assert.deepEqual(comboRows.map(row => [row.entryType, row.subject, row.paymentMethod, row.amount]), [
    ['销售单', combo.orderNo, method, 300],
    ['销售单', combo.orderNo, method2, 299.5],
  ])
  assert.equal(comboRows[0].remark, '城东工地 3 号楼；抹零 ¥0.50', '备注带送货地址，抹零记在第一条')
  assert.equal(comboRows[1].remark, '城东工地 3 号楼', '第二条同样带送货地址，不重复记抹零')

  /* ── 2. 未付款过账不写；补登付款记在登记当天，不插进往日 ──── */
  const unpaid = postSalesOrder(database, draft().id).order
  assert.equal(salesRows(today).length, 2, '未付款过账不写流水')
  const yesterday = new Date(Date.now() - 86400000)
  const pad = (value: number) => String(value).padStart(2, '0')
  const paidDate = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`
  markSalesOrderPaid(database, unpaid.id, { payments: [{ method, amountCents: 60000 }], paidDate })
  assert.equal(salesRows(paidDate).length, 0, '付款日期是昨天：不往昨天插流水')
  const lateRows = salesRows(today).filter(row => row.subject === unpaid.orderNo)
  assert.equal(lateRows.length, 1, '补登付款：记在登记当天')
  assert.equal(lateRows[0].amount, 600)
  assert.equal(lateRows[0].remark, `城东工地 3 号楼；付款日期 ${paidDate}`, '备注带送货地址并写明实际付款日期')
  assert.equal(getSalesOrder(database, unpaid.id).paidDate, paidDate, '单据上的付款日期照旧是用户选的那天')

  /* ── 3. 退货单记支出；向上抹零按实收/实退记流水并在备注注明 ── */
  const ret = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, paymentMethod: method,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 600 }],
  })
  const postedReturn = postSalesOrder(database, ret.id).order
  const returnRow = salesRows(today).find(row => row.subject === postedReturn.orderNo)
  assert.ok(returnRow, '退货单退款也写流水')
  assert.equal(returnRow!.amount, -60, '退货记支出（负数）')
  assert.equal(returnRow!.direction, 'EXPENSE')
  assert.equal(returnRow!.remark, '城东工地 3 号楼', '退货备注带送货地址')

  const roundUpOut = postSalesOrder(database, createSalesOrder(database, {
    date: today, ledgerId: ledger.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
    payments: [{ method, amountCents: 3200 }],
    roundOffCents: -40,
  }).id).order
  const roundUpOutRow = salesRows(today).find(row => row.subject === roundUpOut.orderNo)
  assert.ok(roundUpOutRow, '销售单向上抹零写流水')
  assert.equal(roundUpOutRow!.amount, 32, '流水记实际收款 32.00')
  assert.equal(roundUpOutRow!.remark, '城东工地 3 号楼；向上抹零 ¥0.40', '备注带送货地址并写明向上抹零')

  const roundUpRet = postSalesOrder(database, createSalesReturn(database, {
    date: today, ledgerId: ledger.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
    payments: [{ method, amountCents: 3200 }],
    roundOffCents: -40,
  }).id).order
  const roundUpRetRow = salesRows(today).find(row => row.subject === roundUpRet.orderNo)
  assert.ok(roundUpRetRow, '退货单向上抹零写流水')
  assert.equal(roundUpRetRow!.amount, -32, '退货流水记实际退款 -32.00')
  assert.equal(roundUpRetRow!.remark, '城东工地 3 号楼；向上抹零 ¥0.40', '退货备注带送货地址并写明向上抹零')

  /* ── 3b. 散客单备注：有送货地址填送货地址，没填送货地址填联系电话 ── */
  const walkIn = getWalkInLedger(database)
  const walkInWithAddr = postSalesOrder(database, createSalesOrder(database, {
    date: today, ledgerId: walkIn.id, address: '幸福小区 2 栋', recipientPhone: '13900001111',
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
    payments: [{ method, amountCents: 3100 }],
    roundOffCents: 60,
  }).id).order
  assert.equal(
    salesRows(today).find(row => row.subject === walkInWithAddr.orderNo)?.remark,
    '幸福小区 2 栋；抹零 ¥0.60',
    '散客销售单填了送货地址时用送货地址',
  )

  const walkInNoAddr = postSalesOrder(database, createSalesOrder(database, {
    date: today, ledgerId: walkIn.id, address: '', recipientPhone: '13900002222',
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
    payments: [{ method, amountCents: 3200 }],
    roundOffCents: -40,
  }).id).order
  assert.equal(
    salesRows(today).find(row => row.subject === walkInNoAddr.orderNo)?.remark,
    '13900002222；向上抹零 ¥0.40',
    '散客销售单没有送货地址时用联系电话',
  )

  const walkInRetNoAddr = postSalesOrder(database, createSalesReturn(database, {
    date: today, ledgerId: walkIn.id, address: '', recipientPhone: '13900003333',
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
    payments: [{ method, amountCents: 3200 }],
    roundOffCents: -40,
  }).id).order
  assert.equal(
    salesRows(today).find(row => row.subject === walkInRetNoAddr.orderNo)?.remark,
    '13900003333；向上抹零 ¥0.40',
    '散客退货单没有送货地址时用联系电话',
  )

  const walkInRetWithAddr = postSalesOrder(database, createSalesReturn(database, {
    date: today, ledgerId: walkIn.id, address: '西湖苑 8 栋', recipientPhone: '13900004444',
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 3160 }],
    payments: [{ method, amountCents: 3100 }],
    roundOffCents: 60,
  }).id).order
  assert.equal(
    salesRows(today).find(row => row.subject === walkInRetWithAddr.orderNo)?.remark,
    '西湖苑 8 栋；抹零 ¥0.60',
    '散客退货单填了送货地址时用送货地址',
  )

  // 老散客单如果库里还留着内置占位地址「零售（散客）」，同样按没有送货地址处理，回退到联系电话
  const walkInLegacyAddr = createSalesOrder(database, {
    date: today, ledgerId: walkIn.id, address: '', recipientPhone: '13900005555',
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 600 }],
    payments: [{ method, amountCents: 600 }],
  })
  database.prepare("UPDATE sales_orders SET address = '零售（散客）' WHERE id = ?").run(walkInLegacyAddr.id)
  const walkInLegacyPosted = postSalesOrder(database, walkInLegacyAddr.id).order
  assert.equal(
    salesRows(today).find(row => row.subject === walkInLegacyPosted.orderNo)?.remark,
    '13900005555',
    '散客占位地址不当成真实送货地址，回退到联系电话',
  )

  /* ── 4. 只能改备注 ─────────────────────────────────────────── */
  const target = salesRows(today)[0]
  const patch = (entry: Record<string, unknown>) => patchAccountEntry(
    database, target.syncKey, today, { ...target, ...entry }, target.version, nextCommand(), generation(),
  )
  expectError(() => patch({ amount: 1 }), '只能修改备注', '改金额被拒')
  expectError(() => patch({ paymentMethod: method2 }), '只能修改备注', '改付款方式被拒')
  expectError(() => patch({ subject: 'XSCKD-20990101-0001' }), '只能修改备注', '改科目被拒')
  expectError(() => patch({ entryType: '费用' }), '只能修改备注', '改类型被拒')
  const remarked = patch({ remark: '老客户，月底对账' }).row
  assert.equal(remarked.remark, '老客户，月底对账', '备注可以改')
  assert.equal(remarked.amount, target.amount)

  const dayRows = getAccountEntriesByDate(database, today)
  expectError(() => saveAccountEntriesForDate(
    database, today,
    dayRows.map(row => (row.syncKey === target.syncKey ? { ...row, amount: 1 } : row)),
    getAccountEntriesSnapshot(database, today).revision, nextCommand(), generation(),
  ), '只能修改备注', '整日保存也拦得住改金额')
  expectError(() => patchAccountEntry(
    database, 'sales-pay:99999:0', today,
    { syncKey: 'sales-pay:99999:0', entryType: '销售单', subject: 'XSCKD-20990101-0001', paymentMethod: method, amount: 10 },
    0, nextCommand(), generation(),
  ), '只能修改备注', '客户端不能自己造收款流水')

  /* ── 5. 删一条：同单全删，单据退回未付款 ─────────────────── */
  const comboFirst = salesRows(today).find(row => row.subject === combo.orderNo)!
  const deleted = deleteAccountEntry(database, comboFirst.syncKey, comboFirst.version, nextCommand(), generation())
  assert.deepEqual(deleted.salesReverted.orderNos, [combo.orderNo], '结果里带回退回的单号')
  assert.equal(salesRows(today).filter(row => row.subject === combo.orderNo).length, 0, '同一张单的另一条收款流水一起删')
  const reverted = getSalesOrder(database, combo.id)
  assert.equal(reverted.paymentMethod, '', '单据退回未付款')
  assert.equal(reverted.paidCents, 0)
  assert.equal(reverted.roundOffCents, 0)
  assert.equal(reverted.paidDate, '')
  assert.deepEqual(reverted.payments, [])
  // 退回后可以重新登记，流水重新生成
  markSalesOrderPaid(database, combo.id, { payments: [{ method: method2, amountCents: 60000 }] })
  assert.equal(salesRows(today).filter(row => row.subject === combo.orderNo).length, 1, '重新登记付款后流水重新生成')

  /* ── 6. 整日保存里删掉收款流水，效果一样 ─────────────────── */
  const beforeDay = getAccountEntriesByDate(database, today)
  const returnKey = beforeDay.find(row => row.subject === postedReturn.orderNo)!.syncKey
  saveAccountEntriesForDate(
    database, today, beforeDay.filter(row => row.syncKey !== returnKey),
    getAccountEntriesSnapshot(database, today).revision, nextCommand(), generation(),
  )
  assert.equal(getSalesOrder(database, postedReturn.id).paymentMethod, '', '整日保存删掉退款流水：退货单退回未退款')

  /* ── 7. 普通流水不受影响 ───────────────────────────────────── */
  const manual = patchAccountEntry(
    database, 'manual-row-1', today,
    { syncKey: 'manual-row-1', entryType: '费用', subject: '快递费', paymentMethod: method, amount: -12 },
    0, nextCommand(), generation(),
  ).row
  const manualEdited = patchAccountEntry(
    database, manual.syncKey, today, { ...manual, amount: -15 }, manual.version, nextCommand(), generation(),
  ).row
  assert.equal(manualEdited.amount, -15, '手工流水照常可改')
  deleteAccountEntry(database, manualEdited.syncKey, manualEdited.version, nextCommand(), generation())

  /* ── 8. 红冲：删收款流水，只能红冲当天的单 ─────────────── */
  const toReverse = postSalesOrder(database, draft({ payments: [{ method, amountCents: 30000 }, { method: method2, amountCents: 30000 }] }).id).order
  assert.equal(salesRows(today).filter(row => row.subject === toReverse.orderNo).length, 2)
  assert.equal(previewSalesReversal(database, toReverse.id).hasPaymentEntries, true)
  const reversed = reverseSalesOrder(database, toReverse.id, { reason: '开错客户' })
  assert.deepEqual(reversed.paymentDates, [today], '结果带回删了流水的日期')
  assert.equal(salesRows(today).filter(row => row.subject === toReverse.orderNo).length, 0, '红冲删掉它的收款流水')
  assert.equal(reversed.original.paymentMethod, '', '原单的付款登记清掉')
  assert.equal(reversed.original.paidCents, 0)
  assert.equal(salesRows(today).filter(row => row.subject === reversed.reversal.orderNo).length, 0, '冲销单自己不写流水')

  const unpaidReverse = postSalesOrder(database, draft().id).order
  const debt = createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', orderNo: unpaidReverse.orderNo, date: today, amount: 600 })
  const receipt = createDebtTransaction(database, { ledgerId: ledger.id, type: 'PAYMENT', method, date: today, amount: 100 })
  const debtPreview = previewSalesReversal(database, unpaidReverse.id)
  assert.deepEqual(debtPreview.linkedDebts.map(row => row.id), [Number(debt.id)])
  assert.equal(debtPreview.hasPaymentEntries, false)
  const debtReversal = reverseSalesOrder(database, unpaidReverse.id, { reason: '开错客户' })
  assert.deepEqual(debtReversal.paymentDates, [])
  assert.equal(debtReversal.deletedDebtCount, 1)
  assert.equal(debtReversal.original.debtState, 'na')
  assert.deepEqual(database.prepare("SELECT balance_cents FROM debt_transactions WHERE id = ? AND deleted_at = ''").get(receipt.id),
    { balance_cents: -10000 }, '独立收款保留，流水余额随原欠款撤销重算')

  // 老单：不是今天过账的，预检和红冲都拦
  const oldOrder = postSalesOrder(database, draft().id).order
  database.prepare("UPDATE sales_orders SET posted_at = '2020-01-01 10:00:00' WHERE id = ?").run(oldOrder.id)
  expectError(() => previewSalesReversal(database, oldOrder.id), '只能红冲当天过账的单', '预检拦下往日的单')
  expectError(() => reverseSalesOrder(database, oldOrder.id, { reason: '开错客户' }), '只能红冲当天过账的单', '红冲拦下往日的单')

  // 补登时付款日期选了昨天：流水记在今天，照常可以红冲
  const backdated = postSalesOrder(database, draft().id).order
  markSalesOrderPaid(database, backdated.id, { payments: [{ method, amountCents: 60000 }], paidDate })
  assert.deepEqual(reverseSalesOrder(database, backdated.id, { reason: '开错客户' }).paymentDates, [today], '付款日期早于今天不影响红冲')

  // 收款流水记在往日（今天过账、跨零点后才登记这类）：红冲会删往日的流水，拦下
  const pastEntry = postSalesOrder(database, draft({ payments: [{ method, amountCents: 60000 }] }).id).order
  database.prepare("UPDATE account_entries SET date = ? WHERE sync_key LIKE ?").run(paidDate, `sales-pay:${pastEntry.id}:%`)
  expectError(() => reverseSalesOrder(database, pastEntry.id, { reason: '开错客户' }), `记在 ${paidDate}`, '收款流水在往日的单不能红冲')
  assert.equal(salesRows(paidDate).filter(row => row.subject === pastEntry.orderNo).length, 1, '拦下后流水原样保留')

  console.log('✓ 收银台收款同步每日流水测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
