import assert from 'node:assert/strict'
import {
  DOT_MATRIX_FONTS,
  DOT_MATRIX_LAST_ONLY,
  dotMatrixFontCss,
  dotMatrixElementLabel,
  dotMatrixFieldLabel,
  dotMatrixFieldName,
  defaultDotMatrixLayout,
  dotMatrixColumnsWidth,
  dotMatrixDocumentHtml,
  dotMatrixFileContent,
  dotMatrixFileName,
  dotMatrixElementOnPage,
  dotMatrixHasContHeader,
  dotMatrixPageGeometry,
  dotMatrixTable,
  dotMatrixTestPageHtml,
  normalizeDotMatrixLayout,
  normalizeDotMatrixPresets,
  paginateDotMatrix,
  parseDotMatrixFile,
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

/* ── 规格列：内容是「规格 品牌」，标题先规格后品牌；存过的旧标题读出来改正，自己改的名字不动 ── */
const specLabel = (layout: ReturnType<typeof defaultDotMatrixLayout>) => layout.columns.find(c => c.key === 'spec')!.label
assert.equal(specLabel(defaultDotMatrixLayout('sales')), '规格 / 品牌')
assert.equal(specLabel(normalizeDotMatrixLayout('sales', { columns: [{ key: 'spec', label: '品牌 / 规格' }] })), '规格 / 品牌')
assert.equal(specLabel(normalizeDotMatrixLayout('return', { columns: [{ key: 'spec', label: '品牌/规格' }] })), '规格 / 品牌')
assert.equal(specLabel(normalizeDotMatrixLayout('sales', { columns: [{ key: 'spec', label: '型号' }] })), '型号')

assert.equal(dotMatrixFieldName('remark', 'sales'), '单据备注', '排版页里和明细的「备注」列区分开')
assert.equal(dotMatrixFieldLabel('remark', 'sales'), '备注', '纸上仍印「备注：」')
assert.equal(dotMatrixFieldLabel('total', 'return'), '退款合计')

// 字段标签可以自定义：留空印默认名称，填了印填的（去空格、最多 10 个字）
const recipientOf = (layout: ReturnType<typeof defaultDotMatrixLayout>) => layout.elements.find(e => e.id === 'recipient')!
assert.equal(dotMatrixElementLabel(recipientOf(defaultDotMatrixLayout('sales')), 'sales'), '收货人')
const renamed = normalizeDotMatrixLayout('sales', { elements: [{ id: 'recipient', labelText: ' 联系人 ' }] })
assert.equal(dotMatrixElementLabel(recipientOf(renamed), 'sales'), '联系人')
assert.equal(recipientOf(normalizeDotMatrixLayout('sales', { elements: [{ id: 'recipient', labelText: '一二三四五六七八九十十一' }] })).labelText.length, 10)
assert.equal(recipientOf(normalizeDotMatrixLayout('sales', { elements: [{ id: 'recipient' }] })).labelText, '', '老排版没有标签文字：用默认')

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
assert.deepEqual(rows(paginateDotMatrix(full, 26)), [6, 6, 6, 6, 2], '完整：每页和最后一页一样（下面打页尾），26 行 6 × 4 + 2')

/* ── 每页行数 ── */
assert.equal(defaultDotMatrixLayout('sales').rowsPerPage, 0, '默认按表格高度自动')
assert.equal(normalizeDotMatrixLayout('sales', { rowsPerPage: 99 }).rowsPerPage, 50, '每页行数夹到 50')
assert.equal(normalizeDotMatrixLayout('sales', { rowsPerPage: -1 }).rowsPerPage, 0)
const capped = normalizeDotMatrixLayout('sales', { rowsPerPage: 4 })
assert.deepEqual(rows(paginateDotMatrix(capped, 10)), [4, 4, 2], '每页最多 4 行（简化续页本来放得下 14 行也只放 4 行）')
const cappedFull = normalizeDotMatrixLayout('sales', { continuation: 'full', rowsPerPage: 5 })
assert.deepEqual(rows(paginateDotMatrix(cappedFull, 11)), [5, 5, 1])
const tooMany = normalizeDotMatrixLayout('sales', { continuation: 'full', rowsPerPage: 10, rowHeight: 4 })
assert.deepEqual(rows(paginateDotMatrix(tooMany, 25)), [10, 10, 5], '填的比明细表框放得下的多：照填的打，不封顶（10-10 用户定）')
const tooManyGeo = dotMatrixPageGeometry(tooMany, 0, true)
assert.equal(tooManyGeo.fit, 8, 'fit 是框按行高本来放得下的行数（38 mm、4 mm 行高 → 8 行），排版页拿来提示')
assert.equal(tooManyGeo.bottom, 25 + 11 * 4, '表格底跟着行数走：表头 + 10 行')
assert.equal(dotMatrixPageGeometry(sales, 0, true).capacity, 6, '不填（0）仍按框自动')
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
assert.equal(on('slogan', 0), true, '口号第一页打')
assert.equal(on('slogan', 1), true, '口号简化续页也打')
const oldSaved = normalizeDotMatrixLayout('sales', { elements: [{ id: 'company', x: 20 }] })
assert.equal(oldSaved.elements.find(e => e.id === 'slogan')?.text, '', '老排版没有口号：补上默认（空文字）')
const withSlogan = normalizeDotMatrixLayout('return', { elements: [{ id: 'slogan', text: '诚信经营 品质保证' }] })
assert.equal(withSlogan.elements.find(e => e.id === 'slogan')?.text, '诚信经营 品质保证', '口号文字保存后原样读回')
assert.equal(on('total', 2), true, '简化续页如果是最后一页，合计照打')
assert.equal(dotMatrixHasContHeader(sales, 1), true)
assert.equal(dotMatrixHasContHeader(sales, 0), false)
const fullPages = paginateDotMatrix(full, 26)
assert.equal(on('company', 1, full, fullPages), true, '完整续页重打抬头')
assert.equal(on('total', 0, full, fullPages), true, '完整模式不是最后一页也打页尾（10-10 用户定）')
assert.equal(on('sign', 1, full, fullPages), true)
assert.equal(dotMatrixElementOnPage(full, { ...full.elements.find(e => e.id === 'total')!, visible: false }, 0, fullPages[0]), false, '完整模式关掉的字段照样不打')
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

/* ── 打印字体（2026-10-24）：默认微软雅黑；没存过字体的老排版（之前一律宋体）也按微软雅黑打 ── */
assert.equal(defaultDotMatrixLayout('sales').fontFamily, 'yahei', '默认微软雅黑：宋体在针式打印机上细笔画会断')
assert.equal(normalizeDotMatrixLayout('return', { offsetX: 1 }).fontFamily, 'yahei', '老排版没有字体字段 → 微软雅黑')
assert.equal(normalizeDotMatrixLayout('sales', { fontFamily: 'song' }).fontFamily, 'song', '用户选了宋体就照旧')
assert.equal(normalizeDotMatrixLayout('sales', { fontFamily: 'hei' }).fontFamily, 'hei')
assert.equal(normalizeDotMatrixLayout('sales', { fontFamily: 'Comic Sans' }).fontFamily, 'yahei', '认不出的字体按默认')
assert.deepEqual(DOT_MATRIX_FONTS.map(font => font.label), ['微软雅黑', '黑体', '宋体'])
assert.match(dotMatrixFontCss('yahei'), /^'Microsoft YaHei', '微软雅黑', 'SimHei'/, '微软雅黑没装就退到黑体')
assert.match(dotMatrixFontCss('song'), /SimSun/)
assert.equal(dotMatrixFontCss(undefined), dotMatrixFontCss('yahei'))
{
  const yaheiPage = dotMatrixTestPageHtml(sales)
  assert.ok(yaheiPage.includes("font-family:'Microsoft YaHei'"), '测试页用排版选的字体')
  assert.ok(yaheiPage.includes('微软雅黑 7pt：'), '测试页带各字号样字，看小字清不清楚')
  assert.ok(dotMatrixTestPageHtml({ ...sales, fontFamily: 'song' }).includes("font-family:'SimSun'"))
}

/* ── 格式库清单、导出 / 导入文件 ── */
const presetList = normalizeDotMatrixPresets('sales', [
  { name: '  爱普生  ', savedAt: '2026-10-11T08:00:00.000Z', layout: { offsetX: 2 } },
  { name: '爱普生', layout: {} },
  { name: '', layout: {} },
  'bad',
])
assert.equal(presetList.length, 1, '没名字的、同名的丢掉')
assert.equal(presetList[0].name, '爱普生', '名字去掉首尾空格')
assert.equal(presetList[0].layout.offsetX, 2)
assert.equal(presetList[0].layout.elements.length, sales.elements.length, '格式里的排版也兜底')
assert.deepEqual(normalizeDotMatrixPresets('sales', null), [])

const edited = normalizeDotMatrixLayout('return', { offsetY: -1.5, continuation: 'full', fontFamily: 'hei' })
const file = parseDotMatrixFile(dotMatrixFileContent('return', '新纸', edited))
assert.equal(file.kind, 'return', '单据类型跟着文件走')
assert.equal(file.name, '新纸')
assert.deepEqual(file.layout, edited, '导出再导入，排版不变')
assert.equal(file.layout.fontFamily, 'hei', '字体跟着排版文件走')
assert.throws(() => parseDotMatrixFile('not json'), /不是排版格式/)
assert.throws(() => parseDotMatrixFile('{"name":"x"}'), /不是四联排版文件/)
assert.throws(() => parseDotMatrixFile('{"type":"procurement.dotmatrix-layout","kind":"quote"}'), /单据类型不认识/)
assert.equal(dotMatrixFileName('sales', 'LQ-630K / 新纸'), '四联排版-销售出库单-LQ-630K_新纸.json', '文件名去掉不能用的字符')
assert.equal(dotMatrixFileName('return', ''), '四联排版-销售退货单.json')

console.log('针式打印四联排版测试通过')
