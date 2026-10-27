/**
 * 针式打印四联的排版（241 × 93 mm 连续纸）：默认排版、读取时兜底、分页、字段取值。
 * 原型见 specs/002-inventory/prototypes/print-dotmatrix.html（demo v2，2026-10-10 用户定）。
 *
 * 前后端共用这一份：后端保存时按这里兜底（backend/db/docPrint.ts），前端按这里渲染、分页。
 * 纯函数，不碰 DOM，不调接口。
 *
 * 已定的规则：
 * · 空白四联纸全打：抬头、标题、表格线、栏目名、数据都打；复写纸一次出四联
 * · 销售出库单、销售退货单各一套排版
 * · 续页抬头默认「简化」：只打一行「标题（续）单号 客户 地址」再接表头；「末页」字段（合计、大写、
 *   收款、备注、注意事项、签字）只在最后一页打，不是最后一页时明细一直排到页码行上方，页码写「下页续」
 * · 「完整」：每页都是一张完整的单——抬头、单据信息、页尾全打，每页排版和最后一页一样；
 *   合计等仍是整张单的数（10-10 用户定：页尾不打时前面的页留白难看）
 * · 每页行数可配（rowsPerPage）：0 = 按明细表框能放几行就放几行；填了就照填的打，不受框限制，
 *   超出框会压到下面的字段，由用户调行高（排版页提示超出多少）
 * · 价格露不露由用户配：单价 / 金额列、金额合计、金额大写都能单独关
 * · 口号是固定文字，和页码同一行、每页都打（续页也打）
 */

export type DotMatrixKind = 'sales' | 'return'
export type DotMatrixAlign = 'left' | 'center' | 'right'
export type DotMatrixContinuation = 'simple' | 'full'
export type DotMatrixFont = 'yahei' | 'hei' | 'song'

/**
 * 打印字体（2026-10-24）。针式打印机（LQ-630K 一类，180 dpi 左右）打宋体，细横只有一个针点宽，
 * 小字号下断断续续；微软雅黑、黑体笔画粗细均匀，打出来是实的，所以默认微软雅黑。
 * 同样字号下雅黑比宋体略宽，窄格子里的编号、金额可能放不下——排版页会标出放不下的字段。
 * 列表里每种字体都带后备字体：电脑上没装第一个就用下一个，不至于退成浏览器默认字体。
 */
export const DOT_MATRIX_FONTS: ReadonlyArray<{ value: DotMatrixFont; label: string; css: string; hint: string }> = [
  { value: 'yahei', label: '微软雅黑', css: "'Microsoft YaHei', '微软雅黑', 'SimHei', '黑体', sans-serif", hint: '笔画粗细均匀，针式打印最清楚（推荐）' },
  { value: 'hei', label: '黑体', css: "'SimHei', '黑体', 'Microsoft YaHei', sans-serif", hint: '笔画粗，比微软雅黑略窄' },
  { value: 'song', label: '宋体', css: "'SimSun', '宋体', 'NSimSun', serif", hint: '笔画细，针式打印小字容易断' },
]
export const DEFAULT_DOT_MATRIX_FONT: DotMatrixFont = 'yahei'

/** 排版的字体 → CSS font-family（认不出的按默认字体） */
export function dotMatrixFontCss(font: DotMatrixFont | undefined): string {
  return (DOT_MATRIX_FONTS.find(item => item.value === font) ?? DOT_MATRIX_FONTS[0]).css
}

export type DotMatrixFieldId =
  | 'company' | 'title' | 'no' | 'contact' | 'date'
  | 'customer' | 'recipient' | 'phone' | 'address' | 'reason' | 'sources'
  | 'table'
  | 'totalQty' | 'upper' | 'goodsTotal' | 'total' | 'pay' | 'remark' | 'notes'
  | 'maker' | 'driver' | 'sign'
  | 'page' | 'copies' | 'slogan'

export type DotMatrixColumnKey = 'idx' | 'code' | 'spec' | 'color' | 'location' | 'unit' | 'qty' | 'price' | 'amount' | 'remark'

