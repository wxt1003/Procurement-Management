/**
 * 销售单据费用：名称字典 + 单据上的费用行。
 *
 * 名称字典在「设置 → 系统字段管理」维护，与库位同构（名字即主键、sort_order 定顺序、
 * 被单据用过就不能删），不预置默认值。
 *
 * 费用行挂在出库单 / 退货单上，**金额可正可负，按单据自己的方向计入合计**：
 * 出库单上正数是向客户多收（运费、搬运费），负数是优惠；退货单上正数是多退给客户，
 * 负数是从退款里扣（退货运费、手续费）。货款与费用分开存（fee_cents），合计 = 货款 + 费用。
 */
import {
  createConflictError,
  createValidationError,
  escapeHtml,
  readNumber,
  type AppDatabase,
} from './core'
import { writeLog } from './log'

export interface SalesOrderFee {
  name: string
  amountCents: number
}

/* ── 名称字典 ─────────────────────────────────────────────── */

export function getSalesFeeNames(db: AppDatabase): string[] {
  const rows = db.prepare('SELECT name FROM sales_fee_names ORDER BY sort_order, rowid').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addSalesFeeName(db: AppDatabase, name: unknown): string {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('费用名称不能为空')
  if (getSalesFeeNames(db).includes(clean)) throw createValidationError(`费用名称「${clean}」已存在`)
  const nextRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort FROM sales_fee_names')
    .get() as { next_sort: number } | undefined
  db.prepare('INSERT INTO sales_fee_names (name, sort_order) VALUES (?, ?)')
    .run(clean, Number(nextRow?.next_sort ?? 1))
  writeLog(db, `新增单据费用名称：<strong>${escapeHtml(clean)}</strong>`, 'system')
  return clean
}

/** 口径同 reorderStorageLocations：只认库里真实存在的名字，入参里漏掉的补到末尾 */
export function reorderSalesFeeNames(db: AppDatabase, names: unknown): string[] {
  if (!Array.isArray(names) || names.length === 0) throw createValidationError('请提供费用名称顺序')

  const existing = getSalesFeeNames(db)
  const known = new Set(existing)
  const ordered: string[] = []
  const seen = new Set<string>()
  for (const raw of names) {
    const clean = String(raw ?? '').trim()
    if (!clean || seen.has(clean) || !known.has(clean)) continue
    seen.add(clean)
    ordered.push(clean)
  }
  for (const name of existing) {
    if (!seen.has(name)) ordered.push(name)
  }
  if (ordered.length === 0) throw createValidationError('没有可排序的费用名称')
  if (ordered.every((name, index) => existing[index] === name)) return ordered

  const update = db.prepare('UPDATE sales_fee_names SET sort_order = ? WHERE name = ?')
  db.transaction(() => {
    ordered.forEach((name, index) => update.run(index + 1, name))
  })()
  writeLog(db, `调整单据费用名称顺序：<strong>${escapeHtml(ordered.join(' → '))}</strong>`, 'system')
  return ordered
}

export interface SalesFeeNameUsage {
  name: string
  /** 记过它的费用行数（含草稿） */
  feeLines: number
  inUse: boolean
  /** 「单据费用 12 行」；没有引用时是空串 */
  summary: string
}

/** 单据是业务凭证，删掉它记着的费用名称，回头查账就看不出这笔钱是什么了，所以用过的一律不能删 */
export function getSalesFeeNameUsageMap(db: AppDatabase): Record<string, SalesFeeNameUsage> {
  const map: Record<string, SalesFeeNameUsage> = {}
  for (const name of getSalesFeeNames(db)) {
    map[name] = { name, feeLines: 0, inUse: false, summary: '' }
  }
  const rows = db.prepare('SELECT name, COUNT(*) AS count FROM sales_order_fees GROUP BY name')
    .all() as { name: string; count: number }[]
  for (const row of rows) {
    const usage = map[row.name]
    if (!usage) continue
    usage.feeLines = Number(row.count ?? 0)
    usage.inUse = usage.feeLines > 0
    usage.summary = usage.inUse ? `单据费用 ${usage.feeLines} 行` : ''
  }
  return map
}

export function deleteSalesFeeName(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('费用名称不能为空')
  const usage = getSalesFeeNameUsageMap(db)[clean]
  if (!usage) throw createValidationError('费用名称不存在')
  if (usage.inUse) {
    throw createConflictError(`费用名称「${clean}」已被使用（${usage.summary}），不能删除`, 'SALES_FEE_NAME_IN_USE')
  }
  db.prepare('DELETE FROM sales_fee_names WHERE name = ?').run(clean)
  writeLog(db, `删除单据费用名称：<strong>${escapeHtml(clean)}</strong>`, 'system')
}

/* ── 单据费用行 ───────────────────────────────────────────── */

export function getOrderFees(db: AppDatabase, orderId: number): SalesOrderFee[] {
  const rows = db.prepare('SELECT name, amount_cents FROM sales_order_fees WHERE order_id = ? ORDER BY sort_order, id')
    .all(orderId) as Record<string, unknown>[]
  return rows.map(row => ({ name: String(row.name ?? ''), amountCents: Number(row.amount_cents ?? 0) }))
}

/**
 * 整体替换费用行。`fees === undefined` 表示这次不改费用。
 * 名称必须是字典里有的；金额是整数分、不能为 0（0 元的费用行没有意义，多半是漏填）。
 */
export function replaceOrderFees(db: AppDatabase, orderId: number, fees: unknown) {
  if (fees === undefined) return
  if (!Array.isArray(fees)) throw createValidationError('单据费用格式无效')

  const known = new Set(getSalesFeeNames(db))
  const rows: SalesOrderFee[] = []
  for (const raw of fees as Array<Record<string, unknown>>) {
    const name = String(raw?.name ?? '').trim()
    if (!name) throw createValidationError('请选择费用名称')
    if (!known.has(name)) throw createValidationError(`费用名称「${name}」不存在，请先在设置里添加`)
    const amountCents = Math.trunc(readNumber(raw?.amountCents))
    if (!Number.isFinite(amountCents) || amountCents === 0) throw createValidationError(`「${name}」的金额不能为 0`)
    rows.push({ name, amountCents })
  }
  writeOrderFees(db, orderId, rows)
}

/** 原样落库，不做校验——红冲整单复制原单的费用时用 */
export function writeOrderFees(db: AppDatabase, orderId: number, fees: SalesOrderFee[]) {
  db.prepare('DELETE FROM sales_order_fees WHERE order_id = ?').run(orderId)
  const insert = db.prepare('INSERT INTO sales_order_fees (order_id, name, amount_cents, sort_order) VALUES (?, ?, ?, ?)')
  fees.forEach((fee, index) => insert.run(orderId, fee.name, fee.amountCents, index))
}
