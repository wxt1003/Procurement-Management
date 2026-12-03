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
  escapeHtml,
  getSetting,
  normalizeIsoDate,
  nowLocal,
  readNumber,
  readPositiveNumber,
  setSetting,
} from './core'
import {
  canViewCost,
  maskCostFieldsAll,
} from './permission'
import { writeLog } from './log'
import {
  applyLocationMovement,
  composeSplits,
  diffLocationSplits,
  formatLocationSplits,
  getLocationSplits,
  locationRowsSql,
  parseLocationRows,
  recordLocationMovement,
  type StockLocationSplit,
} from './stockLocation'
import { batchAverageCostSql } from './salesCost'
import { displayColorCode, getDfLabel, getStockAlertRules, getStockStaleDays } from './stockAlertRules'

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

/**
 * 单据上的仓库：前端传的是顶栏的「当前仓库」；没传（老客户端、测试、脚本）退回默认仓库。
 * 传了但不存在的直接拒绝——静默落到默认仓库会让货进错仓。
 */
export function resolveWarehouseId(db: AppDatabase, value: unknown): number {
  const id = readPositiveNumber(value)
  if (!id) return getDefaultWarehouseId(db)
  const row = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(id) as { id: number } | undefined
  if (!row) throw createValidationError('仓库不存在')
  return id
}

/** 仓库名，日志与报错提示用 */
export function warehouseNameOf(db: AppDatabase, id: number): string {
  const row = db.prepare('SELECT name FROM warehouses WHERE id = ?').get(id) as { name: string } | undefined
  return row?.name ?? `仓库 ${id}`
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
  /** 商品档案上绑定的供货商。编号在不同供货商之间会重名，靠它区分；空串 = 没绑 */
  supplierName: string
  brand: string
  spec: string
  specUnit: string
  unit: string
  /** 商品绑定的规格 id，0 = 跟随尺寸默认。前端换算「折合 X箱Y片」要用 */
  specId: number
  colorCode: string
  warehouseId: number
  warehouseName: string
  qty: number
  updatedAt: string
  /** 库位分布的一行文字：一处时是库位名，多处时如「A区-3(30)、B区-1(20)」；空串 = 没记过 */
  location: string
  /** 库位分布，先进货的在前；location 空串 = 未指定库位的货 */
  locations: StockLocationSplit[]
  /**
   * 该格子最近一笔入库的成本（整数分）。无 `view.cost` 权限时被置 null。
   * 取「最近一笔」而不是加权平均：M6 才做成本核算，在那之前给个参考值，
   * 并且明确它只是参考，不参与任何计算。
   */
  lastCostCents: number | null
  /** 估值使用的批次加权平均单位成本（分，可带小数）；includeValue 时返回 */
  averageUnitCostCents?: number | null
  /** 台账金额（整数分）；负库存为负数；includeValue 时返回 */
  valueCents?: number | null
  locationValues?: Array<{ location: string; valueCents: number | null }>
  /**
   * 停滞天数：距最近一次销售出库多少天；从没卖过的从这一格第一笔流水算。
   * 只对结存为正的格子有意义（负库存、零库存谈不上占压），其余为 null
   */
  idleDays: number | null
  /** 已禁用：这批不会再到货，入库时不再列出（见 schema.ts 的 stock_batch_disabled） */
  disabled: boolean
  /** 登记的新色号、还没有任何进出（stock_batch_registry）：可以改库位、参考进价，可以删 */
  isNew: boolean
}

/* ── 台账与分析共用的库存口径常量 ─────────────────────────── */

/** 快断货：按近 30 天日均净出库估算，结存可售不足该天数（非零头） */
export const STOCK_LOW_COVER_DAYS = 7
/** 零头色号：结存为正但不足该数量，且同编号仍有大货色号（≥该数量）在库 */
export const STOCK_REMNANT_QTY = 5

function remnantWhereSql(warehouseId?: number): { sql: string; params: unknown[] } {
  const wh = warehouseId ? ' AND sib.warehouse_id = ?' : ''
  const params = warehouseId
    ? [STOCK_REMNANT_QTY, STOCK_REMNANT_QTY, warehouseId]
    : [STOCK_REMNANT_QTY, STOCK_REMNANT_QTY]
  return {
    sql: `(b.qty > 0 AND b.qty < ? AND EXISTS (
      SELECT 1 FROM stock_balances sib
      WHERE sib.goods_id = b.goods_id
        AND sib.qty >= ?
        AND (sib.color_code <> b.color_code OR sib.warehouse_id <> b.warehouse_id)${wh}
    ))`,
    params,
  }
}

/** 近 30 天该格子净销售出库量（销售出库 − 销售退货；退货记正、出库记负，故取 -m.qty 求和） */
const RECENT_30D_NET_OUT_SQL = `COALESCE((
  SELECT SUM(-m.qty) FROM stock_movements m
  WHERE m.goods_id = b.goods_id AND m.color_code = b.color_code AND m.warehouse_id = b.warehouse_id
    AND m.type IN ('SALES_OUT', 'SALES_RETURN_IN') AND m.date > ?
), 0)`

function lowCoverWhereSql(warehouseId?: number): { sql: string; params: unknown[] } {
  const cutoff = shiftIsoDate(todayLocal(), -30)
  const rem = remnantWhereSql(warehouseId)
  return {
    sql: `(b.qty > 0 AND NOT ${rem.sql} AND ${RECENT_30D_NET_OUT_SQL} > 0 AND b.qty * 30 < ${RECENT_30D_NET_OUT_SQL} * ?)`,
    params: [...rem.params, cutoff, cutoff, STOCK_LOW_COVER_DAYS],
  }
}

/*
 * 「呆滞」的起算日（M6）：这一格最近一次销售出库的日期；从没卖过就取第一笔流水的日期。
 * 只看销售出库——采购退货、盘亏也会让货变少，但都不是「卖得动」。
 * 色号就是批次，同一批补货的情况很少，所以不另算「最近一次从零补到正」。
 */
export const IDLE_SINCE_SQL = `COALESCE(
  (SELECT MAX(idle_m.date) FROM stock_movements idle_m
   WHERE idle_m.goods_id = b.goods_id AND idle_m.color_code = b.color_code
     AND idle_m.warehouse_id = b.warehouse_id AND idle_m.type = 'SALES_OUT'),
  (SELECT MIN(idle_m.date) FROM stock_movements idle_m
   WHERE idle_m.goods_id = b.goods_id AND idle_m.color_code = b.color_code
     AND idle_m.warehouse_id = b.warehouse_id)
)`

/*
 * 带上已出完格子时的格子来源：结存表原样 + 「有流水、结存表里没有行」的格子（结存归零时
 * refreshStockBalance 会删行，见那里的注释）。补上的格子 qty = 0，最后变动取最后一笔流水的时间。
 * 只从流水补，不从商品档案补——从没进过货的档案不该冒出来。
 * 另加「登记的新色号」（2026-10-25，stock_batch_registry）：还没有任何进出的，qty = 0、最后变动取登记时间；
 * 有了进出的已经在前两段里了。入库批次选择、盘点、台账「含已出完」、色号写法对齐都从这里取，跟着一起认它。
 */
export const CELLS_WITH_SOLD_OUT_SQL = `
  SELECT goods_id, color_code, warehouse_id, qty, updated_at FROM stock_balances
  UNION ALL
  SELECT m.goods_id, m.color_code, m.warehouse_id, 0, MAX(m.created_at)
  FROM stock_movements m
  WHERE NOT EXISTS (
    SELECT 1 FROM stock_balances x
    WHERE x.goods_id = m.goods_id AND x.color_code = m.color_code AND x.warehouse_id = m.warehouse_id
  )
  GROUP BY m.goods_id, m.color_code, m.warehouse_id
  UNION ALL
  SELECT r.goods_id, r.color_code, r.warehouse_id, 0, r.created_at
  FROM stock_batch_registry r
  WHERE NOT EXISTS (
    SELECT 1 FROM stock_movements rm WHERE rm.goods_id = r.goods_id AND rm.color_code = r.color_code AND rm.warehouse_id = r.warehouse_id
  )`

