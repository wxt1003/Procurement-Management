/**
 * 仓库管理与「组织 → 仓库」授权（2026-10-05 用户定：组织当「门店」用）。
 *
 * · 每个组织绑定一个或几个仓库；普通用户只能用自己组织绑定的、启用中的仓库，顶栏也只列这些。
 * · 系统管理员不受限，能用全部启用中的仓库。
 * · 仓库不删除，只停用：流水、单据都挂着仓库 id，删了就对不上。
 *   默认仓库不能停用；还有结存、待审进货、草稿单据的仓库也不能停用。
 * · 上线时一次性把每个组织绑上当时的每个仓库（seedOrganizationWarehouses），大家的使用不变。
 */
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  getSetting,
  nowLocal,
  readPositiveNumber,
  setSetting,
  tableExists,
} from './core'
import { createForbiddenError } from './permission'
import { writeLog } from './log'
import { getWarehouses, type Warehouse } from './stock'
import type { User } from '../models'

export interface ManagedWarehouse extends Warehouse {
  /** 能用这个仓库的组织 */
  organizationIds: number[]
}

/** 这个用户能用的仓库 id；null = 不受限（系统管理员） */
export function getAccessibleWarehouseIds(db: AppDatabase, user: Pick<User, 'isSystemAdmin' | 'organizationId'>): number[] | null {
  if (user.isSystemAdmin) return null
  return (db.prepare(`
    SELECT w.id FROM warehouses w
    JOIN organization_warehouses ow ON ow.warehouse_id = w.id
    WHERE ow.organization_id = ? AND w.is_active = 1
    ORDER BY w.is_default DESC, w.id
  `).all(Number(user.organizationId) || 0) as Array<{ id: number }>).map(row => row.id)
}

/** 顶栏能切的仓库：管理员是全部启用中的仓库，普通用户是自己组织绑定的 */
export function getAccessibleWarehouses(db: AppDatabase, user: Pick<User, 'isSystemAdmin' | 'organizationId'>): Warehouse[] {
  const all = getWarehouses(db)
  const allowed = getAccessibleWarehouseIds(db, user)
  return allowed === null ? all : all.filter(w => allowed.includes(w.id))
}

/** 请求里带的仓库不属于这个用户的组织 → 403 */
export function assertWarehouseAccess(db: AppDatabase, user: Pick<User, 'isSystemAdmin' | 'organizationId'>, warehouseId: unknown) {
  const id = readPositiveNumber(warehouseId)
  if (!id) return
  const allowed = getAccessibleWarehouseIds(db, user)
  if (allowed === null || allowed.includes(id)) return
  throw createForbiddenError('你所在的组织没有这个仓库的使用权限')
}

/* ── 管理（只给系统管理员） ───────────────────────────────── */

export function getManagedWarehouses(db: AppDatabase): ManagedWarehouse[] {
  const bindings = db.prepare('SELECT organization_id, warehouse_id FROM organization_warehouses')
    .all() as Array<{ organization_id: number; warehouse_id: number }>
  return getWarehouses(db, true).map(w => ({
    ...w,
    organizationIds: bindings.filter(b => b.warehouse_id === w.id).map(b => b.organization_id).sort((a, b) => a - b),
  }))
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

function readOrganizationIds(db: AppDatabase, value: unknown): number[] {
  if (!Array.isArray(value)) throw createValidationError('请选择能用这个仓库的组织')
  const ids = [...new Set(value.map(v => readPositiveNumber(v)).filter((v): v is number => Boolean(v)))]
  const existing = new Set((db.prepare('SELECT id FROM organizations').all() as Array<{ id: number }>).map(r => r.id))
  const missing = ids.filter(id => !existing.has(id))
  if (missing.length) throw createValidationError('选择的组织不存在')
  return ids
}

function replaceBindings(db: AppDatabase, warehouseId: number, organizationIds: number[]) {
  db.prepare('DELETE FROM organization_warehouses WHERE warehouse_id = ?').run(warehouseId)
  const insert = db.prepare('INSERT INTO organization_warehouses (organization_id, warehouse_id) VALUES (?, ?)')
  for (const orgId of organizationIds) insert.run(orgId, warehouseId)
}

function getManagedWarehouse(db: AppDatabase, id: number): ManagedWarehouse {
  const hit = getManagedWarehouses(db).find(w => w.id === id)
  if (!hit) throw createValidationError('仓库不存在')
  return hit
}

export function createWarehouse(db: AppDatabase, input: { name?: unknown; organizationIds?: unknown }): ManagedWarehouse {
  const tx = db.transaction(() => {
    const name = readName(input?.name)
    assertNameFree(db, name)
    const organizationIds = readOrganizationIds(db, input?.organizationIds ?? [])
    const id = Number(db.prepare('INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES (?, 0, 1, ?)')
      .run(name, nowLocal()).lastInsertRowid)
    replaceBindings(db, id, organizationIds)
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
  input: { name?: unknown; isActive?: unknown; isDefault?: unknown; organizationIds?: unknown },
): ManagedWarehouse {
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

    if (input?.organizationIds !== undefined) {
      replaceBindings(db, warehouseId, readOrganizationIds(db, input.organizationIds))
    }
    return getManagedWarehouse(db, warehouseId)
  })
  return tx()
}

/**
 * 一次性：这张表上线前没有任何授权，把每个组织绑上当时的每个仓库，大家的使用不变。
 * **只跑一次**（app_settings 标记）——之后管理员取消的绑定不能在下次启动时又冒回来。
 */
export function seedOrganizationWarehouses(db: AppDatabase) {
  if (!tableExists(db, 'organization_warehouses') || !tableExists(db, 'organizations')) return
  const marker = 'organization_warehouses_seeded'
  if (getSetting(db, marker)) return
  // 新库还没有组织（初始化向导建第一个组织之后会再调一次）：不打标记，等有组织再绑
  if (!(db.prepare('SELECT COUNT(*) AS n FROM organizations').get() as { n: number }).n) return
  db.prepare(`
    INSERT OR IGNORE INTO organization_warehouses (organization_id, warehouse_id)
    SELECT o.id, w.id FROM organizations o CROSS JOIN warehouses w
  `).run()
  setSetting(db, marker, nowLocal())
}
