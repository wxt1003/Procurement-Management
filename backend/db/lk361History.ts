/**
 * 老系统（lk361 来肯云商）单据查询，全部只读。原型：specs/002-inventory/prototypes/legacy-bills.html
 *
 * · 数据在门店库旁边的独立文件 `<门店库名>.lk361.db`（procurement.db → procurement.lk361.db），
 *   由 lk361/lk361_history_export.py 从备份库导出。不并进业务库：老单据不进库存、报表、欠款。
 *   文件不存在 = 这个门店没有老系统数据（渝北以外的门店），入口全部隐藏。
 * · 老系统基本没建客户档案（93% 的销售单客户是「零售」），认人靠单据上的电话 / 地址。
 *   开单页按收货电话、地址、客户名匹配：三项任一命中即算，返回命中了哪几项。
 * · 进货单、成本调价、成本价、毛利只给能看成本的账号（canViewCost），没权限的看不到这几类单据。
 * · 不用导入时记下的商品对照（老 gid → 新 goods.id）：库重建过，id 早就对不上了（2026-10-21 用户发现
 *   明细里的「新系统编号」全是错的，改成显示明细备注）。开单页的「老价」按编号文字对：
 *   老系统的编号 = 新系统的编号（不分大小写）。
 */
import fs from 'node:fs'
import Database from 'better-sqlite3'
import { type AppDatabase, createValidationError } from './core'
import { canViewCost } from './permission'

type HistoryDb = InstanceType<typeof Database>

const SALES_TYPES = [601, 602, 603]
const PURCHASE_TYPES = [501, 502]
/** 没有成本权限时整类看不到的单据：进货、进货退货、成本调价 */
const COST_ONLY_TYPES = [501, 502, 707]

export const LEGACY_SEGMENTS = {
  out: [601],
  ret: [602],
  in: PURCHASE_TYPES,
  other: [603, 705, 706, 707, 802],
} as const
export type LegacySegment = keyof typeof LEGACY_SEGMENTS

export const LEGACY_TYPE_LABEL: Record<number, string> = {
  501: '进货', 502: '进货退货', 601: '出库', 602: '退货', 603: '换货',
  705: '报损', 706: '报溢', 707: '成本调价', 802: '付款',
}

export function lk361HistoryPathFor(storeDbPath: string) {
  return storeDbPath.replace(/\.db$/i, '') + '.lk361.db'
}

/* ── 连接：按文件路径缓存；文件被重新导出（修改时间变了）就重开 ── */
const connections = new Map<string, { db: HistoryDb; mtimeMs: number }>()

function openHistory(storeDbPath: string): HistoryDb | null {
  const file = lk361HistoryPathFor(storeDbPath)
  let mtimeMs: number
  try {
    mtimeMs = fs.statSync(file).mtimeMs
  } catch {
    const stale = connections.get(file)
    if (stale) { stale.db.close(); connections.delete(file) }
    return null
  }
  const cached = connections.get(file)
  if (cached && cached.mtimeMs === mtimeMs) return cached.db
  cached?.db.close()
  const db = new Database(file, { readonly: true, fileMustExist: true })
  connections.set(file, { db, mtimeMs })
  return db
}

/** 相关单据查询复用按门店缓存的只读连接；不存在历史库时仍可查本系统。 */
export function getLk361HistoryDb(storeDbPath: string) {
  return openHistory(storeDbPath)
}

function notFound(message: string, code: string) {
  const error = new Error(message) as Error & { statusCode: number; code: string }
  error.statusCode = 404
  error.code = code
  return error
}

function requireHistory(storeDbPath: string): HistoryDb {
  const db = openHistory(storeDbPath)
  if (!db) throw notFound('这个门店没有老系统数据', 'LEGACY_NOT_AVAILABLE')
  return db
}

/** 测试结束时关掉缓存的连接，免得 Windows 上删不掉临时文件 */
export function closeLk361HistoryConnections() {
  for (const { db } of connections.values()) db.close()
  connections.clear()
}

/* ── 状态 ── */
export interface LegacyStatus {
  available: boolean
  billCount: number
  firstDate: string
  lastDate: string
  exportedAt: string
  source: string
}

