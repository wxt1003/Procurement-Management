/**
 * 编号合并（db/goodsMerge.ts）与删除商品档案的保护（db/goods.ts）。
 *
 * 守住的约束：
 * · 规格、供货商相同，品牌相同或被合并的为空，才能合并
 * · 转移库存、保留历史：被合并编号记合并调出、保留编号记合并调入，旧流水不动
 * · 色号相同选数量合并：单价按加权平均（目标批次历史入库 + 合并调入）；选新色号：转到新色号、库位跟过去
 * · 被合并档案删除；已发出的报价单改挂；未完成单据（待审核进货、报价单草稿……）先拦下
 * · 自定义编号改名、补品牌；新编号和同供货商的别的编号重名要拦
 * · 进销存汇总里合并单独一列，不算盘盈亏
 * · 合并记录：最新的在前，带被合并编号、批次明细、快照；能按被合并编号搜
 * · 删除商品档案：有库存 / 被单据用着不让删
 * · 老库的 stock_movements 没有合并类型，升级时重建表、数据原样保留
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createGoods,
  createPurchase,
  createSupplier,
  deleteGoods,
  getDefaultWarehouseId,
  getGoodsMergeCandidates,
  getGoodsMergeHistory,
  getStockBalanceQty,
  getStockMovements,
  getStockSummaryReport,
  mergeGoods,
  openAppDatabase,
  postStockMovement,
  previewGoodsMerge,
  type AppDatabase,
} from './db'
import { auditLocationLedger } from './db/stockLocation'
import { getBatchAverageCostCents } from './db/salesCost'
import { upgradeStockMovementTypes } from './db/migrations'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-goods-merge-'))
let db: AppDatabase | null = null

function expectError(action: () => unknown, fragment: string) {
  assert.throws(action, (error: Error) => {
    assert.match(error.message, new RegExp(fragment), `期望错误包含「${fragment}」，实际是「${error.message}」`)
    return true
  })
}

try {
  console.log('--- 编号合并测试 ---')
  db = openAppDatabase(path.join(tempDir, 'merge.db'))
  const database = db
  const one = (sql: string, ...params: unknown[]) => (database.prepare(sql).get(...params) ?? {}) as Record<string, any>
  const wh = getDefaultWarehouseId(database)
  const today = new Date().toISOString().slice(0, 10)
  const supplier = createSupplier(database, { name: '特地', type: '厂家' })
  const other = createSupplier(database, { name: '别家', type: '厂家' })
  const goods = (code: string, brand: string, supplierId = supplier.id, spec = '750*1500') =>
    createGoods(database, { code, brand, spec, unit: '片', price: 40, supplierId })
  const stockIn = (goodsId: number, color: string, qty: number, costCents: number, line: number) => postStockMovement(database, {
    date: '2026-10-01', type: 'PURCHASE_IN', goodsId, colorCode: color, qty, costCents, warehouseId: wh,
    sourceType: 'test_in', sourceLineId: line,
  })
  const sale = (goodsId: number, color: string, qty: number, line: number) => postStockMovement(database, {
    date: '2026-10-02', type: 'SALES_OUT', goodsId, colorCode: color, qty: -qty, warehouseId: wh, sourceType: 'test_out', sourceLineId: line,
  })

  /* ── 1. 色号相同 · 数量合并：加权平均、旧流水不动、档案删除 ─────────── */
  const keep = goods('TF715F062DB', '特地')
  const dup = goods('TF715070', '')
  stockIn(keep.id, '2', 110, 6850, 1); sale(keep.id, '2', 25, 1)           // 结存 85
  stockIn(keep.id, 'DF', 48, 7734, 2)
  stockIn(dup.id, '2', 88, 4030, 3); sale(dup.id, '2', 80, 2)             // 结存 8
  database.prepare(`INSERT INTO stock_location_balances (goods_id, color_code, warehouse_id, location, qty, since, updated_at) VALUES (?, '2', ?, 'A4', 8, '2026-10-01', '2026-10-01')`).run(dup.id, wh)

  const preview = previewGoodsMerge(database, [keep.id, dup.id])
  assert.deepEqual(preview.goods.map(g => g.code), ['TF715F062DB', 'TF715070'], '按传入顺序返回，第一个是基准')
  assert.equal(preview.goods[1].cells[0].qty, 8)
  assert.equal(preview.goods[1].cells[0].location, 'A4')
  assert.equal(preview.pending.length, 0)
  assert.equal(getGoodsMergeCandidates(database, '').find(c => c.id === dup.id)?.batches, 1, '没输入时列有结存的编号，带批次数')
  assert.equal(getGoodsMergeCandidates(database, 'TF715070').find(c => c.id === dup.id)?.batches, 1, '搜索结果也带批次数')

  const merged = mergeGoods(database, { goodsIds: [keep.id, dup.id], targetId: keep.id, choices: [{ goodsId: dup.id, colorCode: '2', mode: 'merge' }] }, 1)
  assert.equal(merged.code, 'TF715F062DB')
  assert.equal(merged.movedCells, 1)
  assert.equal(getStockBalanceQty(database, keep.id, '2', wh), 93, '85 + 8')
  assert.equal(getStockBalanceQty(database, dup.id, '2', wh), 0)
  const avg = getBatchAverageCostCents(database, keep.id, '2')!
  assert.ok(Math.abs(avg - (110 * 6850 + 8 * 4030) / 118) < 0.001, `加权平均：目标历史入库 + 合并调入，实际 ${avg}`)
  assert.equal(one('SELECT COUNT(*) AS n FROM goods WHERE id = ?', dup.id).n, 0, '被合并档案删除')
  assert.equal(one('SELECT brand FROM goods WHERE id = ?', keep.id).brand, '特地')
  const dupHistory = getStockMovements(database, { goodsId: dup.id }) as Array<{ type: string; mergeOtherCode: string }>
  assert.deepEqual(dupHistory.map(m => m.type).sort(), ['MERGE_OUT', 'PURCHASE_IN', 'SALES_OUT'], '旧流水原样保留，多一笔合并调出')
  const mergeIn = (getStockMovements(database, { goodsId: keep.id }) as Array<{ type: string; mergeOtherGoodsId: number; mergeOtherCode: string; costCents: number }>)
    .find(m => m.type === 'MERGE_IN')!
  assert.equal(mergeIn.mergeOtherGoodsId, dup.id, '合并调入能找回被合并编号')
  assert.equal(mergeIn.mergeOtherCode, 'TF715070')
  assert.equal(mergeIn.costCents, 4030)

  // 进销存汇总：合并单独一列，不算盘盈亏；档案删了的编号取流水快照
  const report = getStockSummaryReport(database, { dateFrom: today, dateTo: today })
  const keepRow = report.rows.find(row => row.goodsId === keep.id)!
  const dupRow = report.rows.find(row => row.goodsId === dup.id)!
  assert.equal(keepRow.mergeQty, 8)
  assert.equal(dupRow.mergeQty, -8)
  assert.equal(dupRow.code, 'TF715070', '档案删了，编号取流水快照')
  assert.equal(keepRow.adjustQty, 0, '合并不算盘盈亏')
  assert.equal(report.totals.mergeQty, 0, '全店合计为 0')

  /* ── 2. 改为新色号 + 自定义编号：库位跟过去、重名要拦 ──────────────── */
  const a = goods('F612F015MBS', '特地', supplier.id, '600*1200')
  const b = goods('TF612F015MBS', '', supplier.id, '600*1200')
  goods('X-TAKEN', '', supplier.id, '600*1200')
  stockIn(a.id, 'DF', 15, 4980, 4)
  stockIn(b.id, 'df', 54, 4980, 5)     // 大小写不同也算同一色号
  stockIn(b.id, '12', 18, 4455, 6)
  database.prepare(`INSERT INTO stock_location_balances (goods_id, color_code, warehouse_id, location, qty, since, updated_at) VALUES (?, '12', ?, 'A3', 18, '2026-10-01', '2026-10-01')`).run(b.id, wh)

  expectError(() => mergeGoods(database, {
    goodsIds: [a.id, b.id], targetId: a.id, newCode: 'X-TAKEN',
  }), '已有编号 X-TAKEN')
  expectError(() => mergeGoods(database, {
    goodsIds: [a.id, b.id], targetId: a.id, choices: [{ goodsId: b.id, colorCode: 'df', mode: 'new', newColor: '12' }],
  }), '已存在')
  expectError(() => mergeGoods(database, {
    goodsIds: [a.id, b.id], targetId: a.id, choices: [{ goodsId: b.id, colorCode: 'df', mode: 'new', newColor: '' }],
  }), '请填写新色号')

  const renamed = mergeGoods(database, {
    goodsIds: [a.id, b.id], targetId: a.id, newCode: 'F612F015',
    choices: [{ goodsId: b.id, colorCode: 'df', mode: 'new', newColor: 'b9' }],
  })
  assert.equal(renamed.code, 'F612F015')
  assert.equal(one('SELECT code FROM goods WHERE id = ?', a.id).code, 'F612F015', '保留档案改名')
  assert.equal(getStockBalanceQty(database, a.id, 'DF', wh), 15, '原来的 DF 不动')
  assert.equal(getStockBalanceQty(database, a.id, 'B9', wh), 54, '改成新色号（大写）')
  assert.equal(getStockBalanceQty(database, a.id, '12', wh), 18, '只有被合并编号有的色号直接带过去')
  assert.deepEqual(one(`SELECT location, qty FROM stock_location_balances WHERE goods_id = ? AND color_code = '12'`, a.id), { location: 'A3', qty: 18 }, '库位连同数量跟过去')
  const mergeRow = one('SELECT target_code, old_code FROM goods_merges WHERE id = ?', renamed.mergeId) as { target_code: string; old_code: string }
  assert.deepEqual(mergeRow, { target_code: 'F612F015', old_code: 'F612F015MBS' })

  // 合并记录：最新的在前；被合并编号、批次明细、规格 / 供货商快照
  const history = getGoodsMergeHistory(database, { page: 1, pageSize: 10 })
  assert.equal(history.total, 2)
  const latest = history.rows[0]
  assert.equal(latest.id, renamed.mergeId)
  assert.equal(latest.targetGoodsId, a.id)
  assert.equal(latest.oldCode, 'F612F015MBS')
  assert.deepEqual(latest.merged.map(m => m.code), ['TF612F015MBS'])
  assert.equal(latest.spec, '600*1200')
  assert.equal(latest.supplierName, '特地')
  assert.equal(latest.totalQty, 72, '54 + 18')
  assert.deepEqual(latest.lines.map(l => `${l.fromColor}>${l.toColor}`).sort(), ['12>12', 'DF>B9'])
  assert.equal(history.rows[1].lines[0].costCents, 4030)
  assert.deepEqual(getGoodsMergeHistory(database, { search: 'TF715070' }).rows.map(r => r.targetCode), ['TF715F062DB'], '按被合并编号搜')

  /* ── 3. 条件不满足 / 未完成单据：拦下 ───────────────────────────── */
  const p1 = goods('84300', '路易多拉', supplier.id, '400*800')
  const p2 = goods('84301', '路易多拉', supplier.id, '400*800')
  const p3 = goods('84302', '别的牌子', supplier.id, '400*800')
  const p4 = goods('84303', '', other.id, '400*800')
  const p5 = goods('84304', '', supplier.id, '800*800')
  expectError(() => mergeGoods(database, { goodsIds: [p1.id], targetId: p1.id }), '至少选择 2 个')
  expectError(() => mergeGoods(database, { goodsIds: [p1.id, p3.id], targetId: p1.id }), '品牌不一致')
  expectError(() => mergeGoods(database, { goodsIds: [p1.id, p4.id], targetId: p1.id }), '供货商不一致')
  expectError(() => mergeGoods(database, { goodsIds: [p1.id, p5.id], targetId: p1.id }), '规格不一致')

  createPurchase(database, {
    date: today, goodsId: p1.id, code: '84300', spec: '400*800', colorCode: '6', unit: '片', qty: 120,
    supplierId: supplier.id, supplierName: '特地', price: 4.6,
  })
  assert.equal(previewGoodsMerge(database, [p1.id, p2.id]).pending.length, 1, '待审核的进货记录算未完成')
  expectError(() => mergeGoods(database, { goodsIds: [p1.id, p2.id], targetId: p1.id }), '未完成单据')

  // 报价单：草稿拦下，已发出的改挂
  const quote = (no: string, status: string, goodsId: number) => {
    const id = Number(database.prepare(`
      INSERT INTO quotes (quote_no, status, quote_date, valid_until, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    `).run(no, status, today, today, today, today).lastInsertRowid)
    database.prepare('INSERT INTO quote_items (quote_id, goods_id) VALUES (?, ?)').run(id, goodsId)
    return id
  }
  const q1 = goods('Q-A', '', supplier.id, '300*300')
  const q2 = goods('Q-B', '', supplier.id, '300*300')
  const draftQuote = quote('BJ-1', 'DRAFT', q2.id)
  expectError(() => mergeGoods(database, { goodsIds: [q1.id, q2.id], targetId: q1.id }), '报价单草稿')
  database.prepare(`UPDATE quotes SET status = 'SENT' WHERE id = ?`).run(draftQuote)
  assert.equal(previewGoodsMerge(database, [q1.id, q2.id]).goods[1].issuedQuotes, 1)
  mergeGoods(database, { goodsIds: [q1.id, q2.id], targetId: q1.id })
  assert.equal(one('SELECT goods_id FROM quote_items WHERE quote_id = ?', draftQuote).goods_id, q1.id, '已发出的报价单改挂')

  /* ── 4. 删除商品档案的保护 ─────────────────────────────────────── */
  expectError(() => deleteGoods(database, keep.id), '还有库存')
  expectError(() => deleteGoods(database, p1.id), '未完成单据')
  expectError(() => deleteGoods(database, q1.id), '被报价单 BJ-1')
  const clean = goods('CLEAN', '')
  deleteGoods(database, clean.id)

  /* ── 5. 老库升级：stock_movements 重建表，数据原样保留 ─────────────── */
  // 老库里不会有合并流水：模拟时先去掉
  database.exec("DELETE FROM stock_movements WHERE type IN ('MERGE_IN', 'MERGE_OUT')")
  const before = Number(one('SELECT COUNT(*) AS n FROM stock_movements').n)
  const oldSql = String(one("SELECT sql FROM sqlite_master WHERE name = 'stock_movements'").sql)
    .replace(",\n        'MERGE_OUT', 'MERGE_IN'", '')
  assert.ok(!oldSql.includes('MERGE_IN'))
  database.exec('ALTER TABLE stock_movements RENAME TO stock_movements_old')
  database.exec(oldSql)
  database.exec('INSERT INTO stock_movements SELECT * FROM stock_movements_old; DROP TABLE stock_movements_old')
  upgradeStockMovementTypes(database)
  assert.ok(String(one("SELECT sql FROM sqlite_master WHERE name = 'stock_movements'").sql).includes("'MERGE_IN'"))
  assert.equal(Number(one('SELECT COUNT(*) AS n FROM stock_movements').n), before, '数据原样保留')
  upgradeStockMovementTypes(database)  // 幂等

  assert.deepEqual(auditLocationLedger(database), [], '按库位的流水各库位累计对得上库位分布')
  console.log('编号合并测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
