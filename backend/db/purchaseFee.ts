/**
 * 采购单整单费用的名称字典（送货费、卸车费……）。
 *
 * 和销售的 sales_fee_names 同构、分开存：采购的卸车费、过路费不该出现在销售单的下拉里。
 * 在「设置 → 系统字段管理」维护；名字即主键、sort_order 定顺序、被采购单用过就不能删。
 * 采购单保存时费用名称必须是字典里有的，手填的名字五花八门，回头按费用统计就对不上。
 */
import {
  createConflictError,
  createValidationError,
  escapeHtml,
  getSetting,
  setSetting,
  tableExists,
  type AppDatabase,
} from './core'
import { writeLog } from './log'

/** 采购单弹窗时代写死的四个预设，字典上线时灌进去 */
const LEGACY_PRESETS = ['送货费', '卸车费', '打包费', '过路费']

export function getPurchaseFeeNames(db: AppDatabase): string[] {
  const rows = db.prepare('SELECT name FROM purchase_fee_names ORDER BY sort_order, rowid').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addPurchaseFeeName(db: AppDatabase, name: unknown): string {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('费用名称不能为空')
  if (getPurchaseFeeNames(db).includes(clean)) throw createValidationError(`费用名称「${clean}」已存在`)
  const nextRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort FROM purchase_fee_names')
    .get() as { next_sort: number } | undefined
  db.prepare('INSERT INTO purchase_fee_names (name, sort_order) VALUES (?, ?)')
    .run(clean, Number(nextRow?.next_sort ?? 1))
  writeLog(db, `新增采购单费用名称：<strong>${escapeHtml(clean)}</strong>`, 'system')
  return clean
}

/** 口径同 reorderSalesFeeNames：只认库里真实存在的名字，入参里漏掉的补到末尾 */
export function reorderPurchaseFeeNames(db: AppDatabase, names: unknown): string[] {
  if (!Array.isArray(names) || names.length === 0) throw createValidationError('请提供费用名称顺序')

  const existing = getPurchaseFeeNames(db)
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

  const update = db.prepare('UPDATE purchase_fee_names SET sort_order = ? WHERE name = ?')
  db.transaction(() => {
    ordered.forEach((name, index) => update.run(index + 1, name))
  })()
  writeLog(db, `调整采购单费用名称顺序：<strong>${escapeHtml(ordered.join(' → '))}</strong>`, 'system')
  return ordered
}

export interface PurchaseFeeNameUsage {
  name: string
  /** 记过它的采购单费用行数（含草稿） */
  feeLines: number
  inUse: boolean
  /** 「采购单费用 12 行」；没有引用时是空串 */
  summary: string
}

export function getPurchaseFeeNameUsageMap(db: AppDatabase): Record<string, PurchaseFeeNameUsage> {
  const map: Record<string, PurchaseFeeNameUsage> = {}
  for (const name of getPurchaseFeeNames(db)) {
    map[name] = { name, feeLines: 0, inUse: false, summary: '' }
  }
  const rows = db.prepare('SELECT name, COUNT(*) AS count FROM purchase_order_fees GROUP BY name')
    .all() as { name: string; count: number }[]
  for (const row of rows) {
    const usage = map[row.name]
    if (!usage) continue
    usage.feeLines = Number(row.count ?? 0)
    usage.inUse = usage.feeLines > 0
    usage.summary = usage.inUse ? `采购单费用 ${usage.feeLines} 行` : ''
  }
  return map
}

export function deletePurchaseFeeName(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('费用名称不能为空')
  const usage = getPurchaseFeeNameUsageMap(db)[clean]
  if (!usage) throw createValidationError('费用名称不存在')
  if (usage.inUse) {
    throw createConflictError(`费用名称「${clean}」已被使用（${usage.summary}），不能删除`, 'PURCHASE_FEE_NAME_IN_USE')
  }
  db.prepare('DELETE FROM purchase_fee_names WHERE name = ?').run(clean)
  writeLog(db, `删除采购单费用名称：<strong>${escapeHtml(clean)}</strong>`, 'system')
}

/** 采购单保存前校验：费用名称都得在字典里 */
export function assertPurchaseFeeNames(db: AppDatabase, fees: { name: string }[] | null) {
  if (!fees?.length) return
  const known = new Set(getPurchaseFeeNames(db))
  for (const fee of fees) {
    if (!known.has(fee.name)) throw createValidationError(`费用名称「${fee.name}」不存在，请先在「设置 → 系统字段管理」里添加`)
  }
}

/**
 * 字典上线时只灌一次：四个旧预设 + 老采购单里实际用过的名称（否则改老单会因为名称不在字典里存不了）。
 * 之后用户删掉的名称不会再被灌回来，所以用设置项记着已经灌过。
 */
export function seedPurchaseFeeNames(db: AppDatabase) {
  if (!tableExists(db, 'purchase_fee_names') || getSetting(db, 'purchase_fee_names_seeded')) return
  const used = tableExists(db, 'purchase_order_fees')
    ? (db.prepare(`
        SELECT TRIM(name) AS name, MIN(id) AS first_id FROM purchase_order_fees
        WHERE TRIM(name) <> '' GROUP BY TRIM(name) ORDER BY first_id`).all() as { name: string }[])
        .map(row => row.name)
    : []
  const insert = db.prepare('INSERT OR IGNORE INTO purchase_fee_names (name, sort_order) VALUES (?, ?)')
  db.transaction(() => {
    ;[...new Set([...LEGACY_PRESETS, ...used])].forEach((name, index) => insert.run(name, index + 1))
    setSetting(db, 'purchase_fee_names_seeded', '1')
  })()
}
