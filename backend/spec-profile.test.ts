import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  createGoods,
  createPurchase,
  createPurchaseOrder,
  createSpecProfile,
  deleteSpecProfile,
  getGoods,
  getPurchaseOrder,
  getPurchases,
  getSpecProfiles,
  getSpecSizeCoverage,
  openAppDatabase,
  setDefaultSpecProfile,
  updateGoods,
  updatePurchase,
  updatePurchaseOrder,
  updateSpecProfile,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-spec-profile-'))
let db: AppDatabase | null = null

/** getGoods 的返回类型是「数组 | 分页结果」的联合，不传分页时拿到的是数组。 */
function goodsByCode(database: AppDatabase, code: string) {
  const result = getGoods(database, { code })
  assert.ok(Array.isArray(result), 'getGoods 不带分页参数时应返回数组')
  assert.ok(result.length > 0, `没有找到编号 ${code}`)
  return result[0]
}

function expectValidationError(action: () => unknown, fragment: string) {
  assert.throws(action, error => {
    assert.match((error as Error).message, new RegExp(fragment))
    return true
  })
}

try {
  db = openAppDatabase(path.join(tempDir, 'test.db'))

  // ── 建表与加列 ──────────────────────────────────────────────────────
  const profileColumns = new Set(
    (db.prepare('PRAGMA table_info(goods_spec_profiles)').all() as Array<{ name: string }>).map(c => c.name),
  )
  for (const column of ['size_text', 'spec_unit', 'pieces_per_box', 'weight_per_box', 'is_default', 'remark']) {
    assert.ok(profileColumns.has(column), `goods_spec_profiles 缺列：${column}`)
  }
  const goodsColumns = new Set(
    (db.prepare('PRAGMA table_info(goods)').all() as Array<{ name: string }>).map(c => c.name),
  )
  assert.ok(goodsColumns.has('spec_id'))
  const purchaseColumns = new Set(
    (db.prepare('PRAGMA table_info(purchase_records)').all() as Array<{ name: string }>).map(c => c.name),
  )
  assert.ok(purchaseColumns.has('spec_unit'))

  // 新列的索引不能沿用已被 goods(spec, id DESC) 占掉的 idx_goods_spec_id
  const specRefIndex = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_goods_spec_ref'")
    .get() as { sql?: string } | undefined
  assert.match(String(specRefIndex?.sql ?? ''), /goods\s*\(\s*spec_id\s*\)/)

  // ── 规格 CRUD ───────────────────────────────────────────────────────
  const fourPiece = createSpecProfile(db, {
    sizeText: '600x600', specUnit: 'mm', piecesPerBox: 4, weightPerBox: 28,
  })
  // 该尺寸的第一条自动成为默认，否则 spec_id = 0 的编号会全部解析不到规格
  assert.equal(fourPiece.isDefault, true)

  const fivePiece = createSpecProfile(db, {
    sizeText: '600x600', specUnit: 'mm', piecesPerBox: 5, weightPerBox: 30,
  })
  // 同尺寸的第二条不抢默认
  assert.equal(fivePiece.isDefault, false)

  // 三元组重复要被拦下，而不是撞唯一索引报 SQLite 错
  expectValidationError(
    () => createSpecProfile(db!, { sizeText: '600x600', piecesPerBox: 4, weightPerBox: 28 }),
    '规格已存在',
  )
  // 片/箱必须一次填完：DEFAULT 0 的空壳记录会撞 idx_spec_profile_triple
  expectValidationError(() => createSpecProfile(db!, { sizeText: '800x800' }), '每箱片数必须大于 0')
  expectValidationError(() => createSpecProfile(db!, { sizeText: '', piecesPerBox: 4 }), '规格尺寸不能为空')
  // 重量可以留空（当前只展示）
  const noWeight = createSpecProfile(db, { sizeText: '800x800', piecesPerBox: 3 })
  assert.equal(noWeight.weightPerBox, 0)

  // 设默认要在事务里先清后置，否则部分唯一索引会在中间态抛错
  setDefaultSpecProfile(db, fivePiece.id)
  const afterSetDefault = getSpecProfiles(db, { sizeText: '600x600' })
  assert.deepEqual(
    afterSetDefault.filter(p => p.isDefault).map(p => p.id),
    [fivePiece.id],
  )
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM goods_spec_profiles WHERE size_text = '600x600' AND is_default = 1")
      .get() as { n: number }).n,
    1,
  )

  updateSpecProfile(db, fourPiece.id, { weightPerBox: 29 })
  assert.equal(getSpecProfiles(db, { sizeText: '600x600' }).find(p => p.id === fourPiece.id)?.weightPerBox, 29)
  // 改成和同尺寸另一条完全相同的换算，也要被拦下
  expectValidationError(
    () => updateSpecProfile(db!, fourPiece.id, { piecesPerBox: 5, weightPerBox: 30 }),
    '规格已存在',
  )

  // ── goods.spec_id 的绑定与释放 ──────────────────────────────────────
  const followsDefault = createGoods(db, { code: 'A-1', spec: '600x600', specUnit: 'mm', unit: '箱', price: 50 })
  // 不传 specId 就是 0 —— 跟随该尺寸的默认规格，没有一次性回填
  assert.equal(followsDefault.specId, 0)

  const boundGoods = updateGoods(db, followsDefault.id, { specId: fourPiece.id })
  assert.equal(boundGoods.specId, fourPiece.id)
  // 改默认不影响人工显式绑定
  setDefaultSpecProfile(db, fourPiece.id)
  setDefaultSpecProfile(db, fivePiece.id)
  assert.equal(goodsByCode(db, 'A-1').specId, fourPiece.id)

  // 删规格：绑定它的编号退回「跟随默认」，不留悬空引用
  deleteSpecProfile(db, fourPiece.id)
  assert.equal(goodsByCode(db, 'A-1').specId, 0)
  // 删掉的是默认时，同尺寸剩下的一条顶上来，尺寸不会失去默认
  deleteSpecProfile(db, fivePiece.id)
  const rebuilt = createSpecProfile(db, { sizeText: '600x600', piecesPerBox: 4, weightPerBox: 28 })
  const second = createSpecProfile(db, { sizeText: '600x600', piecesPerBox: 6, weightPerBox: 33 })
  setDefaultSpecProfile(db, second.id)
  deleteSpecProfile(db, second.id)
  assert.equal(getSpecProfiles(db, { sizeText: '600x600' }).find(p => p.id === rebuilt.id)?.isDefault, true)

  // ── 补资料工作队列：每个尺寸覆盖多少编号、配了几条箱规 ──────────────
  createGoods(db, { code: 'COV-1', spec: '600x600', unit: '箱', price: 1 })
  createGoods(db, { code: 'COV-2', spec: '600x600', unit: '箱', price: 1 })
  createGoods(db, { code: 'COV-3', spec: '900x900', unit: '箱', price: 1 })
  createGoods(db, { code: 'COV-4', spec: '   ', unit: '箱', price: 1 })
  {
    const cover = getSpecSizeCoverage(db)
    const bySize = new Map(cover.map(item => [item.sizeText, item]))
    // 600x600 有 A-1 + COV-1 + COV-2 三个编号，且已经配了一条箱规
    assert.equal(bySize.get('600x600')?.goodsCount, 3)
    assert.equal(bySize.get('600x600')?.profileCount, 1)
    // 900x900 还没配换算——这类尺寸就是待办队列
    assert.equal(bySize.get('900x900')?.goodsCount, 1)
    assert.equal(bySize.get('900x900')?.profileCount, 0)
    // 空白规格不进队列，否则队列里会挂一条没法处理的空行
    assert.equal(bySize.has('   '), false)
    assert.equal(bySize.has(''), false)
    // 覆盖编号多的排前面，补资料先从收益最大的做
    assert.ok((cover[0]?.goodsCount ?? 0) >= (cover[cover.length - 1]?.goodsCount ?? 0))
  }

  // ── purchase_records.spec_unit 快照 ─────────────────────────────────
  const snapGoods = createGoods(db, { code: 'B-1', spec: '800x800', specUnit: 'mm', unit: '箱', price: 60 })
  const direct = createPurchase(db, {
    date: '2026-09-07', goodsId: snapGoods.id, code: 'B-1', spec: '800x800', unit: '箱',
    qty: 10, supplierId: 0, supplierName: '李老板', price: 60,
  })
  assert.equal(direct.specUnit, 'mm')

  const order = createPurchaseOrder(db, {
    date: '2026-09-07', supplierId: 0, supplierName: '李老板',
    items: [{ goodsId: snapGoods.id, code: 'B-1', spec: '800x800', unit: '箱', qty: 20, price: 60 }],
  })
  assert.equal(order.items[0].specUnit, 'mm')

  // 改商品档案后，历史单据的规格单位不再跟着变
  updateGoods(db, snapGoods.id, { specUnit: 'cm' })
  assert.equal(getPurchases(db, {}).rows.find(r => r.id === direct.id)?.specUnit, 'mm')
  assert.equal(getPurchaseOrder(db, order.id).items[0].specUnit, 'mm')
  // 但商品档案自己是新值，说明快照没有反向污染主数据
  assert.equal(goodsByCode(db, 'B-1').specUnit, 'cm')

  // 编辑单据时换了编号，快照跟着新商品重取
  const otherGoods = createGoods(db, { code: 'C-1', spec: '300x600', specUnit: 'inch', unit: '箱', price: 20 })
  const moved = updatePurchase(db, direct.id, { goodsId: otherGoods.id, code: 'C-1' })
  assert.equal(moved.specUnit, 'inch')
  // 编号查不到商品（goodsId = 0）时存空串，与这一列上线前 LEFT JOIN 取到 NULL 的表现一致
  assert.equal(updatePurchase(db, direct.id, { goodsId: 0, code: '手填' }).specUnit, '')

  const editedOrder = updatePurchaseOrder(db, order.id, {
    date: '2026-09-07', supplierId: 0, supplierName: '李老板',
    items: [{
      id: order.items[0].id, goodsId: otherGoods.id, code: 'C-1', spec: '300x600', unit: '箱', qty: 20, price: 60,
    }],
  })
  assert.equal(editedOrder.items[0].specUnit, 'inch')

  // 阶段 4a 要用的解析入口：单据带出编号当前绑定的规格 id，而不是按 spec 文本猜
  updateGoods(db, otherGoods.id, { specId: rebuilt.id })
  assert.equal(getPurchaseOrder(db, order.id).items[0].goodsSpecId, rebuilt.id)

  db.close()
  db = null

  // ── 存量库迁移：老 schema 打开后加列并回填快照 ──────────────────────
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
    INSERT INTO goods (id, code, spec, spec_unit, unit) VALUES (7, 'OLD-1', '600x600', 'mm', '箱');
    INSERT INTO purchase_records (id, date, goods_id, code, spec, unit, qty)
      VALUES (1, '2026-01-01', 7, 'OLD-1', '600x600', '箱', 5);
    INSERT INTO purchase_records (id, date, goods_id, code, spec, unit, qty)
      VALUES (2, '2026-01-02', 0, '手填编号', '600x600', '箱', 3);
  `)
  legacy.close()

  const migrated = openAppDatabase(legacyPath)
  const migratedGoodsColumns = new Set(
    (migrated.prepare('PRAGMA table_info(goods)').all() as Array<{ name: string }>).map(c => c.name),
  )
  // 建表 SQL 对存量库不生效，这一列只能靠 COLUMN_MIGRATIONS 加上
  assert.ok(migratedGoodsColumns.has('spec_id'))

  const backfilled = migrated.prepare('SELECT id, spec_unit FROM purchase_records ORDER BY id')
    .all() as Array<{ id: number; spec_unit: string }>
  // 能对上商品的历史行冻结成当时能拿到的最好近似
  assert.equal(backfilled.find(r => r.id === 1)?.spec_unit, 'mm')
  // goods_id = 0 的行没得可填，保持空串
  assert.equal(backfilled.find(r => r.id === 2)?.spec_unit, '')

  // 回填只填空值：改了商品档案再迁移一次，已有快照不许被覆盖
  migrated.prepare("UPDATE goods SET spec_unit = 'cm' WHERE id = 7").run()
  migrated.close()
  const remigrated = openAppDatabase(legacyPath)
  assert.equal(
    (remigrated.prepare('SELECT spec_unit FROM purchase_records WHERE id = 1').get() as { spec_unit: string }).spec_unit,
    'mm',
  )
  remigrated.close()

  console.log('规格实体表、spec_unit 快照与存量库迁移测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
