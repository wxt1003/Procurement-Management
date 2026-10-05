/**
 * 仓库管理（只给系统管理员）。2026-10-05 起每个门店一个库：仓库就在门店库里，天然属于这个门店，
 * 门店里的人都能用这个门店启用中的仓库（顶栏只列这些）。
 *
 * · 仓库不删除，只停用：流水、单据都挂着仓库 id，删了就对不上。
 *   默认仓库不能停用；还有结存、待审进货、草稿单据的仓库也不能停用。
 */
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  nowLocal,
  readPositiveNumber,
} from './core'
import { writeLog } from './log'
import { getWarehouses, type Warehouse } from './stock'

/** 管理页用：含停用的仓库 */
export function getManagedWarehouses(db: AppDatabase): Warehouse[] {
  return getWarehouses(db, true)
}

function readName(value: unknown) {
  const name = String(value ?? '').trim()
  if (!name) throw createValidationError('仓库名称不能为空')
  if (name.length > 30) throw createValidationError('仓库名称不能超过 30 个字')
  return name
}

function assertNameFree(db: AppDatabase, name: string, exceptId = 0) {
  const hit = db.prepare('SELECT id FROM warehouses WHERE LOWER(name) = LOWER(?) AND id <> ?').get(name, exceptId)
  if (hit) throw createValidationError(`已有名为「${name}」的仓库`)
}

function getManagedWarehouse(db: AppDatabase, id: number): Warehouse {
  const hit = getManagedWarehouses(db).find(w => w.id === id)
  if (!hit) throw createValidationError('仓库不存在')
  return hit
}

export function createWarehouse(db: AppDatabase, input: { name?: unknown }): Warehouse {
  const tx = db.transaction(() => {
    const name = readName(input?.name)
    assertNameFree(db, name)
    const id = Number(db.prepare('INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES (?, 0, 1, ?)')
      .run(name, nowLocal()).lastInsertRowid)
    writeLog(db, `新增仓库：<strong>${escapeHtml(name)}</strong>`, 'goods')
    return getManagedWarehouse(db, id)
  })
  return tx()
}

/** 还有东西挂在这个仓库上，停用后就再也处理不了 */
function blockersOf(db: AppDatabase, warehouseId: number): string[] {
  const count = (sql: string) => (db.prepare(sql).get(warehouseId) as { n: number }).n
  const reasons: string[] = []
  const stock = count('SELECT COUNT(*) AS n FROM stock_balances WHERE warehouse_id = ? AND qty <> 0')
  if (stock) reasons.push(`${stock} 个批次还有结存`)
  const pending = count('SELECT COUNT(*) AS n FROM purchase_records WHERE warehouse_id = ? AND submit_status = 1')
  if (pending) reasons.push(`${pending} 条进货待审核入库`)
  const sales = count("SELECT COUNT(*) AS n FROM sales_orders WHERE warehouse_id = ? AND status = 'DRAFT'")
  if (sales) reasons.push(`${sales} 张销售草稿`)
  const counts = count("SELECT COUNT(*) AS n FROM stock_count_orders WHERE warehouse_id = ? AND status = 'DRAFT'")
  if (counts) reasons.push(`${counts} 张盘点草稿`)
  return reasons
}

export function updateWarehouse(
  db: AppDatabase,
  id: unknown,
  input: { name?: unknown; isActive?: unknown; isDefault?: unknown },
): Warehouse {
  const warehouseId = readPositiveNumber(id)
  if (!warehouseId) throw createValidationError('无效的仓库 ID')
  const tx = db.transaction(() => {
    const before = getManagedWarehouse(db, warehouseId)

    if (input?.name !== undefined) {
      const name = readName(input.name)
      assertNameFree(db, name, warehouseId)
      if (name !== before.name) {
        db.prepare('UPDATE warehouses SET name = ? WHERE id = ?').run(name, warehouseId)
        writeLog(db, `仓库改名：${escapeHtml(before.name)} → <strong>${escapeHtml(name)}</strong>`, 'goods')
      }
    }

    if (input?.isActive !== undefined) {
      const active = Boolean(input.isActive)
      if (!active && before.isActive) {
        if (before.isDefault) throw createValidationError('默认仓库不能停用，请先把别的仓库设为默认')
        const reasons = blockersOf(db, warehouseId)
        if (reasons.length) throw createValidationError(`「${before.name}」还不能停用：${reasons.join('、')}`)
      }
      if (active !== before.isActive) {
        db.prepare('UPDATE warehouses SET is_active = ? WHERE id = ?').run(active ? 1 : 0, warehouseId)
        writeLog(db, `${active ? '启用' : '停用'}仓库：<strong>${escapeHtml(before.name)}</strong>`, 'goods')
      }
    }

    if (input?.isDefault === true && !before.isDefault) {
      const active = db.prepare('SELECT is_active FROM warehouses WHERE id = ?').get(warehouseId) as { is_active: number }
      if (!active.is_active) throw createValidationError('停用的仓库不能设为默认')
      db.prepare('UPDATE warehouses SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END').run(warehouseId)
      writeLog(db, `默认仓库改为：<strong>${escapeHtml(before.name)}</strong>`, 'goods')
    }

    return getManagedWarehouse(db, warehouseId)
  })
  return tx()
}
