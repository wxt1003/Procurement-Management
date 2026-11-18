/** 开单对照的跨来源只读查询。两边取排序前缀后合并分页，不把历史库并入业务库。 */
import { type AppDatabase, createValidationError } from './core'
import { getLk361HistoryDb } from './lk361History'
import { moneyToCents } from '../../src/utils/money'

export type RelatedSource = 'current' | 'legacy'
export type RelatedHit = 'ledger' | 'phone' | 'addr' | 'cust'
export interface RelatedBillQuery {
  phone?: string
  addr?: string
  cust?: string
  customerId?: number
  ledgerId?: number
  warehouseId?: number
  excludeOrderId?: number
  isWalkIn?: boolean
  scope?: 'address' | 'customer'
  manual?: boolean
  source?: RelatedSource | 'all'
  segment?: '' | 'out' | 'ret' | 'exchange'
  from?: string
  to?: string
  search?: string
  showRed?: boolean
  includeInactive?: boolean
  page?: number
  pageSize?: number
}
export interface RelatedBillRow {
  id: number
  source: RelatedSource
  code: string
  date: string
  sortTime: string
  type: 'out' | 'ret' | 'exchange'
  typeLabel: string
  status: string
  red: number
  partner: string
  contact: string
  phone: string
  addr: string
  remark: string
  goodsSummary: string
  amountCents: number
  hits: RelatedHit[]
}
export interface RelatedBillPage {
  rows: RelatedBillRow[]
  total: number
  page: number
  pageSize: number
  sourceCounts: Record<'all' | RelatedSource, number>
  legacyAvailable: boolean
}
const digits = (text: unknown) => String(text ?? '').replace(/\D/g, '')
const address = (text: unknown) => String(text ?? '').replace(/\s+/g, '')
const registered = new WeakSet<AppDatabase>()
function register(db: AppDatabase) {
  if (registered.has(db)) return
  db.function('related_digits', { deterministic: true }, digits)
  db.function('related_address', { deterministic: true }, address)
  registered.add(db)
}
const positiveId = (value: unknown) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0

