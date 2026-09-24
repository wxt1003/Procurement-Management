/**
 * 进销存 · 库存内核：查询 + **过账统一入口**。
 *
 * 所有单据的库存变动都必须经过 postStockMovement()，不得各写各的 INSERT。
 * 负库存策略校验挂在这一处，于是 M3 销售出库、M4 采购退货与**红冲采购入库单**
 * 自动继承校验——最后这个场景最容易被忽略：货已卖出后再冲销入库单，结存会变负。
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
  type StockMovementType,
} from '../models'
import {
  DEFAULT_COLOR_CODE,
} from '../schema'
import {
  type AppDatabase,
  createValidationError,
  getSetting,
  normalizeIsoDate,
  nowLocal,
  readNumber,
  readPositiveNumber,
  setSetting,
} from './core'
import {
  maskCostFieldsAll,
} from './permission'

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
  /** 批次当前库位（最近一次入库时指定的），空串 = 没记过 */
  location: string
  /**
   * 该格子最近一笔入库的成本（整数分）。无 `view.cost` 权限时被置 null。
   * 取「最近一笔」而不是加权平均：M6 才做成本核算，在那之前给个参考值，
   * 并且明确它只是参考，不参与任何计算。
   */
  lastCostCents: number | null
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
  // 最近一笔入库的成本：相关子查询而不是 JOIN 聚合，因为它只在分页后的
  // 几十行上求值，比先把全表的入库流水聚合一遍便宜得多
  const sql = `
    SELECT
      b.goods_id, b.color_code, b.warehouse_id, b.qty, b.updated_at,
      g.code, g.brand, g.spec, g.spec_unit, g.unit,
      w.name AS warehouse_name,
      COALESCE(l.location, '') AS location,
      (
        SELECT m.cost_cents FROM stock_movements m
        WHERE m.goods_id = b.goods_id AND m.color_code = b.color_code
          AND m.warehouse_id = b.warehouse_id AND m.qty > 0 AND m.cost_cents > 0
        ORDER BY m.date DESC, m.id DESC LIMIT 1
      ) AS last_cost_cents
    FROM stock_balances b
    JOIN goods g ON g.id = b.goods_id
    LEFT JOIN warehouses w ON w.id = b.warehouse_id
    LEFT JOIN stock_batch_locations l
      ON l.goods_id = b.goods_id AND l.color_code = b.color_code AND l.warehouse_id = b.warehouse_id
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
    return { rows: maskCostFieldsAll(db, rows, BALANCE_COST_FIELDS), total, page, pageSize }
  }

  const rows = (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToStockBalance)
  return maskCostFieldsAll(db, rows, BALANCE_COST_FIELDS)
}

/** 结存行上属于「成本」的字段。脱敏走 permission.ts 的统一出口，不在这里手写 null。 */
const BALANCE_COST_FIELDS = ['lastCostCents'] as const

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
    location: String(row.location ?? ''),
    lastCostCents: row.last_cost_cents == null ? null : Number(row.last_cost_cents),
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
    return { rows: maskCostFieldsAll(db, rows, MOVEMENT_COST_FIELDS), total, page, pageSize }
  }

  const rows = (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToStockMovement)
  return maskCostFieldsAll(db, rows, MOVEMENT_COST_FIELDS)
}

const MOVEMENT_COST_FIELDS = ['costCents'] as const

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

/* ── 负库存策略 ───────────────────────────────────────────── */

/**
 * 口径是「不允许出现**负库存**」，不是「不允许超卖」——前者范围大得多。
 * 会让结存变负的操作有四类：销售出库、采购退货出库、红冲采购入库单、以及
 * 手工调整。散在各单据里写校验必然漏，所以统一挂在 postStockMovement()。
 *
 * 全局生效，**不按客户区分**。
 */
export type StockNegativePolicy = 'FORBID' | 'WARN' | 'OFF'

const NEGATIVE_POLICY_KEY = 'stock_negative_policy'
const NEGATIVE_POLICIES: StockNegativePolicy[] = ['FORBID', 'WARN', 'OFF']

export function getStockNegativePolicy(db: AppDatabase): StockNegativePolicy {
  const raw = getSetting(db, NEGATIVE_POLICY_KEY).trim().toUpperCase()
  return (NEGATIVE_POLICIES as string[]).includes(raw)
    ? raw as StockNegativePolicy
    : 'WARN' // 默认警告放行：一上来就严格禁止会把「先开单后补货」的现实场景堵死
}

export function setStockNegativePolicy(db: AppDatabase, value: unknown): StockNegativePolicy {
  const raw = String(value ?? '').trim().toUpperCase()
  if (!(NEGATIVE_POLICIES as string[]).includes(raw)) {
    throw createValidationError('库存校验策略无效，应为 FORBID / WARN / OFF 之一')
  }
  setSetting(db, NEGATIVE_POLICY_KEY, raw)
  return raw as StockNegativePolicy
}

/* ── 过账统一入口 ─────────────────────────────────────────── */

export interface StockMovementInput {
  date?: unknown
  type: StockMovementType
  goodsId: number
  code?: unknown
  spec?: unknown
  colorCode?: unknown
  unit?: unknown
  warehouseId?: unknown
  /** 入为正、出为负。0 无意义，会被拒绝 */
  qty: number
  /** 整数分。出库方向本期不参与成本计算，但字段照样落库，M6 算毛利时不必回填 */
  costCents?: unknown
  sourceType?: unknown
  /** 指向来源单据的**明细行**。与 sourceType 组成幂等键 */
  sourceLineId?: unknown
  operatorId?: unknown
  remark?: unknown
}

export interface StockPostResult {
  movementId: number
  goodsId: number
  colorCode: string
  warehouseId: number
  /** 过账后的结存 */
  balanceQty: number
  /** 这笔过账是否把结存推成了负数（WARN 策略下会发生，调用方据此提示/记录） */
  wentNegative: boolean
}

/**
 * 写一条库存流水并回写结存。**所有单据的库存变动都走这里。**
 *
 * better-sqlite3 的事务可以嵌套（内部用 SAVEPOINT），所以调用方在自己的
 * 事务里逐行调用是安全的，不必把整单的逻辑塞进来。
 */
export function postStockMovement(db: AppDatabase, input: StockMovementInput): StockPostResult {
  const post = db.transaction((data: StockMovementInput): StockPostResult => {
    const qty = readNumber(data.qty)
    if (!Number.isFinite(qty) || qty === 0) {
      throw createValidationError('库存变动数量不能为 0')
    }
    const goodsId = readPositiveNumber(data.goodsId)
    if (!goodsId) throw createValidationError('库存流水必须关联商品')

    const colorCode = normalizeColorCode(data.colorCode)
    const warehouseId = readPositiveNumber(data.warehouseId) ?? getDefaultWarehouseId(db)
    const sourceType = String(data.sourceType ?? '').trim()
    const sourceLineId = readPositiveNumber(data.sourceLineId) ?? 0

    // 商品快照：写死在流水上，不 JOIN 现取。商品档案会改，改了不该让历史流水跟着变
    const goods = db.prepare('SELECT code, spec, unit FROM goods WHERE id = ?')
      .get(goodsId) as { code?: string; spec?: string; unit?: string } | undefined
    if (!goods) throw createValidationError(`商品不存在（ID:${goodsId}）`)

    /* 负库存校验 ——
       只在「这笔让结存变负」时拦截。已经是负数时，一笔让它变好的入库
       （qty > 0）不该被拒——拒绝一笔改善只会让账永远补不平。 */
    const before = getStockBalanceQty(db, goodsId, colorCode, warehouseId)
    const after = roundQty(before + qty)
    const wentNegative = after < 0
    if (wentNegative && qty < 0 && getStockNegativePolicy(db) === 'FORBID') {
      const code = String(goods.code ?? goodsId)
      throw createValidationError(
        `库存不足：${code}（色号 ${colorCode}）当前 ${before}，本次出库 ${Math.abs(qty)}，将变为 ${after}。`
        + '系统设置为「不允许负库存」，请先入库或调整数量。',
      )
    }

    let movementId: number
    try {
      const result = db.prepare(`
        INSERT INTO stock_movements
          (date, type, goods_id, code, spec, color_code, unit, warehouse_id, qty,
           cost_cents, source_type, source_line_id, operator_id, remark, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        normalizeIsoDate(data.date),
        data.type,
        goodsId,
        String(data.code ?? goods.code ?? ''),
        String(data.spec ?? goods.spec ?? ''),
        colorCode,
        String(data.unit ?? goods.unit ?? ''),
        warehouseId,
        qty,
        Math.trunc(readNumber(data.costCents)),
        sourceType,
        sourceLineId,
        readPositiveNumber(data.operatorId) ?? 0,
        String(data.remark ?? '').trim(),
        nowLocal(),
      )
      movementId = Number(result.lastInsertRowid)
    } catch (error) {
      // 幂等键撞车时给一句人话，别把 SQLITE_CONSTRAINT 原样抛到界面上
      if (String((error as Error).message).includes('UNIQUE') && sourceType) {
        throw createValidationError(
          `该单据明细已经过账过了（${sourceType}#${sourceLineId}），不会重复入账`,
        )
      }
      throw error
    }

    const balanceQty = refreshStockBalance(db, goodsId, colorCode, warehouseId)
    return { movementId, goodsId, colorCode, warehouseId, balanceQty, wentNegative }
  })
  return post(input)
}

