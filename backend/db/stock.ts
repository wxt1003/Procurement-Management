/**
 * 进销存 · 库存内核的**只读查询层**（M0）。
 *
 * 这一期刻意不开放任何写入口：过账统一入口 postStockMovement() 要等 M1 才建，
 * 届时所有单据的库存变动都必须经过它一处——负库存策略校验也挂在那里，
 * 这样 M3 销售出库、M4 采购退货与红冲入库单自动继承校验，不会漏。
 *
 * 依赖方向：goods ← purchase ← stock，不得反向（见 backend/db.ts 顶部说明）。
 *
 * 口径约定：
 * · stock_movements 是唯一真相，stock_balances 只是它的汇总冗余。
 *   统计与报表一律从流水现算，拿冗余做报表等于自欺。
 * · 数量只存录入单位，换算（goods_spec_profiles）放展示层——换算规则会变，
 *   变了历史库存不能跟着漂。
 */
import {
  type StockBalanceFilters,
  type StockMovementFilters,
} from '../models'
import {
  DEFAULT_COLOR_CODE,
} from '../schema'
import {
  type AppDatabase,
  readPositiveNumber,
} from './core'

/* ── 仓库 ─────────────────────────────────────────────────── */

export interface Warehouse {
  id: number
  name: string
  isDefault: boolean
  isActive: boolean
  createdAt: string
}

export function getWarehouses(db: AppDatabase, includeInactive = false): Warehouse[] {
  const sql = `
    SELECT id, name, is_default, is_active, created_at
    FROM warehouses
    ${includeInactive ? '' : 'WHERE is_active = 1'}
    ORDER BY is_default DESC, id
  `
  return (db.prepare(sql).all() as Record<string, unknown>[]).map(rowToWarehouse)
}

/**
 * 默认仓库 id。seed.ts 保证库里至少有一条，所以正常不会落到兜底的 1；
 * 但真落到了也比抛错强——调用方多半是在填一个默认值，不是在做判断。
 */
export function getDefaultWarehouseId(db: AppDatabase): number {
  const row = db.prepare(`
    SELECT id FROM warehouses WHERE is_active = 1 ORDER BY is_default DESC, id LIMIT 1
  `).get() as { id?: number } | undefined
  return Number(row?.id ?? 1)
}

function rowToWarehouse(row: Record<string, unknown>): Warehouse {
  return {
    id: Number(row.id),
    name: String(row.name ?? ''),
    isDefault: Number(row.is_default ?? 0) === 1,
    isActive: Number(row.is_active ?? 0) === 1,
    createdAt: String(row.created_at ?? ''),
  }
}

/* ── 结存 ─────────────────────────────────────────────────── */

export interface StockBalance {
  goodsId: number
  code: string
  brand: string
  spec: string
  specUnit: string
  unit: string
  colorCode: string
  warehouseId: number
  warehouseName: string
  qty: number
  updatedAt: string
}

export function getStockBalances(db: AppDatabase, filters: StockBalanceFilters = {}) {
  const where: string[] = ['1=1']
  const params: unknown[] = []

  if (filters.code) {
    where.push('g.code LIKE ?')
    params.push(`%${String(filters.code).trim()}%`)
  }
  if (filters.brand) {
    where.push('g.brand LIKE ?')
    params.push(`%${String(filters.brand).trim()}%`)
  }
  if (filters.spec) {
    where.push('g.spec = ?')
    params.push(String(filters.spec).trim())
  }
  if (filters.colorCode) {
    where.push('b.color_code = ?')
    params.push(String(filters.colorCode).trim())
  }
  const warehouseId = readPositiveNumber(filters.warehouseId)
  if (warehouseId) {
    where.push('b.warehouse_id = ?')
    params.push(warehouseId)
  }
  if (filters.colorScope === 'df') {
    where.push('b.color_code = ?')
    params.push(DEFAULT_COLOR_CODE)
  } else if (filters.colorScope === 'batch') {
    where.push('b.color_code <> ?')
    params.push(DEFAULT_COLOR_CODE)
  }
  if (readBoolean(filters.onlyNegative)) {
    where.push('b.qty < 0')
  } else if (readBoolean(filters.onlyNonZero, true)) {
    // 默认只看有结存的：全量展示会把 2800 多条零结存档案倒出来，真正在库的反而被淹掉
    where.push('b.qty <> 0')
  }

  const whereSql = where.join(' AND ')
  const sql = `
    SELECT
      b.goods_id, b.color_code, b.warehouse_id, b.qty, b.updated_at,
      g.code, g.brand, g.spec, g.spec_unit, g.unit,
      w.name AS warehouse_name
    FROM stock_balances b
    JOIN goods g ON g.id = b.goods_id
    LEFT JOIN warehouses w ON w.id = b.warehouse_id
    WHERE ${whereSql}
    ORDER BY g.code, b.color_code`
  const countSql = `
    SELECT COUNT(*) AS total
    FROM stock_balances b
    JOIN goods g ON g.id = b.goods_id
    WHERE ${whereSql}`

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToStockBalance)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToStockBalance)
}