export interface DotMatrixElement {
  id: DotMatrixFieldId
  /** 位置和大小，mm，相对纸的左上角 */
  x: number
  y: number
  w: number
  h: number
  /** 字号 pt */
  fontSize: number
  bold: boolean
  align: DotMatrixAlign
  /** 前面打「名称：」 */
  label: boolean
  /** 自定义的标签文字（如把「收货人」改成「联系人」）；空 = 用默认名称 */
  labelText: string
  visible: boolean
  /** 固定文字：注意事项、联次说明、口号（其他字段取单据数据，忽略这个） */
  text: string
}

export interface DotMatrixColumn {
  key: DotMatrixColumnKey
  label: string
  /** mm；可见列宽合计应等于明细表宽 */
  width: number
  visible: boolean
}

export interface DotMatrixLayout {
  pageWidth: number
  pageHeight: number
  /** 整体打印偏移 mm：每台打印机进纸位置差一点，不用重排 */
  offsetX: number
  offsetY: number
  /** 明细行高 mm（表头同高） */
  rowHeight: number
  /** 最后一页明细不足这么多行时补空行，签字位置不随行数变。0 = 不补 */
  padRows: number
  /** 每页打几行明细。0 = 按明细表框的高度自动；填了就照填的打，超出框也不管（用户自己调行高） */
  rowsPerPage: number
  continuation: DotMatrixContinuation
  /** 打印字体，整张单统一一种 */
  fontFamily: DotMatrixFont
  elements: DotMatrixElement[]
  columns: DotMatrixColumn[]
}

export const DOT_MATRIX_PAGE = { width: 241, height: 93 } as const
/** 页码行的 y：不是最后一页时，明细一直排到它上面 */
export const DOT_MATRIX_PAGE_LINE_Y = 87
/** 「简化」续页：续页抬头一行，表格从这里开始 */
export const DOT_MATRIX_CONT_TOP = 9
/** 续页抬头那一行的位置与字号 */
export const DOT_MATRIX_CONT_HEADER = { x: 14, y: 3, w: 207, h: 5, fontSize: 9 } as const

/** 只在最后一页打的字段 */
export const DOT_MATRIX_LAST_ONLY: readonly DotMatrixFieldId[] = ['totalQty', 'upper', 'goodsTotal', 'total', 'pay', 'remark', 'notes', 'maker', 'driver', 'sign']
/** 「简化」续页上仍然打的字段（末页字段另看是不是最后一页） */
const SIMPLE_CONT_KEEP: readonly DotMatrixFieldId[] = ['table', 'page', 'copies', 'slogan']

const LIMITS = { fontSize: [5, 24], rowHeight: [3, 15], padRows: [0, 20], rowsPerPage: [0, 50], offset: [-20, 20] } as const
const MAX_TEXT = 300
const MAX_LABEL = 10

export const DEFAULT_SALES_NOTES = '请当场核对编号、色号与数量，签收后视为验收合格。同一编号不同色号存在色差属正常现象，以收货为准。'
export const DEFAULT_RETURN_NOTES = '退货以实际验收数量为准，破损、已切割或已铺贴的不予退货。'
export const DEFAULT_COPIES_TEXT = '①存根联（白）　②客户联（红）　③回单联（蓝）　④记账联（黄）'

/** 字段在排版页上的名字；退货单有几个叫法不同 */
export function dotMatrixFieldName(id: DotMatrixFieldId, kind: DotMatrixKind): string {
  const ret = kind === 'return'
  const names: Record<DotMatrixFieldId, string> = {
    company: '公司名称', title: '单据标题', no: '单号', contact: '地址电话', date: '日期',
    customer: '客户', recipient: '收货人', phone: '电话', address: '送货地址', reason: '退货原因', sources: '来源原单',
    table: '明细表',
    totalQty: ret ? '退货数量' : '合计数量', upper: '金额大写', total: ret ? '退款合计' : '金额合计',
    // 货款合计 = 明细金额之和。单据费用（运费、优惠、定金抵扣等）印成明细行，所以也算在里面；
    // 「金额合计」不扣定金抵扣，没用定金时两者相同
    goodsTotal: ret ? '退货货款' : '货款合计',
    // 整张单的备注（客户信息区那个），和明细表里的「备注」列区分开
    pay: ret ? '退款状态' : '收款状态', remark: '单据备注', notes: '注意事项',
    maker: '制单人', driver: ret ? '经手人' : '送货人', sign: '客户签字',
    page: '页码', copies: '联次说明', slogan: '口号',
  }
  return names[id]
}

