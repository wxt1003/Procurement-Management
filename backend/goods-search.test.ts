/**
 * 采购单录编号：只搜所选供货商名下的商品。
 * 以前取回所有供货商的前 30 条再在前端按供货商筛，短关键字（「15」）被别家的编号占满名额，
 * 本家的 715012 搜不出来，要输到「715」才行。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createGoods, createSupplier, openAppDatabase, searchGoodsByCode, type AppDatabase } from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-goods-search-'))
let db: AppDatabase | null = null
try {
  db = openAppDatabase(path.join(tempDir, 'goods.db'))
  const mine = createSupplier(db, { name: '本家', type: '瓷砖' } as any)
  const other = createSupplier(db, { name: '别家', type: '瓷砖' } as any)
  // 别家 40 个含「15」、按编号排序都在 715012 前面的编号
  for (let i = 0; i < 40; i += 1) {
    createGoods(db, { code: `15${String(i).padStart(3, '0')}`, spec: '600*600', unit: '片', supplierId: other.id } as any)
  }
  createGoods(db, { code: '715012', spec: '800*800', unit: '片', supplierId: mine.id } as any)

  const unfiltered = searchGoodsByCode(db, '15', 30)
  assert.ok(!unfiltered.some(goods => goods.code === '715012'), '不带供货商时前 30 条被别家占满（复现原问题）')

  const filtered = searchGoodsByCode(db, '15', 30, mine.id)
  assert.deepEqual(filtered.map(goods => goods.code), ['715012'], '带供货商时先过滤再取前 N 条')

  assert.equal(searchGoodsByCode(db, '15', 30, other.id).length, 30)
  assert.equal(searchGoodsByCode(db, '15', undefined, mine.id).length, 1, '不传 limit 也按供货商过滤')
  console.log('goods-search tests passed')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