function rowToStockBalance(row: Record<string, unknown>): StockBalance {
  return {
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    brand: String(row.brand ?? ''),
    spec: String(row.spec ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    unit: String(row.unit ?? ''),
    colorCode: String(row.color_code ?? DEFAULT_COLOR_CODE),
    warehouseId: Number(row.warehouse_id ?? 0),
    warehouseName: String(row.warehouse_name ?? ''),
    qty: Number(row.qty ?? 0),
    updatedAt: String(row.updated_at ?? ''),
  }
}

/** 单个 (编号, 色号, 仓库) 的当前结存。查不到即 0——没有流水就是没有库存，不是错误。 */
export function getStockBalanceQty(
  db: AppDatabase,
  goodsId: number,
  colorCode: string,
  warehouseId: number,
): number {
  const row = db.prepare(`
    SELECT qty FROM stock_balances
    WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
  `).get(goodsId, colorCode, warehouseId) as { qty?: number } | undefined
  return Number(row?.qty ?? 0)
}

/* ── 流水 ─────────────────────────────────────────────────── */

export interface StockMovement {
  id: number
  date: string
  type: string
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  warehouseId: number
  warehouseName: string
  qty: number
  costCents: number
  sourceType: string
  sourceLineId: number
  operatorId: number
  operatorName: string
  remark: string
  createdAt: string
}

export function getStockMovements(db: AppDatabase, filters: StockMovementFilters = {}) {
  const where: string[] = ['1=1']
  const params: unknown[] = []

  const goodsId = readPositiveNumber(filters.goodsId)
  if (goodsId) {
    where.push('m.goods_id = ?')
    params.push(goodsId)
  }
  if (filters.code) {
    where.push('m.code LIKE ?')
    params.push(`%${String(filters.code).trim()}%`)
  }
  if (filters.colorCode) {
    where.push('m.color_code = ?')
    params.push(String(filters.colorCode).trim())
  }
  const warehouseId = readPositiveNumber(filters.warehouseId)
  if (warehouseId) {
    where.push('m.warehouse_id = ?')
    params.push(warehouseId)
  }
  if (filters.type) {
    where.push('m.type = ?')
    params.push(String(filters.type).trim())
  }
  if (filters.sourceType) {
    where.push('m.source_type = ?')
    params.push(String(filters.sourceType).trim())
  }
  if (filters.dateFrom) {
    where.push('m.date >= ?')
    params.push(String(filters.dateFrom).trim())
  }
  if (filters.dateTo) {
    where.push('m.date <= ?')
    params.push(String(filters.dateTo).trim())
  }

  const whereSql = where.join(' AND ')
  const sql = `
    SELECT m.*, w.name AS warehouse_name, u.display_name AS operator_name
    FROM stock_movements m
    LEFT JOIN warehouses w ON w.id = m.warehouse_id
    LEFT JOIN users u ON u.id = m.operator_id
    WHERE ${whereSql}
    ORDER BY m.date DESC, m.id DESC`
  const countSql = `SELECT COUNT(*) AS total FROM stock_movements m WHERE ${whereSql}`

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToStockMovement)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToStockMovement)
}

function rowToStockMovement(row: Record<string, unknown>): StockMovement {
  return {
    id: Number(row.id),
    date: String(row.date ?? ''),
    type: String(row.type ?? ''),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    colorCode: String(row.color_code ?? DEFAULT_COLOR_CODE),
    unit: String(row.unit ?? ''),
    warehouseId: Number(row.warehouse_id ?? 0),
    warehouseName: String(row.warehouse_name ?? ''),
    qty: Number(row.qty ?? 0),
    costCents: Number(row.cost_cents ?? 0),
    sourceType: String(row.source_type ?? ''),
    sourceLineId: Number(row.source_line_id ?? 0),
    operatorId: Number(row.operator_id ?? 0),
    operatorName: String(row.operator_name ?? ''),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
  }
}

/* ── 指标 ─────────────────────────────────────────────────── */

export interface StockStats {
  /** 有结存（≠0）的编号数 */
  activeGoodsCount: number
  /** 有结存的 (编号 × 色号 × 仓库) 行数 */
  activeBalanceRows: number
  /** 结存总量。跨规格求和只是个体量感，不是可换算的业务量 */
  totalQty: number
  /** DF 混池的结存量与占比 */
  dfQty: number
  dfRatio: number
  /** 负库存行数。不隐藏——藏起来只会让账实差异沉底 */
  negativeRows: number
}

/**
 * DF 池占比是**运营纪律指标**，不是技术指标。
 *
 * DF 是为「确实没有色号」准备的兜底，不是为了省事。占比持续走高意味着入库时在图快，
 * 批次管理会名存实亡——而技术能做的只有让它可见。
 *
 * 占比按**绝对值**算：负库存行若按带符号求和，会把分母做小、把占比算虚高。
 */