/** 纸上印的标签（「名称：」）：和排版页里的名字一样，只有单据备注印「备注」 */
export function dotMatrixFieldLabel(id: DotMatrixFieldId, kind: DotMatrixKind): string {
  return id === 'remark' ? '备注' : dotMatrixFieldName(id, kind)
}

/** 这个字段实际印的标签：用户改过就用改的，没改用默认 */
export function dotMatrixElementLabel(element: Pick<DotMatrixElement, 'id' | 'labelText'>, kind: DotMatrixKind): string {
  return element.labelText.trim() || dotMatrixFieldLabel(element.id, kind)
}

function el(id: DotMatrixFieldId, x: number, y: number, w: number, h: number, fontSize: number, extra: Partial<DotMatrixElement> = {}): DotMatrixElement {
  return { id, x, y, w, h, fontSize, bold: false, align: 'left', label: false, labelText: '', visible: true, text: '', ...extra }
}

/** 默认排版：内容区避开两侧齿孔边（各约 12.7 mm），x 14 ~ 221，联次说明在 222 ~ 227 */
export function defaultDotMatrixLayout(kind: DotMatrixKind): DotMatrixLayout {
  const ret = kind === 'return'
  const tableTop = ret ? 30 : 25
  return {
    pageWidth: DOT_MATRIX_PAGE.width,
    pageHeight: DOT_MATRIX_PAGE.height,
    offsetX: 0,
    offsetY: 0,
    rowHeight: 5,
    padRows: 0,
    rowsPerPage: 0,
    continuation: 'simple',
    fontFamily: DEFAULT_DOT_MATRIX_FONT,
    elements: [
      el('company', 14, 3, 75, 6, 11, { bold: true }),
      el('title', 89, 3, 63, 6, 13, { bold: true, align: 'center' }),
      el('no', 152, 3, 69, 6, 9, { label: true, align: 'right' }),
      el('contact', 14, 9, 138, 4, 7),
      el('date', 152, 9, 69, 4, 8, { label: true, align: 'right' }),
      el('customer', 14, 14, 55, 5, 9, { label: true }),
      el('recipient', 70, 14, 50, 5, 9, { label: true }),
      el('phone', 152, 14, 69, 5, 9, { label: true, align: 'right' }),
      el('address', 14, 19, 207, 5, 9, { label: true }),
      el('reason', 14, 24, 55, 5, 9, { label: true, visible: ret }),
      el('sources', 70, 24, 151, 5, 9, { label: true, visible: ret }),
      el('table', 14, tableTop, 207, 63 - tableTop, 8),
      el('totalQty', 14, 64, 40, 5, 9, { label: true, bold: true }),
      el('upper', 56, 64, 100, 5, 9, { label: true }),
      el('total', 156, 64, 65, 5, 10, { label: true, bold: true, align: 'right' }),
      // 默认不打：老排版没这个字段，读出来按默认补上也是关着的，不会突然多出一行；要打的自己勾上、拖到空位
      el('goodsTotal', 110, 64, 46, 5, 9, { label: true, align: 'right', visible: false }),
      el('pay', 14, 69, 60, 4, 8, { label: true }),
      el('remark', 76, 69, 145, 4, 8, { label: true }),
      el('notes', 14, 73, 207, 7, 7, { text: ret ? DEFAULT_RETURN_NOTES : DEFAULT_SALES_NOTES }),
      el('maker', 14, 81, 50, 5, 9, { label: true }),
      el('driver', 70, 81, 65, 5, 9, { label: true }),
      el('sign', 140, 81, 81, 5, 9, { label: true }),
      el('page', 140, DOT_MATRIX_PAGE_LINE_Y, 81, 4, 7, { align: 'right' }),
      el('copies', 222, 4, 5, 84, 6, { text: DEFAULT_COPIES_TEXT }),
      // 口号：和页码同一行、在左边，每页都打；默认没有文字，不填就什么都不打
      el('slogan', 14, DOT_MATRIX_PAGE_LINE_Y, 124, 4, 7),
    ],
    columns: [
      { key: 'idx', label: '序', width: 7, visible: true },
      { key: 'code', label: '编号', width: 24, visible: true },
      // 内容是「规格 品牌」（backend salesItemSpec），标题跟着先规格后品牌
      { key: 'spec', label: '规格 / 品牌', width: 42, visible: true },
      { key: 'color', label: '色号', width: 14, visible: true },
      { key: 'location', label: '库位', width: 12, visible: false },
      { key: 'unit', label: '单位', width: 10, visible: true },
      { key: 'qty', label: ret ? '退货数' : '数量', width: 16, visible: true },
      { key: 'price', label: '单价', width: 20, visible: true },
      { key: 'amount', label: ret ? '退款' : '金额', width: 26, visible: true },
      { key: 'remark', label: '备注', width: 48, visible: true },
    ],
  }
}

