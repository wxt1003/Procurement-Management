/**
 * 地址账本打印对账单的出货明细（getDebtLedgerStatementDocs）。
 *
 * 守住的约束：
 * · 新系统单号取已过账出货单的明细，费用（运费等）也列上，合计对得上单据金额；草稿不算
 * · 退货单、冲出库的红冲单数量和金额为负；冲退货的红冲单为正
 * · 其余单号去老系统库按单号找：同号红冲成对时取正常 / 原单，不取红冲单；老退货单、换货单换入行为负
 * · [运费] 这类费用流水、查不到的单号、删掉的流水不返回；没有老系统库的门店只返回新系统单
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { createGoods, createSupplier, getDebtLedgerStatementDocs, openAppDatabase, type AppDatabase } from './db'
import { closeLk361HistoryConnections, lk361HistoryPathFor } from './db/lk361History'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-debt-statement-'))
let db: AppDatabase | null = null

function buildHistory(file: string) {
  const h = new Database(file)
  h.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE bill (id INTEGER PRIMARY KEY, type INTEGER NOT NULL, code TEXT NOT NULL, date TEXT NOT NULL,
      red INTEGER NOT NULL DEFAULT 0, remark TEXT NOT NULL DEFAULT '');
    CREATE TABLE line (bill_id INTEGER NOT NULL, body INTEGER NOT NULL, line_no INTEGER NOT NULL, gid INTEGER,
      name TEXT NOT NULL DEFAULT '', gcode TEXT NOT NULL DEFAULT '', spec TEXT NOT NULL DEFAULT '',
      brand TEXT NOT NULL DEFAULT '', pattern TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT '',
      qty REAL NOT NULL DEFAULT 0, price REAL, discount REAL, money REAL, cost REAL, cost_money REAL,
      remark TEXT NOT NULL DEFAULT '', PRIMARY KEY (bill_id, body, line_no));
  `)
  const bill = h.prepare('INSERT INTO bill (id, type, code, date, red, remark) VALUES (?, ?, ?, ?, ?, ?)')
  const line = h.prepare(`INSERT INTO line (bill_id, body, line_no, name, spec, unit, qty, price, money, remark)
    VALUES (?, ?, ?, ?, ?, '片', ?, ?, ?, ?)`)
  bill.run(1, 601, 'XSCKD-20260712-0005', '2026-07-12', 0, '订单1896 定金2000')
  line.run(1, 0, 0, 'TF715F065DB', '750*1500', 38, 95, 3610, '2、3楼公区')
  line.run(1, 0, 1, '杂砖', '', 26.5, 0, 0, '')
  // 被红冲的原单 + 红冲单（同号，负数）
  bill.run(2, 601, 'XSCKD-20260801-0003', '2026-08-01', 1, '原单')
  line.run(2, 0, 0, '215063', '600*1200', 10, 38, 380, '')
  bill.run(3, 601, 'XSCKD-20260801-0003', '2026-08-02', 2, '红冲')
  line.run(3, 0, 0, '215063', '600*1200', -10, 38, -380, '')
  bill.run(4, 602, 'XSTHD-20260902-0001', '2026-09-02', 0, '')
  line.run(4, 0, 0, '48012', '400*400', 16, 6.8, 108.8, '')
  // 换货：换出加欠款，换入冲减
  bill.run(5, 603, 'XSHHD-20260905-0001', '2026-09-05', 0, '')
  line.run(5, 0, 0, 'A', '600*600', 4, 50, 200, '')
  line.run(5, 1, 0, 'B', '600*600', 4, 30, 120, '')
  // 进货单不是销售单：同号也不该被取到
  bill.run(6, 501, 'XSCKD-20260910-0009', '2026-09-10', 0, '')
  line.run(6, 0, 0, 'C', '', 1, 1, 1, '')
  h.close()
}

try {
  const storePath = path.join(tempDir, 'store.db')
  db = openAppDatabase(storePath)
  const now = '2026-10-26 10:00:00'
  const supplier = createSupplier(db, { name: '德高', type: '辅料' } as any)
  const goods = createGoods(db, { code: '45505', spec: '400*800', unit: '片', supplierId: supplier.id } as any)

  const customerId = Number(db.prepare('INSERT INTO debt_customers (name, created_at) VALUES (?, ?)').run('王女士', now).lastInsertRowid)
  const ledgerId = Number(db.prepare('INSERT INTO debt_ledgers (customer_id, address, created_at) VALUES (?, ?, ?)')
    .run(customerId, '滨江花园 12 栋 3-1', now).lastInsertRowid)

  const order = (orderNo: string, status: string, docType: string, sourceOrderId = 0) => Number(db!.prepare(`
    INSERT INTO sales_orders (order_no, date, status, doc_type, source_order_id, ledger_id, remark, created_at, updated_at)
    VALUES (?, '2026-10-23', ?, ?, ?, ?, ?, ?, ?)
  `).run(orderNo, status, docType, sourceOrderId, ledgerId, `${orderNo} 备注`, now, now).lastInsertRowid)
  const item = (orderId: number, qty: number, priceCents: number, remark = '') => db!.prepare(`
    INSERT INTO sales_order_items (order_id, goods_id, code, spec, unit, qty, price_cents, amount_cents, remark)
    VALUES (?, ?, '45505', '400*800', '片', ?, ?, ?, ?)
  `).run(orderId, goods.id, qty, priceCents, qty * priceCents, remark)
  const fee = (orderId: number, name: string, cents: number) => db!.prepare(
    'INSERT INTO sales_order_fees (order_id, name, amount_cents) VALUES (?, ?, ?)',
  ).run(orderId, name, cents)

  const out = order('XSCKD-20261023-0002', 'POSTED', 'OUT')
  item(out, 34, 1400, '厨房墙')
  fee(out, '运费', 5000)
  const ret = order('XSTHD-20261024-0001', 'POSTED', 'RETURN')
  item(ret, 4, 1400)
  fee(ret, '退货运费', -1000)
  const outReversal = order('XSCKD-20261023-0002-R', 'POSTED', 'REVERSAL', out)
  item(outReversal, 34, 1400)
  const retReversal = order('XSTHD-20261024-0001-R', 'POSTED', 'REVERSAL', ret)
  item(retReversal, 4, 1400)
  // 草稿不占单号：同号也不算新系统单，转去老库找（找不到）
  const draft = order('XSCKD-20261025-0001', 'DRAFT', 'OUT')
  item(draft, 1, 100)

  const tx = (orderNo: string | null, amountCents: number, deleted = false, type = 'DEBT') => db!.prepare(`
    INSERT INTO debt_transactions (ledger_id, type, amount_cents, date, order_no, created_at, deleted_at)
    VALUES (?, ?, ?, '2026-10-01', ?, ?, ?)
  `).run(ledgerId, type, amountCents, orderNo, now, deleted ? now : '')
  for (const orderNo of [
    'XSCKD-20261023-0002', 'XSTHD-20261024-0001', 'XSCKD-20261023-0002-R', 'XSTHD-20261024-0001-R', 'XSCKD-20261025-0001',
    'XSCKD-20260712-0005', 'XSCKD-20260801-0003', 'XSTHD-20260902-0001', 'XSHHD-20260905-0001', 'XSCKD-20260910-0009',
    'XSCKD-20260101-0404', '[运费]',
  ]) tx(orderNo, 100)
  tx('XSCKD-20260712-0005', 100) // 同一单号记了两次：只查一遍
  tx('XSCKD-20200101-0001', 100, true)
  tx(null, 100)
  tx(null, 50, false, 'PAYMENT')

  /* ── 1. 没有老系统库：只有新系统单 ── */
  const freshOnly = getDebtLedgerStatementDocs(db, storePath, ledgerId)
  assert.deepEqual(Object.keys(freshOnly).sort(), [
    'XSCKD-20261023-0002', 'XSCKD-20261023-0002-R', 'XSTHD-20261024-0001', 'XSTHD-20261024-0001-R',
  ])

  const outDoc = freshOnly['XSCKD-20261023-0002']
  assert.equal(outDoc.remark, 'XSCKD-20261023-0002 备注')
  assert.deepEqual(outDoc.lines, [
    { name: '45505', spec: '400*800', unit: '片', qty: 34, priceCents: 1400, amountCents: 47600, remark: '厨房墙' },
    { name: '运费', spec: '', unit: '', qty: null, priceCents: null, amountCents: 5000, remark: '' },
  ], '出货单：明细 + 费用，合计 = 单据金额')
  assert.deepEqual(freshOnly['XSTHD-20261024-0001'].lines.map(line => [line.qty, line.amountCents]), [[-4, -5600], [null, 1000]],
    '退货单为负；退货单上扣的运费冲减时为正')
  assert.deepEqual(freshOnly['XSCKD-20261023-0002-R'].lines.map(line => [line.qty, line.amountCents]), [[-34, -47600]], '冲出库为负')
  assert.deepEqual(freshOnly['XSTHD-20261024-0001-R'].lines.map(line => [line.qty, line.amountCents]), [[4, 5600]], '冲退货为正')

  /* ── 2. 有老系统库 ── */
  buildHistory(lk361HistoryPathFor(storePath))
  const docs = getDebtLedgerStatementDocs(db, storePath, ledgerId)
  assert.deepEqual(Object.keys(docs).sort(), [
    'XSCKD-20260712-0005', 'XSCKD-20260801-0003',
    'XSCKD-20261023-0002', 'XSCKD-20261023-0002-R', 'XSHHD-20260905-0001',
    'XSTHD-20260902-0001', 'XSTHD-20261024-0001', 'XSTHD-20261024-0001-R',
  ], '费用流水、查不到的单、进货单、草稿、删掉的流水都不返回')

  assert.deepEqual(docs['XSCKD-20260712-0005'], {
    remark: '订单1896 定金2000',
    lines: [
      { name: 'TF715F065DB', spec: '750*1500', unit: '片', qty: 38, priceCents: 9500, amountCents: 361000, remark: '2、3楼公区' },
      { name: '杂砖', spec: '', unit: '片', qty: 26.5, priceCents: 0, amountCents: 0, remark: '' },
    ],
  }, '老单金额元转分，带明细备注')
  assert.equal(docs['XSCKD-20260801-0003'].remark, '原单', '同号红冲成对时取原单，不取红冲单')
  assert.deepEqual(docs['XSTHD-20260902-0001'].lines.map(line => [line.qty, line.priceCents, line.amountCents]), [[-16, 680, -10880]], '老退货单为负')
  assert.deepEqual(docs['XSHHD-20260905-0001'].lines.map(line => [line.name, line.qty, line.amountCents]), [['A', 4, 20000], ['B', -4, -12000]],
    '换货单换入行为负')

  assert.throws(() => getDebtLedgerStatementDocs(db!, storePath, 9999), /账本不存在/)
  console.log('debt-statement tests passed')
} finally {
  closeLk361HistoryConnections()
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