/** 登记了、还没有任何进出的新色号（别名 r）。销售开单的商品搜索只看结存表，要单独并进这些 */
export const UNUSED_REGISTERED_SQL = `
  SELECT r.goods_id, r.color_code, r.warehouse_id, 0 AS qty FROM stock_batch_registry r
  WHERE NOT EXISTS (
    SELECT 1 FROM stock_movements rm WHERE rm.goods_id = r.goods_id AND rm.color_code = r.color_code AND rm.warehouse_id = r.warehouse_id
  )`

export function getStockBalances(db: AppDatabase, filters: StockBalanceFilters = {}) {
  const includeValue = readBoolean(filters.includeValue)
  const showValue = includeValue && canViewCost(db)
  const where: string[] = ['1=1']
  const params: unknown[] = []
  const soldOut = filters.soldOut === 'cells' || filters.soldOut === 'all' ? filters.soldOut : undefined
  const fromSql = soldOut ? `(${CELLS_WITH_SOLD_OUT_SQL}) b` : 'stock_balances b'
  /** 仓库 / 色号范围：既筛格子，也决定 soldOut='cells' 下哪些编号算「有结存」 */
  const scopeSql: string[] = []
  const scopeParams: unknown[] = []

  if (filters.code) {
    where.push('g.code LIKE ?')
    params.push(`%${String(filters.code).trim()}%`)
  }
  if (filters.search) {
    // 台账的综合搜索框：编号 / 供货商 / 品牌 / 规格 / 色号 任一命中
    const like = `%${String(filters.search).trim()}%`
    where.push('(g.code LIKE ? OR s.name LIKE ? OR g.brand LIKE ? OR g.spec LIKE ? OR b.color_code LIKE ?)')
    params.push(like, like, like, like, like)
  }
  const goodsId = readPositiveNumber(filters.goodsId)
  if (goodsId) {
    where.push('b.goods_id = ?')
    params.push(goodsId)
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
    scopeSql.push('{t}.warehouse_id = ?')
    scopeParams.push(warehouseId)
  }
  if (filters.colorScope === 'df') {
    scopeSql.push('{t}.color_code = ?')
    scopeParams.push(DEFAULT_COLOR_CODE)
  } else if (filters.colorScope === 'batch') {
    scopeSql.push('{t}.color_code <> ?')
    scopeParams.push(DEFAULT_COLOR_CODE)
  }
  const scopeOn = (alias: string) => scopeSql.map(s => s.split('{t}').join(alias))
  where.push(...scopeOn('b'))
  params.push(...scopeParams)

  if (readBoolean(filters.onlyStale)) {
    where.push(`b.qty > 0 AND ${IDLE_SINCE_SQL} <= ?`)
    params.push(staleCutoffDate(db))
  } else if (readBoolean(filters.onlyLowCover)) {
    const lowCover = lowCoverWhereSql(warehouseId)
    where.push(lowCover.sql)
    params.push(...lowCover.params)
  } else if (readBoolean(filters.onlyRemnant)) {
    const rem = remnantWhereSql(warehouseId)
    where.push(rem.sql)
    params.push(...rem.params)
  } else if (readBoolean(filters.onlyNegative)) {
    where.push('b.qty < 0')
  } else if (soldOut === 'cells') {
    // 在同一仓库 / 色号范围内有结存的编号才出现；它名下已出完的色号跟着出来
    where.push(`b.goods_id IN (SELECT nz.goods_id FROM stock_balances nz WHERE ${['nz.qty <> 0', ...scopeOn('nz')].join(' AND ')})`)
    params.push(...scopeParams)
  } else if (!soldOut && readBoolean(filters.onlyNonZero, true)) {
    // 默认只看有结存的：全量展示会把 2800 多条零结存档案倒出来，真正在库的反而被淹掉
    where.push('b.qty <> 0')
  }

  const whereSql = where.join(' AND ')
  // 按结存排序时比的是整个编号（筛选范围内各格子）的合计；按最后变动倒序时比的是整个编号的最新变动时间，和台账汇总行显示的数一致
  const qtyDirection = filters.sort === 'qty_desc' ? 'DESC' : filters.sort === 'qty_asc' ? 'ASC' : ''
  const sortByUpdated = filters.sort === 'updated_desc'
  const goodsOrderSql = qtyDirection
    ? `goods_qty ${qtyDirection}, `
    : sortByUpdated
      ? 'goods_updated_at DESC, '
      : ''
  const cellOrderSql = sortByUpdated ? 'b.updated_at DESC, ' : ''
  const groupPageOrderSql = qtyDirection
    ? `SUM(b.qty) ${qtyDirection}, `
    : sortByUpdated
      ? 'MAX(b.updated_at) DESC, '
      : ''
  // 最近一笔入库的成本：相关子查询而不是 JOIN 聚合，因为它只在分页后的
  // 几十行上求值，比先把全表的入库流水聚合一遍便宜得多
  const selectSql = (extraWhere = '') => `
    SELECT
      b.goods_id, b.color_code, b.warehouse_id, b.qty, b.updated_at,
      g.code, g.brand, g.spec, g.spec_unit, g.unit, g.spec_id,
      w.name AS warehouse_name,
      COALESCE(s.name, '') AS supplier_name,
      ${locationRowsSql('b')} AS location_rows,
      ${showValue ? batchAverageCostSql('b.goods_id', 'b.color_code') : 'NULL'} AS unit_cost_cents,
      (dis.goods_id IS NOT NULL) AS disabled,
      -- 登记的新色号还没有入库成本时，最近进价显示登记时的参考进价
      COALESCE((
        SELECT m.cost_cents FROM stock_movements m
        WHERE m.goods_id = b.goods_id AND m.color_code = b.color_code
          AND m.warehouse_id = b.warehouse_id AND m.qty > 0 AND m.cost_cents > 0
        ORDER BY m.date DESC, m.id DESC LIMIT 1
      ), reg.ref_cost_cents) AS last_cost_cents,
      -- 登记了、还没有任何进出：台账标「新色号」，可以改库位、参考进价或删掉
      (reg.goods_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM stock_movements nm
        WHERE nm.goods_id = b.goods_id AND nm.color_code = b.color_code AND nm.warehouse_id = b.warehouse_id
      )) AS is_new,
      ${IDLE_SINCE_SQL} AS idle_since,
      SUM(b.qty) OVER (PARTITION BY b.goods_id) AS goods_qty,
      MAX(b.updated_at) OVER (PARTITION BY b.goods_id) AS goods_updated_at
    FROM ${fromSql}
    JOIN goods g ON g.id = b.goods_id
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    LEFT JOIN warehouses w ON w.id = b.warehouse_id
    LEFT JOIN stock_batch_disabled dis
      ON dis.goods_id = b.goods_id AND dis.color_code = b.color_code AND dis.warehouse_id = b.warehouse_id
    LEFT JOIN stock_batch_registry reg
      ON reg.goods_id = b.goods_id AND reg.color_code = b.color_code AND reg.warehouse_id = b.warehouse_id
    WHERE ${whereSql}${extraWhere}
    ORDER BY ${goodsOrderSql}g.code, b.goods_id, (b.qty = 0), ${cellOrderSql}b.warehouse_id, b.color_code`
  const countSql = `
    SELECT COUNT(*) AS total, COUNT(DISTINCT b.goods_id) AS goods_total
    FROM ${fromSql}
    JOIN goods g ON g.id = b.goods_id
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE ${whereSql}`

  // 与列表共用格子来源及全部筛选条件，分页前聚合。成本按「编号 × 色号」
  // 去重后计算，不因分仓或库位拆行重复求值，也不改变批次的历史成本口径。
  const readValueSummary = () => {
    if (!includeValue) return undefined
    if (!showValue) return { valueCents: null, costMissingRows: 0, costedRows: 0, negativeRows: 0 }
    const summary = db.prepare(`
      WITH matched AS MATERIALIZED (
        SELECT b.goods_id, b.color_code, b.qty
        FROM ${fromSql}
        JOIN goods g ON g.id = b.goods_id
        LEFT JOIN suppliers s ON s.id = g.supplier_id
        WHERE ${whereSql}
      ), batch_costs AS MATERIALIZED (
        SELECT k.goods_id, k.color_code,
          ${batchAverageCostSql('k.goods_id', 'k.color_code')} AS unit_cost
        FROM (SELECT DISTINCT goods_id, color_code FROM matched WHERE qty <> 0) k
      )
      SELECT COALESCE(SUM(CASE WHEN m.qty = 0 THEN 0 ELSE ROUND(m.qty * c.unit_cost) END), 0) AS value,
        COALESCE(SUM(m.qty <> 0 AND c.unit_cost IS NULL), 0) AS missing,
        COALESCE(SUM(m.qty <> 0 AND c.unit_cost IS NOT NULL), 0) AS costed,
        COALESCE(SUM(m.qty < 0), 0) AS negative
      FROM matched m LEFT JOIN batch_costs c
        ON c.goods_id = m.goods_id AND c.color_code = m.color_code
    `).get(...params) as { value: number; missing: number; costed: number; negative: number }
    return {
      valueCents: summary.missing > 0 && summary.costed === 0 ? null : Number(summary.value),
      costMissingRows: Number(summary.missing),
      costedRows: Number(summary.costed),
      negativeRows: Number(summary.negative),
    }
  }
  const mapBalance = (row: Record<string, unknown>) => rowToStockBalance(row, includeValue, showValue)

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const counts = db.prepare(countSql).get(...params) as { total: number; goods_total: number }
    const summary = readValueSummary()

    if (filters.groupBy === 'goods') {
      // 先按编号分页，再取这些编号的全部格子：同一编号的色号不会被切到两页
      const ids = (db.prepare(`
        SELECT b.goods_id FROM ${fromSql}
        JOIN goods g ON g.id = b.goods_id
        LEFT JOIN suppliers s ON s.id = g.supplier_id
        WHERE ${whereSql}
        GROUP BY b.goods_id
        ORDER BY ${groupPageOrderSql}MIN(g.code), b.goods_id
        LIMIT ? OFFSET ?
      `).all(...params, pageSize, (page - 1) * pageSize) as { goods_id: number }[]).map(r => r.goods_id)
      const rows = ids.length === 0
        ? []
        : (db.prepare(selectSql(` AND b.goods_id IN (${ids.map(() => '?').join(',')})`))
          .all(...params, ...ids) as Record<string, unknown>[]).map(mapBalance)
      return {
        rows: maskCostFieldsAll(db, rows, BALANCE_COST_FIELDS),
        total: counts.goods_total,
        cellTotal: counts.total,
        page,
        pageSize,
        ...(summary ? { summary } : {}),
      }
    }

    const rows = (db.prepare(`${selectSql()} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(mapBalance)
    return { rows: maskCostFieldsAll(db, rows, BALANCE_COST_FIELDS), total: counts.total, page, pageSize, ...(summary ? { summary } : {}) }
  }

  const rows = (db.prepare(selectSql()).all(...params) as Record<string, unknown>[]).map(mapBalance)
  return maskCostFieldsAll(db, rows, BALANCE_COST_FIELDS)
}

/** 从起算日到今天的天数。起算日为空（理论上不会：有结存就有流水）时为 null */
function idleDaysSince(since: unknown, qty: number): number | null {
  const text = String(since ?? '')
  if (!(qty > 0) || !text) return null
  return daysBetween(text, todayLocal())
}

/** 结存行上属于「成本」的字段。脱敏走 permission.ts 的统一出口，不在这里手写 null。 */
const BALANCE_COST_FIELDS = ['lastCostCents', 'averageUnitCostCents', 'valueCents'] as const

/** 与 SQLite ROUND 一致，正负半分均向绝对值较大的方向舍入。 */
function roundValueCents(value: number) {
  return Math.sign(value) * Math.round(Math.abs(value)) || 0
}

function rowToStockBalance(row: Record<string, unknown>, includeValue = false, showValue = false): StockBalance {
  const locations = composeSplits(parseLocationRows(row.location_rows), roundQty(Number(row.qty ?? 0)))
  const qty = Number(row.qty ?? 0)
  const unitCost = row.unit_cost_cents == null ? null : Number(row.unit_cost_cents)
  const valueCents = !showValue ? null : qty === 0 ? 0 : unitCost == null ? null : roundValueCents(qty * unitCost)
  let cumulativeQty = 0
  let allocated = 0
  // 累计金额取整后作差，最后一处承接尾差：子行之和严格等于该批次金额。
  const locationValues = includeValue ? locations.map((split, index) => {
    cumulativeQty = roundQty(cumulativeQty + split.qty)
    if (valueCents == null) return { location: split.location, valueCents: null }
    const cumulative = index === locations.length - 1 ? valueCents : roundValueCents(cumulativeQty * (unitCost ?? 0))
    const amount = cumulative - allocated
    allocated = cumulative
    return { location: split.location, valueCents: amount }
  }) : undefined
  return {
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    supplierName: String(row.supplier_name ?? ''),
    brand: String(row.brand ?? ''),
    spec: String(row.spec ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    unit: String(row.unit ?? ''),
    specId: Number(row.spec_id ?? 0),
    colorCode: String(row.color_code ?? DEFAULT_COLOR_CODE),
    warehouseId: Number(row.warehouse_id ?? 0),
    warehouseName: String(row.warehouse_name ?? ''),
    qty: Number(row.qty ?? 0),
    updatedAt: String(row.updated_at ?? ''),
    location: formatLocationSplits(locations),
    locations,
    lastCostCents: row.last_cost_cents == null ? null : Number(row.last_cost_cents),
    ...(includeValue ? { averageUnitCostCents: unitCost, valueCents, locationValues } : {}),
    idleDays: idleDaysSince(row.idle_since, Number(row.qty ?? 0)),
    disabled: Number(row.disabled ?? 0) === 1,
    isNew: Number(row.is_new ?? 0) === 1,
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
  /** 该格子过完这一笔后的结存 */
  balanceAfter: number
  /** 来源单据号；手工调整等无来源的流水为空串 */
  sourceOrderNo: string
  sourceOrderId: number
  /**
   * 编号合并的另一头（合并调入 / 调出才有，其余为 0 / 空串）：
   * 合并调入 → 从哪个编号、哪个色号转来的；合并调出 → 转到了哪个编号、哪个色号。
   * 被合并编号的档案已删除，靠它从保留编号的流水跳回去看被合并编号的历史
   */
  mergeOtherGoodsId: number
  mergeOtherCode: string
  mergeOtherColor: string
}

export interface StockMovementSummary {
  /** 起始日之前的结存（没给起始日时为 0） */
  openingQty: number
  /** 筛选范围内的入库合计（正数） */
  inQty: number
  /** 筛选范围内的出库合计（正数） */
  outQty: number
}

/*
 * 来源明细行所在的表。这三个字面值与 sales.ts / stockInbound.ts / stockCount.ts 里的
 * *_SOURCE_TYPE 常量一致；这里不 import 它们，因为依赖方向是那几个模块依赖 stock，不能反过来。
 * 采购退货与红冲入库单也记在 stock_inbound_* 两张表里，同走 stock_inbound_item。
 */
const SALES_ITEM_SOURCE = 'sales_order_item'
const INBOUND_ITEM_SOURCE = 'stock_inbound_item'
const COUNT_ITEM_SOURCE = 'stock_count_item'

/**
 * 流水查询。
 *
 * 每行附带 `balanceAfter`：该格子（编号 × 色号 × 仓库）过完这一笔后的结存。
 * 它按格子的**全部**流水累计，不受日期 / 类型筛选影响——筛掉前面的行不能让结存跟着变。
 *
 * `sourceOrderNo` 按来源类型关联各单据取单号。流水上只存来源明细行 id，不冗余单号。
 */
export function getStockMovements(db: AppDatabase, filters: StockMovementFilters = {}) {
  // scope 决定「哪些格子」，逐行结存就在这个范围内按格子累计
  const scope: string[] = ['1=1']
  const scopeParams: unknown[] = []
  // rest 在 scope 之上再筛「哪些流水」
  const rest: string[] = ['1=1']
  const restParams: unknown[] = []

  const goodsId = readPositiveNumber(filters.goodsId)
  if (goodsId) {
    scope.push('m.goods_id = ?')
    scopeParams.push(goodsId)
  }
  if (filters.code) {
    scope.push('m.code LIKE ?')
    scopeParams.push(`%${String(filters.code).trim()}%`)
  }
  if (filters.colorCode) {
    scope.push('m.color_code = ?')
    scopeParams.push(String(filters.colorCode).trim())
  }
  const warehouseId = readPositiveNumber(filters.warehouseId)
  if (warehouseId) {
    scope.push('m.warehouse_id = ?')
    scopeParams.push(warehouseId)
  }
  if (filters.type) {
    rest.push('m.type = ?')
    restParams.push(String(filters.type).trim())
  }
  if (filters.sourceType) {
    rest.push('m.source_type = ?')
    restParams.push(String(filters.sourceType).trim())
  }
  const dateFrom = filters.dateFrom ? String(filters.dateFrom).trim() : ''
  if (dateFrom) {
    rest.push('m.date >= ?')
    restParams.push(dateFrom)
  }
  if (filters.dateTo) {
    rest.push('m.date <= ?')
    restParams.push(String(filters.dateTo).trim())
  }

  const scopeSql = scope.join(' AND ')
  const restSql = rest.join(' AND ')
  const params = [...scopeParams, ...restParams]
  const direction = String(filters.order ?? '').toLowerCase() === 'asc' ? 'ASC' : 'DESC'
  const sql = `
    WITH scoped AS (
      SELECT m.*,
        SUM(m.qty) OVER (
          PARTITION BY m.goods_id, m.color_code, m.warehouse_id
          ORDER BY m.date, m.id
          ROWS UNBOUNDED PRECEDING
        ) AS balance_after
      FROM stock_movements m
      WHERE ${scopeSql}
    )
    SELECT m.*, w.name AS warehouse_name, u.display_name AS operator_name,
      COALESCE(so.order_no, io.order_no, co.order_no, '') AS source_order_no,
      COALESCE(so.id, io.id, co.id, 0) AS source_order_id,
      CASE WHEN m.type = 'MERGE_IN' THEN gl.from_goods_id WHEN m.type = 'MERGE_OUT' THEN gm.target_goods_id ELSE 0 END AS merge_other_goods_id,
      CASE WHEN m.type = 'MERGE_IN' THEN gl.from_code WHEN m.type = 'MERGE_OUT' THEN gm.target_code ELSE '' END AS merge_other_code,
      CASE WHEN m.type = 'MERGE_IN' THEN gl.from_color WHEN m.type = 'MERGE_OUT' THEN gl.to_color ELSE '' END AS merge_other_color
    FROM scoped m
    LEFT JOIN warehouses w ON w.id = m.warehouse_id
    LEFT JOIN users u ON u.id = m.operator_id
    LEFT JOIN sales_order_items si ON m.source_type = '${SALES_ITEM_SOURCE}' AND si.id = m.source_line_id
    LEFT JOIN sales_orders so ON so.id = si.order_id
    LEFT JOIN stock_inbound_items ii ON m.source_type = '${INBOUND_ITEM_SOURCE}' AND ii.id = m.source_line_id
    LEFT JOIN stock_inbound_orders io ON io.id = ii.order_id
    LEFT JOIN stock_count_items ci ON m.source_type IN ('${COUNT_ITEM_SOURCE}', 'stock_count_reversal') AND ci.id = m.source_line_id
    LEFT JOIN stock_count_orders co ON co.id = ci.order_id
    LEFT JOIN goods_merge_lines gl ON m.source_type IN ('goods_merge_in', 'goods_merge_out') AND gl.id = m.source_line_id
    LEFT JOIN goods_merges gm ON gm.id = gl.merge_id
    WHERE ${restSql}
    ORDER BY m.date ${direction}, m.id ${direction}`
  const countSql = `
    SELECT COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN m.qty > 0 THEN m.qty ELSE 0 END), 0) AS in_qty,
      COALESCE(SUM(CASE WHEN m.qty < 0 THEN -m.qty ELSE 0 END), 0) AS out_qty
    FROM stock_movements m
    WHERE ${scopeSql} AND ${restSql}`

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const counts = db.prepare(countSql).get(...params) as { total: number; in_qty: number; out_qty: number }
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToStockMovement)
    const result = { rows: maskCostFieldsAll(db, rows, MOVEMENT_COST_FIELDS), total: counts.total, page, pageSize }
    if (!readBoolean(filters.withSummary)) return result

    const opening = dateFrom
      ? (db.prepare(`SELECT COALESCE(SUM(m.qty), 0) AS qty FROM stock_movements m WHERE ${scopeSql} AND m.date < ?`)
        .get(...scopeParams, dateFrom) as { qty: number }).qty
      : 0
    const summary: StockMovementSummary = {
      openingQty: roundQty(Number(opening ?? 0)),
      inQty: roundQty(Number(counts.in_qty ?? 0)),
      outQty: roundQty(Number(counts.out_qty ?? 0)),
    }
    return { ...result, summary }
  }

  const rows = (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToStockMovement)
  return maskCostFieldsAll(db, rows, MOVEMENT_COST_FIELDS)
}

const MOVEMENT_COST_FIELDS = ['costCents'] as const

/** 按库位的流水筛「未指定库位」时 location 传它（空串在地址栏、查询串里会被当成「不限」） */
export const NO_LOCATION_FILTER = '__none__'

/** 按库位的一行流水：一笔库存流水在某一处动了多少，或台账上手工挪库位的一头 */
export interface StockLocationMovement extends StockMovement {
  /** 对应的库存流水；0 = 手工挪库位（type 为 LOCATION_MOVE） */
  movementId: number
  /** 空串 = 未指定库位 */
  location: string
}

/** 手工挪库位没有库存流水，类型按这个算 */
const LOCATION_MOVE_TYPE = 'LOCATION_MOVE'
const LEDGER_TYPE_SQL = `CASE WHEN l.movement_id > 0 THEN m.type ELSE '${LOCATION_MOVE_TYPE}' END`

/**
 * 按库位的流水查询（出入库流水页，2026-10-24）。口径同 getStockMovements，区别是：
 * · 一行 = 一笔流水在某一处动的数量，一笔从两处扣的出库就是两行；手工挪库位也列出来（类型 LOCATION_MOVE）；
 * · `balanceAfter` 是该格子（编号 × 色号 × 仓库 × 库位）过完这一行后的结存，同样不受日期 / 类型筛选影响；
 * · location 筛某一处，NO_LOCATION_FILTER 筛未指定库位的。
 * 汇总的入 / 出：筛了库位按行算（挪进挪出都算）；没筛库位时按整笔流水算，挪库位不算——货没进出这个批次。
 */
export function getStockLocationMovements(db: AppDatabase, filters: StockMovementFilters = {}) {
  const scope: string[] = ['1=1']
  const scopeParams: unknown[] = []
  const rest: string[] = ['1=1']
  const restParams: unknown[] = []

  const goodsId = readPositiveNumber(filters.goodsId)
  if (goodsId) {
    scope.push('l.goods_id = ?')
    scopeParams.push(goodsId)
  }
  if (filters.code) {
    scope.push('l.code LIKE ?')
    scopeParams.push(`%${String(filters.code).trim()}%`)
  }
  if (filters.colorCode) {
    scope.push('l.color_code = ?')
    scopeParams.push(String(filters.colorCode).trim())
  }
  const warehouseId = readPositiveNumber(filters.warehouseId)
  if (warehouseId) {
    scope.push('l.warehouse_id = ?')
    scopeParams.push(warehouseId)
  }
  // 库位下拉的选项不受库位筛选影响，先把此时的范围留一份
  const cellScopeSql = scope.join(' AND ')
  const cellScopeParams = [...scopeParams]
  const location = filters.location == null ? '' : String(filters.location).trim()
  if (location) {
    scope.push('l.location = ?')
    scopeParams.push(location === NO_LOCATION_FILTER ? '' : location)
  }
  if (filters.type) {
    rest.push(`${LEDGER_TYPE_SQL} = ?`)
    restParams.push(String(filters.type).trim())
  }
  if (filters.sourceType) {
    rest.push('m.source_type = ?')
    restParams.push(String(filters.sourceType).trim())
  }
  const dateFrom = filters.dateFrom ? String(filters.dateFrom).trim() : ''
  if (dateFrom) {
    rest.push('l.date >= ?')
    restParams.push(dateFrom)
  }
  if (filters.dateTo) {
    rest.push('l.date <= ?')
    restParams.push(String(filters.dateTo).trim())
  }

  const scopeSql = scope.join(' AND ')
  const restSql = rest.join(' AND ')
  const params = [...scopeParams, ...restParams]
  const direction = String(filters.order ?? '').toLowerCase() === 'asc' ? 'ASC' : 'DESC'
  const sql = `
    WITH scoped AS (
      SELECT l.*,
        SUM(l.qty) OVER (
          PARTITION BY l.goods_id, l.color_code, l.warehouse_id, l.location
          ORDER BY l.date, l.id
          ROWS UNBOUNDED PRECEDING
        ) AS balance_after
      FROM stock_location_movements l
      WHERE ${scopeSql}
    )
    SELECT l.id, l.movement_id, l.date, ${LEDGER_TYPE_SQL} AS type, l.goods_id, l.code, COALESCE(m.spec, '') AS spec,
      l.color_code, l.unit, l.warehouse_id, l.location, l.qty, COALESCE(m.cost_cents, 0) AS cost_cents,
      COALESCE(m.source_type, '') AS source_type, COALESCE(m.source_line_id, 0) AS source_line_id,
      l.operator_id, l.remark, l.created_at, l.balance_after,
      w.name AS warehouse_name, u.display_name AS operator_name,
      COALESCE(so.order_no, io.order_no, co.order_no, '') AS source_order_no,
      COALESCE(so.id, io.id, co.id, 0) AS source_order_id,
      CASE WHEN m.type = 'MERGE_IN' THEN gl.from_goods_id WHEN m.type = 'MERGE_OUT' THEN gm.target_goods_id ELSE 0 END AS merge_other_goods_id,
      CASE WHEN m.type = 'MERGE_IN' THEN gl.from_code WHEN m.type = 'MERGE_OUT' THEN gm.target_code ELSE '' END AS merge_other_code,
      CASE WHEN m.type = 'MERGE_IN' THEN gl.from_color WHEN m.type = 'MERGE_OUT' THEN gl.to_color ELSE '' END AS merge_other_color
    FROM scoped l
    LEFT JOIN stock_movements m ON l.movement_id > 0 AND m.id = l.movement_id
    LEFT JOIN warehouses w ON w.id = l.warehouse_id
    LEFT JOIN users u ON u.id = l.operator_id
    LEFT JOIN sales_order_items si ON m.source_type = '${SALES_ITEM_SOURCE}' AND si.id = m.source_line_id
    LEFT JOIN sales_orders so ON so.id = si.order_id
    LEFT JOIN stock_inbound_items ii ON m.source_type = '${INBOUND_ITEM_SOURCE}' AND ii.id = m.source_line_id
    LEFT JOIN stock_inbound_orders io ON io.id = ii.order_id
    LEFT JOIN stock_count_items ci ON m.source_type IN ('${COUNT_ITEM_SOURCE}', 'stock_count_reversal') AND ci.id = m.source_line_id
    LEFT JOIN stock_count_orders co ON co.id = ci.order_id
    LEFT JOIN goods_merge_lines gl ON m.source_type IN ('goods_merge_in', 'goods_merge_out') AND gl.id = m.source_line_id
    LEFT JOIN goods_merges gm ON gm.id = gl.merge_id
    WHERE ${restSql}
    ORDER BY l.date ${direction}, l.id ${direction}`
  const fromSql = `
    FROM stock_location_movements l
    LEFT JOIN stock_movements m ON l.movement_id > 0 AND m.id = l.movement_id
    WHERE ${scopeSql} AND ${restSql}`
  // 入 / 出的口径见函数注释：没筛库位时同一笔流水的几行先合起来，挪库位的行不算
  const flowSql = location
    ? `SELECT l.qty AS q ${fromSql}`
    : `SELECT SUM(l.qty) AS q ${fromSql} AND l.movement_id > 0 GROUP BY l.movement_id`
  const countSql = `
    SELECT (SELECT COUNT(*) ${fromSql}) AS total,
      COALESCE(SUM(CASE WHEN f.q > 0 THEN f.q ELSE 0 END), 0) AS in_qty,
      COALESCE(SUM(CASE WHEN f.q < 0 THEN -f.q ELSE 0 END), 0) AS out_qty
    FROM (${flowSql}) f`

  const page = Math.max(1, Number(filters.page) || 1)
  const pageSize = Math.max(1, Number(filters.pageSize) || 50)
  const counts = db.prepare(countSql).get(...params, ...params) as { total: number; in_qty: number; out_qty: number }
  const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
    .map((row): StockLocationMovement => ({
      ...rowToStockMovement(row),
      movementId: Number(row.movement_id ?? 0),
      location: String(row.location ?? ''),
    }))
  const result = { rows: maskCostFieldsAll(db, rows, MOVEMENT_COST_FIELDS), total: counts.total, page, pageSize }
  if (!readBoolean(filters.withSummary)) return result

  const opening = dateFrom
    ? (db.prepare(`SELECT COALESCE(SUM(l.qty), 0) AS qty FROM stock_location_movements l WHERE ${scopeSql} AND l.date < ?`)
      .get(...scopeParams, dateFrom) as { qty: number }).qty
    : 0
  const summary: StockMovementSummary = {
    openingQty: roundQty(Number(opening ?? 0)),
    inQty: roundQty(Number(counts.in_qty ?? 0)),
    outQty: roundQty(Number(counts.out_qty ?? 0)),
  }
  // 这个范围里出现过的库位（含已出完的那几处，看它们的历史），空串 = 未指定。选定了编号才给，不然太多
  const locations = goodsId
    ? (db.prepare(`SELECT DISTINCT l.location FROM stock_location_movements l WHERE ${cellScopeSql} ORDER BY l.location = '', l.location`)
      .all(...cellScopeParams) as Array<{ location: string }>).map(row => String(row.location))
    : []
  return { ...result, summary, locations }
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
    balanceAfter: Number(row.balance_after ?? 0),
    sourceOrderNo: String(row.source_order_no ?? ''),
    sourceOrderId: Number(row.source_order_id ?? 0),
    mergeOtherGoodsId: Number(row.merge_other_goods_id ?? 0),
    mergeOtherCode: String(row.merge_other_code ?? ''),
    mergeOtherColor: String(row.merge_other_color ?? ''),
  }
}

/* ── 指标 ─────────────────────────────────────────────────── */

export interface StockLowCoverPreview {
  code: string
  colorCode: string
  qty: number
  unit: string
  coverDays: number
}

export interface StockRemnantPreview {
  code: string
  colorCode: string
  qty: number
  unit: string
}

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
  /** 呆滞预警是否开启（预警规则里可关）。关了以后台账顶部不再提示，「仅呆滞」筛选照常可用 */
  staleEnabled: boolean
  /** 呆滞判定天数（预警规则，默认 90） */
  staleDays: number
  /** 呆滞的格子数与结存量：结存为正、超过 staleDays 天没有销售出库 */
  staleRows: number
  staleQty: number
  /**
   * 呆滞库存占用资金（整数分）= 结存 × 批次加权平均入库成本。没有「看成本」权限时为 null；
   * 找不到入库成本的格子不计入，个数见 staleCostMissingRows
   */
  staleValueCents: number | null
  staleCostMissingRows: number
  /**
   * 当前仓库全部正库存估值（整数分，不含负库存抵减）。
   * 无「看成本」权限、或有正库存但全部缺成本时为 null
   */
  positiveValueCents: number | null
  /** 正库存中有成本 / 缺成本的格子数（无看成本权限时均为 0） */
  positiveCostedRows: number
  positiveCostMissingRows: number
  /** 今日（本地 YYYY-MM-DD）已过账库存变动笔数（不含编号合并 MERGE_IN / MERGE_OUT） */
  todayDate: string
  todayInCount: number
  todayOutCount: number
  todayPurchaseInCount: number
  todaySalesOutCount: number
  todayReturnCount: number
  todayAdjustCount: number
  /** 快断货：近 30 天日均净出库下可售不足 lowCoverDays 天的非零头格子数 */
  lowCoverDays: number
  lowCoverRows: number
  lowCoverPreview: StockLowCoverPreview[]
  /** 零头色号：同编号还有大货色号在库、该色号结存不足 remnantQty 的尾货格子数 */
  remnantQty: number
  remnantRows: number
  remnantPreview: StockRemnantPreview[]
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
  const showCost = canViewCost(db)
  const today = todayLocal()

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

  const stale = db.prepare(`
    SELECT
      COUNT(*) AS rows_count,
      COALESCE(SUM(qty), 0) AS qty,
      COALESCE(SUM(CASE WHEN unit_cost IS NULL THEN 0 ELSE qty * unit_cost END), 0) AS value,
      COALESCE(SUM(unit_cost IS NULL), 0) AS missing
    FROM (
      SELECT b.qty, ${batchAverageCostSql('b.goods_id', 'b.color_code')} AS unit_cost
      FROM stock_balances b
      WHERE b.qty > 0 AND ${IDLE_SINCE_SQL} <= ?${warehouseId ? ' AND b.warehouse_id = ?' : ''}
    )
  `).get(staleCutoffDate(db), ...params) as Record<string, number | null>

  // 全仓正库存总货值（不含负库存抵减）；按 (goods_id, color_code) 去重算一次批次加权均价
  let positiveValueCents: number | null = null
  let positiveCostedRows = 0
  let positiveCostMissingRows = 0
  if (showCost) {
    const valRow = db.prepare(`
      WITH pos AS MATERIALIZED (
        SELECT b.goods_id, b.color_code, b.qty
        FROM stock_balances b
        WHERE b.qty > 0${warehouseId ? ' AND b.warehouse_id = ?' : ''}
      ), batch_costs AS MATERIALIZED (
        SELECT k.goods_id, k.color_code,
          ${batchAverageCostSql('k.goods_id', 'k.color_code')} AS unit_cost
        FROM (SELECT DISTINCT goods_id, color_code FROM pos) k
      )
      SELECT
        COALESCE(SUM(CASE WHEN c.unit_cost IS NULL THEN 0 ELSE ROUND(p.qty * c.unit_cost) END), 0) AS value,
        COALESCE(SUM(c.unit_cost IS NOT NULL), 0) AS costed,
        COALESCE(SUM(c.unit_cost IS NULL), 0) AS missing
      FROM pos p LEFT JOIN batch_costs c
        ON c.goods_id = p.goods_id AND c.color_code = p.color_code
    `).get(...params) as { value: number; costed: number; missing: number }
    positiveCostedRows = Number(valRow.costed ?? 0)
    positiveCostMissingRows = Number(valRow.missing ?? 0)
    positiveValueCents = positiveCostMissingRows > 0 && positiveCostedRows === 0
      ? null
      : Number(valRow.value ?? 0)
  }

  // 今日已过账库存变动（排除内部编号合并 MERGE_IN / MERGE_OUT）
  const todayRow = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN qty > 0 THEN 1 ELSE 0 END), 0) AS in_count,
      COALESCE(SUM(CASE WHEN qty < 0 THEN 1 ELSE 0 END), 0) AS out_count,
      COALESCE(SUM(CASE WHEN type = 'PURCHASE_IN' THEN 1 ELSE 0 END), 0) AS purchase_in_count,
      COALESCE(SUM(CASE WHEN type = 'SALES_OUT' THEN 1 ELSE 0 END), 0) AS sales_out_count,
      COALESCE(SUM(CASE WHEN type IN ('SALES_RETURN_IN', 'PURCHASE_RETURN_OUT') THEN 1 ELSE 0 END), 0) AS return_count,
      COALESCE(SUM(CASE WHEN type IN ('OPENING', 'COUNT_ADJUST', 'MANUAL_ADJUST') THEN 1 ELSE 0 END), 0) AS adjust_count
    FROM stock_movements
    WHERE date = ? AND type NOT IN ('MERGE_OUT', 'MERGE_IN')${warehouseId ? ' AND warehouse_id = ?' : ''}
  `).get(today, ...params) as Record<string, number | null>

  // 快断货与零头色号（与 analytics.ts / 台账筛选共用同一口径）
  const lowCover = lowCoverWhereSql(warehouseId)
  const whCond = warehouseId ? ' AND b.warehouse_id = ?' : ''
  const cutoff30 = shiftIsoDate(today, -30)
  const lowCoverCountRow = db.prepare(`
    SELECT COUNT(*) AS cnt FROM stock_balances b
    WHERE ${lowCover.sql}${whCond}
  `).get(...lowCover.params, ...params) as { cnt: number }
  const lowCoverPreviewRows = db.prepare(`
    SELECT g.code, b.color_code, b.qty, g.unit,
      (b.qty * 30.0 / ${RECENT_30D_NET_OUT_SQL}) AS cover_days
    FROM stock_balances b
    JOIN goods g ON g.id = b.goods_id
    WHERE ${lowCover.sql}${whCond}
    ORDER BY cover_days ASC, g.code ASC
    LIMIT 5
  `).all(cutoff30, ...lowCover.params, ...params) as Array<Record<string, unknown>>

  const rem = remnantWhereSql(warehouseId)
  const remnantCountRow = db.prepare(`
    SELECT COUNT(*) AS cnt FROM stock_balances b
    WHERE ${rem.sql}${whCond}
  `).get(...rem.params, ...params) as { cnt: number }
  const remnantPreviewRows = db.prepare(`
    SELECT g.code, b.color_code, b.qty, g.unit
    FROM stock_balances b
    JOIN goods g ON g.id = b.goods_id
    WHERE ${rem.sql}${whCond}
    ORDER BY b.qty ASC, g.code ASC
    LIMIT 5
  `).all(...rem.params, ...params) as Array<Record<string, unknown>>

  return {
    activeGoodsCount: Number(row.activeGoodsCount ?? 0),
    activeBalanceRows: Number(row.activeBalanceRows ?? 0),
    totalQty: Number(row.totalQty ?? 0),
    dfQty: Number(row.dfQty ?? 0),
    dfRatio: absQty > 0 ? dfAbsQty / absQty : 0,
    negativeRows: Number(row.negativeRows ?? 0),
    staleEnabled: getStockAlertRules(db).staleEnabled,
    staleDays: getStockStaleDays(db),
    staleRows: Number(stale.rows_count ?? 0),
    staleQty: roundQty(Number(stale.qty ?? 0)),
    staleValueCents: showCost ? Math.round(Number(stale.value ?? 0)) : null,
    staleCostMissingRows: Number(stale.missing ?? 0),
    positiveValueCents,
    positiveCostedRows,
    positiveCostMissingRows,
    todayDate: today,
    todayInCount: Number(todayRow.in_count ?? 0),
    todayOutCount: Number(todayRow.out_count ?? 0),
    todayPurchaseInCount: Number(todayRow.purchase_in_count ?? 0),
    todaySalesOutCount: Number(todayRow.sales_out_count ?? 0),
    todayReturnCount: Number(todayRow.return_count ?? 0),
    todayAdjustCount: Number(todayRow.adjust_count ?? 0),
    lowCoverDays: STOCK_LOW_COVER_DAYS,
    lowCoverRows: Number(lowCoverCountRow.cnt ?? 0),
    lowCoverPreview: lowCoverPreviewRows.map(r => ({
      code: String(r.code ?? ''),
      colorCode: String(r.color_code ?? 'DF'),
      qty: roundQty(Number(r.qty ?? 0)),
      unit: String(r.unit ?? ''),
      coverDays: Math.round(Number(r.cover_days ?? 0) * 10) / 10,
    })),
    remnantQty: STOCK_REMNANT_QTY,
    remnantRows: Number(remnantCountRow.cnt ?? 0),
    remnantPreview: remnantPreviewRows.map(r => ({
      code: String(r.code ?? ''),
      colorCode: String(r.color_code ?? 'DF'),
      qty: roundQty(Number(r.qty ?? 0)),
      unit: String(r.unit ?? ''),
    })),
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

/* ── 呆滞 ─────────────────────────────────────────────────── */

/**
 * 呆滞的截止日：起算日不晚于它，就是已经停了 staleDays 天以上。
 * 天数在「库存预警」页签的预警规则里改（stockAlertRules.ts）
 */
export function staleCutoffDate(db: AppDatabase): string {
  return shiftIsoDate(todayLocal(), -getStockStaleDays(db))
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
  /**
   * 单位成本，整数分。采购入库 / 退货 / 红冲记入库单上的成本；销售出库、退货、红冲记明细行的成本快照；
   * 盘点记批次加权平均成本（M6）。0 = 找不到成本，报表把这类行单独数出来
   */
  costCents?: unknown
  sourceType?: unknown
  /** 指向来源单据的**明细行**。与 sourceType 组成幂等键 */
  sourceLineId?: unknown
  operatorId?: unknown
  remark?: unknown
  /**
   * 库位（db/stockLocation.ts）。入库：放到这一处，不填放进最近进货的那一处；
   * 出库：先扣这一处（红冲、采购退货按原入库行），不填按先进先出。
   * 分放几处时给 [{ location, qty }]：入库按各处数量分别放，出库按各处数量依次扣
   */
  location?: unknown
  /** 调用方自己处理库位分布（编号合并把被合并批次的分布整个并过去、销售红冲按原单位置放回），这里不动 */
  skipLocation?: boolean
  /**
   * skipLocation 时这笔在各库位动了多少（带正负号），记进按库位的流水；
   * 各处之和不足流水数量的部分记到「未指定」
   */
  ledgerSplits?: StockLocationSplit[]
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
  /**
   * 各库位动了多少（location 空串 = 未指定库位的货）：出库是各处扣了多少，入库是放进了哪一处。
   * skipLocation 时为空数组
   */
  locationSplits: StockLocationSplit[]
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

    const colorCode = normalizeColorCode(data.colorCode, db)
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
        `库存不足：${code}（色号 ${displayColorCode(db, colorCode)}）当前 ${before}，本次出库 ${Math.abs(qty)}，将变为 ${after}。`
        + '负库存策略为「严格禁止」（库存管理 › 库存预警 › 预警规则），请先入库或调整数量。',
      )
    }

    // 过账前的库位分布：和过账后的相减就是这笔在各库位动了多少（先进先出跨几处扣、负库存都算在内）
    const splitsBefore = data.skipLocation ? [] : getLocationSplits(db, goodsId, colorCode, warehouseId)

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
    const locationSplits = data.skipLocation
      ? []
      : applyLocationMovement(db, goodsId, colorCode, warehouseId, qty, data.location, balanceQty)
    const ledgerSplits = data.skipLocation
      ? data.ledgerSplits ?? []
      : diffLocationSplits(splitsBefore, getLocationSplits(db, goodsId, colorCode, warehouseId))
    const snapshot = db.prepare('SELECT date, code, unit, operator_id, remark FROM stock_movements WHERE id = ?')
      .get(movementId) as { date: string; code: string; unit: string; operator_id: number; remark: string }
    recordLocationMovement(db, goodsId, colorCode, warehouseId, ledgerSplits, qty, {
      movementId,
      date: snapshot.date,
      code: snapshot.code,
      unit: snapshot.unit,
      operatorId: Number(snapshot.operator_id),
      remark: snapshot.remark,
    })
    return { movementId, goodsId, colorCode, warehouseId, balanceQty, wentNegative, locationSplits }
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