export function getLegacyStatus(storeDbPath: string): LegacyStatus {
  const db = openHistory(storeDbPath)
  if (!db) return { available: false, billCount: 0, firstDate: '', lastDate: '', exportedAt: '', source: '' }
  const meta = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as Array<{ key: string; value: string }>)
    .map(row => [row.key, row.value]))
  return {
    available: true,
    billCount: Number(meta.bill_count ?? 0),
    firstDate: meta.first_date ?? '',
    lastDate: meta.last_date ?? '',
    exportedAt: meta.exported_at ?? '',
    source: meta.source ?? '',
  }
}

/* ── 匹配开单页的客户 ── */
export interface LegacyMatch {
  phone?: string
  addr?: string
  cust?: string
}
export type LegacyMatchHit = 'phone' | 'addr' | 'cust'

const MIN_PHONE_DIGITS = 7
const MIN_ADDR_CHARS = 6

interface NormalizedMatch { phone: string; addr: string; cust: string }

function normalizeMatch(match: LegacyMatch): NormalizedMatch | null {
  // 收货电话里可能写了两个号码（「/」「，」隔开），号码内部可能带「-」：按分隔符拆开、去掉非数字，取最长的一个
  const phone = String(match.phone ?? '').split(/[/,，、;；]+/)
    .map(part => part.replace(/\D/g, '')).sort((a, b) => b.length - a.length)[0] ?? ''
  const addr = String(match.addr ?? '').replace(/\s+/g, '')
  const cust = String(match.cust ?? '').trim()
  const normalized = {
    phone: phone.length >= MIN_PHONE_DIGITS ? phone : '',
    addr: addr.length >= MIN_ADDR_CHARS ? addr : '',
    // 老系统的「零售」是散客总户，按它匹配等于全部
    cust: cust && cust !== '零售' ? cust : '',
  }
  return normalized.phone || normalized.addr || normalized.cust ? normalized : null
}

function matchSql(match: NormalizedMatch, params: unknown[]) {
  const parts: string[] = []
  if (match.phone) { parts.push('instr(b.phone_digits, ?) > 0'); params.push(match.phone) }
  if (match.addr) {
    parts.push(`(length(b.addr_norm) >= ${MIN_ADDR_CHARS} AND (instr(b.addr_norm, ?) > 0 OR instr(?, b.addr_norm) > 0))`)
    params.push(match.addr, match.addr)
  }
  if (match.cust) { parts.push('b.partner = ?'); params.push(match.cust) }
  return `(${parts.join(' OR ')})`
}

function hitsOf(row: { phone_digits: string; addr_norm: string; partner: string }, match: NormalizedMatch | null): LegacyMatchHit[] {
  if (!match) return []
  const hits: LegacyMatchHit[] = []
  if (match.phone && row.phone_digits.includes(match.phone)) hits.push('phone')
  if (match.addr && row.addr_norm.length >= MIN_ADDR_CHARS && (row.addr_norm.includes(match.addr) || match.addr.includes(row.addr_norm))) hits.push('addr')
  if (match.cust && row.partner === match.cust) hits.push('cust')
  return hits
}

/* ── 列表 ── */
export interface LegacyBillQuery extends LegacyMatch {
  segment?: string
  from?: string
  to?: string
  showRed?: boolean
  search?: string
  page?: number
  pageSize?: number
}

export interface LegacyBillRow {
  id: number
  type: number
  typeLabel: string
  code: string
  date: string
  red: number
  partner: string
  contact: string
  phone: string
  addr: string
  /** 单据备注：老系统里出货地址常写在这里 */
  remark: string
  qty: number
  amount: number
  goodsSummary: string
  lineCount: number
  hits: LegacyMatchHit[]
}

export interface LegacyBillPage {
  rows: LegacyBillRow[]
  total: number
  page: number
  pageSize: number
  /** 各分段的张数（按除分段以外的同一组条件统计） */
  segmentCounts: Record<'all' | LegacySegment, number>
  canViewCost: boolean
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, ch => `\\${ch}`)

