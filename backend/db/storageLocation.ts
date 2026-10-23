/**
 * 库位字典：在「设置 → 系统字段管理」维护，入库审核时给每行选一个。
 *
 * 与付款方式同构（名字即主键、sort_order 定顺序、被引用就不能删），
 * 但不预置任何默认值——库位是每家仓库自己的布局，猜不出来。
 */
import {
  createConflictError,
  createValidationError,
  escapeHtml,
  type AppDatabase,
} from './core'
import { writeLog } from './log'

export function getStorageLocations(db: AppDatabase): string[] {
  const rows = db.prepare('SELECT name FROM storage_locations ORDER BY sort_order, rowid').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addStorageLocation(db: AppDatabase, name: unknown): string {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('库位不能为空')
  if (getStorageLocations(db).includes(clean)) throw createValidationError(`库位「${clean}」已存在`)
  const nextRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort FROM storage_locations')
    .get() as { next_sort: number } | undefined
  db.prepare('INSERT INTO storage_locations (name, sort_order) VALUES (?, ?)')
    .run(clean, Number(nextRow?.next_sort ?? 1))
  writeLog(db, `新增库位：<strong>${escapeHtml(clean)}</strong>`, 'system')
  return clean
}

/**
 * 按给定顺序重排，返回落库后的完整顺序。口径同 reorderPaymentMethods：
 * 只认库里真实存在的名字，入参里漏掉的补到末尾。
 */
export function reorderStorageLocations(db: AppDatabase, names: unknown): string[] {
  if (!Array.isArray(names) || names.length === 0) throw createValidationError('请提供库位顺序')

  const existing = getStorageLocations(db)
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
  if (ordered.length === 0) throw createValidationError('没有可排序的库位')
  if (ordered.every((name, index) => existing[index] === name)) return ordered

  const update = db.prepare('UPDATE storage_locations SET sort_order = ? WHERE name = ?')
  db.transaction(() => {
    ordered.forEach((name, index) => update.run(index + 1, name))
  })()
  writeLog(db, `调整库位顺序：<strong>${escapeHtml(ordered.join(' → '))}</strong>`, 'system')
  return ordered
}

export interface StorageLocationUsage {
  name: string
  /** 入库单明细里记过它的行数 */
  inboundItems: number
  /** 当前放在它上面的批次数 */
  batches: number
  inUse: boolean
  /** 「入库明细 12 行、批次 3 个」；没有引用时是空串 */
  summary: string
}

/**
 * 每个库位被引用的情况。入库单是库存事实凭证，删掉它记着的库位，
 * 回头查「这批货当时放哪了」就对不上了，所以被引用过的一律不能删。
 */
export function getStorageLocationUsageMap(db: AppDatabase): Record<string, StorageLocationUsage> {
  const map: Record<string, StorageLocationUsage> = {}
  for (const name of getStorageLocations(db)) {
    map[name] = { name, inboundItems: 0, batches: 0, inUse: false, summary: '' }
  }
  const itemRows = db.prepare(`
    SELECT location, COUNT(*) AS count FROM stock_inbound_items
    WHERE location <> '' GROUP BY location
  `).all() as { location: string; count: number }[]
  for (const row of itemRows) {
    const usage = map[row.location]
    if (usage) usage.inboundItems = Number(row.count ?? 0)
  }
  const batchRows = db.prepare(`
    SELECT location, COUNT(*) AS count FROM stock_location_balances GROUP BY location
  `).all() as { location: string; count: number }[]
  for (const row of batchRows) {
    const usage = map[row.location]
    if (usage) usage.batches = Number(row.count ?? 0)
  }
  for (const usage of Object.values(map)) {
    usage.inUse = usage.inboundItems > 0 || usage.batches > 0
    const parts: string[] = []
    if (usage.inboundItems > 0) parts.push(`入库明细 ${usage.inboundItems} 行`)
    if (usage.batches > 0) parts.push(`批次 ${usage.batches} 个`)
    usage.summary = parts.join('、')
  }
  return map
}

export function deleteStorageLocation(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('库位不能为空')
  const usage = getStorageLocationUsageMap(db)[clean]
  if (!usage) throw createValidationError('库位不存在')
  if (usage.inUse) {
    throw createConflictError(`库位「${clean}」已被使用（${usage.summary}），不能删除`, 'STORAGE_LOCATION_IN_USE')
  }
  db.prepare('DELETE FROM storage_locations WHERE name = ?').run(clean)
  writeLog(db, `删除库位：<strong>${escapeHtml(clean)}</strong>`, 'system')
}

/** 入库时校验：空串 = 不指定；非空必须是字典里有的 */
export function resolveStorageLocation(db: AppDatabase, value: unknown, code: string): string {
  const clean = String(value ?? '').trim()
  if (!clean) return ''
  const hit = db.prepare('SELECT name FROM storage_locations WHERE name = ?').get(clean) as { name: string } | undefined
  if (!hit) throw createValidationError(`编号 ${code} 的库位「${clean}」不存在，请先在设置里添加`)
  return hit.name
}