export function listRelatedBills(db: AppDatabase, storePath: string, query: RelatedBillQuery): RelatedBillPage {
  const history = getLk361HistoryDb(storePath)
  const page = Math.max(1, Math.floor(Number(query.page) || 1))
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.pageSize) || 25)))
  if (!Number.isSafeInteger(page) || page > 100000) throw createValidationError('页码超出范围')
  for (const value of [query.from, query.to]) {
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw createValidationError('日期格式应为 YYYY-MM-DD')
  }
  if (query.source && !['all', 'current', 'legacy'].includes(query.source)) throw createValidationError('未知的单据来源')
  if (query.segment && !['out', 'ret', 'exchange'].includes(query.segment)) throw createValidationError('未知的单据类型')
  const sourceCounts = { all: 0, current: 0, legacy: 0 }
  const empty = (): RelatedBillPage => ({ rows: [], total: 0, page, pageSize, sourceCounts, legacyAvailable: !!history })
  const phone = String(query.phone ?? '').split(/[/,，、;；]+/).map(digits).sort((a, b) => b.length - a.length)[0] ?? ''
  const addr = address(query.addr)
  const customerId = positiveId(query.customerId)
  const ledgerId = positiveId(query.ledgerId)
  // 客户是否散客以库中档案为准，不能靠客户端声明绕过共用户过滤。
  const customer = customerId ? db.prepare('SELECT name, is_walk_in FROM debt_customers WHERE id = ?').get(customerId) as { name: string; is_walk_in: number } | undefined : undefined
  const ledger = ledgerId ? db.prepare(`SELECT l.customer_id, c.is_walk_in FROM debt_ledgers l JOIN debt_customers c ON c.id = l.customer_id WHERE l.id = ?`).get(ledgerId) as { customer_id: number; is_walk_in: number } | undefined : undefined
  const walk = query.isWalkIn || !!customer?.is_walk_in || !!ledger?.is_walk_in
  const cust = query.scope === 'customer' && !walk ? String(customer?.name ?? query.cust ?? '').trim() : ''
  const useCustomer = query.scope === 'customer' && !walk && !!customer
  const useLedger = !walk && !!ledger && (!customerId || ledger.customer_id === customerId)
  const usePhone = phone.length >= 7
  const useAddr = addr.length >= 6
  const search = String(query.search ?? '').trim()
  if (query.manual ? search.length < 2 : !(useLedger || useCustomer || usePhone || useAddr || (cust && cust !== '零售'))) return empty()
  const take = page * pageSize
  const currentWarehouse = positiveId(query.warehouseId) || Number((db.prepare('SELECT id FROM warehouses WHERE is_active = 1 ORDER BY is_default DESC, id LIMIT 1').get() as { id: number } | undefined)?.id ?? 0)
  register(db)
  if (history) register(history)

  function read(connection: AppDatabase, source: RelatedSource): RelatedBillRow[] {
    const isCurrent = source === 'current'
    const params: (string | number)[] = []
    const match: string[] = []
    const hits: Array<[RelatedHit, string, string | number]> = []
    const date = 'b.date'
    const phoneColumn = isCurrent ? 'related_digits(b.recipient_phone)' : 'b.phone_digits'
    const addrColumn = isCurrent ? 'related_address(b.address)' : 'b.addr_norm'
    if (isCurrent && useLedger) { match.push('b.ledger_id = ?'); params.push(ledgerId); hits.push(['ledger', 'ledger_id', ledgerId]) }
    if (usePhone) { match.push(`instr(${phoneColumn}, ?) > 0`); params.push(phone) }
    if (useAddr) { match.push(`(length(${addrColumn}) >= 6 AND (instr(${addrColumn}, ?) > 0 OR instr(?, ${addrColumn}) > 0))`); params.push(addr, addr) }
    if (isCurrent && useCustomer) { match.push('b.customer_id = ?'); params.push(customerId); hits.push(['cust', 'customer_id', customerId]) }
    if (!isCurrent && cust && cust !== '零售') { match.push('b.partner = ?'); params.push(cust); hits.push(['cust', 'partner', cust]) }
    const where = query.manual ? [] : [match.length ? `(${match.join(' OR ')})` : '0']
    // 手动搜索忽略身份匹配；对应参数也必须一起清掉。
    if (query.manual) params.length = 0
    if (isCurrent) {
      where.push('b.warehouse_id = ?'); params.push(currentWarehouse)
      if (positiveId(query.excludeOrderId)) { where.push('b.id <> ?'); params.push(positiveId(query.excludeOrderId)) }
      if (!query.includeInactive) where.push("b.status = 'POSTED'")
      if (!query.showRed) where.push("b.doc_type <> 'REVERSAL'")
      if (query.segment === 'exchange') where.push('0')
      else if (query.segment) {
        const type = query.segment === 'out' ? 'OUT' : 'RETURN'
        where.push('(b.doc_type = ? OR (b.doc_type = \'REVERSAL\' AND src.doc_type = ?))'); params.push(type, type)
      }
    } else {
      where.push('b.type IN (601,602,603)')
      if (!query.showRed) where.push('b.red <> 2')
      if (query.segment) { where.push('b.type = ?'); params.push({ out: 601, ret: 602, exchange: 603 }[query.segment]) }
    }
    if (query.from) { where.push(`${date} >= ?`); params.push(query.from) }
    if (query.to) { where.push(`${date} <= ?`); params.push(query.to) }
    if (search) {
      const columns = isCurrent ? ['b.order_no', 'b.recipient', 'b.recipient_phone', 'b.address', 'b.remark', 'b.customer_name'] : ['b.code', 'b.contact', 'b.phone', 'b.addr', 'b.remark', 'b.partner']
      const like = `%${search.replace(/[\\%_]/g, c => `\\${c}`)}%`
      const clauses = columns.map(column => `${column} LIKE ? ESCAPE '\\'`)
      params.push(...columns.map(() => like))
      clauses.push(isCurrent
        ? `EXISTS (SELECT 1 FROM sales_order_items i WHERE i.order_id = b.id AND (i.code LIKE ? ESCAPE '\\' OR i.spec LIKE ? ESCAPE '\\'))`
        : `EXISTS (SELECT 1 FROM line i WHERE i.bill_id = b.id AND (i.name LIKE ? ESCAPE '\\' OR i.gcode LIKE ? ESCAPE '\\'))`)
      params.push(like, like)
      where.push(`(${clauses.join(' OR ')})`)
    }
    const from = isCurrent ? 'sales_orders b LEFT JOIN sales_orders src ON src.id = b.source_order_id' : 'bill b'
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    sourceCounts[source] = (connection.prepare(`SELECT COUNT(*) AS n FROM ${from} ${whereSql}`).get(...params) as { n: number }).n
    if (query.source && query.source !== 'all' && query.source !== source) return []
    const selection = isCurrent ? `b.*, src.doc_type AS source_doc_type,
      (SELECT GROUP_CONCAT(code, '、') FROM (SELECT code FROM sales_order_items WHERE order_id = b.id ORDER BY id LIMIT 3)) AS goods_summary`
      : 'b.*'
    const sort = isCurrent ? 'b.date DESC, b.posted_at DESC, b.id DESC' : 'b.date DESC, b.post_time DESC, b.id DESC'
    return (connection.prepare(`SELECT ${selection} FROM ${from} ${whereSql} ORDER BY ${sort} LIMIT ?`).all(...params, take) as Record<string, unknown>[]).map(row => {
      const rowPhone = isCurrent ? digits(row.recipient_phone) : String(row.phone_digits ?? '')
      const rowAddr = isCurrent ? address(row.address) : String(row.addr_norm ?? '')
      const matched: RelatedHit[] = query.manual ? [] : hits.filter(([, column, value]) => row[column] === value).map(([hit]) => hit)
      if (!query.manual && usePhone && rowPhone.includes(phone)) matched.push('phone')
      if (!query.manual && useAddr && rowAddr.length >= 6 && (rowAddr.includes(addr) || addr.includes(rowAddr))) matched.push('addr')
      const type = isCurrent ? (row.doc_type === 'RETURN' || row.source_doc_type === 'RETURN' ? 'ret' : 'out') : row.type === 602 ? 'ret' : row.type === 603 ? 'exchange' : 'out'
      return {
        id: Number(row.id), source, code: String(isCurrent ? row.order_no || (row.status === 'DRAFT' ? '草稿 · 未分配' : '—') : row.code),
        date: String(row.date), sortTime: String(isCurrent ? row.posted_at : row.post_time), type,
        typeLabel: { out: '出库', ret: '退货', exchange: '换货' }[type], status: isCurrent ? String(row.status) : 'POSTED',
        red: isCurrent ? row.doc_type === 'REVERSAL' ? 2 : Number(row.reversed_by_id) > 0 ? 1 : 0 : Number(row.red),
        partner: String((isCurrent ? row.customer_name : row.partner) ?? ''), contact: String((isCurrent ? row.recipient : row.contact) ?? ''),
        phone: String((isCurrent ? row.recipient_phone : row.phone) ?? ''), addr: String((isCurrent ? row.address : row.addr) ?? ''),
        remark: String(row.remark ?? ''), goodsSummary: String(row.goods_summary ?? ''),
        amountCents: isCurrent ? Number(row.total_cents) : moneyToCents(Number(row.amount)), hits: matched,
      }
    })
  }
  const rows = [...read(db, 'current'), ...(history ? read(history, 'legacy') : [])]
  sourceCounts.all = sourceCounts.current + sourceCounts.legacy
  const total = query.source === 'current' ? sourceCounts.current : query.source === 'legacy' ? sourceCounts.legacy : sourceCounts.all
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.sortTime.localeCompare(a.sortTime) || b.source.localeCompare(a.source) || b.id - a.id)
  return { rows: rows.slice((page - 1) * pageSize, take), total, page, pageSize, sourceCounts, legacyAvailable: !!history }
}
