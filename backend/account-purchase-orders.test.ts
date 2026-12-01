import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openAppDatabase, getDatabaseGeneration, getPurchasePaymentCandidates, getAccountEntriesSnapshot,
  saveAccountPurchasePayments, deleteAccountEntry, payPurchaseOrder, undoPurchaseOrderPayment,
  getPurchaseOrder, getPurchaseOrderStats } from './db'
import { getAnalyticsPurchase } from './db/analyticsPurchase'
import { syncPurchaseOrderPayStatus } from './db/purchaseOrder'
import { migrateAccountExpenses } from './db/money/expenseSchema'

fs.mkdirSync('.tmp', { recursive: true })
const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'account-order-payments-'))
const db = openAppDatabase(path.join(dir, 'test.db'))
const date = '2026-11-16', generation = getDatabaseGeneration(db)
let command = 0
const nextCommand = () => `order-payment-${++command}`
function order(orderNo: string, status = 'OPEN', payStatus = 0, warehouseId = 1) {
  const id = Number(db.prepare(`INSERT INTO purchase_orders
    (order_no, date, supplier_name, status, warehouse_id, pay_status, pay_amount, pay_date, pay_method, created_at, updated_at)
    VALUES (?, ?, '供货商', ?, ?, ?, 7, '2026-11-01', '现金', ?, ?)`).run(orderNo, date, status, warehouseId, payStatus, date, date).lastInsertRowid)
  for (const [code, subtotal, fee] of [['A', 10, 1], ['B', 20, 2]] as const) {
    db.prepare(`INSERT INTO purchase_records (order_id, date, code, supplier_name, qty, price, subtotal, fee_amount, warehouse_id)
      VALUES (?, ?, ?, '供货商', 1, ?, ?, ?, ?)`).run(id, date, code, subtotal, subtotal, fee, warehouseId)
  }
  db.prepare(`INSERT INTO purchase_order_fees (order_id, name, amount) VALUES (?, '送货费', 4)`).run(id)
  return id
}
function header(id: number) {
  return db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id) as Record<string, any>
}
function candidate(orderId: number, syncKey?: string) {
  return getPurchasePaymentCandidates(db, { warehouseId: 1, includeEntrySyncKey: syncKey }).rows.find(r => r.purchaseOrderId === orderId)!
}
function draft(
  syncKey: string,
  orderId: number,
  amount = -30,
  version = 0,
  includeKey?: string,
  extra: { date?: string; paymentMethod?: string; diffReason?: string; diffNote?: string } = {},
) {
  const source = candidate(orderId, includeKey)
  return {
    syncKey,
    date: extra.date ?? date,
    entryType: '费用',
    expenseSubtype: 'PURCHASE',
    subject: '',
    paymentMethod: extra.paymentMethod ?? '微信',
    amount,
    version,
    purchaseItems: [{
      purchaseRecordId: 0,
      purchaseOrderId: orderId,
      amount,
      ...(extra.diffReason ? { diffReason: extra.diffReason } : {}),
      ...(extra.diffNote ? { diffNote: extra.diffNote } : {}),
      warehouseId: 1,
      expectedPaymentVersion: source.paymentVersion,
    }],
  }
}
try {
  const id = order('PO-UNPAID')
  order('PO-PAID', 'OPEN', 1)
  order('PO-DRAFT', 'DRAFT')
  order('PO-VOID', 'VOID')
  const otherWarehouse = Number(db.prepare(`INSERT INTO warehouses(name, created_at) VALUES ('其他仓库', ?)`).run(date).lastInsertRowid)
  order('PO-OTHER', 'OPEN', 0, otherWarehouse)
  migrateAccountExpenses(db)
  const data = getPurchasePaymentCandidates(db, { warehouseId: 1, pageSize: 1 })
  assert.equal(data.total, 1, '排除已付款、草稿、作废及其他仓库采购单；整单只有一条')
  assert.equal(data.rows[0].purchaseOrderId, id)
  assert.equal(data.rows[0].subtotal, 30, '37 元整单应付减去原已付 7 元')
  assert.equal(data.rows[0].code, 'PO-UNPAID')
  assert.equal(data.supplierSummaries[0].payCount, 1)
  assert.equal(data.supplierSummaries[0].payDue, 30)
  assert.equal(getPurchasePaymentCandidates(db, { warehouseId: 1, search: 'PO-UNPAID' }).total, 1)
  assert.equal(getPurchasePaymentCandidates(db, { warehouseId: 1, search: 'B' }).total, 1, '商品编号搜索能命中整单')
  assert.equal(getPurchasePaymentCandidates(db, { warehouseId: 1, qtyDirection: 'out' }).total, 0)

  const transferId = Number(db.prepare(`INSERT INTO purchase_records (date, code, supplier_name, qty, subtotal, warehouse_id)
    VALUES (?, 'TRANSFER', '供货商', -1, -10, 1)`).run(date).lastInsertRowid)
  const entry = draft('merged-order', id)
  entry.amount = -20
  entry.purchaseItems.push({ purchaseRecordId: transferId, purchaseOrderId: undefined as any, amount: 10, warehouseId: 1, expectedPaymentVersion: 1 })
  const cmd = nextCommand()
  saveAccountPurchasePayments(db, date, [entry], cmd, generation)
  assert.equal(saveAccountPurchasePayments(db, date, [entry], cmd, generation).idempotentReplay, true)
  assert.equal(header(id).pay_amount, 37)
  assert.equal(header(id).pay_status, 1)
  assert.equal(header(id).pay_method, '微信')
  assert.equal(db.prepare('SELECT 1 FROM purchase_records WHERE order_id = ? AND pay_status <> 0').get(id), undefined, '整单付款不改明细付款字段')
  let saved = getAccountEntriesSnapshot(db, date).rows.find(r => r.syncKey === 'merged-order')!
  assert.equal(saved.purchaseItems.length, 2)
  assert.equal(saved.purchaseItems[0].purchaseOrderId, id)
  assert.equal(saved.purchaseRecordId, null)
  assert.equal(saved.subject, '供货商 · PO-UNPAID、TRANSFER')
  assert.equal(candidate(id), undefined, '新登记排除已结清单')
  assert.equal(candidate(id, saved.syncKey).subtotal, 30, '重编保留本笔已结算整单及原应付')
  assert.throws(() => undoPurchaseOrderPayment(db, id), /每日流水/)
  assert.throws(() => payPurchaseOrder(db, id, { amount: 1 }), /每日流水/)

  // 少付未选差异原因被拒
  assert.throws(() => saveAccountPurchasePayments(db, date, [{
    ...saved,
    amount: -15,
    purchaseItems: saved.purchaseItems.map(item => ({ ...item, amount: item.purchaseOrderId ? -25 : 10 })),
  }], nextCommand(), generation), /差异原因/)
  // 少付选「分批付款」保持未结清，且可继续分批付款
  const editPartial = {
    ...saved,
    amount: -15,
    purchaseItems: saved.purchaseItems.map(item => (item.purchaseOrderId ? { ...item, amount: -25, diffReason: 'PARTIAL_PAYMENT' } : { ...item, amount: 10 })),
  }
  saveAccountPurchasePayments(db, date, [editPartial], nextCommand(), generation)
  assert.equal(header(id).pay_amount, 32, '重编按原累计已付加本次付款，避免重复累加')
  assert.equal(header(id).pay_status, 0, '分批付款保持未付款')
  assert.equal(getPurchaseOrder(db, id).unpaidAmount, 5)
  assert.equal(candidate(id)?.subtotal, 5, '分批付款后继续出现在候选中且金额为剩余应付')
  // 次日用「优惠/抹零」少付 1 元结清剩余 5 元 -> pay_status = 1 且未结清与采购分析应付全部归零
  const nextDate = '2026-11-18'
  const secondInstallment = draft('order-installment-2', id, -4, 0, undefined, {
    date: nextDate,
    paymentMethod: '农业银行',
    diffReason: 'DISCOUNT',
  })
  saveAccountPurchasePayments(db, nextDate, [secondInstallment], nextCommand(), generation)
  assert.equal(header(id).pay_amount, 36)
  assert.equal(header(id).pay_status, 1, '选优惠差异原因后采购单标记已结清')
  assert.equal(header(id).pay_diff_reason, 'DISCOUNT')
  assert.equal(getPurchaseOrder(db, id).unpaidAmount, 0, '已结清采购单未结清金额归零')
  assert.equal(getPurchaseOrderStats(db, { warehouseId: 1, search: 'PO-UNPAID' }).unpaidAmount, 0, '采购单指标未结清同步归零')
  assert.equal(
    getAnalyticsPurchase(db, { from: '2026-11-01', to: '2026-11-30' }, { from: '2026-10-01', to: '2026-10-31' }, 1).snapshot.unpaidOrderCents,
    0,
    '采购分析应付不再把差额结清单挂为欠款',
  )
  syncPurchaseOrderPayStatus(db, id)
  assert.equal(header(id).pay_status, 1, 'syncPurchaseOrderPayStatus 保留差额结清状态')
  assert.equal(candidate(id), undefined, '差额结清后从待付款候选消失')
  // 已由后续流水结清时，禁止直接删除或篡改前期分批流水金额
  saved = getAccountEntriesSnapshot(db, date).rows.find(r => r.syncKey === 'merged-order')!
  assert.throws(() => deleteAccountEntry(db, saved.syncKey, saved.version, nextCommand(), generation), /结清流水/)
  assert.throws(() => saveAccountPurchasePayments(db, date, [{
    ...saved,
    amount: -10,
    purchaseItems: saved.purchaseItems.map(item => (item.purchaseOrderId ? { ...item, amount: -20, diffReason: 'PARTIAL_PAYMENT' } : item)),
  }], nextCommand(), generation), /结清流水/)
  // 先撤销后续结清流水，再撤销前期分批流水 -> 完整恢复历史基线
  const secondSaved = getAccountEntriesSnapshot(db, nextDate).rows.find(r => r.syncKey === 'order-installment-2')!
  deleteAccountEntry(db, secondSaved.syncKey, secondSaved.version, nextCommand(), generation)
  assert.equal(header(id).pay_amount, 32)
  assert.equal(header(id).pay_status, 0)
  assert.equal(header(id).pay_diff_reason, '')
  saved = getAccountEntriesSnapshot(db, date).rows.find(r => r.syncKey === 'merged-order')!
  deleteAccountEntry(db, saved.syncKey, saved.version, nextCommand(), generation)
  assert.equal(header(id).pay_amount, 7, '撤销全部流水后恢复原累计已付')
  assert.equal(header(id).pay_date, '2026-11-01')
  assert.equal(header(id).pay_method, '现金')
  assert.equal(header(id).pay_status, 0)
  assert.equal(header(id).ledger_base_pay_amount, null, '无关联流水后释放手工付款基线')
  assert.equal(candidate(id).subtotal, 30)

  const stale = draft('stale-order', id)
  payPurchaseOrder(db, id, { amount: 1, date, method: '现金' })
  assert.throws(() => saveAccountPurchasePayments(db, date, [stale], nextCommand(), generation), /已变化/)
  assert.equal(header(id).pay_amount, 8)
  const rollback = draft('rollback-order', id, -29)
  assert.throws(() => saveAccountPurchasePayments(db, date, [rollback], nextCommand(), generation, { afterReconcile: () => { throw Error('rollback') } }), /rollback/)
  assert.equal(header(id).pay_amount, 8)
  assert.equal(getAccountEntriesSnapshot(db, date).rows.length, 0)

  const second = order('PO-SECOND')
  const multi = draft('multi-order', id, -29)
  multi.purchaseItems.push(draft('unused', second).purchaseItems[0])
  multi.amount = -59
  saveAccountPurchasePayments(db, date, [multi], nextCommand(), generation)
  saved = getAccountEntriesSnapshot(db, date).rows.find(r => r.syncKey === 'multi-order')!
  assert.deepEqual(saved.purchaseItems.map(item => item.purchaseOrderId), [id, second], '多张采购单来源不能碰撞')
  deleteAccountEntry(db, saved.syncKey, saved.version, nextCommand(), generation)
  assert.equal(header(id).pay_amount, 8)
  assert.equal(header(second).pay_amount, 7)

  // 同日两笔不同付款方式分批付款 + 多付规则检验 + 「其他」必填说明
  assert.throws(() => saveAccountPurchasePayments(db, date, [
    draft('over-partial', second, -35, 0, undefined, { diffReason: 'PARTIAL_PAYMENT' }),
  ], nextCommand(), generation), /不能选择「分批付款」/)
  assert.throws(() => saveAccountPurchasePayments(db, date, [
    draft('over-discount', second, -35, 0, undefined, { diffReason: 'DISCOUNT' }),
  ], nextCommand(), generation), /不适用/)
  assert.throws(() => saveAccountPurchasePayments(db, date, [
    draft('other-empty', second, -28, 0, undefined, { diffReason: 'OTHER', diffNote: '' }),
  ], nextCommand(), generation), /必须填写说明/)
  saveAccountPurchasePayments(db, date, [
    draft('same-day-1', second, -10, 0, undefined, { paymentMethod: '微信', diffReason: 'PARTIAL_PAYMENT' }),
    draft('same-day-2', second, -18, 0, undefined, { paymentMethod: '农业银行', diffReason: 'OTHER', diffNote: '抹零两元' }),
  ], nextCommand(), generation)
  assert.equal(header(second).pay_amount, 35)
  assert.equal(header(second).pay_status, 1)
  assert.equal(header(second).pay_diff_reason, 'OTHER')
  assert.equal(header(second).pay_diff_note, '抹零两元')

  // Review 回归 1 & 2：同日/跨日多笔分批顺序校验 + 始终按「本笔付款发生前的余额」回读与校验
  const seqOrder = order('PO-SEQ') // 应付 37，手工基线 7，剩余应付 30
  const seqDate = '2026-11-20'
  saveAccountPurchasePayments(db, seqDate, [
    draft('seq-1', seqOrder, -10, 0, undefined, { date: seqDate, paymentMethod: '微信', diffReason: 'PARTIAL_PAYMENT' }),
    draft('seq-2', seqOrder, -8, 0, undefined, { date: seqDate, paymentMethod: '农业银行', diffReason: 'PARTIAL_PAYMENT' }),
  ], nextCommand(), generation)
  const seqSnap = getAccountEntriesSnapshot(db, seqDate).rows
  const seq1 = seqSnap.find(r => r.syncKey === 'seq-1')!
  const seq2 = seqSnap.find(r => r.syncKey === 'seq-2')!
  assert.equal(seq1.purchaseItems[0].subtotal, 30, '同日第一笔回读应付应为发生前余额 30，不能扣除后续第二笔')
  assert.equal(seq2.purchaseItems[0].subtotal, 20, '同日第二笔回读应付应为扣除第一笔后的 20')
  assert.equal(candidate(seqOrder, 'seq-1').subtotal, 30, '同日第一笔候选查询应付也应为 30')
  assert.equal(candidate(seqOrder, 'seq-2').subtotal, 20, '同日第二笔候选查询应付也应为 20')
  // P1 回归：不能把第一笔改成优惠结清或全额结清同时保留第二笔分批付款
  assert.throws(() => saveAccountPurchasePayments(db, seqDate, [{
    ...seq1,
    amount: -12,
    purchaseItems: [{ ...seq1.purchaseItems[0], amount: -12, diffReason: 'DISCOUNT' }],
  }], nextCommand(), generation), /结清/)
  assert.throws(() => saveAccountPurchasePayments(db, seqDate, [{
    ...seq1,
    amount: -30,
    purchaseItems: [{ ...seq1.purchaseItems[0], amount: -30, diffReason: undefined }],
  }], nextCommand(), generation), /结清/)
  // 把第一笔改成 22 分批付款会令第二笔 8 元变成刚好付清却仍标分批付款 -> 拦下
  assert.throws(() => saveAccountPurchasePayments(db, seqDate, [{
    ...seq1,
    amount: -22,
    purchaseItems: [{ ...seq1.purchaseItems[0], amount: -22, diffReason: 'PARTIAL_PAYMENT' }],
  }], nextCommand(), generation), /后续流水/)
  // 把第一笔改成 12 分批付款（剩余 18 > 第二笔 8）-> 合法通过
  saveAccountPurchasePayments(db, seqDate, [{
    ...seq1,
    amount: -12,
    purchaseItems: [{ ...seq1.purchaseItems[0], amount: -12, diffReason: 'PARTIAL_PAYMENT' }],
  }], nextCommand(), generation)
  assert.equal(header(seqOrder).pay_amount, 27)
  assert.equal(header(seqOrder).pay_status, 0)
  // 跨日回归：首笔分批 10 元、次日分批 8 元 -> 同样禁止把首笔改成优惠结清；次日结清 20 元后，首笔仅改付款方式仍能正常保存
  const crossOrder = order('PO-CROSS') // 剩余应付 30
  const crossD1 = '2026-11-21', crossD2 = '2026-11-22'
  saveAccountPurchasePayments(db, crossD1, [
    draft('cross-1', crossOrder, -10, 0, undefined, { date: crossD1, paymentMethod: '微信', diffReason: 'PARTIAL_PAYMENT' }),
  ], nextCommand(), generation)
  saveAccountPurchasePayments(db, crossD2, [
    draft('cross-2', crossOrder, -8, 0, undefined, { date: crossD2, paymentMethod: '现金', diffReason: 'PARTIAL_PAYMENT' }),
  ], nextCommand(), generation)
  const cross1BeforeClose = getAccountEntriesSnapshot(db, crossD1).rows.find(r => r.syncKey === 'cross-1')!
  assert.equal(cross1BeforeClose.purchaseItems[0].subtotal, 30, '跨日首笔回读应付应为 30')
  assert.throws(() => saveAccountPurchasePayments(db, crossD1, [{
    ...cross1BeforeClose,
    amount: -12,
    purchaseItems: [{ ...cross1BeforeClose.purchaseItems[0], amount: -12, diffReason: 'DISCOUNT' }],
  }], nextCommand(), generation), /结清/)
  // 次日改成全额结清 20 元 -> 首笔仅修改付款方式（金额与分批原因不变）必须正常保存
  const cross2 = getAccountEntriesSnapshot(db, crossD2).rows.find(r => r.syncKey === 'cross-2')!
  saveAccountPurchasePayments(db, crossD2, [{
    ...cross2,
    amount: -20,
    purchaseItems: [{ ...cross2.purchaseItems[0], amount: -20, diffReason: undefined }],
  }], nextCommand(), generation)
  assert.equal(header(crossOrder).pay_status, 1)
  const cross1AfterClose = getAccountEntriesSnapshot(db, crossD1).rows.find(r => r.syncKey === 'cross-1')!
  assert.equal(cross1AfterClose.purchaseItems[0].subtotal, 30, '次日付清后回读首笔仍显示发生前余额 30')
  saveAccountPurchasePayments(db, crossD1, [{
    ...cross1AfterClose,
    paymentMethod: '支付宝',
  }], nextCommand(), generation)
  assert.equal(getAccountEntriesSnapshot(db, crossD1).rows.find(r => r.syncKey === 'cross-1')!.paymentMethod, '支付宝', '次日付清后首笔仅改付款方式必须成功')
  assert.equal(header(crossOrder).pay_status, 1)

  // 旧版 1对1 UNIQUE schema 迁移回归测试：保留历史基线并解除唯一约束以支持分批付款
  const legacyDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'account-order-legacy-migrate-'))
  const legacyDb = openAppDatabase(path.join(legacyDir, 'legacy.db'))
  try {
    const legOrderId = Number(legacyDb.prepare(`INSERT INTO purchase_orders
      (order_no, date, supplier_name, status, warehouse_id, pay_status, pay_amount, pay_date, pay_method, created_at, updated_at)
      VALUES ('PO-LEGACY', ?, '供货商', 'OPEN', 1, 0, 17, ?, '微信', ?, ?)`).run(date, date, date, date).lastInsertRowid)
    legacyDb.prepare(`INSERT INTO purchase_records (order_id, date, code, supplier_name, qty, price, subtotal, warehouse_id)
      VALUES (?, ?, 'L1', '供货商', 1, 30, 30, 1)`).run(legOrderId, date)
    const legEntryId = Number(legacyDb.prepare(`INSERT INTO account_entries
      (sync_key, date, direction, entry_type, expense_subtype, subject, payment_method, amount_cents, remark, created_at, updated_at)
      VALUES ('leg-1', ?, 'EXPENSE', '费用', 'PURCHASE', '供货商 · PO-LEGACY', '微信', -1000, '', ?, ?)`).run(date, date, date).lastInsertRowid)
    legacyDb.exec(`
      DROP TABLE account_entry_purchase_order_items;
      CREATE TABLE account_entry_purchase_order_items (
        entry_id INTEGER NOT NULL REFERENCES account_entries(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        purchase_order_id INTEGER NOT NULL UNIQUE REFERENCES purchase_orders(id),
        amount_cents INTEGER NOT NULL,
        previous_pay_amount REAL NOT NULL,
        previous_pay_date TEXT,
        previous_pay_method TEXT,
        PRIMARY KEY (entry_id, purchase_order_id)
      );
      UPDATE purchase_orders SET ledger_base_pay_amount = NULL, ledger_base_pay_date = NULL, ledger_base_pay_method = NULL WHERE id = ${legOrderId};
    `)
    legacyDb.prepare(`INSERT INTO account_entry_purchase_order_items
      (entry_id, position, purchase_order_id, amount_cents, previous_pay_amount, previous_pay_date, previous_pay_method)
      VALUES (?, 0, ?, -1000, 7, '2026-11-01', '现金')`).run(legEntryId, legOrderId)
    migrateAccountExpenses(legacyDb)
    const migratedOrder = legacyDb.prepare('SELECT ledger_base_pay_amount, ledger_base_pay_date, ledger_base_pay_method FROM purchase_orders WHERE id = ?').get(legOrderId) as any
    assert.equal(migratedOrder.ledger_base_pay_amount, 7, '旧 schema 迁移必须保留原手工付款基线')
    assert.equal(migratedOrder.ledger_base_pay_method, '现金')
    // 迁移后旧的未填原因差额记录在未改金额时重编不强制补选，且可继续追加第二笔分批付款
    const legSnap = getAccountEntriesSnapshot(legacyDb, date).rows.find(r => r.syncKey === 'leg-1')!
    saveAccountPurchasePayments(legacyDb, date, [{ ...legSnap, paymentMethod: '支付宝' }], 'leg-cmd-1', getDatabaseGeneration(legacyDb))
    const legCand = getPurchasePaymentCandidates(legacyDb, { warehouseId: 1 }).rows.find(r => r.purchaseOrderId === legOrderId)!
    assert.equal(legCand.subtotal, 13)
    saveAccountPurchasePayments(legacyDb, '2026-11-19', [{
      syncKey: 'leg-2', date: '2026-11-19', entryType: '费用', expenseSubtype: 'PURCHASE', subject: '', paymentMethod: '微信', amount: -13, version: 0,
      purchaseItems: [{ purchaseRecordId: 0, purchaseOrderId: legOrderId, amount: -13, warehouseId: 1, expectedPaymentVersion: legCand.paymentVersion }],
    }], 'leg-cmd-2', getDatabaseGeneration(legacyDb))
    assert.equal((legacyDb.prepare('SELECT pay_status, pay_amount FROM purchase_orders WHERE id = ?').get(legOrderId) as any).pay_status, 1)
    assert.deepEqual(legacyDb.pragma('foreign_key_check'), [])
  } finally { legacyDb.close(); fs.rmSync(legacyDir, { recursive: true, force: true }) }

  assert.deepEqual(db.pragma('foreign_key_check'), [])
  console.log('✅ 采购单整单候选、分批付款、差额结清、旧库迁移、并发及事务回滚测试通过')
} finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }) }