function isIsoDate(value: string | undefined) {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

export function listLegacyBills(storeDb: AppDatabase, storeDbPath: string, query: LegacyBillQuery): LegacyBillPage {
  const history = requireHistory(storeDbPath)
  const showCost = canViewCost(storeDb)
  const where: string[] = []
  const params: unknown[] = []

  if (!showCost) where.push(`b.type NOT IN (${COST_ONLY_TYPES.join(',')})`)
  // 红冲单（负数那张）默认不列；被红冲的原单照常列，标「已红冲」
  if (!query.showRed) where.push('b.red <> 2')
  if (query.from) {
    if (!isIsoDate(query.from)) throw createValidationError('开始日期格式应为 YYYY-MM-DD')
    where.push('b.date >= ?'); params.push(query.from)
  }
  if (query.to) {
    if (!isIsoDate(query.to)) throw createValidationError('结束日期格式应为 YYYY-MM-DD')
    where.push('b.date <= ?'); params.push(query.to)
  }
  const match = normalizeMatch(query)
  if (match) where.push(matchSql(match, params))
  else if (query.phone || query.addr || query.cust) where.push('0') // 给了匹配条件但都太短：不能退化成「全部」

  const search = String(query.search ?? '').trim()
  if (search) {
    const like = `%${escapeLike(search)}%`
    where.push(`(
      b.code LIKE ? ESCAPE '\\' OR b.contact LIKE ? ESCAPE '\\' OR b.phone LIKE ? ESCAPE '\\'
      OR b.addr LIKE ? ESCAPE '\\' OR b.remark LIKE ? ESCAPE '\\' OR b.partner LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM line l WHERE l.bill_id = b.id AND (l.name LIKE ? ESCAPE '\\' OR l.gcode LIKE ? ESCAPE '\\'))
    )`)
    params.push(like, like, like, like, like, like, like, like)
  }

  // 分段计数：同一组条件，按类型分组
  const baseWhere = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const byType = history.prepare(`SELECT b.type, COUNT(*) AS n FROM bill b ${baseWhere} GROUP BY b.type`)
    .all(...params) as Array<{ type: number; n: number }>
  const segmentCounts = { all: 0, out: 0, ret: 0, in: 0, other: 0 }
  for (const { type, n } of byType) {
    segmentCounts.all += n
    for (const [key, types] of Object.entries(LEGACY_SEGMENTS) as Array<[LegacySegment, readonly number[]]>) {
      if (types.includes(type)) segmentCounts[key] += n
    }
  }

  // 总数直接取分段计数（同一组条件），不再单独 COUNT 一次——带搜索时每次都要扫明细
  const segment = String(query.segment ?? '') || 'all'
  let total = segmentCounts.all
  if (segment !== 'all') {
    const types = LEGACY_SEGMENTS[segment as LegacySegment]
    if (!types) throw createValidationError('未知的单据分类')
    where.push(`b.type IN (${types.join(',')})`)
    total = segmentCounts[segment as LegacySegment]
  }
  const fullWhere = where.length ? `WHERE ${where.join(' AND ')}` : ''

  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 50)))
  const page = Math.max(1, Math.floor(Number(query.page) || 1))
  const rows = history.prepare(`
    SELECT b.* FROM bill b ${fullWhere}
    ORDER BY b.date DESC, b.post_time DESC, b.id DESC
    LIMIT ? OFFSET ?
  `).all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>

  return {
    rows: rows.map(row => ({
      id: row.id,
      type: row.type,
      typeLabel: LEGACY_TYPE_LABEL[row.type] ?? String(row.type),
      code: row.code,
      date: row.date,
      red: row.red,
      partner: row.partner,
      contact: row.contact,
      phone: row.phone,
      addr: row.addr,
      remark: row.remark ?? '',
      qty: row.qty,
      amount: row.amount,
      goodsSummary: row.goods_summary,
      lineCount: row.line_count,
      hits: hitsOf(row as any, match),
    })),
    total,
    page,
    pageSize,
    segmentCounts,
    canViewCost: showCost,
  }
}

/** 开单页按钮上的「老系统 N 张」：和列表默认条件一致（不含红冲单），没有数据的门店为 null */
export function countLegacyMatches(storeDb: AppDatabase, storeDbPath: string, match: LegacyMatch): number | null {
  const history = openHistory(storeDbPath)
  if (!history) return null
  const normalized = normalizeMatch(match)
  if (!normalized) return 0
  const params: unknown[] = []
  const where = [matchSql(normalized, params), 'b.red <> 2']
  if (!canViewCost(storeDb)) where.push(`b.type NOT IN (${COST_ONLY_TYPES.join(',')})`)
  return (history.prepare(`SELECT COUNT(*) AS n FROM bill b WHERE ${where.join(' AND ')}`).get(...params) as { n: number }).n
}