/* ── 读取兜底：存的是 JSON，老数据缺字段、被手改坏了都不该让打印失败 ── */

const LEGACY_SPEC_LABELS = new Set(['品牌 / 规格', '品牌/规格'])

const num = (value: unknown, fallback: number, [min, max]: readonly [number, number]) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : fallback
}
const obj = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})

/** 按默认排版逐项兜底：元素和列以默认的为准（不认识的丢掉、缺的补上），数值夹到合理范围 */
export function normalizeDotMatrixLayout(kind: DotMatrixKind, input: unknown): DotMatrixLayout {
  const base = defaultDotMatrixLayout(kind)
  const source = obj(input)
  const savedEls = new Map((Array.isArray(source.elements) ? source.elements : []).map(item => [String(obj(item).id), obj(item)]))
  const savedCols = new Map((Array.isArray(source.columns) ? source.columns : []).map(item => [String(obj(item).key), obj(item)]))
  const page = { w: base.pageWidth, h: base.pageHeight }
  return {
    ...base,
    offsetX: num(source.offsetX, base.offsetX, LIMITS.offset),
    offsetY: num(source.offsetY, base.offsetY, LIMITS.offset),
    rowHeight: num(source.rowHeight, base.rowHeight, LIMITS.rowHeight),
    padRows: Math.trunc(num(source.padRows, base.padRows, LIMITS.padRows)),
    rowsPerPage: Math.trunc(num(source.rowsPerPage, base.rowsPerPage, LIMITS.rowsPerPage)),
    continuation: source.continuation === 'full' ? 'full' : 'simple',
    // 没存过字体的老排版（之前一律宋体）按默认的微软雅黑打：宋体在针式打印机上断字（2026-10-24 用户定）
    fontFamily: DOT_MATRIX_FONTS.some(item => item.value === source.fontFamily) ? source.fontFamily as DotMatrixFont : base.fontFamily,
    elements: base.elements.map(def => {
      const saved = savedEls.get(def.id)
      if (!saved) return def
      const w = num(saved.w, def.w, [1, page.w])
      const h = num(saved.h, def.h, [1, page.h])
      return {
        ...def,
        x: num(saved.x, def.x, [0, page.w - w]),
        y: num(saved.y, def.y, [0, page.h - h]),
        w,
        h,
        fontSize: num(saved.fontSize, def.fontSize, LIMITS.fontSize),
        bold: typeof saved.bold === 'boolean' ? saved.bold : def.bold,
        align: saved.align === 'center' || saved.align === 'right' || saved.align === 'left' ? saved.align : def.align,
        label: typeof saved.label === 'boolean' ? saved.label : def.label,
        labelText: typeof saved.labelText === 'string' ? saved.labelText.trim().slice(0, MAX_LABEL) : def.labelText,
        visible: typeof saved.visible === 'boolean' ? saved.visible : def.visible,
        text: typeof saved.text === 'string' ? saved.text.slice(0, MAX_TEXT) : def.text,
      }
    }),
    columns: base.columns.map(def => {
      const saved = savedCols.get(def.key)
      if (!saved) return def
      const label = typeof saved.label === 'string' ? saved.label.trim() : ''
      return {
        ...def,
        // 以前默认标题写反了（「品牌 / 规格」），存过排版的照旧默认改正；用户自己改的名字不动
        label: label && !(def.key === 'spec' && LEGACY_SPEC_LABELS.has(label)) ? label.slice(0, 10) : def.label,
        width: num(saved.width, def.width, [1, page.w]),
        visible: typeof saved.visible === 'boolean' ? saved.visible : def.visible,
      }
    }),
  }
}

