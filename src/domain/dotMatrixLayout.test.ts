import assert from 'node:assert/strict'
import {
  DOT_MATRIX_LAST_ONLY,
  dotMatrixFieldLabel,
  dotMatrixFieldName,
  defaultDotMatrixLayout,
  dotMatrixColumnsWidth,
  dotMatrixDocumentHtml,
  dotMatrixElementOnPage,
  dotMatrixHasContHeader,
  dotMatrixTable,
  dotMatrixTestPageHtml,
  normalizeDotMatrixLayout,
  paginateDotMatrix,
} from './dotMatrixLayout'

const rows = (pages: ReturnType<typeof paginateDotMatrix>) => pages.map(page => page.end - page.start)

/* ── 默认排版：纸 241 × 93，续页默认简化，可见列宽 = 表宽 ── */
for (const kind of ['sales', 'return'] as const) {
  const layout = defaultDotMatrixLayout(kind)
  assert.equal(layout.pageWidth, 241)
  assert.equal(layout.pageHeight, 93)
  assert.equal(layout.continuation, 'simple', '续页抬头默认简化（10-10 用户定）')
  assert.equal(dotMatrixColumnsWidth(layout), dotMatrixTable(layout).w, `${kind} 默认列宽合计 = 表宽`)
  for (const element of layout.elements) {
    assert.ok(element.x + element.w <= 241 && element.y + element.h <= 93, `${kind} ${element.id} 不出纸`)
  }
}
assert.equal(defaultDotMatrixLayout('sales').elements.find(e => e.id === 'reason')!.visible, false, '出库单默认不打退货原因')
assert.equal(defaultDotMatrixLayout('return').elements.find(e => e.id === 'reason')!.visible, true)
assert.equal(defaultDotMatrixLayout('return').columns.find(c => c.key === 'qty')!.label, '退货数')

assert.equal(dotMatrixFieldName('remark', 'sales'), '单据备注', '排版页里和明细的「备注」列区分开')
assert.equal(dotMatrixFieldLabel('remark', 'sales'), '备注', '纸上仍印「备注：」')
assert.equal(dotMatrixFieldLabel('total', 'return'), '退款合计')

/* ── 读取兜底 ── */
assert.deepEqual(normalizeDotMatrixLayout('sales', null), defaultDotMatrixLayout('sales'), '没存过 = 默认')
assert.deepEqual(normalizeDotMatrixLayout('sales', 'garbage'), defaultDotMatrixLayout('sales'), '存坏了 = 默认')
const patched = normalizeDotMatrixLayout('sales', {
  offsetX: 99, rowHeight: 6, continuation: 'full', padRows: -3,
  elements: [{ id: 'company', x: 500, fontSize: 1, align: 'weird', visible: false }, { id: 'nonsense', x: 1 }],
  columns: [{ key: 'price', visible: false }, { key: 'remark', width: 'x' }],
})
assert.equal(patched.offsetX, 20, '偏移夹到 ±20')
assert.equal(patched.rowHeight, 6)
assert.equal(patched.continuation, 'full')
assert.equal(patched.padRows, 0, '补空行不为负')
const company = patched.elements.find(e => e.id === 'company')!
assert.equal(company.x, 241 - company.w, '位置不出纸')
assert.equal(company.fontSize, 5, '字号夹到下限')
assert.equal(company.align, 'left', '不认识的对齐落回默认')
assert.equal(company.visible, false)
assert.equal(patched.elements.length, defaultDotMatrixLayout('sales').elements.length, '不认识的元素丢掉、缺的补上')
assert.equal(patched.columns.find(c => c.key === 'price')!.visible, false, '价格列可以关')
assert.equal(patched.columns.find(c => c.key === 'remark')!.width, 48, '坏宽度落回默认')