/* ── 按单号取销售单明细（地址账本对账单用） ── */
export interface LegacySalesBillLines {
  type: number
  remark: string
  lines: Array<{
    /** 换货单的换入行（body = 1）：货是退回来的 */
    returned: boolean
    name: string
    spec: string
    unit: string
    qty: number
    price: number | null
    money: number | null
    remark: string
  }>
}

/**
 * 欠款流水记的老单号 → 出库 / 退货 / 换货单的明细；没有老系统数据的门店、查不到的单号不在结果里。
 * 同号的单只有红冲成对的两张：取正常单，没有就取被红冲的原单，红冲单（负数那张）不要。
 * 只看销售类单据，用不着成本权限。bill.code 没有索引（老库只读），一次 IN 查完只扫一遍表
 */
export function getLegacySalesBillLinesByCodes(storeDbPath: string, codes: string[]): Record<string, LegacySalesBillLines> {
  const history = openHistory(storeDbPath)
  const unique = [...new Set(codes.filter(Boolean))]
  if (!history || !unique.length) return {}
  const result: Record<string, LegacySalesBillLines> = {}
  const bills = history.prepare(`
    SELECT id, code, type, remark FROM bill
    WHERE code IN (${unique.map(() => '?').join(',')}) AND type IN (${SALES_TYPES.join(',')}) AND red <> 2
    ORDER BY red, id DESC
  `).all(...unique) as Array<{ id: number; code: string; type: number; remark: string }>
  const linesOf = history.prepare('SELECT * FROM line WHERE bill_id = ? ORDER BY body, line_no')
  for (const bill of bills) {
    if (result[bill.code]) continue
    result[bill.code] = {
      type: bill.type,
      remark: bill.remark ?? '',
      lines: (linesOf.all(bill.id) as Array<Record<string, any>>).map(line => ({
        returned: line.body === 1,
        name: line.name,
        spec: line.spec,
        unit: line.unit,
        qty: line.qty,
        price: line.price,
        money: line.money,
        remark: line.remark,
      })),
    }
  }
  return result
}

/* ── 单据详情 ── */
export interface LegacyBillLine {
  body: number
  lineNo: number
  gid: number | null
  name: string
  gcode: string
  spec: string
  brand: string
  pattern: string
  unit: string
  qty: number
  price: number | null
  discount: number | null
  money: number | null
  /** 没有成本权限时为 null */
  cost: number | null
  costMoney: number | null
  /** 明细备注（老系统原样） */
  remark: string
}

export interface LegacyBillDetail {
  id: number
  type: number
  typeLabel: string
  code: string
  date: string
  postTime: string
  red: number
  partner: string
  contact: string
  phone: string
  addr: string
  remark: string
  employee: string
  creator: string
  store: string
  settled: string
  qty: number
  amount: number
  lines: LegacyBillLine[]
  canViewCost: boolean
}

export function getLegacyBill(storeDb: AppDatabase, storeDbPath: string, id: number): LegacyBillDetail {
  const history = requireHistory(storeDbPath)
  const showCost = canViewCost(storeDb)
  const row = history.prepare('SELECT * FROM bill WHERE id = ?').get(id) as Record<string, any> | undefined
  if (!row || (!showCost && COST_ONLY_TYPES.includes(row.type))) throw notFound('老单据不存在', 'NOT_FOUND')
  const lines = history.prepare('SELECT * FROM line WHERE bill_id = ? ORDER BY body, line_no').all(id) as Array<Record<string, any>>
  return {
    id: row.id,
    type: row.type,
    typeLabel: LEGACY_TYPE_LABEL[row.type] ?? String(row.type),
    code: row.code,
    date: row.date,
    postTime: row.post_time,
    red: row.red,
    partner: row.partner,
    contact: row.contact,
    phone: row.phone,
    addr: row.addr,
    remark: row.remark,
    employee: row.employee,
    creator: row.creator,
    store: row.store,
    settled: row.settled,
    qty: row.qty,
    amount: row.amount,
    lines: lines.map(line => ({
      body: line.body,
      lineNo: line.line_no,
      gid: line.gid,
      name: line.name,
      gcode: line.gcode,
      spec: line.spec,
      brand: line.brand,
      pattern: line.pattern,
      unit: line.unit,
      qty: line.qty,
      price: line.price,
      discount: line.discount,
      money: line.money,
      cost: showCost ? line.cost : null,
      costMoney: showCost ? line.cost_money : null,
      remark: line.remark,
    })),
    canViewCost: showCost,
  }
}

