/**
 * 地址时间线（getSalesOrder().timeline）与地址账本 / 销售单据事件表（sales_order_events）。
 *
 * 守住的约束：
 * · 列的是整个地址的事，不只本单；草稿不列；散客单为空
 * · 从新到旧，第一条是「现在」（地址账本余额）
 * · 过账的操作人取单头；账本流水（记欠款、冲减、收款）的新增 / 修改 / 删除、作废的操作人取事件表
 * · 账本流水不挂单号也要记操作人（收款）；挂的单号在系统里没有单据的，标成旧系统单号
 * · 删掉的流水仍列出（带删除时间），删除另起一条
 * · 过账时一起登记的收款写在过账那条里；过账一分钟后登记的单独一条「补登」
 * · 退货单过账带来源原单；红冲单过账指向被冲的原单
 * · 事件表上线前作废的单：时间取 updated_at，操作人为空
 * · 第一版事件表（order_id 必填、没有 ledger_id）启动时升级，已有的行带过去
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
  createUser,
  deleteDebtTransaction,
  ensureDefaultOrganization,
  ensureWalkInCustomer,
  getDefaultWarehouseId,
  getPaymentMethods,
  getSalesOrder,
  openAppDatabase,
  PERMISSION_KEYS,
  postSalesOrder,
  postStockMovement,
  reverseSalesOrder,
  setUserPermissions,
  updateDebtTransaction,
  voidSalesOrder,
  type AppDatabase,
} from './db'
import { upgradeSalesOrderEventsTable } from './db/migrations'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-timeline-'))
let db: AppDatabase | null = null

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

try {
  console.log('--- 地址时间线测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales-timeline.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()
  const [method] = getPaymentMethods(database)
  assert.ok(method, '种子数据里应有付款方式')

  const org = ensureDefaultOrganization(database)
  const bob = createUser(database, { username: 'bob', displayName: '王会计', organizationId: org.id, isSystemAdmin: false }, 'scrypt$fake$hash')
  const amy = createUser(database, { username: 'amy', displayName: '李店长', organizationId: org.id, isSystemAdmin: false }, 'scrypt$fake$hash')
  // 下面李店长会改小、删除欠款，要「复核地址账本」权限
  setUserPermissions(database, amy.id, [PERMISSION_KEYS.DEBT_REVIEW])

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: today, type: 'PURCHASE_IN', goodsId: tile.id, colorCode: '2605', qty: 1000, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 1,
  })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
  const other = createDebtLedger(database, { customerId: customer.id, address: '城西工地 1 号楼' })
  const draft = (extra: Record<string, unknown> = {}) => createSalesOrder(database, {
    date: today, ledgerId: ledger.id, operatorId: bob.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 100, priceCents: 600 }],
    ...extra,
  })
  const timeline = (id: number) => getSalesOrder(database, id).timeline ?? []
  const find = (id: number, kind: string, docId?: number) => timeline(id).find(e => e.kind === kind && (docId === undefined || e.doc?.id === docId))

  // ── 地址级：本单的时间线里有同地址的别的单；草稿不列；别的地址不列 ──
  const a = draft()
  postSalesOrder(database, a.id, bob.id)
  const b = draft()
  postSalesOrder(database, b.id, amy.id)
  const pending = draft()
  const elsewhere = draft({ ledgerId: other.id })
  postSalesOrder(database, elsewhere.id, bob.id)
  let events = timeline(a.id)
  assert.equal(events[0].kind, 'LEDGER', '第一条是「现在」')
  assert.equal(events[0].at, '')
  const posts = events.filter(e => e.kind === 'POST')
  assert.deepEqual(posts.map(e => e.doc?.id).sort(), [a.id, b.id].sort(), '同地址两张出库单都在，草稿和别的地址不在')
  assert.ok(!events.some(e => e.doc?.id === pending.id), '草稿不列')
  const postA = find(a.id, 'POST', a.id)!
  assert.equal(postA.operatorName, '王会计', '过账人取单头')
  assert.equal(postA.doc?.docType, 'OUT')
  assert.equal(postA.amountCents, 60000)
  assert.deepEqual(postA.lines, [{ code: '84301', colorCode: '2605', qty: 100, unit: '片' }])
  assert.equal(postA.paidAtPost, false)
  assert.equal(find(a.id, 'POST', b.id)!.operatorName, '李店长', '别的单的过账人')
  assert.deepEqual(timeline(b.id).map(e => e.kind), events.map(e => e.kind), '同一个地址的单，时间线一样')

  // ── 账本流水：记欠款 → 改 → 删，操作人都从事件表来 ──
  const aNo = getSalesOrder(database, a.id).orderNo
  const tx = createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 600, date: today, orderNo: aNo }, bob.id)
  let debt = find(a.id, 'DEBT')!
  assert.equal(debt.operatorName, '王会计', '记欠款的人')
  assert.equal(debt.doc?.id, a.id, '挂的单')
  assert.equal(debt.amountCents, 60000)
  assert.equal(debt.deletedAt, '')
  assert.equal(timeline(a.id)[0].amountCents, 60000, '现在账本还欠 ¥600')

  updateDebtTransaction(database, tx.id, { ledgerId: ledger.id, type: 'DEBT', amount: 600, date: today, orderNo: aNo, remark: '补备注' }, amy.id)
  deleteDebtTransaction(database, ledger.id, tx.id, amy.id)
  events = timeline(a.id)
  const edit = events.find(e => e.kind === 'TX_EDIT')!
  assert.equal(edit.operatorName, '李店长')
  assert.equal(edit.amountCents, 60000, '改后的金额')
  assert.equal(edit.doc?.id, a.id)
  debt = events.find(e => e.kind === 'DEBT')!
  assert.notEqual(debt.deletedAt, '', '删掉的流水仍列出，带删除时间')
  const del = events.find(e => e.kind === 'TX_DELETE')!
  assert.equal(del.operatorName, '李店长', '删流水的人')
  assert.equal(del.txType, 'DEBT')
  const order = events.map(e => e.kind).filter(k => ['DEBT', 'TX_EDIT', 'TX_DELETE'].includes(k))
  assert.deepEqual(order, ['TX_DELETE', 'TX_EDIT', 'DEBT'], '从新到旧：同一时刻的「记 → 改 → 删」倒过来排')
  assert.equal(events[0].amountCents, 0, '删掉后账本结清')

  // ── 不挂单号的收款也有操作人；旧系统单号认得出来 ──
  const legacyTxId = Number(database.prepare(`
    INSERT INTO debt_transactions (ledger_id, type, amount_cents, date, order_no, balance_cents, created_at)
    VALUES (?, 'DEBT', 10000, ?, 'XSCKD-20260811-0002', 10000, ?)
  `).run(ledger.id, today, `${today} 10:00:00`).lastInsertRowid)
  database.prepare(`
    INSERT INTO sales_order_events (ledger_id, order_id, kind, operator_id, debt_tx_id, amount_cents, created_at)
    VALUES (?, NULL, 'DEBT_ADD', ?, ?, 10000, ?)
  `).run(ledger.id, bob.id, legacyTxId, `${today} 10:00:00`)
  createDebtTransaction(database, { ledgerId: ledger.id, type: 'PAYMENT', amount: 100, date: today, method }, amy.id)
  events = timeline(a.id)
  const legacy = events.find(e => e.kind === 'DEBT' && e.refNo === 'XSCKD-20260811-0002')
  assert.ok(legacy, '挂旧系统单号的流水')
  assert.equal(legacy.doc, null)
  assert.equal(legacy.operatorName, '王会计')
  const payment = events.find(e => e.kind === 'PAYMENT')!
  assert.equal(payment.operatorName, '李店长', '收款没有单号也记了操作人')
  assert.equal(payment.method, method)
  assert.equal(payment.amountCents, 10000)
  assert.ok(!timeline(elsewhere.id).some(e => e.kind === 'PAYMENT'), '别的地址看不到这笔收款')

  // ── 老数据：事件表上线前记的流水，操作人为空 ──
  createDebtTransaction(database, { ledgerId: ledger.id, type: 'DEBT', amount: 600, date: today, orderNo: getSalesOrder(database, b.id).orderNo })
  assert.equal(find(a.id, 'DEBT', b.id)!.operatorName, '', '没传操作人 = 未记录')

  // ── 退货单过账带来源原单 ──
  const ret = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, reason: '完工退货', operatorId: amy.id,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 5, priceCents: 600 }],
  })
  postSalesOrder(database, ret.id, amy.id)
  const retPost = find(a.id, 'POST', ret.id)!
  assert.equal(retPost.doc?.docType, 'RETURN')
  assert.equal(retPost.reason, '完工退货')
  assert.equal(retPost.operatorName, '李店长')
  assert.ok(retPost.sources.length > 0 && retPost.sources.every(s => [a.id, b.id].includes(s.id)), '来源是这个地址的出库单')

  // ── 收款：过账时一起登记的写在过账那条里；过账后才登记的单独一条「补登」 ──
  const paid = draft({ paymentMethod: method })
  postSalesOrder(database, paid.id, bob.id)
  const paidPost = find(a.id, 'POST', paid.id)!
  assert.equal(paidPost.paidAtPost, true, '过账时登记')
  assert.deepEqual(paidPost.methods, [method])
  assert.ok(!find(a.id, 'PAID', paid.id), '过账时登记的不单独成条')
  const postedAt = getSalesOrder(database, paid.id).postedAt
  const laterAt = new Date(new Date(postedAt.replace(' ', 'T')).getTime() + 3 * 86_400_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const laterText = `${laterAt.getFullYear()}-${pad(laterAt.getMonth() + 1)}-${pad(laterAt.getDate())} 10:00:00`
  database.prepare('UPDATE sales_orders SET paid_at = ?, paid_by = ? WHERE id = ?').run(laterText, amy.id, paid.id)
  assert.equal(find(a.id, 'POST', paid.id)!.paidAtPost, false, '补登的单，过账那条写未付款')
  const later = find(a.id, 'PAID', paid.id)!
  assert.equal(later.at, laterText, '补登按登记时间排')
  assert.equal(later.operatorName, '李店长', '补登的人')
  assert.equal(later.daysAfterPost, 3)
  assert.equal(timeline(a.id)[1].kind, 'PAID', '补登在最新，排在「现在」后面第一条')

  // ── 红冲：红冲单过账那条指向被冲的原单 ──
  const wrong = draft()
  postSalesOrder(database, wrong.id, bob.id)
  reverseSalesOrder(database, wrong.id, { reason: '重复开单' }, amy.id)
  const reversal = timeline(a.id).find(e => e.kind === 'POST' && e.doc?.docType === 'REVERSAL')!
  assert.equal(reversal.operatorName, '李店长')
  assert.equal(reversal.reason, '重复开单')
  assert.deepEqual(reversal.sources.map(s => s.id), [wrong.id])

  // ── 作废：新作废的有操作人；老数据退回 updated_at、操作人为空 ──
  const scrap = draft()
  voidSalesOrder(database, scrap.id, amy.id)
  const voided = find(a.id, 'VOID', scrap.id)!
  assert.equal(voided.operatorName, '李店长')
  const oldScrap = draft()
  voidSalesOrder(database, oldScrap.id)
  database.prepare('DELETE FROM sales_order_events WHERE order_id = ?').run(oldScrap.id)
  const oldVoid = find(a.id, 'VOID', oldScrap.id)!
  assert.equal(oldVoid.operatorName, '')
  assert.equal(oldVoid.at, getSalesOrder(database, oldScrap.id).updatedAt, '老数据的作废时间取 updated_at')

  // ── 从新到旧（「现在」之后） ──
  const times = timeline(a.id).slice(1).map(e => e.at)
  assert.deepEqual(times, [...times].sort().reverse(), '时间从新到旧')

  // ── 散客单没有地址时间线 ──
  const walkIn = ensureWalkInCustomer(database)
  const walkInDraft = createSalesOrder(database, {
    date: today, ledgerId: walkIn.ledgerId, address: '临时地址 8 号', operatorId: bob.id,
    items: [{ goodsId: tile.id, colorCode: '2605', qty: 1, priceCents: 600 }],
  })
  assert.deepEqual(timeline(walkInDraft.id), [], '散客单为空')

  // ── 第一版事件表升级：order_id 可空、加 ledger_id，已有的行带过去 ──
  database.exec(`
    DROP TABLE sales_order_events;
    CREATE TABLE sales_order_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, kind TEXT NOT NULL,
      operator_id INTEGER NOT NULL DEFAULT 0, debt_tx_id INTEGER NOT NULL DEFAULT 0,
      amount_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
  `)
  database.prepare("INSERT INTO sales_order_events (order_id, kind, operator_id, created_at) VALUES (?, 'VOID', ?, '2026-10-09 10:00:00')").run(scrap.id, amy.id)
  upgradeSalesOrderEventsTable(database)
  const columns = database.prepare('PRAGMA table_info(sales_order_events)').all() as Array<{ name: string; notnull: number }>
  assert.ok(columns.some(c => c.name === 'ledger_id'), '加了 ledger_id')
  assert.equal(columns.find(c => c.name === 'order_id')?.notnull, 0, 'order_id 可空')
  const kept = database.prepare('SELECT ledger_id, order_id FROM sales_order_events').all() as Array<{ ledger_id: number; order_id: number }>
  assert.deepEqual(kept, [{ ledger_id: ledger.id, order_id: scrap.id }], '老的行带过去，ledger_id 从单据补')
  upgradeSalesOrderEventsTable(database)
  assert.equal((database.prepare('SELECT COUNT(*) AS n FROM sales_order_events').get() as { n: number }).n, 1, '再跑一次不动')
  createDebtTransaction(database, { ledgerId: ledger.id, type: 'PAYMENT', amount: 1, date: today, method }, bob.id)
  assert.equal((database.prepare('SELECT COUNT(*) AS n FROM sales_order_events WHERE order_id IS NULL').get() as { n: number }).n, 1, '升级后能记不挂单的流水')

  console.log('地址时间线测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
