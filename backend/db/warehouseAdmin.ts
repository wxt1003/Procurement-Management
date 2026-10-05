/**
 * 仓库管理（只给系统管理员）。2026-10-05 用户定：**一个门店对应一个仓库**（渝北店 = 渝北仓库），
 * 切门店就是切仓库。门店仓库就是门店库里的默认仓库，建门店库时自动建好，不能新增。
 *
 * · 这里只能给门店仓库改名，以及停用以前多建的仓库（停用后不能再启用，免得又成了一店多仓）。
 * · 仓库不删除，只停用：流水、单据都挂着仓库 id，删了就对不上。
 *   门店仓库（默认仓库）不能停用；还有结存、待审进货、草稿单据的仓库也不能停用。
 */
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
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
  input: { name?: unknown; isActive?: unknown },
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
      if (active && !before.isActive) throw createValidationError('一个门店只能有一个仓库，停用的仓库不能再启用')
      if (!active && before.isActive) {
        if (before.isDefault) throw createValidationError('门店仓库不能停用：一个门店对应一个仓库')
        const reasons = blockersOf(db, warehouseId)
        if (reasons.length) throw createValidationError(`「${before.name}」还不能停用：${reasons.join('、')}`)
        db.prepare('UPDATE warehouses SET is_active = 0 WHERE id = ?').run(warehouseId)
        writeLog(db, `停用仓库：<strong>${escapeHtml(before.name)}</strong>`, 'goods')
      }
    }

    return getManagedWarehouse(db, warehouseId)
  })
  return tx()
}