/* ── 商品价格史 ── */
export interface LegacyGoodsOption {
  gid: number
  name: string
  gcode: string
  spec: string
  unit: string
  /** 按编号对上的新系统商品（legacyGoodsForNew 才有）；其余为 null */
  goodsId: number | null
}

const toOption = (row: Record<string, any>, goodsId: number | null = null): LegacyGoodsOption => ({
  gid: row.gid, name: row.name, gcode: row.gcode, spec: row.spec, unit: row.unit, goodsId,
})

/** 老商品搜索：老编号 / 货号 */
export function searchLegacyGoods(storeDbPath: string, search: string, limit = 20): LegacyGoodsOption[] {
  const history = requireHistory(storeDbPath)
  const text = search.trim()
  if (!text) return []
  const like = `%${escapeLike(text)}%`
  const rows = history.prepare(`
    SELECT g.gid, g.name, g.gcode, g.spec, g.unit,
           (SELECT COUNT(*) FROM line l WHERE l.gid = g.gid) AS uses
    FROM goods g
    WHERE g.name LIKE ? ESCAPE '\\' OR g.gcode LIKE ? ESCAPE '\\'
    ORDER BY (upper(g.name) = upper(?)) DESC, uses DESC
    LIMIT ?
  `).all(like, like, text, Math.min(50, Math.max(1, limit))) as Array<Record<string, any>>
  return rows.map(row => toOption(row))
}

/**
 * 新系统商品 → 老商品：按编号文字对（老系统的编号 = 新系统的编号，不分大小写）。
 * 老系统里同一个编号可能有好几个货号（不同批进货），都列出来，用得多的在前。
 */
export function legacyGoodsForNew(storeDb: AppDatabase, storeDbPath: string, goodsIds: number[]): LegacyGoodsOption[] {
  const history = openHistory(storeDbPath)
  const ids = [...new Set(goodsIds.filter(id => Number.isInteger(id) && id > 0))]
  if (!history || !ids.length) return []
  const goods = storeDb.prepare(`SELECT id, code FROM goods WHERE id IN (${ids.map(() => '?').join(',')})`)
    .all(...ids) as Array<{ id: number; code: string }>
  const byId = new Map(goods.map(row => [row.id, row.code]))
  const find = history.prepare(`
    SELECT g.gid, g.name, g.gcode, g.spec, g.unit, (SELECT COUNT(*) FROM line l WHERE l.gid = g.gid) AS uses
    FROM goods g WHERE g.name = ? COLLATE NOCASE ORDER BY uses DESC
  `)
  const options: LegacyGoodsOption[] = []
  for (const id of ids) {
    const code = byId.get(id)?.trim()
    if (!code) continue
    for (const row of find.all(code) as Array<Record<string, any>>) options.push(toOption(row, id))
  }
  return options
}

export interface LegacyPriceRow {
  billId: number
  code: string
  type: number
  typeLabel: string
  date: string
  partner: string
  contact: string
  pattern: string
  qty: number
  unit: string
  price: number | null
  cost: number | null
  hits: LegacyMatchHit[]
}

export interface LegacyGoodsPrices {
  goods: LegacyGoodsOption | null
  rows: LegacyPriceRow[]
  /** 这位客户（按匹配条件）最近一次买的价格 */
  lastForCustomer: LegacyPriceRow | null
  /** 最近一次出库售价 */
  lastSale: LegacyPriceRow | null
  /** 最近 10 次出库售价的区间（不含 0 元的赠送 / 补货） */
  recentRange: { min: number; max: number; count: number } | null
  canViewCost: boolean
}

const PRICE_HISTORY_LIMIT = 200