export function todayLocal(): string {
  return nowLocal().slice(0, 10)
}

/** 'YYYY-MM-DD' 加减天数。按 UTC 算，避开夏令时与本地时区换算 */
export function shiftIsoDate(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`) + days * 86400000
  return new Date(time).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86400000)
}

/** 查询参数从 URL 来，'false' / '0' 都是字符串，不能直接 Boolean() */
function readBoolean(value: unknown, fallback = false): boolean {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value === 'boolean') return value
  const text = String(value).trim().toLowerCase()
  if (text === 'false' || text === '0' || text === 'no') return false
  if (text === 'true' || text === '1' || text === 'yes') return true
  return fallback
}

/**
 * 色号归一：空值落到哨兵批次 DF（见 schema.ts DEFAULT_COLOR_CODE 的说明）。
 *
 * 传了 db 时，填的是 DF 的**显示名称**（预警规则里配的，不分大小写）也归到 DF——
 * 界面上 DF 显示成别的名字，录单的人照着界面填，不能因此多出一个新批次。
 * 所有把录入的色号写进库的地方都要传 db；只做比较、不落库的地方可以不传。
 */
export function normalizeColorCode(value: unknown, db?: AppDatabase): string {
  const text = String(value ?? '').trim()
  if (!text) return DEFAULT_COLOR_CODE
  if (db && text.toLowerCase() === getDfLabel(db).toLowerCase()) return DEFAULT_COLOR_CODE
  return text
}

/**
 * 入库时把色号对齐到库存里已有批次的写法。
 *
 * 结存的主键区分大小写，录入时写 a2、库存里是 A2，不对齐就会多出一个
 * 实际上是同一批的格子。只忽略大小写，不做「2 ≈ AM2」这类模糊合并——
 * 那种要人拍板，由审核界面提示、审核人自己选。
 * 已出完的批次也算：补货回到原批次时要沿用它原来的写法，否则流水里会出现两种写法。
 */
export function resolveBatchColorCode(db: AppDatabase, goodsId: number, warehouseId: number, colorCode: unknown): string {
  const code = normalizeColorCode(colorCode, db)
  if (!(goodsId > 0)) return code
  const hit = db.prepare(`
    SELECT color_code FROM (${CELLS_WITH_SOLD_OUT_SQL})
    WHERE goods_id = ? AND warehouse_id = ? AND color_code = ? COLLATE NOCASE
    ORDER BY (color_code = ?) DESC, qty DESC
    LIMIT 1
  `).get(goodsId, warehouseId, code, code) as { color_code: string } | undefined
  return hit?.color_code ?? code
}

export interface StockBatch {
  colorCode: string
  qty: number
  /** 这批货的「当前库位」：最近进货的那一处，入库没选库位时放这里。空串 = 没记过 */
  location: string
  /** 库位分布，先进的在前（同库存台账） */
  locations: StockLocationSplit[]
  /** 最近一次采购入库 / 盘点建账的日期；补货多半补最近进过的那几批，批次选择按它排。没有为空串 */
  lastInDate: string
  /**
   * 已禁用。仍然返回（而不是直接滤掉），界面才能在录入的色号撞上它时说清楚
   * 「这批已禁用」，而不是悄悄当成新批次——同一个色号新建不了，会并进禁用的那一格
   */
  disabled: boolean
  /** 登记的新色号、还没有任何进出（stock_batch_registry）：批次选择单独一组，不算「已出完」 */
  isNew: boolean
}

/**
 * 一次取出多个商品在某仓库的全部批次，给入库审核的批次选择用。
 * 含已出完（结存 0）的批次：补货回到原批次是常事，弹窗里没有它，审核人就只能新建一个（2026-10-04 用户定）。
 */
export function getBatchesByGoods(db: AppDatabase, goodsIds: number[], warehouseId: number): Map<number, StockBatch[]> {
  const result = new Map<number, StockBatch[]>()
  const ids = [...new Set(goodsIds.filter(id => id > 0))]
  if (ids.length === 0) return result
  const rows = db.prepare(`
    SELECT
      b.goods_id, b.color_code, b.qty, ${locationRowsSql('b')} AS location_rows,
      (dis.goods_id IS NOT NULL) AS disabled,
      (EXISTS (
        SELECT 1 FROM stock_batch_registry reg
        WHERE reg.goods_id = b.goods_id AND reg.color_code = b.color_code AND reg.warehouse_id = b.warehouse_id
      ) AND NOT EXISTS (
        SELECT 1 FROM stock_movements nm
        WHERE nm.goods_id = b.goods_id AND nm.color_code = b.color_code AND nm.warehouse_id = b.warehouse_id
      )) AS is_new,
      (
        SELECT MAX(m.date) FROM stock_movements m
        WHERE m.goods_id = b.goods_id AND m.color_code = b.color_code AND m.warehouse_id = b.warehouse_id
          AND m.type IN ('PURCHASE_IN', 'OPENING')
      ) AS last_in_date
    FROM (${CELLS_WITH_SOLD_OUT_SQL}) b
    LEFT JOIN stock_batch_disabled dis
      ON dis.goods_id = b.goods_id AND dis.color_code = b.color_code AND dis.warehouse_id = b.warehouse_id
    WHERE b.warehouse_id = ? AND b.goods_id IN (SELECT value FROM json_each(?))
    ORDER BY b.goods_id, (b.qty = 0), last_in_date DESC, b.color_code
  `).all(warehouseId, JSON.stringify(ids)) as Array<{
    goods_id: number; color_code: string; qty: number; location_rows: string | null; disabled: number; is_new: number; last_in_date: string | null
  }>
  for (const row of rows) {
    const list = result.get(row.goods_id) ?? []
    const locationRows = parseLocationRows(row.location_rows)
    list.push({
      colorCode: row.color_code,
      qty: roundQty(Number(row.qty)),
      // 行按进货先后排，最后一行就是最近进货的那一处
      location: locationRows[locationRows.length - 1]?.location ?? '',
      locations: composeSplits(locationRows, roundQty(Number(row.qty))),
      lastInDate: String(row.last_in_date ?? ''),
      disabled: Number(row.disabled) === 1,
      isNew: Number(row.is_new) === 1,
    })
    result.set(row.goods_id, list)
  }
  return result
}

/* ── 禁用批次 ─────────────────────────────────────────────── */

export function isBatchDisabled(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM stock_batch_disabled WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
  `).get(goodsId, colorCode, warehouseId))
}

