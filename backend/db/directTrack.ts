/**
 * 调货开单追踪（2026-10-29 用户定）。原型见 specs/002-inventory/prototypes/direct-track.html。
 *
 * 要解决的事：从别的供货商调了货，客户拿走了却忘了开销售单——钱收不回来，电脑库存还凭空多一笔。
 * 难点是货一入库就和原有库存混在一起，分不清这批开没开过单。所以这里**不追踪货，只追踪「这批有没有对应的销售单」**：
 *
 * · 进池子：审核入库时标了「追踪」的行（调货默认开，采购单备货默认关）各进一条，数量 = 实收。
 * · 划掉：销售出库单过账时，按「商品（goods_id）+ 这张单里该商品的数量合计 + 仓库」去找，
 *   对上就划掉最早进池子的那一条。调货是给某个客户定制的，开单数量本来就等于调货数量。
 *   色号不参与（开单常用 DF，或者写得不一样）；同一编号拆成几行（色号 / 库位不同）按合计比。
 *   不做容差、不往回查（进池子之前过账的单不算，先开单后入库很少，用户定）。
 * · 提醒：入库满 N 天（预警规则 trackDays，默认 3；入库当天算第 0 天）还没划掉的，在销售单列表页出横幅，
 *   看过可以忽略。销售单红冲不放回；入库单红冲 = 货没进来，作废。
 *
 * 依赖方向：core ← log ← stockAlertRules ← directTrack ← stockInbound / purchaseReturn / sales。
 */
import { type AppDatabase, createValidationError, escapeHtml, nowLocal, readPositiveNumber } from './core'
import { writeLog } from './log'
import { getStockAlertRules } from './stockAlertRules'

export type DirectTrackStatus = 'OPEN' | 'MATCHED' | 'IGNORED' | 'VOID'

export interface DirectTrackEntry {
  inboundItemId: number
  recordId: number
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  qty: number
  warehouseId: number
  supplierName: string
  address: string
  recordDate: string
}

export interface DirectTrackRow {
  id: number
  code: string
  spec: string
  colorCode: string
  unit: string
  qty: number
  supplierName: string
  address: string
  recordDate: string
  /** 入库（审核）时间 */
  pooledAt: string
  status: DirectTrackStatus
  /** 入库到今天过了几天，入库当天是 0 */
  ageDays: number
  /** 还没划掉、已经满提醒天数 */
  due: boolean
  matchedOrderId: number
  matchedOrderNo: string
  matchedAt: string
  closedByName: string
  closedAt: string
}

/** due = 满天数还没开单 · open = 追踪中、还没到天数 · matched = 近 30 天已自动开单匹配 · ignored = 近 30 天已手动忽略 */
export type DirectTrackTab = 'due' | 'open' | 'matched' | 'ignored'

export interface DirectTrackPool {
  rows: DirectTrackRow[]
  counts: Record<DirectTrackTab, number>
  trackDays: number
  total: number
  page: number
  pageSize: number
}

const DONE_DAYS = 30
const DEFAULT_PAGE_SIZE = 25
const MAX_PAGE_SIZE = 200
const QTY_EPSILON = 0.0001

const todayOf = (now: string) => now.slice(0, 10)

/** 'YYYY-MM-DD' 加减天数（同 stock.ts 的 shiftIsoDate，这里不依赖 stock） */
function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
}

function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86400000)
}

/** 入库日期不晚于它的、还没划掉的就该提醒了 */
function dueCutoff(db: AppDatabase): string {
  return shiftDate(todayOf(nowLocal()), -getStockAlertRules(db).trackDays)
}

