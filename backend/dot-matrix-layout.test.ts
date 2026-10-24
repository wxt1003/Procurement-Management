/**
 * 针式打印四联排版的存取（app_settings，销售出库单 / 退货单各一套）。
 * 兜底规则本身在 src/domain/dotMatrixLayout.test.ts 测，这里只看存进去、读出来、两套互不影响。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  deleteDotMatrixPreset,
  getDotMatrixLayout,
  listDotMatrixPresets,
  openAppDatabase,
  readDotMatrixKind,
  saveDotMatrixPreset,
  setDotMatrixLayout,
  type AppDatabase,
} from './db'
import { DOT_MATRIX_PRESET_MAX, defaultDotMatrixLayout } from '../src/domain/dotMatrixLayout'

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
  // 打印字体跟着排版存（2026-10-24）
  assert.equal(getDotMatrixLayout(database, 'sales').fontFamily, 'yahei', '没选过字体 = 微软雅黑')
  setDotMatrixLayout(database, 'sales', { ...saved, fontFamily: 'song' })
  assert.equal(getDotMatrixLayout(database, 'sales').fontFamily, 'song', '选了宋体存得住')
  setDotMatrixLayout(database, 'sales', saved)

  const cleaned = setDotMatrixLayout(database, 'return', { offsetX: 999, elements: 'bad' })
  assert.equal(cleaned.offsetX, 20, '存的时候就兜底')
  assert.equal(cleaned.elements.length, defaultDotMatrixLayout('return').elements.length)

  assert.throws(() => readDotMatrixKind('quote'), /sales 或 return/, '不认识的单据类型被拒')
  assert.equal(readDotMatrixKind('return'), 'return')

  /* 格式库：另存、同名覆盖、两种单据各一份、删除、上限 */
  assert.deepEqual(listDotMatrixPresets(database, 'sales'), [], '没存过 = 空')
  saveDotMatrixPreset(database, 'sales', { name: '旧打印机', layout: { offsetX: 1 } })
  let presets = saveDotMatrixPreset(database, 'sales', { name: ' 新纸 ', layout: { offsetX: 2 } })
  assert.deepEqual(presets.map(p => p.name), ['新纸', '旧打印机'], '新的排最前，名字去空格')
  presets = saveDotMatrixPreset(database, 'sales', { name: '旧打印机', layout: { offsetX: 3 } })
  assert.deepEqual(presets.map(p => p.name), ['新纸', '旧打印机'], '同名覆盖，位置不变')
  assert.equal(listDotMatrixPresets(database, 'sales')[1].layout.offsetX, 3)
  assert.equal(saveDotMatrixPreset(database, 'sales', { name: '旧打印机', layout: { offsetX: 3, fontFamily: 'hei' } })[1].layout.fontFamily, 'hei',
    '格式库里的字体也存得住')
  assert.deepEqual(listDotMatrixPresets(database, 'return'), [], '退货单的格式库不受影响')
  assert.deepEqual(getDotMatrixLayout(database, 'sales'), saved, '另存格式不改正在用的排版')
  assert.throws(() => saveDotMatrixPreset(database, 'sales', { name: '  ', layout: {} }), /格式名称/)
  assert.deepEqual(deleteDotMatrixPreset(database, 'sales', '新纸').map(p => p.name), ['旧打印机'])
  assert.throws(() => deleteDotMatrixPreset(database, 'sales', '新纸'), /不存在/)
  for (let i = 0; i < DOT_MATRIX_PRESET_MAX; i += 1) {
    try { saveDotMatrixPreset(database, 'return', { name: `格式${i}`, layout: {} }) } catch { break }
  }
  assert.equal(listDotMatrixPresets(database, 'return').length, DOT_MATRIX_PRESET_MAX)
  assert.throws(() => saveDotMatrixPreset(database, 'return', { name: '再来一个', layout: {} }), /最多存/)
  assert.equal(saveDotMatrixPreset(database, 'return', { name: '格式0', layout: {} }).length, DOT_MATRIX_PRESET_MAX, '满了也能覆盖同名')

  console.log('针式打印四联排版存取测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