/* ── 分页 ── */

export interface DotMatrixPage {
  /** 本页明细在全部明细里的起止（不含 end） */
  start: number
  end: number
  /** 表格（含表头）的上下边 mm */
  top: number
  bottom: number
  /** 本页最多能放几行 */
  capacity: number
  last: boolean
}

export function dotMatrixTable(layout: DotMatrixLayout) {
  return layout.elements.find(item => item.id === 'table')!
}

/** 表格这块高度按行高放得下几行（扣掉表头），不看「每页行数」 */
function fitRows(layout: DotMatrixLayout, top: number, bottom: number) {
  return Math.max(1, Math.floor((bottom - top - layout.rowHeight) / layout.rowHeight))
}

/**
 * 第 index 页（0 起）的表格范围：完整模式每页都和最后一页一样（下面有合计和签字）；
 * 简化模式最后一页底在排版位置，前面的页排到页码行上方。
 * 填了「每页行数」就按填的行数打，表格底跟着行数走（可能超出明细表框）；fit 是框本来放得下几行，排版页拿来提示
 */
export function dotMatrixPageGeometry(layout: DotMatrixLayout, index: number, last: boolean) {
  const table = dotMatrixTable(layout)
  const full = layout.continuation === 'full'
  const top = index === 0 || full ? table.y : DOT_MATRIX_CONT_TOP
  const bottom = last || full ? table.y + table.h : DOT_MATRIX_PAGE_LINE_Y - 1
  const fit = fitRows(layout, top, bottom)
  // 填了每页行数就照填的打，不受明细表框限制：表格按行数往下画，压没压住下面的字段由用户调行高（10-10 用户定）
  if (layout.rowsPerPage > 0) {
    return { top, bottom: top + (layout.rowsPerPage + 1) * layout.rowHeight, capacity: layout.rowsPerPage, fit }
  }
  return { top, bottom, capacity: fit, fit }
}

/**
 * 按明细行数分页：剩下的放得进「最后一页」（下面要留合计和签字）就收尾；否则这一页尽量排满，
 * 但至少留一行给后面——合计和签字不单独占一页。
 */
export function paginateDotMatrix(layout: DotMatrixLayout, rowCount: number): DotMatrixPage[] {
  const pages: DotMatrixPage[] = []
  let start = 0
  let index = 0
  for (;;) {
    const rest = rowCount - start
    const asLast = dotMatrixPageGeometry(layout, index, true)
    if (rest <= asLast.capacity) {
      pages.push({ ...asLast, start, end: rowCount, last: true })
      return pages
    }
    const geometry = dotMatrixPageGeometry(layout, index, false)
    const take = Math.min(geometry.capacity, rest - 1)
    pages.push({ ...geometry, start, end: start + take, last: false })
    start += take
    index += 1
  }
}

/** 这一页打不打这个元素 */
export function dotMatrixElementOnPage(layout: DotMatrixLayout, element: DotMatrixElement, pageIndex: number, page: DotMatrixPage) {
  if (!element.visible) return false
  // 完整模式每页都是整张单，什么都打
  if (layout.continuation === 'full') return true
  const lastOnly = DOT_MATRIX_LAST_ONLY.includes(element.id)
  if (lastOnly && !page.last) return false
  const simpleCont = pageIndex > 0
  if (simpleCont && !SIMPLE_CONT_KEEP.includes(element.id) && !lastOnly) return false
  return true
}

