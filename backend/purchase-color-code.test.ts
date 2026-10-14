import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  createGoods,
  createSupplier,
  createPurchase,
  createPurchaseOrder,
  getPurchaseOrder,
  getPurchases,
  openAppDatabase,
  updatePurchase,
  openPurchaseOrder,
  updatePurchaseOrder,
  type AppDatabase,
} from './db'

/**
 * 色号（批次号）落在 purchase_records 上。
 *
 * 色号是**这一笔进货的事实**，不是商品档案的属性：同一个编号不同批次色号不同，会有色差。
 * 选填——很多货根本没有色号，留空是常态，任何地方都不许因为它为空而拦下开单。
 *
 * 这份测试盯的是四个写入点（漏一个的症状是「新单据色号为空」，而且要过很久才有人发现）
 * 和存量库加列。**没有回填**：历史单据当时就没记色号，没有任何地方能推断出来，
 * 一律留空——这跟 spec_unit 快照不一样，那个能从商品档案取到当时的最好近似。
 */

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-color-code-'))
let db: AppDatabase | null = null

try {
  db = openAppDatabase(path.join(tempDir, 'test.db'))

  const columns = new Set(
    (db.prepare('PRAGMA table_info(purchase_records)').all() as Array<{ name: string }>).map(c => c.name),
  )
  assert.ok(columns.has('color_code'))

  const goods = createGoods(db, { code: 'A-1', spec: '600x1200', specUnit: 'mm', unit: '片', price: 30 })

  // ── 写入点 1：直发进货 INSERT ────────────────────────────────────────
  const direct = createPurchase(db, {
    date: '2026-09-08', goodsId: goods.id, code: 'A-1', spec: '600x1200', colorCode: 'A2',
    unit: '片', qty: 100, supplierId: 0, supplierName: '张老板', price: 30,
  })
  assert.equal(direct.colorCode, 'A2')
  assert.equal(getPurchases(db, {}).rows.find(r => r.id === direct.id)?.colorCode, 'A2')

  // 选填：不传就是空串，不是 undefined / null（列是 NOT NULL DEFAULT ''）
  const noColor = createPurchase(db, {
    date: '2026-09-08', goodsId: goods.id, code: 'A-1', spec: '600x1200',
    unit: '片', qty: 20, supplierId: 0, supplierName: '张老板', price: 30,
  })
  assert.equal(noColor.colorCode, '')

  // 前后空格要去掉，否则 'A2' 和 'A2 ' 会被当成两个批次
  const padded = createPurchase(db, {
    date: '2026-09-08', goodsId: goods.id, code: 'A-1', spec: '600x1200', colorCode: '  B7  ',
    unit: '片', qty: 5, supplierId: 0, supplierName: '张老板', price: 30,
  })
  assert.equal(padded.colorCode, 'B7')

  // ── 写入点 2：直发进货 UPDATE（动态字段 map）────────────────────────
  assert.equal(updatePurchase(db, direct.id, { colorCode: 'C9' }).colorCode, 'C9')
  // 没传这个字段时不许被清掉——动态 map 只更新传上来的键
  assert.equal(updatePurchase(db, direct.id, { qty: 120 }).colorCode, 'C9')
  // 显式传空串 = 人工清空色号，这是合法操作
  assert.equal(updatePurchase(db, direct.id, { colorCode: '' }).colorCode, '')

  // ── 写入点 3：采购单明细 INSERT ─────────────────────────────────────
  const order = createPurchaseOrder(db, {
    date: '2026-09-08', supplierId: 0, supplierName: '张老板',
    items: [
      { goodsId: goods.id, code: 'A-1', spec: '600x1200', colorCode: 'D1', unit: '片', qty: 200, price: 30 },
      { goodsId: goods.id, code: 'A-1', spec: '600x1200', unit: '片', qty: 50, price: 30 },
    ],
  })
  assert.equal(order.items[0].colorCode, 'D1')
  assert.equal(order.items[1].colorCode, '')
  assert.equal(getPurchaseOrder(db, order.id).items[0].colorCode, 'D1')

  // ── 写入点 4：草稿改色号后开单（已开单的采购单 2026-10-14 起锁定，改明细只能在草稿里）──
  // 草稿必须选供货商
  const draftSupplier = createSupplier(db, { name: '张老板', type: '厂家' })
  const draftOrder = createPurchaseOrder(db, {
    date: '2026-09-08', supplierId: draftSupplier.id, supplierName: '张老板', draft: true,
    items: [{ goodsId: goods.id, code: 'A-1', spec: '600x1200', colorCode: 'D1', unit: '片', qty: 200, price: 30 }],
  })
  updatePurchaseOrder(db, draftOrder.id, {
    date: '2026-09-08', supplierId: draftSupplier.id, supplierName: '张老板',
    items: [
      { goodsId: goods.id, code: 'A-1', spec: '600x1200', colorCode: 'E5', unit: '片', qty: 200, price: 30 },
      { goodsId: goods.id, code: 'A-1', spec: '600x1200', colorCode: 'F6', unit: '片', qty: 50, price: 30 },
    ],
  })
  const edited = openPurchaseOrder(db, draftOrder.id)
  assert.equal(edited.items[0].colorCode, 'E5')
  assert.equal(edited.items[1].colorCode, 'F6')

  db.close()
  db = null

  // ── 存量库：老 schema 打开后加列，历史行留空且不报错 ──────────────────
  const legacyPath = path.join(tempDir, 'legacy.db')
  const legacy = new Database(legacyPath)
  legacy.exec(`
    CREATE TABLE goods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      brand TEXT NOT NULL DEFAULT '',
      spec TEXT NOT NULL DEFAULT '',
      spec_unit TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      supplier_id INTEGER NOT NULL DEFAULT 0,
      price REAL NOT NULL DEFAULT 0,
      remark TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE purchase_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      goods_id INTEGER NOT NULL DEFAULT 0,
      code TEXT NOT NULL DEFAULT '',
      spec TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      qty REAL NOT NULL DEFAULT 0,
      supplier_id INTEGER NOT NULL DEFAULT 0,
      supplier_name TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      stock_status INTEGER NOT NULL DEFAULT 0,
      pay_status INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO purchase_records (id, date, goods_id, code, spec, unit, qty)
      VALUES (1, '2026-01-01', 0, 'OLD-1', '600x600', '箱', 5);
  `)
  legacy.close()

  const migrated = openAppDatabase(legacyPath)
  const migratedColumns = new Set(
    (migrated.prepare('PRAGMA table_info(purchase_records)').all() as Array<{ name: string }>).map(c => c.name),
  )
  // 建表 SQL 对存量库不生效，这一列只能靠 COLUMN_MIGRATIONS 加上
  assert.ok(migratedColumns.has('color_code'))
  assert.equal(
    (migrated.prepare('SELECT color_code FROM purchase_records WHERE id = 1').get() as { color_code: string }).color_code,
    '',
  )
  migrated.close()

  console.log('进货记录色号（批次号）写入点与存量库加列测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
