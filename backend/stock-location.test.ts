/**
 * 批次的库位分布（db/stockLocation.ts，2026-10-23）。
 *
 * 守住的约束：
 * · 同色号入到不同库位分开记，结存总数不变
 * · 入库没选库位：放进最近进货的那一处；从没记过库位的留在「未指定」
 * · 出库先扣未指定的，再先进先出；单据指明库位（采购退货 / 红冲按原入库行）先扣那一处
 * · 各库位之和永远不超过结存
 * · 老库升级：stock_batch_locations 的库位连同当前结存搬进分布表，旧表删掉
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  addStorageLocation,
  createGoods,
  createSupplier,
  getDefaultWarehouseId,
  getLocationSplits,
  openAppDatabase,
  postStockMovement,
  type AppDatabase,
} from './db'
import Database from 'better-sqlite3'
import { migrateBatchLocationsToSplits } from './db/stockLocation'
import { relaxSalesItemUniqueness } from './db/migrations'
import { tableExists } from './db/core'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-location-'))
let db: AppDatabase | null = null

try {
  db = openAppDatabase(path.join(tempDir, 'location.db'))
  const database = db
  const wh = getDefaultWarehouseId(database)
  const supplier = createSupplier(database, { name: '库位测试厂', type: '厂家' })
  const tile = createGoods(database, { code: 'LOC-1', brand: '', spec: '600*1200', unit: '片', price: 50, supplierId: supplier.id })
  for (const name of ['A区', 'B区', 'C区']) addStorageLocation(database, name)

  let line = 0
  const move = (qty: number, location?: string, color = 'K1') => postStockMovement(database, {
    date: '2026-10-23', type: qty > 0 ? 'PURCHASE_IN' : 'SALES_OUT', goodsId: tile.id, colorCode: color,
    qty, warehouseId: wh, sourceType: 'test', sourceLineId: ++line, location,
  })
  const splits = (color = 'K1') => getLocationSplits(database, tile.id, color, wh)
  const sum = (color = 'K1') => splits(color).reduce((total, split) => total + split.qty, 0)

  /* ── 没记过库位的货是「未指定」；之后指定了库位的另记一处 ── */
  move(10)
  assert.deepEqual(splits(), [{ location: '', qty: 10 }], '从没记过库位')
  move(30, 'A区')
  move(20, 'B区')
  assert.deepEqual(splits(), [{ location: 'A区', qty: 30 }, { location: 'B区', qty: 20 }, { location: '', qty: 10 }])

  /* ── 没选库位的入库放进最近进货的那一处（B区） ── */
  move(5)
  assert.deepEqual(splits(), [{ location: 'A区', qty: 30 }, { location: 'B区', qty: 25 }, { location: '', qty: 10 }])

  /* ── 出库：先扣未指定的，再先进先出 ── */
  assert.deepEqual(move(-15).locationSplits, [{ location: '', qty: 10 }, { location: 'A区', qty: 5 }])
  assert.deepEqual(splits(), [{ location: 'A区', qty: 25 }, { location: 'B区', qty: 25 }])

  /* ── 指明库位的出库先扣那一处（采购退货 / 红冲按原入库行） ── */
  assert.deepEqual(move(-30, 'B区').locationSplits, [{ location: 'B区', qty: 25 }, { location: 'A区', qty: 5 }])
  assert.deepEqual(splits(), [{ location: 'A区', qty: 20 }])

  /* ── 卖超（负库存）：各库位扣空，之和不超过结存 ── */
  move(-25)
  assert.deepEqual(splits(), [{ location: 'A区', qty: -5 }], '出完后记住最后那一处，数量显示结存')
  move(8)
  assert.deepEqual(splits(), [{ location: 'A区', qty: 3 }], '补货没选库位放回记住的那一处')
  assert.equal(sum(), 3)

  /* ── 老库升级：旧表的库位连同当前结存搬过来，旧表删掉 ── */
  move(12, undefined, 'OLD')
  database.prepare('DELETE FROM stock_location_balances WHERE goods_id = ? AND color_code = ?').run(tile.id, 'OLD')
  database.exec(`
    CREATE TABLE stock_batch_locations (
      goods_id INTEGER NOT NULL, color_code TEXT NOT NULL, warehouse_id INTEGER NOT NULL,
      location TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (goods_id, color_code, warehouse_id)
    )
  `)
  database.prepare(`INSERT INTO stock_batch_locations VALUES (?, 'OLD', ?, 'C区', '2026-10-01 08:00:00')`).run(tile.id, wh)
  migrateBatchLocationsToSplits(database)
  assert.deepEqual(splits('OLD'), [{ location: 'C区', qty: 12 }], '原来记的库位，当前结存整个记在那儿')
  assert.equal(tableExists(database, 'stock_batch_locations'), false, '旧表删掉')
  migrateBatchLocationsToSplits(database)
  assert.deepEqual(splits('OLD'), [{ location: 'C区', qty: 12 }], '再跑一次不出错')

  /* ── 老库升级：销售明细的唯一约束放宽到含库位，退货记录（外键 CASCADE）一行不丢 ── */
  const legacy = new Database(path.join(tempDir, 'legacy-items.db'))
  try {
    legacy.pragma('foreign_keys = ON')
    legacy.exec(`
      CREATE TABLE sales_orders (id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS sales_order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        goods_id INTEGER NOT NULL,
        color_code TEXT NOT NULL DEFAULT 'DF',
        qty REAL NOT NULL DEFAULT 0,
        FOREIGN KEY (order_id) REFERENCES sales_orders(id) ON DELETE CASCADE,
        UNIQUE (order_id, goods_id, color_code)
      );
      CREATE TABLE sales_return_sources (
        return_item_id INTEGER NOT NULL, source_order_id INTEGER NOT NULL,
        FOREIGN KEY (return_item_id) REFERENCES sales_order_items(id) ON DELETE CASCADE
      );
      ALTER TABLE sales_order_items ADD COLUMN cost_amount_cents INTEGER;
      INSERT INTO sales_orders (id) VALUES (1), (2);
      INSERT INTO sales_order_items (order_id, goods_id, color_code, qty, cost_amount_cents) VALUES (1, 7, 'K1', 3, 900), (2, 7, 'K1', 1, 300);
      INSERT INTO sales_return_sources VALUES (2, 1);
      -- 和销售明细不相干的表里早就有的悬空引用：换表只核对牵涉的表，不能因为它升级失败
      CREATE TABLE quotes (id INTEGER PRIMARY KEY);
      CREATE TABLE quote_items (id INTEGER PRIMARY KEY, quote_id INTEGER NOT NULL, FOREIGN KEY (quote_id) REFERENCES quotes(id));
      PRAGMA foreign_keys = OFF;
      INSERT INTO quote_items (quote_id) VALUES (999);
      PRAGMA foreign_keys = ON;
    `)
    relaxSalesItemUniqueness(legacy as unknown as AppDatabase)
    const items = legacy.prepare('SELECT id, qty, cost_amount_cents, location FROM sales_order_items ORDER BY id').all()
    assert.deepEqual(items, [
      { id: 1, qty: 3, cost_amount_cents: 900, location: '' },
      { id: 2, qty: 1, cost_amount_cents: 300, location: '' },
    ], '数据和后来 ALTER 加的列原样保留，补上库位列')
    assert.equal((legacy.prepare('SELECT COUNT(*) AS n FROM sales_return_sources').get() as { n: number }).n, 1, '退货来源没被级联删掉')
    assert.equal(Number(legacy.pragma('foreign_keys', { simple: true })), 1, '外键开回来了')
    legacy.prepare("INSERT INTO sales_order_items (order_id, goods_id, color_code, qty, location) VALUES (1, 7, 'K1', 2, 'A区')").run()
    legacy.prepare("INSERT INTO sales_order_items (order_id, goods_id, color_code, qty, location) VALUES (1, 7, 'K1', 2, 'A区')").run()
    relaxSalesItemUniqueness(legacy as unknown as AppDatabase)
    assert.equal((legacy.prepare('SELECT COUNT(*) AS n FROM sales_order_items').get() as { n: number }).n, 4, '同一单同色号同库位可以开几行；再跑一次不动')
  } finally {
    legacy.close()
  }

  /* ── 2026-10-23 之后建的库：约束是含库位的四列版，前面隔着注释，同样去掉 ── */
  const relaxed = new Database(path.join(tempDir, 'relaxed-items.db'))
  try {
    relaxed.pragma('foreign_keys = ON')
    relaxed.exec(`
      CREATE TABLE sales_orders (id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS sales_order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        goods_id INTEGER NOT NULL,
        color_code TEXT NOT NULL DEFAULT 'DF',
        qty REAL NOT NULL DEFAULT 0,
        location TEXT NOT NULL DEFAULT '',
        FOREIGN KEY (order_id) REFERENCES sales_orders(id) ON DELETE CASCADE,
        CHECK (qty > 0),
        -- 同一张单里一个 (编号, 色号, 库位) 只能出现一次
        UNIQUE (order_id, goods_id, color_code, location)
      );
      INSERT INTO sales_orders (id) VALUES (1);
      INSERT INTO sales_order_items (order_id, goods_id, color_code, qty, location) VALUES (1, 7, 'K1', 3, 'A区');
    `)
    relaxSalesItemUniqueness(relaxed as unknown as AppDatabase)
    relaxed.prepare("INSERT INTO sales_order_items (order_id, goods_id, color_code, qty, location) VALUES (1, 7, 'K1', 2, 'A区')").run()
    assert.equal((relaxed.prepare('SELECT COUNT(*) AS n FROM sales_order_items').get() as { n: number }).n, 2, '四列版约束也去掉了，数据保留')
    assert.throws(
      () => relaxed.prepare("INSERT INTO sales_order_items (order_id, goods_id, color_code, qty, location) VALUES (1, 7, 'K1', 0, '')").run(),
      /CHECK/, '别的约束原样保留',
    )
  } finally {
    relaxed.close()
  }

  console.log('批次库位分布测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