/** 简化续页要不要打续页抬头那一行 */
export function dotMatrixHasContHeader(layout: DotMatrixLayout, pageIndex: number) {
  return pageIndex > 0 && layout.continuation === 'simple'
}

/** 可见列宽合计；不等于表宽时排版页提示 */
export function dotMatrixColumnsWidth(layout: DotMatrixLayout) {
  return Math.round(layout.columns.filter(column => column.visible).reduce((sum, column) => sum + column.width, 0) * 10) / 10
}

/* ── 交给 Electron 隐藏窗口的独立页面 ── */

/** 把每页的 outerHTML 拼成一份独立 HTML：纸张尺寸、零边距、每页一张。不引任何样式表 */
export function dotMatrixDocumentHtml(pages: string[], layout: Pick<DotMatrixLayout, 'pageWidth' | 'pageHeight'>) {
  const w = layout.pageWidth
  const h = layout.pageHeight
  return '<!doctype html><html><head><meta charset="utf-8"><style>'
    + `@page{size:${w}mm ${h}mm;margin:0}`
    + 'html,body{margin:0;padding:0}'
    + `body{width:${w}mm}`
    + '[data-dm-page]{break-after:page;page-break-after:always}'
    + '[data-dm-page]:last-child{break-after:auto;page-break-after:auto}'
    + `</style></head><body>${pages.join('')}</body></html>`
}

/**
 * 测试页：每 10 mm 一道刻度线，标上毫米数，四角各一个十字。打出来量一下十字偏了多少，
 * 填进「打印偏移」。偏移本身也打上去，方便对照。
 */
export function dotMatrixTestPageHtml(layout: Pick<DotMatrixLayout, 'pageWidth' | 'pageHeight' | 'offsetX' | 'offsetY' | 'fontFamily'>) {
  const w = layout.pageWidth
  const h = layout.pageHeight
  const ox = layout.offsetX
  const oy = layout.offsetY
  const parts: string[] = []
  const line = (style: string) => parts.push(`<div style="position:absolute;${style}"></div>`)
  const text = (x: number, y: number, value: string) =>
    parts.push(`<div style="position:absolute;left:${x + ox}mm;top:${y + oy}mm;font-size:6pt">${value}</div>`)
  for (let x = 10; x < w; x += 10) {
    line(`left:${x + ox}mm;top:${oy}mm;width:0;height:${x % 50 === 0 ? 6 : 3}mm;border-left:0.2mm solid`)
    text(x + 0.5, 3, String(x))
  }
  for (let y = 10; y < h; y += 10) {
    line(`left:${ox}mm;top:${y + oy}mm;width:${y % 50 === 0 ? 6 : 3}mm;height:0;border-top:0.2mm solid`)
    text(4, y - 2.5, String(y))
  }
  for (const [cx, cy] of [[20, 20], [w - 20, 20], [20, h - 20], [w - 20, h - 20]]) {
    line(`left:${cx - 4 + ox}mm;top:${cy + oy}mm;width:8mm;height:0;border-top:0.2mm solid`)
    line(`left:${cx + ox}mm;top:${cy - 4 + oy}mm;width:0;height:8mm;border-left:0.2mm solid`)
  }
  parts.push(`<div style="position:absolute;left:${60 + ox}mm;top:${h / 2 - 6 + oy}mm;font-size:10pt;font-weight:700">四联针式打印测试页 ${w} × ${h} mm</div>`)
  parts.push(`<div style="position:absolute;left:${60 + ox}mm;top:${h / 2 + oy}mm;font-size:8pt">十字中心应在距左 / 右、上 / 下各 20 mm 处；当前偏移 → ${ox} mm ↓ ${oy} mm</div>`)
  // 各种字号的样字：看这种字体的小字打得清不清楚（单据上多是 7 ~ 10 pt）
  const fontName = (DOT_MATRIX_FONTS.find(item => item.value === layout.fontFamily) ?? DOT_MATRIX_FONTS[0]).label
  ;[7, 8, 9, 10].forEach((size, index) => parts.push(
    `<div style="position:absolute;left:${60 + ox}mm;top:${h / 2 + 7 + index * 5 + oy}mm;font-size:${size}pt;white-space:nowrap">`
    + `${fontName} ${size}pt：销售出库单 编号 84301 色号 2605 数量 120 金额 ¥4,800.00</div>`,
  ))
  // 测试页同样用排版选的字体：打出来顺便看这种字体在这台打印机上清不清楚
  const font = dotMatrixFontCss(layout.fontFamily).replace(/"/g, '&quot;')
  const page = `<div data-dm-page style="position:relative;width:${w}mm;height:${h}mm;overflow:hidden;font-family:${font}">${parts.join('')}</div>`
  return dotMatrixDocumentHtml([page], layout)
}

/* ── 格式库：另存的多套命名排版（存在当前门店库，各单据类型一份清单），以及导出 / 导入的文件 ── */

export interface DotMatrixPreset {
  name: string
  /** ISO 时间 */
  savedAt: string
  layout: DotMatrixLayout
}

export const DOT_MATRIX_PRESET_MAX = 30
export const DOT_MATRIX_PRESET_NAME_MAX = 30
const DOT_MATRIX_FILE_TYPE = 'procurement.dotmatrix-layout'

export const dotMatrixKindName = (kind: DotMatrixKind) => (kind === 'return' ? '销售退货单' : '销售出库单')

export function normalizeDotMatrixPresetName(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, DOT_MATRIX_PRESET_NAME_MAX) : ''
}