/* ── 分页 ── */
const sales = defaultDotMatrixLayout('sales')
assert.deepEqual(rows(paginateDotMatrix(sales, 4)), [4], '4 行一页')
assert.deepEqual(rows(paginateDotMatrix(sales, 0)), [0], '没有明细也出一页')
assert.deepEqual(rows(paginateDotMatrix(sales, 6)), [6], '最后一页放 6 行')
assert.deepEqual(rows(paginateDotMatrix(sales, 7)), [6, 1], '比最后一页多一行：前一页留一行给最后一页，合计不单独占一页')
assert.deepEqual(rows(paginateDotMatrix(sales, 26)), [11, 14, 1], '简化续页：26 行 11 + 14 + 1')
const full = normalizeDotMatrixLayout('sales', { continuation: 'full' })
assert.deepEqual(rows(paginateDotMatrix(full, 26)), [11, 11, 4], '完整续页：26 行 11 + 11 + 4')
for (const count of [1, 5, 6, 7, 11, 12, 20, 25, 26, 40, 100]) {
  for (const layout of [sales, full, defaultDotMatrixLayout('return')]) {
    const pages = paginateDotMatrix(layout, count)
    assert.equal(pages.reduce((sum, page) => sum + page.end - page.start, 0), count, `${count} 行一行不少`)
    assert.ok(pages.every((page, i) => page.start === (i ? pages[i - 1].end : 0)), `${count} 行连续`)
    assert.ok(pages.every(page => page.end - page.start <= page.capacity), `${count} 行每页不超容量`)
    assert.ok(pages.every((page, i) => page.last === (i === pages.length - 1)), '只有最后一页是 last')
    assert.ok(pages.at(-1)!.end - pages.at(-1)!.start >= (count ? 1 : 0), '最后一页至少一行')
  }
}

/* ── 每页打哪些字段 ── */
const three = paginateDotMatrix(sales, 26)
const on = (id: string, page: number, layout = sales, pages = three) =>
  dotMatrixElementOnPage(layout, layout.elements.find(e => e.id === id)!, page, pages[page])
assert.equal(on('total', 0), false, '合计只在最后一页')
assert.equal(on('total', 2), true)
assert.equal(on('sign', 1), false)
assert.equal(on('company', 0), true, '第一页打抬头')
assert.equal(on('company', 1), false, '简化续页不打抬头')
assert.equal(on('table', 1), true)
assert.equal(on('page', 1), true)
assert.equal(on('copies', 1), true, '联次说明每页都打')
assert.equal(on('total', 2), true, '简化续页如果是最后一页，合计照打')
assert.equal(dotMatrixHasContHeader(sales, 1), true)
assert.equal(dotMatrixHasContHeader(sales, 0), false)
const fullPages = paginateDotMatrix(full, 26)
assert.equal(on('company', 1, full, fullPages), true, '完整续页重打抬头')
assert.equal(dotMatrixHasContHeader(full, 1), false)
const hidden = normalizeDotMatrixLayout('sales', { elements: [{ id: 'upper', visible: false }] })
assert.equal(dotMatrixElementOnPage(hidden, hidden.elements.find(e => e.id === 'upper')!, 0, paginateDotMatrix(hidden, 2)[0]), false, '关掉的字段不打')
assert.ok(DOT_MATRIX_LAST_ONLY.includes('notes'))

/* ── 独立页面 ── */
const html = dotMatrixDocumentHtml(['<div data-dm-page>1</div>', '<div data-dm-page>2</div>'], sales)
assert.ok(html.includes('@page{size:241mm 93mm;margin:0}'), '纸张 241 × 93、零边距')
assert.ok(html.includes('<div data-dm-page>1</div><div data-dm-page>2</div>'))
assert.ok(!/#[0-9a-f]{3,6}/i.test(html), '不写颜色，墨色默认黑')
assert.ok(dotMatrixTestPageHtml({ ...sales, offsetX: 1.5, offsetY: -1 }).includes('当前偏移 → 1.5 mm ↓ -1 mm'), '测试页印出当前偏移')

console.log('针式打印四联排版测试通过')