export function getLegacyGoodsPrices(storeDb: AppDatabase, storeDbPath: string, gid: number, match: LegacyMatch): LegacyGoodsPrices {
  const history = requireHistory(storeDbPath)
  const showCost = canViewCost(storeDb)
  const g = history.prepare('SELECT gid, name, gcode, spec, unit FROM goods WHERE gid = ?').get(gid) as Record<string, any> | undefined
  const types = showCost ? [...SALES_TYPES, ...PURCHASE_TYPES] : SALES_TYPES
  const select = (extraWhere: string, params: unknown[], limit: number) => history.prepare(`
    SELECT b.id, b.code, b.type, b.date, b.post_time, b.partner, b.contact, b.phone_digits, b.addr_norm,
           l.line_no, l.body, l.pattern, l.qty, l.unit, l.price, l.cost
    FROM line l JOIN bill b ON b.id = l.bill_id
    WHERE l.gid = ? AND b.red = 0 AND b.type IN (${types.join(',')}) ${extraWhere}
    ORDER BY b.date DESC, b.post_time DESC, b.id DESC
    LIMIT ?
  `).all(gid, ...params, limit) as Array<Record<string, any>>
  const rows = select('', [], PRICE_HISTORY_LIMIT)
  const normalized = normalizeMatch(match)
  // 这位客户买得早、不在最近 200 条里时，单独把他的记录补进来
  if (normalized) {
    const params: unknown[] = []
    const seen = new Set(rows.map(row => `${row.id}:${row.body}:${row.line_no}`))
    for (const row of select(`AND ${matchSql(normalized, params)}`, params, 50)) {
      if (!seen.has(`${row.id}:${row.body}:${row.line_no}`)) rows.push(row)
    }
    rows.sort((a, b) => (b.date + b.post_time).localeCompare(a.date + a.post_time) || b.id - a.id)
  }
  const priceRows: LegacyPriceRow[] = rows.map(row => ({
    billId: row.id,
    code: row.code,
    type: row.type,
    typeLabel: LEGACY_TYPE_LABEL[row.type] ?? String(row.type),
    date: row.date,
    partner: row.partner,
    contact: row.contact,
    pattern: row.pattern,
    qty: row.qty,
    unit: row.unit,
    price: row.price,
    cost: showCost ? row.cost : null,
    hits: hitsOf(row as any, normalized),
  }))
  const sales = priceRows.filter(row => row.type === 601)
  const recent = sales.filter(row => (row.price ?? 0) > 0).slice(0, 10).map(row => row.price as number)
  const option = g ? toOption(g) : null
  return {
    goods: option,
    rows: priceRows,
    lastForCustomer: sales.find(row => row.hits.length > 0) ?? null,
    lastSale: sales[0] ?? null,
    recentRange: recent.length ? { min: Math.min(...recent), max: Math.max(...recent), count: recent.length } : null,
    canViewCost: showCost,
  }
}

/* ── 商品查询（「老系统单据 → 商品」页签，2026-10-24） ──
 * 照 lk361/lk361_viewer.py 的商品页，只留查询用的列（清洗用的候选供货商、新系统对照、待清理不要）。
 * 档案和统计是 lk361_history_export.py 从 lk_goods 带过来的；旧版导出文件没有这些列，catalogReady = false，
 * 页面提示重新导出。最近进价、进货日期、进货明细、色号的进货数只给能看成本的账号。
 */
export interface LegacyGoodsQuery {
  search?: string
  category?: string
  /** nonzero / positive / negative / zero */
  stock?: string
  /** '1' 有单据 / '0' 没有单据 */
  used?: string
  /** recent（默认）/ bills / stock_desc / stock_asc */
  sort?: string
  page?: number
  pageSize?: number
}

export interface LegacyGoodsRow {
  gid: number
  name: string
  /** 简名；和编号相同时为空 */
  brief: string
  gcode: string
  spec: string
  unit: string
  /** 「1件=13片」；没有包装换算为空 */
  packText: string
  location: string
  /** 品牌：origin 里的中文，没有时取单据上的品牌字段 */
  brand: string
  colors: string[]
  category: string
  stopped: boolean
  stockQty: number | null
  /** 没有成本权限时为 null */
  lastInPrice: number | null
  lastSalePrice: number | null
  lastSaleDate: string
  saleQty: number | null
  billCount: number
  lastBillDate: string
}

export interface LegacyGoodsPage {
  /** 老单据库是旧版导出的、没带商品档案：页面提示重新导出 */
  catalogReady: boolean
  rows: LegacyGoodsRow[]
  total: number
  page: number
  pageSize: number
  /** 各分类的商品数（按除分类以外的同一组条件统计） */
  categories: Array<{ name: string; count: number }>
  canViewCost: boolean
}

