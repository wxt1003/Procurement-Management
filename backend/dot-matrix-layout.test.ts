/**
 * 针式打印四联排版的存取（app_settings，销售出库单 / 退货单各一套）。
 * 兜底规则本身在 src/domain/dotMatrixLayout.test.ts 测，这里只看存进去、读出来、两套互不影响。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { getDotMatrixLayout, openAppDatabase, readDotMatrixKind, setDotMatrixLayout, type AppDatabase } from './db'
import { defaultDotMatrixLayout } from '../src/domain/dotMatrixLayout'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-dot-matrix-'))
let db: AppDatabase | null = null

try {
  console.log('--- 针式打印四联排版存取测试 ---')
  db = openAppDatabase(path.join(tempDir, 'dot-matrix.db'))
  const database = db

  assert.deepEqual(getDotMatrixLayout(database, 'sales'), defaultDotMatrixLayout('sales'), '没存过 = 默认')
  assert.deepEqual(getDotMatrixLayout(database, 'return'), defaultDotMatrixLayout('return'))

  const edited = defaultDotMatrixLayout('sales')
  edited.offsetY = 1.5
  edited.continuation = 'full'
  edited.columns.find(c => c.key === 'price')!.visible = false
  edited.elements.find(e => e.id === 'company')!.x = 20
  const saved = setDotMatrixLayout(database, 'sales', edited)
  assert.equal(saved.offsetY, 1.5)
  assert.deepEqual(getDotMatrixLayout(database, 'sales'), saved, '读出来和存进去的一样')
  assert.equal(getDotMatrixLayout(database, 'sales').elements.find(e => e.id === 'company')!.x, 20)
  assert.deepEqual(getDotMatrixLayout(database, 'return'), defaultDotMatrixLayout('return'), '退货单那套不受影响')

  const cleaned = setDotMatrixLayout(database, 'return', { offsetX: 999, elements: 'bad' })
  assert.equal(cleaned.offsetX, 20, '存的时候就兜底')
  assert.equal(cleaned.elements.length, defaultDotMatrixLayout('return').elements.length)

  assert.throws(() => readDotMatrixKind('quote'), /sales 或 return/, '不认识的单据类型被拒')
  assert.equal(readDotMatrixKind('return'), 'return')

  console.log('针式打印四联排版存取测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