/** 整单过账。逐行走同一个入口，任一行失败整单回滚。 */
export function postStockMovements(db: AppDatabase, rows: StockMovementInput[]): StockPostResult[] {
  const postAll = db.transaction((items: StockMovementInput[]) => items.map(item => postStockMovement(db, item)))
  return postAll(rows)
}

/**
 * 按流水重算某一格的结存并回写。**结存永远是算出来的，不做增量加减**——
 * 增量累加一旦中途出错就再也对不齐，而全量重算的代价在这个数据量下可以忽略。
 */
export function refreshStockBalance(
  db: AppDatabase,
  goodsId: number,
  colorCode: string,
  warehouseId: number,
): number {
  const row = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_movements
    WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
  `).get(goodsId, colorCode, warehouseId) as { qty: number }
  const qty = roundQty(Number(row.qty ?? 0))

  if (qty === 0) {
    // 零结存不留行：台账默认「只看有结存的」，留着只会让 3161 条档案里的空行回来
    db.prepare('DELETE FROM stock_balances WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?')
      .run(goodsId, colorCode, warehouseId)
    return 0
  }

  db.prepare(`
    INSERT INTO stock_balances (goods_id, color_code, warehouse_id, qty, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(goods_id, color_code, warehouse_id)
    DO UPDATE SET qty = excluded.qty, updated_at = excluded.updated_at
  `).run(goodsId, colorCode, warehouseId, qty, nowLocal())
  return qty
}

/**
 * 数量按 4 位小数收敛。
 *
 * 瓷砖按片计是整数，但散装/称重会有小数，而浮点求和会攒出
 * 0.30000000000000004 这种尾巴——结存跟流水 SUM 逐位比对时它就是一条假差异。
 * 4 位足够覆盖业务精度（宪法：散装/称重数量保留 2~4 位）。
 */
function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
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

/**
 * 入库时把色号对齐到库存里已有批次的写法。
 *
 * 结存的主键区分大小写，录入时写 a2、库存里是 A2，不对齐就会多出一个
 * 实际上是同一批的格子。只忽略大小写，不做「2 ≈ AM2」这类模糊合并——
 * 那种要人拍板，由审核界面提示、审核人自己选。
 */
export function resolveBatchColorCode(db: AppDatabase, goodsId: number, warehouseId: number, colorCode: unknown): string {
  const code = normalizeColorCode(colorCode)
  if (!(goodsId > 0)) return code
  const hit = db.prepare(`
    SELECT color_code FROM stock_balances
    WHERE goods_id = ? AND warehouse_id = ? AND color_code = ? COLLATE NOCASE
    ORDER BY (color_code = ?) DESC, qty DESC
    LIMIT 1
  `).get(goodsId, warehouseId, code, code) as { color_code: string } | undefined
  return hit?.color_code ?? code
}

export interface StockBatch {
  colorCode: string
  qty: number
  /** 这批货现在放在哪个库位，空串 = 没记过 */
  location: string
}

/** 一次取出多个商品在某仓库的全部批次，给入库审核的批次选择用 */
export function getBatchesByGoods(db: AppDatabase, goodsIds: number[], warehouseId: number): Map<number, StockBatch[]> {
  const result = new Map<number, StockBatch[]>()
  const ids = [...new Set(goodsIds.filter(id => id > 0))]
  if (ids.length === 0) return result
  const rows = db.prepare(`
    SELECT b.goods_id, b.color_code, b.qty, COALESCE(l.location, '') AS location
    FROM stock_balances b
    LEFT JOIN stock_batch_locations l
      ON l.goods_id = b.goods_id AND l.color_code = b.color_code AND l.warehouse_id = b.warehouse_id
    WHERE b.warehouse_id = ? AND b.goods_id IN (SELECT value FROM json_each(?))
    ORDER BY b.goods_id, b.qty DESC, b.color_code
  `).all(warehouseId, JSON.stringify(ids)) as Array<{ goods_id: number; color_code: string; qty: number; location: string }>
  for (const row of rows) {
    const list = result.get(row.goods_id) ?? []
    list.push({ colorCode: row.color_code, qty: roundQty(Number(row.qty)), location: String(row.location ?? '') })
    result.set(row.goods_id, list)
  }
  return result
}

/** 记下批次现在放在哪个库位，覆盖旧值。location 为空时不动——没指定不等于「搬走了」 */
export function setBatchLocation(
  db: AppDatabase,
  goodsId: number,
  colorCode: string,
  warehouseId: number,
  location: string,
) {
  const clean = location.trim()
  if (!(goodsId > 0) || !clean) return
  db.prepare(`
    INSERT INTO stock_batch_locations (goods_id, color_code, warehouse_id, location, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (goods_id, color_code, warehouse_id)
    DO UPDATE SET location = excluded.location, updated_at = excluded.updated_at
  `).run(goodsId, colorCode, warehouseId, clean, nowLocal())
}