const GOODS_SORTS: Record<string, string> = {
  recent: "g.last_bill_date = '', g.last_bill_date DESC, g.bill_count DESC, g.gid DESC",
  bills: 'g.bill_count DESC, g.gid DESC',
  // 没有结存记录的（NULL）排最后；从低到高时负库存排最前
  stock_desc: 'g.stock_qty IS NULL, g.stock_qty DESC, g.gid DESC',
  stock_asc: 'g.stock_qty IS NULL, g.stock_qty ASC, g.gid DESC',
}
const GOODS_STOCK_FILTERS: Record<string, string> = {
  nonzero: 'COALESCE(g.stock_qty, 0) <> 0',
  positive: 'g.stock_qty > 0',
  negative: 'g.stock_qty < 0',
  zero: 'COALESCE(g.stock_qty, 0) = 0',
}
/** 分类为空的商品在筛选里叫这个 */
export const LEGACY_NO_CATEGORY = '（未分类）'

function hasGoodsCatalog(history: HistoryDb) {
  return (history.prepare('PRAGMA table_info(goods)').all() as Array<{ name: string }>).some(column => column.name === 'stock_qty')
}

const packTextOf = (row: Record<string, any>) =>
  row.pack_unit && Number(row.pack_qty) > 0 ? `1${row.pack_unit}=${Number(row.pack_qty)}${row.unit}` : ''

function toGoodsRow(row: Record<string, any>, showCost: boolean): LegacyGoodsRow {
  return {
    gid: row.gid,
    name: row.name,
    brief: row.brief ?? '',
    gcode: row.gcode,
    spec: row.spec,
    unit: row.unit,
    packText: packTextOf(row),
    location: row.location ?? '',
    brand: row.maker || row.brand || '',
    colors: String(row.colors ?? '').split(',').map(color => color.trim()).filter(Boolean),
    category: row.category ?? '',
    stopped: Boolean(row.stopped),
    stockQty: row.stock_qty ?? null,
    lastInPrice: showCost ? row.last_in_price ?? null : null,
    lastSalePrice: row.last_sale_price ?? null,
    lastSaleDate: row.last_sale_date ?? '',
    saleQty: row.sale_qty ?? null,
    billCount: row.bill_count ?? 0,
    lastBillDate: row.last_bill_date ?? '',
  }
}