/** 读出来的清单逐条兜底：没名字的丢掉，同名留第一条，最多 DOT_MATRIX_PRESET_MAX 条 */
export function normalizeDotMatrixPresets(kind: DotMatrixKind, input: unknown): DotMatrixPreset[] {
  const seen = new Set<string>()
  const list: DotMatrixPreset[] = []
  for (const item of Array.isArray(input) ? input : []) {
    const source = obj(item)
    const name = normalizeDotMatrixPresetName(source.name)
    if (!name || seen.has(name)) continue
    seen.add(name)
    list.push({
      name,
      savedAt: typeof source.savedAt === 'string' ? source.savedAt : '',
      layout: normalizeDotMatrixLayout(kind, source.layout),
    })
    if (list.length >= DOT_MATRIX_PRESET_MAX) break
  }
  return list
}

/** 导出文件的内容：带类型标记，导入时认得出来；单据类型跟着走 */
export function dotMatrixFileContent(kind: DotMatrixKind, name: string, layout: DotMatrixLayout, now = new Date()): string {
  return JSON.stringify({ type: DOT_MATRIX_FILE_TYPE, version: 1, kind, name, exportedAt: now.toISOString(), layout }, null, 2)
}

/** 文件名里不能有的字符换成「_」 */
export function dotMatrixFileName(kind: DotMatrixKind, name: string): string {
  const safe = name.replace(/[\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '')
  return `四联排版-${dotMatrixKindName(kind)}${safe ? `-${safe}` : ''}.json`
}

/** 读导入的文件；不是排版文件就抛错（错误信息直接给用户看） */
export function parseDotMatrixFile(text: string): { kind: DotMatrixKind; name: string; layout: DotMatrixLayout } {
  let data: Record<string, unknown>
  try {
    data = obj(JSON.parse(text))
  } catch {
    throw new Error('文件内容不是排版格式，请选「导出」得到的 .json 文件')
  }
  if (data.type !== DOT_MATRIX_FILE_TYPE) throw new Error('这不是四联排版文件，请选「导出」得到的 .json 文件')
  if (data.kind !== 'sales' && data.kind !== 'return') throw new Error('文件里的单据类型不认识')
  const kind = data.kind
  return { kind, name: normalizeDotMatrixPresetName(data.name), layout: normalizeDotMatrixLayout(kind, data.layout) }
}