/**
 * 禁用 / 启用一个批次（编号 × 色号 × 仓库一格）。禁用 =「这批不会再到货了」：
 * 采购入库审核时不再列出它，撞上了拒绝过账；剩余库存的销售、退货、盘点照常。
 * **只能禁用结存为 0 的**（2026-10-04 用户定）——还有货就说明这批还在用。
 * 启用不限。只改状态、不动数量，所以不写流水，只记操作日志。
 */
export function setBatchDisabled(
  db: AppDatabase,
  goodsId: unknown,
  colorCode: unknown,
  warehouseId: unknown,
  disabled: unknown,
  operatorId = 0,
): boolean {
  const gid = readPositiveNumber(goodsId)
  const wid = readPositiveNumber(warehouseId)
  const color = String(colorCode ?? '').trim()
  if (!gid || !wid || !color) throw createValidationError('请指定要禁用的批次')
  const batch = db.prepare(`
    SELECT g.code, b.qty, w.name AS warehouse_name
    FROM (${CELLS_WITH_SOLD_OUT_SQL}) b
    JOIN goods g ON g.id = b.goods_id
    LEFT JOIN warehouses w ON w.id = b.warehouse_id
    WHERE b.goods_id = ? AND b.color_code = ? AND b.warehouse_id = ?
  `).get(gid, color, wid) as { code: string; qty: number; warehouse_name: string | null } | undefined
  if (!batch) throw createValidationError('这个批次没有出入库记录')

  const want = readBoolean(disabled)
  if (want === isBatchDisabled(db, gid, color, wid)) return want
  const label = displayColorCode(db, color)
  if (want) {
    const qty = roundQty(Number(batch.qty))
    if (qty !== 0) throw createValidationError(`批次「${label}」还有结存 ${qty}，结存为 0 才能禁用`)
    db.prepare(`
      INSERT INTO stock_batch_disabled (goods_id, color_code, warehouse_id, operator_id, disabled_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(gid, color, wid, operatorId, nowLocal())
  } else {
    db.prepare('DELETE FROM stock_batch_disabled WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?')
      .run(gid, color, wid)
  }
  writeLog(
    db,
    `${want ? '禁用' : '启用'}批次：<strong>${escapeHtml(batch.code)}</strong> 色号 ${escapeHtml(label)}`
      + `（${escapeHtml(batch.warehouse_name ?? '')}）`,
    'goods',
  )
  return want
}