export function listLegacyGoodsCatalog(storeDb: AppDatabase, storeDbPath: string, query: LegacyGoodsQuery): LegacyGoodsPage {
  const history = requireHistory(storeDbPath)
  const showCost = canViewCost(storeDb)
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize) || 50)))
  const page = Math.max(1, Math.floor(Number(query.page) || 1))
  if (!hasGoodsCatalog(history)) {
    return { catalogReady: false, rows: [], total: 0, page, pageSize, categories: [], canViewCost: showCost }
  }

  const where: string[] = []
  const params: unknown[] = []
  const search = String(query.search ?? '').trim()
  if (search) {
    const like = `%${escapeLike(search)}%`
    const columns = ['g.name', 'g.gcode', 'g.brief', 'g.spec', 'g.brand', 'g.maker', 'g.location', 'g.colors']
    where.push(`(${columns.map(column => `${column} LIKE ? ESCAPE '\\'`).join(' OR ')})`)
    params.push(...columns.map(() => like))
  }
  const stock = GOODS_STOCK_FILTERS[String(query.stock ?? '')]
  if (stock) where.push(stock)
  if (query.used === '1') where.push('g.bill_count > 0')
  else if (query.used === '0') where.push('g.bill_count = 0')

  const categoryWhere = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const categories = history.prepare(`
    SELECT CASE WHEN g.category = '' THEN ? ELSE g.category END AS name, COUNT(*) AS count
    FROM goods g ${categoryWhere} GROUP BY 1 ORDER BY count DESC
  `).all(LEGACY_NO_CATEGORY, ...params) as Array<{ name: string; count: number }>

  const category = String(query.category ?? '').trim()
  if (category === LEGACY_NO_CATEGORY) where.push("g.category = ''")
  else if (category) { where.push('g.category = ?'); params.push(category) }

  const fullWhere = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (history.prepare(`SELECT COUNT(*) AS n FROM goods g ${fullWhere}`).get(...params) as { n: number }).n
  const order = GOODS_SORTS[String(query.sort ?? '')] ?? GOODS_SORTS.recent
  const rows = history.prepare(`SELECT g.* FROM goods g ${fullWhere} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>
  return { catalogReady: true, rows: rows.map(row => toGoodsRow(row, showCost)), total, page, pageSize, categories, canViewCost: showCost }
}

export interface LegacyGoodsColor {
  /** 空串 = 明细里没填色号 */
  color: string
  lines: number
  /** 净进货（进货 − 进货退货）；没有成本权限时为 null */
  inQty: number | null
  /** 净销售（出库 − 退货） */
  saleQty: number
  lastDate: string
}

export interface LegacyGoodsLine {
  billId: number
  code: string
  type: number
  typeLabel: string
  date: string
  red: number
  partner: string
  contact: string
  addr: string
  pattern: string
  qty: number
  unit: string
  price: number | null
  money: number | null
  remark: string
}

export interface LegacyGoodsDetail extends LegacyGoodsRow {
  memo: string
  createdAt: string
  /** 没有成本权限时为空 */
  firstInDate: string
  lastInDate: string
  /** 按色号汇总，只算正常单（红冲的一对不算） */
  colorStats: LegacyGoodsColor[]
  /** 最近的明细，红冲相关的也列（页面灰显），最多 LEGACY_GOODS_LINE_LIMIT 行 */
  lines: LegacyGoodsLine[]
  canViewCost: boolean
}

export const LEGACY_GOODS_LINE_LIMIT = 200

export function getLegacyGoodsDetail(storeDb: AppDatabase, storeDbPath: string, gid: number): LegacyGoodsDetail {
  const history = requireHistory(storeDbPath)
  if (!hasGoodsCatalog(history)) throw notFound('老单据库没有商品档案，请重新导出', 'LEGACY_CATALOG_MISSING')
  const showCost = canViewCost(storeDb)
  const row = history.prepare('SELECT * FROM goods WHERE gid = ?').get(gid) as Record<string, any> | undefined
  if (!row) throw notFound('老商品不存在', 'NOT_FOUND')
  const visible = showCost ? '' : `AND b.type NOT IN (${COST_ONLY_TYPES.join(',')})`

  const colorStats = (history.prepare(`
    SELECT TRIM(l.pattern) AS color, COUNT(*) AS lines, MAX(b.date) AS last_date,
           ROUND(SUM(CASE b.type WHEN 501 THEN l.qty WHEN 502 THEN -l.qty ELSE 0 END), 4) AS in_qty,
           ROUND(SUM(CASE b.type WHEN 601 THEN l.qty WHEN 602 THEN -l.qty ELSE 0 END), 4) AS sale_qty
    FROM line l JOIN bill b ON b.id = l.bill_id
    WHERE l.gid = ? AND b.red = 0 ${visible}
    GROUP BY TRIM(l.pattern) ORDER BY last_date DESC
  `).all(gid) as Array<Record<string, any>>).map(color => ({
    color: color.color ?? '',
    lines: color.lines,
    inQty: showCost ? color.in_qty : null,
    saleQty: color.sale_qty,
    lastDate: color.last_date,
  }))

  const lines = (history.prepare(`
    SELECT b.id, b.code, b.type, b.date, b.red, b.partner, b.contact, b.addr,
           l.pattern, l.qty, l.unit, l.price, l.money, l.remark
    FROM line l JOIN bill b ON b.id = l.bill_id
    WHERE l.gid = ? ${visible}
    ORDER BY b.date DESC, b.post_time DESC, b.id DESC, l.body, l.line_no
    LIMIT ${LEGACY_GOODS_LINE_LIMIT}
  `).all(gid) as Array<Record<string, any>>).map(line => ({
    billId: line.id,
    code: line.code,
    type: line.type,
    typeLabel: LEGACY_TYPE_LABEL[line.type] ?? String(line.type),
    date: line.date,
    red: line.red,
    partner: line.partner,
    contact: line.contact,
    addr: line.addr,
    pattern: line.pattern,
    qty: line.qty,
    unit: line.unit,
    price: line.price,
    money: line.money,
    remark: line.remark,
  }))

  return {
    ...toGoodsRow(row, showCost),
    memo: row.memo ?? '',
    createdAt: row.created_at ?? '',
    firstInDate: showCost ? row.first_in_date ?? '' : '',
    lastInDate: showCost ? row.last_in_date ?? '' : '',
    colorStats,
    lines,
    canViewCost: showCost,
  }
}