/** 审核入库时调用（同一个事务里）。一条入库明细最多一条 */
export function addToTrackPool(db: AppDatabase, entry: DirectTrackEntry) {
  if (!(entry.goodsId > 0) || !(entry.qty > 0)) return
  db.prepare(`
    INSERT OR IGNORE INTO direct_track_pool
      (inbound_item_id, record_id, goods_id, code, spec, color_code, unit, qty, warehouse_id,
       supplier_name, address, record_date, pooled_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.inboundItemId, entry.recordId, entry.goodsId, entry.code, entry.spec, entry.colorCode, entry.unit,
    entry.qty, entry.warehouseId, entry.supplierName, entry.address, entry.recordDate, nowLocal(),
  )
}

/**
 * 销售出库单过账时调用（同一个事务里）：按商品汇总这张单的数量，逐个去池子里找对得上的，划掉最早的那条。
 * 返回划掉了几条
 */
export function matchSalesOrderTracks(db: AppDatabase, orderId: number, warehouseId: number): number {
  const sums = db.prepare(`
    SELECT goods_id, SUM(qty) AS qty FROM sales_order_items WHERE order_id = ? AND goods_id > 0 GROUP BY goods_id
  `).all(orderId) as Array<{ goods_id: number; qty: number }>
  if (sums.length === 0) return 0
  const find = db.prepare(`
    SELECT id FROM direct_track_pool
    WHERE status = 'OPEN' AND goods_id = ? AND warehouse_id = ? AND ABS(qty - ?) < ${QTY_EPSILON}
    ORDER BY pooled_at, id LIMIT 1
  `)
  const mark = db.prepare(`
    UPDATE direct_track_pool SET status = 'MATCHED', matched_order_id = ?, matched_at = ? WHERE id = ?
  `)
  const now = nowLocal()
  let matched = 0
  for (const sum of sums) {
    const hit = find.get(sum.goods_id, warehouseId, Number(sum.qty)) as { id: number } | undefined
    if (!hit) continue
    mark.run(orderId, now, hit.id)
    matched += 1
  }
  return matched
}

/** 入库单红冲：货没进来，这些明细进过池子的还没划掉的作废 */
export function voidInboundTracks(db: AppDatabase, inboundItemIds: number[], operatorId = 0) {
  if (inboundItemIds.length === 0) return
  db.prepare(`
    UPDATE direct_track_pool SET status = 'VOID', closed_by = ?, closed_at = ?
    WHERE status = 'OPEN' AND inbound_item_id IN (SELECT value FROM json_each(?))
  `).run(operatorId, nowLocal(), JSON.stringify(inboundItemIds))
}

/** 横幅用：满天数还没开单的条数。提醒关掉了就是 0 */
export function getTrackOverdueCount(db: AppDatabase, warehouseId?: number): number {
  if (!getStockAlertRules(db).trackEnabled) return 0
  const wh = readPositiveNumber(warehouseId)
  const row = db.prepare(`
    SELECT COUNT(*) AS n FROM direct_track_pool
    WHERE status = 'OPEN' AND substr(pooled_at, 1, 10) <= ?${wh ? ' AND warehouse_id = ?' : ''}
  `).get(dueCutoff(db), ...(wh ? [wh] : [])) as { n: number }
  return Number(row.n ?? 0)
}

export function getTrackPool(
  db: AppDatabase,
  filters: { tab?: unknown; warehouseId?: unknown; page?: unknown; pageSize?: unknown } = {},
): DirectTrackPool {
  const tab: DirectTrackTab =
    filters.tab === 'open' || filters.tab === 'matched' || filters.tab === 'ignored'
      ? filters.tab
      : 'due'
  const wh = readPositiveNumber(filters.warehouseId)
  const whSql = wh ? ' AND p.warehouse_id = ?' : ''
  const whParams = wh ? [wh] : []
  const cutoff = dueCutoff(db)
  const doneSince = shiftDate(todayOf(nowLocal()), -DONE_DAYS)
  const conditions: Record<DirectTrackTab, string> = {
    due: `p.status = 'OPEN' AND substr(p.pooled_at, 1, 10) <= '${cutoff}'`,
    open: `p.status = 'OPEN' AND substr(p.pooled_at, 1, 10) > '${cutoff}'`,
    matched: `p.status = 'MATCHED' AND substr(p.matched_at, 1, 10) >= '${doneSince}'`,
    ignored: `p.status = 'IGNORED' AND p.dismissed_at = '' AND substr(p.closed_at, 1, 10) >= '${doneSince}'`,
  }
  const countRow = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN ${conditions.due} THEN 1 ELSE 0 END), 0) AS due,
      COALESCE(SUM(CASE WHEN ${conditions.open} THEN 1 ELSE 0 END), 0) AS open,
      COALESCE(SUM(CASE WHEN ${conditions.matched} THEN 1 ELSE 0 END), 0) AS matched,
      COALESCE(SUM(CASE WHEN ${conditions.ignored} THEN 1 ELSE 0 END), 0) AS ignored
    FROM direct_track_pool p
    WHERE 1=1${whSql}
  `).get(...whParams) as Record<DirectTrackTab, number>
  const counts: Record<DirectTrackTab, number> = {
    due: Number(countRow.due ?? 0),
    open: Number(countRow.open ?? 0),
    matched: Number(countRow.matched ?? 0),
    ignored: Number(countRow.ignored ?? 0),
  }
  const orderBy: Record<DirectTrackTab, string> = {
    due: 'p.pooled_at ASC, p.id ASC',
    open: 'p.pooled_at ASC, p.id ASC',
    matched: 'p.matched_at DESC, p.id DESC',
    ignored: 'p.closed_at DESC, p.id DESC',
  }
  const total = counts[tab]
  const shouldPaginate = tab === 'matched' || tab === 'ignored'
    || filters.page !== undefined || filters.pageSize !== undefined
  let page = 1
  let pageSize = total
  let limitSql = ''
  const queryParams: unknown[] = [...whParams]
  if (shouldPaginate) {
    pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(readPositiveNumber(filters.pageSize) ?? DEFAULT_PAGE_SIZE)))
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    page = Math.min(totalPages, Math.max(1, Math.floor(readPositiveNumber(filters.page) ?? 1)))
    limitSql = ' LIMIT ? OFFSET ?'
    queryParams.push(pageSize, (page - 1) * pageSize)
  }
  const today = todayOf(nowLocal())
  const rows = (db.prepare(`
    SELECT p.*, COALESCE(o.order_no, '') AS matched_order_no, COALESCE(u.display_name, '') AS closed_by_name
    FROM direct_track_pool p
    LEFT JOIN sales_orders o ON o.id = p.matched_order_id
    LEFT JOIN users u ON u.id = p.closed_by
    WHERE ${conditions[tab]}${whSql}
    ORDER BY ${orderBy[tab]}${limitSql}
  `).all(...queryParams) as Record<string, unknown>[]).map(row => {
    const pooledAt = String(row.pooled_at ?? '')
    const status = String(row.status) as DirectTrackStatus
    return {
      id: Number(row.id),
      code: String(row.code ?? ''),
      spec: String(row.spec ?? ''),
      colorCode: String(row.color_code ?? ''),
      unit: String(row.unit ?? ''),
      qty: Number(row.qty ?? 0),
      supplierName: String(row.supplier_name ?? ''),
      address: String(row.address ?? ''),
      recordDate: String(row.record_date ?? ''),
      pooledAt,
      status,
      ageDays: daysFrom(pooledAt, today),
      due: status === 'OPEN' && pooledAt.slice(0, 10) <= cutoff,
      matchedOrderId: Number(row.matched_order_id ?? 0),
      matchedOrderNo: String(row.matched_order_no ?? ''),
      matchedAt: String(row.matched_at ?? ''),
      closedByName: String(row.closed_by_name ?? ''),
      closedAt: String(row.closed_at ?? ''),
    }
  })
  return { rows, counts, trackDays: getStockAlertRules(db).trackDays, total, page, pageSize }
}