export function getStockStats(db: AppDatabase, warehouseId?: number): StockStats {
  const where = warehouseId ? 'WHERE warehouse_id = ? AND qty <> 0' : 'WHERE qty <> 0'
  const params = warehouseId ? [warehouseId] : []

  const row = db.prepare(`
    SELECT
      COUNT(DISTINCT goods_id) AS activeGoodsCount,
      COUNT(*)                 AS activeBalanceRows,
      COALESCE(SUM(qty), 0)    AS totalQty,
      COALESCE(SUM(ABS(qty)), 0) AS absQty,
      COALESCE(SUM(CASE WHEN color_code = '${DEFAULT_COLOR_CODE}' THEN qty ELSE 0 END), 0) AS dfQty,
      COALESCE(SUM(CASE WHEN color_code = '${DEFAULT_COLOR_CODE}' THEN ABS(qty) ELSE 0 END), 0) AS dfAbsQty,
      COALESCE(SUM(CASE WHEN qty < 0 THEN 1 ELSE 0 END), 0) AS negativeRows
    FROM stock_balances
    ${where}
  `).get(...params) as Record<string, number | null>

  const absQty = Number(row.absQty ?? 0)
  const dfAbsQty = Number(row.dfAbsQty ?? 0)
  return {
    activeGoodsCount: Number(row.activeGoodsCount ?? 0),
    activeBalanceRows: Number(row.activeBalanceRows ?? 0),
    totalQty: Number(row.totalQty ?? 0),
    dfQty: Number(row.dfQty ?? 0),
    dfRatio: absQty > 0 ? dfAbsQty / absQty : 0,
    negativeRows: Number(row.negativeRows ?? 0),
  }
}

/**
 * 结存与流水是否一致。结存是冗余，冗余就会漂——项目已经为账目建了
 * audit:account-consistency，说明这个坑踩过；库存这边从第一天就把校验备上。
 *
 * M6 的 audit:stock-consistency 脚本直接用这个函数，不另写一份 SQL。
 */
export interface StockConsistencyIssue {
  goodsId: number
  code: string
  colorCode: string
  warehouseId: number
  balanceQty: number
  movementQty: number
}

export function auditStockBalanceConsistency(db: AppDatabase): StockConsistencyIssue[] {
  // FULL OUTER JOIN 在 SQLite 里要拆成两半：既要抓「结存对不上流水」，
  // 也要抓「有流水却没有结存行」——后者同样是漂移，漏掉就等于没校验
  const rows = db.prepare(`
    WITH agg AS (
      SELECT goods_id, color_code, warehouse_id, SUM(qty) AS mv_qty
      FROM stock_movements
      GROUP BY goods_id, color_code, warehouse_id
    )
    SELECT
      COALESCE(b.goods_id, a.goods_id)         AS goods_id,
      COALESCE(b.color_code, a.color_code)     AS color_code,
      COALESCE(b.warehouse_id, a.warehouse_id) AS warehouse_id,
      COALESCE(b.qty, 0)                       AS balance_qty,
      COALESCE(a.mv_qty, 0)                    AS movement_qty,
      g.code                                   AS code
    FROM stock_balances b
    LEFT JOIN agg a
      ON a.goods_id = b.goods_id AND a.color_code = b.color_code AND a.warehouse_id = b.warehouse_id
    LEFT JOIN goods g ON g.id = b.goods_id
    WHERE COALESCE(b.qty, 0) <> COALESCE(a.mv_qty, 0)

    UNION ALL

    SELECT
      a.goods_id, a.color_code, a.warehouse_id,
      0 AS balance_qty, a.mv_qty AS movement_qty,
      g.code AS code
    FROM agg a
    LEFT JOIN stock_balances b
      ON b.goods_id = a.goods_id AND b.color_code = a.color_code AND b.warehouse_id = a.warehouse_id
    LEFT JOIN goods g ON g.id = a.goods_id
    WHERE b.goods_id IS NULL AND a.mv_qty <> 0
  `).all() as Record<string, unknown>[]

  return rows.map(row => ({
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    colorCode: String(row.color_code ?? ''),
    warehouseId: Number(row.warehouse_id ?? 0),
    balanceQty: Number(row.balance_qty ?? 0),
    movementQty: Number(row.movement_qty ?? 0),
  }))
}

/* ── 工具 ─────────────────────────────────────────────────── */

/** 查询参数从 URL 来，'false' / '0' 都是字符串，不能直接 Boolean() */
function readBoolean(value: unknown, fallback = false): boolean {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value === 'boolean') return value
  const text = String(value).trim().toLowerCase()
  if (text === 'false' || text === '0' || text === 'no') return false
  if (text === 'true' || text === '1' || text === 'yes') return true
  return fallback
}

/** 色号归一：空值落到哨兵批次 DF（见 schema.ts DEFAULT_COLOR_CODE 的说明） */
export function normalizeColorCode(value: unknown): string {
  const text = String(value ?? '').trim()
  return text || DEFAULT_COLOR_CODE
}
