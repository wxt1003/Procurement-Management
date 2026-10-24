/**
 * 老系统（lk361）单据查询：只读历史库 `<门店库名>.lk361.db`。
 *
 * 守住的约束：
 * · 没有历史库的门店：状态不可用、按钮张数为 null，查询接口 404
 * · 红冲单默认不列，原单照常列；分段计数和列表用同一组条件
 * · 按开单页匹配：电话（老单写了两个号码也能命中）/ 地址（互相包含、至少 6 个字）/ 客户名（「零售」不算），
 *   任一命中即可并标出命中项；匹配条件都太短时不能退化成「全部」
 * · 搜索按老编号 / 货号；明细带老系统的明细备注
 * · 新系统商品 → 老商品按编号文字对（不分大小写），不用导入时记的 id 对照（库重建后对不上）
 * · 没有「看成本」权限：看不到进货单、成本价，价格史里也没有进货
 * · 价格史：这位客户买得早、不在最近 200 条里也能取到「上次价格」
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { createGoods, createSupplier, createUser, ensureDefaultOrganization, openAppDatabase, type AppDatabase } from './db'
import {
  closeLk361HistoryConnections,
  countLegacyMatches,
  getLegacyBill,
  getLegacyGoodsDetail,
  getLegacyGoodsPrices,
  getLegacyStatus,
  legacyGoodsForNew,
  listLegacyBills,
  listLegacyGoodsCatalog,
  lk361HistoryPathFor,
  searchLegacyGoods,
} from './db/lk361History'
import { requestContextStore } from './requestContext'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-lk361-history-'))
let db: AppDatabase | null = null

/** 与 lk361/lk361_history_export.py 的 SCHEMA 一致（只建用到的列） */
function buildHistory(file: string) {
  const h = new Database(file)
  h.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE bill (id INTEGER PRIMARY KEY, type INTEGER NOT NULL, code TEXT NOT NULL, date TEXT NOT NULL,
      post_time TEXT NOT NULL DEFAULT '', red INTEGER NOT NULL DEFAULT 0, partner TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', phone_digits TEXT NOT NULL DEFAULT '',
      addr TEXT NOT NULL DEFAULT '', addr_norm TEXT NOT NULL DEFAULT '', remark TEXT NOT NULL DEFAULT '',
      employee TEXT NOT NULL DEFAULT '', creator TEXT NOT NULL DEFAULT '', store TEXT NOT NULL DEFAULT '',
      settled TEXT NOT NULL DEFAULT '', qty REAL NOT NULL DEFAULT 0, amount REAL NOT NULL DEFAULT 0,
      goods_summary TEXT NOT NULL DEFAULT '', line_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE line (bill_id INTEGER NOT NULL, body INTEGER NOT NULL, line_no INTEGER NOT NULL, gid INTEGER,
      name TEXT NOT NULL DEFAULT '', gcode TEXT NOT NULL DEFAULT '', spec TEXT NOT NULL DEFAULT '',
      brand TEXT NOT NULL DEFAULT '', pattern TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT '',
      qty REAL NOT NULL DEFAULT 0, price REAL, discount REAL, money REAL, cost REAL, cost_money REAL,
      remark TEXT NOT NULL DEFAULT '', PRIMARY KEY (bill_id, body, line_no));
    CREATE TABLE goods (gid INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', gcode TEXT NOT NULL DEFAULT '',
      spec TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT '');
  `)
  h.prepare(`INSERT INTO meta VALUES ('bill_count', '7'), ('first_date', '2020-01-01'), ('last_date', '2026-10-16'), ('exported_at', '2026-10-21 12:00:00'), ('source', 'lk361')`).run()
  const bill = h.prepare(`INSERT INTO bill (id, type, code, date, red, partner, contact, phone, phone_digits, addr, addr_norm, amount, qty)
    VALUES (@id, @type, @code, @date, @red, @partner, @contact, @phone, @digits, @addr, @norm, @amount, @qty)`)
  const add = (id: number, type: number, date: string, o: Partial<{ red: number; partner: string; contact: string; phone: string; addr: string }> = {}) => bill.run({
    id, type, code: `B${id}`, date, red: o.red ?? 0, partner: o.partner ?? '零售', contact: o.contact ?? '',
    phone: o.phone ?? '', digits: (o.phone ?? '').match(/\d+/g)?.join(' ') ?? '',
    addr: o.addr ?? '', norm: (o.addr ?? '').replace(/\s+/g, ''), amount: 100, qty: 1,
  })
  add(1, 601, '2026-05-10', { contact: '夏女士', phone: '13883660319', addr: '中央公园懿颂5栋3单元1-2' })
  add(2, 601, '2026-01-20', { contact: '夏女士', addr: '中交中央公园 懿颂5栋3单元1-2' }) // 只有地址，写法多了「中交」
  add(3, 602, '2026-05-11', { contact: '何老师', phone: '15683700725/15178782707' })
  add(4, 601, '2026-10-16', { red: 1 })
  add(5, 602, '2026-10-16', { red: 2 })
  add(6, 501, '2026-10-15', { partner: '入库' })
  add(7, 601, '2022-03-01', { partner: '鱼洞1+1' })
  const line = h.prepare(`INSERT INTO line (bill_id, body, line_no, gid, name, gcode, qty, price, money, cost, cost_money, unit)
    VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, '片')`)
  line.run(1, 0, 900, '715TEX', '18.9.30.3', 10, 110, 1100, 95, 950)
  line.run(1, 1, 901, '4817', 'CL.25.11.34', 5, 15, 75, 9, 45)
  line.run(6, 0, 900, '715TEX', '18.9.30.3', 50, 95, 4750, 95, 4750)
  h.prepare(`INSERT INTO goods VALUES (900, '715TEX', '18.9.30.3', '', '', '桶'), (901, '4817', 'CL.25.11.34', '400*800', '', '片')`).run()
  // 夏女士之后又有 220 条别人买 715TEX 的出库：她那次排在最近 200 条之外
  for (let i = 0; i < 220; i += 1) {
    const id = 1000 + i
    add(id, 601, `2026-0${6 + Math.floor(i / 60)}-${String(1 + (i % 28)).padStart(2, '0')}`, { contact: `客户${i}` })
    line.run(id, 0, 900, '715TEX', '18.9.30.3', 1, i === 0 ? 0 : 100, 100, 95, 95)
  }
  return h
}

try {
  db = openAppDatabase(path.join(tempDir, 'store.db'))
  const storePath = path.join(tempDir, 'store.db')

  /* ── 1. 没有历史库 ── */
  assert.equal(getLegacyStatus(storePath).available, false)
  assert.equal(countLegacyMatches(db, storePath, { phone: '13883660319' }), null, '没有历史库时按钮张数为 null')
  assert.throws(() => listLegacyBills(db!, storePath, {}), (error: any) => error.statusCode === 404)

  const supplier = createSupplier(db, { name: '德高', type: '辅料' } as any)
  const goods = createGoods(db, { code: '715tex', spec: '', unit: '桶', supplierId: supplier.id } as any)
  const h = buildHistory(lk361HistoryPathFor(storePath))
  h.prepare(`UPDATE line SET remark = '客户自提' WHERE bill_id = 1 AND line_no = 0`).run()
  h.close()

  /* ── 2. 状态与默认列表 ── */
  const status = getLegacyStatus(storePath)
  assert.equal(status.available, true)
  assert.equal(status.lastDate, '2026-10-16')
  const all = listLegacyBills(db, storePath, { pageSize: 200 })
  assert.ok(!all.rows.some(row => row.id === 5), '红冲单默认不列')
  assert.ok(all.rows.some(row => row.id === 4 && row.red === 1), '被红冲的原单照常列')
  assert.equal(all.segmentCounts.all, all.total)
  assert.equal(all.segmentCounts.in, 1)
  assert.equal(listLegacyBills(db, storePath, { showRed: true }).total, all.total + 1)
  assert.equal(listLegacyBills(db, storePath, { segment: 'ret' }).total, 1)
  assert.throws(() => listLegacyBills(db!, storePath, { from: '2026/1/1' }), /日期格式/)

  /* ── 3. 按开单页匹配 ── */
  const xia = listLegacyBills(db, storePath, { phone: '13883660319', addr: '中央公园懿颂5栋3单元1-2' })
  assert.deepEqual(xia.rows.map(row => [row.id, row.hits]), [[1, ['phone', 'addr']], [2, ['addr']]], '地址写法多了前缀也能匹配')
  assert.deepEqual(listLegacyBills(db, storePath, { phone: '138-8366-0319 / 023' }).rows.map(row => row.id), [1], '收货电话带分隔符')
  assert.deepEqual(listLegacyBills(db, storePath, { phone: '15178782707' }).rows.map(row => row.id), [3], '老单写了两个号码')
  assert.deepEqual(listLegacyBills(db, storePath, { cust: '鱼洞1+1' }).rows.map(row => row.id), [7])
  assert.equal(listLegacyBills(db, storePath, { cust: '零售' }).total, 0, '「零售」不当客户名匹配，也不退化成全部')
  assert.equal(listLegacyBills(db, storePath, { addr: '懿颂' }).total, 0, '地址太短不匹配')
  assert.equal(countLegacyMatches(db, storePath, { phone: '13883660319', addr: '中央公园懿颂5栋3单元1-2' }), 2)
  assert.equal(countLegacyMatches(db, storePath, {}), 0)

  /* ── 4. 搜索与详情 ── */
  assert.ok(listLegacyBills(db, storePath, { search: '715TEX', to: '2026-05-31' }).rows.some(row => row.id === 1), '按老编号搜到老单')
  assert.ok(listLegacyBills(db, storePath, { search: 'CL.25' }).rows.some(row => row.id === 1), '按货号搜')
  const detail = getLegacyBill(db, storePath, 1)
  assert.equal(detail.lines[0].remark, '客户自提', '明细带备注')
  assert.ok(!('newCode' in detail.lines[0]), '不再给新系统编号')
  assert.equal(detail.lines[0].cost, 95)
  assert.deepEqual(searchLegacyGoods(storePath, '715tex').map(g => g.gid), [900])
  assert.deepEqual(legacyGoodsForNew(db, storePath, [goods.id]).map(g => [g.gid, g.goodsId]), [[900, goods.id]], '按编号对上，不分大小写')

  /* ── 5. 价格史 ── */
  const prices = getLegacyGoodsPrices(db, storePath, 900, { phone: '13883660319' })
  assert.equal(prices.lastForCustomer?.billId, 1, '这位客户在最近 200 条之外也能取到上次价格')
  assert.equal(prices.lastForCustomer?.price, 110)
  assert.deepEqual(prices.recentRange && [prices.recentRange.min, prices.recentRange.count], [100, 10], '区间不含 0 元')
  assert.ok(prices.rows.some(row => row.type === 501), '有成本权限时含进货')

  /* ── 6. 没有「看成本」权限 ── */
  const org = ensureDefaultOrganization(db)
  const staff = createUser(db, { username: 'xiaocai', displayName: '蔡蔡', organizationId: org.id, isSystemAdmin: false }, 'scrypt$fake$hash')
  requestContextStore.run({ currentUser: { id: staff.id, username: 'xiaocai', displayName: '蔡蔡' } }, () => {
    const page = listLegacyBills(db!, storePath, { pageSize: 200 })
    assert.equal(page.canViewCost, false)
    assert.equal(page.segmentCounts.in, 0)
    assert.ok(!page.rows.some(row => row.type === 501), '看不到进货单')
    assert.throws(() => getLegacyBill(db!, storePath, 6), (error: any) => error.statusCode === 404)
    assert.equal(getLegacyBill(db!, storePath, 1).lines[0].cost, null, '成本价脱敏')
    const staffPrices = getLegacyGoodsPrices(db!, storePath, 900, {})
    assert.ok(!staffPrices.rows.some(row => row.type === 501 || row.cost !== null), '价格史里没有进货和成本')
  })

  /* ── 7. 商品查询（「老系统单据 → 商品」页签） ── */
  assert.equal(listLegacyGoodsCatalog(db, storePath, {}).catalogReady, false, '旧版导出没有商品档案：页面提示重新导出')
  assert.throws(() => getLegacyGoodsDetail(db!, storePath, 900), (error: any) => error.code === 'LEGACY_CATALOG_MISSING')
  closeLk361HistoryConnections()
  const hc = new Database(lk361HistoryPathFor(storePath))
  for (const column of [
    "brief TEXT NOT NULL DEFAULT ''", "category TEXT NOT NULL DEFAULT ''", "pack_unit TEXT NOT NULL DEFAULT ''", 'pack_qty REAL',
    "location TEXT NOT NULL DEFAULT ''", "maker TEXT NOT NULL DEFAULT ''", "memo TEXT NOT NULL DEFAULT ''",
    'stopped INTEGER NOT NULL DEFAULT 0', 'stock_qty REAL', "created_at TEXT NOT NULL DEFAULT ''", "colors TEXT NOT NULL DEFAULT ''",
    "first_in_date TEXT NOT NULL DEFAULT ''", "last_in_date TEXT NOT NULL DEFAULT ''", 'last_in_price REAL',
    "last_sale_date TEXT NOT NULL DEFAULT ''", 'last_sale_price REAL', 'sale_qty REAL',
    'bill_count INTEGER NOT NULL DEFAULT 0', "last_bill_date TEXT NOT NULL DEFAULT ''",
  ]) hc.exec(`ALTER TABLE goods ADD COLUMN ${column}`)
  hc.prepare(`UPDATE goods SET category = '辅料', pack_unit = '箱', pack_qty = 4, maker = '德高', stock_qty = 12, colors = 'A1,B2',
    last_in_date = '2026-10-15', last_in_price = 95, bill_count = 222, last_bill_date = '2026-10-16' WHERE gid = 900`).run()
  hc.prepare(`UPDATE goods SET stock_qty = -3, bill_count = 1, last_bill_date = '2026-05-10' WHERE gid = 901`).run()
  // 档案里有、单据里没出现过的商品
  hc.prepare(`INSERT INTO goods (gid, name, gcode, category, stock_qty, stopped) VALUES (902, 'ZZ01', 'ZZ.1', '瓷片类', 0, 1)`).run()
  hc.close()

  const gidsOf = (query: Parameters<typeof listLegacyGoodsCatalog>[2]) => listLegacyGoodsCatalog(db!, storePath, query).rows.map(row => row.gid)
  const catalog = listLegacyGoodsCatalog(db, storePath, {})
  assert.equal(catalog.catalogReady, true)
  assert.deepEqual(catalog.rows.map(row => row.gid), [900, 901, 902], '默认最近有业务的在前，没有单据的排最后')
  const tex = catalog.rows[0]
  assert.equal(tex.brand, '德高', '品牌取 origin 里的中文')
  assert.equal(tex.packText, '1箱=4桶')
  assert.deepEqual(tex.colors, ['A1', 'B2'])
  assert.equal(tex.lastInPrice, 95)
  assert.deepEqual(catalog.categories.map(c => `${c.name}:${c.count}`).sort(), ['瓷片类:1', '辅料:1', '（未分类）:1'].sort(),
    '分类带计数，分类为空的叫「（未分类）」')
  assert.deepEqual(gidsOf({ category: '（未分类）' }), [901])
  assert.deepEqual(gidsOf({ stock: 'nonzero' }), [900, 901])
  assert.deepEqual(gidsOf({ stock: 'negative' }), [901])
  assert.deepEqual(gidsOf({ used: '0' }), [902])
  assert.deepEqual(gidsOf({ search: 'b2' }), [900], '按色号搜')
  assert.deepEqual(gidsOf({ search: '德高' }), [900], '按品牌搜')
  assert.deepEqual(gidsOf({ sort: 'stock_asc' }), [901, 902, 900], '结存从少到多：负库存最前')
  assert.deepEqual(gidsOf({ sort: 'bills' }), [900, 901, 902])
  assert.equal(listLegacyGoodsCatalog(db, storePath, { stock: 'nonzero' }).categories.reduce((n, c) => n + c.count, 0), 2,
    '分类计数跟着别的筛选走')

  const texDetail = getLegacyGoodsDetail(db, storePath, 900)
  assert.deepEqual(texDetail.colorStats.map(c => [c.color, c.inQty, c.saleQty]), [['', 50, 230]], '色号汇总：净进货 / 净销售，只算正常单')
  assert.equal(texDetail.lines.length, 200, '明细最多 200 行')
  assert.equal(texDetail.lastInDate, '2026-10-15')
  assert.equal(getLegacyGoodsDetail(db, storePath, 902).lines.length, 0)
  assert.throws(() => getLegacyGoodsDetail(db!, storePath, 999), (error: any) => error.statusCode === 404)

  requestContextStore.run({ currentUser: { id: staff.id, username: 'xiaocai', displayName: '蔡蔡' } }, () => {
    const staffCatalog = listLegacyGoodsCatalog(db!, storePath, {})
    assert.equal(staffCatalog.canViewCost, false)
    assert.ok(staffCatalog.rows.every(row => row.lastInPrice === null), '没有成本权限看不到最近进价')
    const staffDetail = getLegacyGoodsDetail(db!, storePath, 900)
    assert.equal(staffDetail.colorStats[0].inQty, null, '色号汇总里没有进货数')
    assert.ok(!staffDetail.lines.some(line => line.type === 501), '明细里没有进货单')
    assert.equal(staffDetail.lastInDate, '')
  })

  console.log('lk361 history tests passed')
} finally {
  closeLk361HistoryConnections()
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