function requireTrack(db: AppDatabase, id: number) {
  const row = db.prepare('SELECT * FROM direct_track_pool WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('这条追踪记录不存在，可能已被删除')
  return row
}

/** 看过、确认不用开单（或者已经开在别的编号 / 数量上了）：移出池子，不再提醒 */
export function ignoreTrack(db: AppDatabase, id: number, operatorId = 0) {
  const row = requireTrack(db, id)
  if (row.status !== 'OPEN') throw createValidationError('这条已经不在追踪中了，刷新看看')
  db.prepare("UPDATE direct_track_pool SET status = 'IGNORED', closed_by = ?, closed_at = ? WHERE id = ?")
    .run(operatorId, nowLocal(), id)
  writeLog(db, `忽略调货开单追踪：<strong>${escapeHtml(String(row.code ?? ''))}</strong> × ${Number(row.qty)}（${escapeHtml(String(row.supplier_name ?? ''))}）`, 'other')
}

/** 忽略错了：放回池子，照常匹配、提醒 */
export function restoreTrack(db: AppDatabase, id: number) {
  const row = requireTrack(db, id)
  if (row.status !== 'IGNORED') throw createValidationError('只有忽略过的才能恢复追踪')
  if (String(row.dismissed_at ?? '')) throw createValidationError('这条记录已彻底隐藏，无法恢复追踪')
  db.prepare("UPDATE direct_track_pool SET status = 'OPEN', closed_by = 0, closed_at = '' WHERE id = ?").run(id)
  writeLog(db, `恢复调货开单追踪：<strong>${escapeHtml(String(row.code ?? ''))}</strong> × ${Number(row.qty)}`, 'other')
}

/** 不再提示：彻底隐藏已忽略的记录，不再出现在任何页签中，也不可恢复 */
export function dismissTrack(db: AppDatabase, id: number) {
  const row = requireTrack(db, id)
  if (row.status !== 'IGNORED') throw createValidationError('只有已忽略的记录才能设为不再提示')
  if (String(row.dismissed_at ?? '')) throw createValidationError('这条记录已经隐藏了，刷新看看')
  db.prepare('UPDATE direct_track_pool SET dismissed_at = ? WHERE id = ?').run(nowLocal(), id)
  writeLog(db, `彻底隐藏调货开单追踪：<strong>${escapeHtml(String(row.code ?? ''))}</strong> × ${Number(row.qty)}（${escapeHtml(String(row.supplier_name ?? ''))}）`, 'other')
}
