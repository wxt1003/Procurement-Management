/**
 * 库存预警（M6）：「库存管理 › 库存预警」页签的全部数据，一次取齐。
 * 原型见 specs/002-inventory/prototypes/stock-alerts.html。
 *
 * 四块：
 * · 负库存——结存 < 0 的格子 + 最近一次出库（日期、来源单号）。成因只会是「超卖放行」或「入库漏审」，
 *   看最近那笔出库就知道从哪查起。始终开启。
 * · 呆滞——口径与台账「仅呆滞」筛选同一份 SQL（stock.ts 的 IDLE_SINCE_SQL）：结存为正、
 *   超过 N 天没有销售出库，从没卖过的从第一笔流水算。占用资金按看成本权限脱敏。
 * · DF 混池——占比与台账指标同一口径（getStockStats，按绝对值），另给三种口径的 DF / 实批次对比。
 * · 低库存——按**编号合计**（不分色号），只看近 N 天卖过的编号，含已经卖空的（结存 0）。
 *   很久没卖的老款不列：它们多半不会再进货，挂着只会把真正要补的淹掉。
 *
 * 关闭的规则不出列表、不计入页签角标；负库存没有开关。
 */
import { type AppDatabase } from './core'
import { canViewCost } from './permission'
import { batchAverageCostSql } from './salesCost'
import {
  IDLE_SINCE_SQL,
  daysBetween,
  getStockNegativePolicy,
  getStockStats,
  shiftIsoDate,
  staleCutoffDate,
  todayLocal,
  type StockNegativePolicy,
} from './stock'
import { getStockAlertRules, type StockAlertRules } from './stockAlertRules'

export interface StockAlertCell {
  goodsId: number
  code: string
  spec: string
  unit: string
  colorCode: string
  warehouseId: number
  warehouseName: string
  qty: number
}

export interface NegativeStockAlert extends StockAlertCell {
  /** 最近一次出库（销售出库 / 采购退货 / 盘亏……任何让结存减少的流水）；没有时为空串 */
  lastOutDate: string
  lastOutOrderNo: string
}

export interface StaleStockAlert extends StockAlertCell {
  idleDays: number
  /** 最近一次销售出库；从没卖过为空串 */
  lastSaleDate: string
  /** 这一格第一笔流水的日期（从没卖过时停滞天数从这天算） */
  firstDate: string
  /** 占用资金（整数分）= 结存 × 批次加权平均入库成本。找不到成本、或没有看成本权限时为 null */
  valueCents: number | null
}

export interface LowStockAlert {
  goodsId: number
  code: string
  spec: string
  unit: string
  /** 编号合计结存（各色号、各仓库相加） */
  qty: number
  lastSaleDate: string
}

export interface StockAlerts {
  rules: StockAlertRules
  /** 当前负库存策略，空状态的说明要用 */
  negativePolicy: StockNegativePolicy
  negative: NegativeStockAlert[]
  stale: {
    rows: StaleStockAlert[]
    /** 占用资金合计；没有看成本权限时为 null */
    valueCents: number | null
    /** 找不到入库成本、没算进占用资金的格子数 */
    costMissingRows: number
  }
  df: {
    ratio: number
    /** 规则开着且超过阈值 */
    over: boolean
    /** 结存数量（带符号求和） */
    qty: { df: number; batch: number }
    /** 有正结存的编号数 */
    goods: { df: number; batch: number }
    /** 本月采购入库数量 */
    monthIn: { df: number; batch: number }
  }
  lowStock: LowStockAlert[]
  /** 页签角标：负库存 + 呆滞 + 低库存的项数（关闭的规则不计；DF 不是「项」，不计） */
  badgeCount: number
}

/**
 * warehouseId：只看这个仓库（前端固定为「当前仓库」）；不传 = 全部仓库。
 * 低库存按编号合计，合计的是这个仓库里的结存；DF 占比、本月入库同样限定在这个仓库。
 */
export function getStockAlerts(db: AppDatabase, warehouseId?: number): StockAlerts {
  const rules = getStockAlertRules(db)
  const showCost = canViewCost(db)
  const today = todayLocal()
  const wh = warehouseId && warehouseId > 0 ? Math.trunc(warehouseId) : undefined
  const whParams = wh ? [wh] : []

  /* ── 负库存 + 最近一次出库 ── */
  const negative = (db.prepare(`
    SELECT b.goods_id, b.color_code, b.warehouse_id, b.qty, g.code, g.spec, g.unit,
      COALESCE(w.name, '') AS warehouse_name,
      COALESCE(lm.date, '') AS out_date,
      COALESCE(so.order_no, io.order_no, co.order_no, '') AS out_no
    FROM stock_balances b
    JOIN goods g ON g.id = b.goods_id
    LEFT JOIN warehouses w ON w.id = b.warehouse_id
    LEFT JOIN stock_movements lm ON lm.id = (
      SELECT m.id FROM stock_movements m
      WHERE m.goods_id = b.goods_id AND m.color_code = b.color_code AND m.warehouse_id = b.warehouse_id AND m.qty < 0
      ORDER BY m.date DESC, m.id DESC LIMIT 1
    )
    LEFT JOIN sales_order_items si ON lm.source_type = 'sales_order_item' AND si.id = lm.source_line_id
    LEFT JOIN sales_orders so ON so.id = si.order_id
    LEFT JOIN stock_inbound_items ii ON lm.source_type = 'stock_inbound_item' AND ii.id = lm.source_line_id
    LEFT JOIN stock_inbound_orders io ON io.id = ii.order_id
    LEFT JOIN stock_count_items ci ON lm.source_type IN ('stock_count_item', 'stock_count_reversal') AND ci.id = lm.source_line_id
    LEFT JOIN stock_count_orders co ON co.id = ci.order_id
    WHERE b.qty < 0${wh ? ' AND b.warehouse_id = ?' : ''}
    ORDER BY b.qty, g.code, b.color_code
  `).all(...whParams) as Record<string, unknown>[]).map(row => ({
    ...cellOf(row),
    lastOutDate: String(row.out_date ?? ''),
    lastOutOrderNo: String(row.out_no ?? ''),
  }))

  /* ── 呆滞 ── */
  let stale: StaleStockAlert[] = []
  let staleValue = 0
  let costMissingRows = 0
  if (rules.staleEnabled) {
    const cell = '(idle_m2.goods_id = b.goods_id AND idle_m2.color_code = b.color_code AND idle_m2.warehouse_id = b.warehouse_id)'
    stale = (db.prepare(`
      SELECT b.goods_id, b.color_code, b.warehouse_id, b.qty, g.code, g.spec, g.unit,
        COALESCE(w.name, '') AS warehouse_name,
        (SELECT MAX(idle_m2.date) FROM stock_movements idle_m2 WHERE ${cell} AND idle_m2.type = 'SALES_OUT') AS last_sale,
        (SELECT MIN(idle_m2.date) FROM stock_movements idle_m2 WHERE ${cell}) AS first_date,
        ${batchAverageCostSql('b.goods_id', 'b.color_code')} AS unit_cost
      FROM stock_balances b
      JOIN goods g ON g.id = b.goods_id
      LEFT JOIN warehouses w ON w.id = b.warehouse_id
      WHERE b.qty > 0 AND ${IDLE_SINCE_SQL} <= ?${wh ? ' AND b.warehouse_id = ?' : ''}
    `).all(staleCutoffDate(db), ...whParams) as Record<string, unknown>[]).map(row => {
      const lastSale = String(row.last_sale ?? '')
      const firstDate = String(row.first_date ?? '')
      const value = row.unit_cost == null ? null : Math.round(Number(row.qty) * Number(row.unit_cost))
      if (value === null) costMissingRows += 1
      else staleValue += value
      return {
        ...cellOf(row),
        idleDays: daysBetween(lastSale || firstDate, today),
        lastSaleDate: lastSale,
        firstDate,
        valueCents: showCost ? value : null,
      }
    })
    // 默认停得最久的在前；界面上可改按占用资金排
    stale.sort((a, b) => b.idleDays - a.idleDays || a.code.localeCompare(b.code))
  }

  /* ── DF 混池 ── */
  const stats = getStockStats(db, wh)
  const goods = db.prepare(`
    SELECT
      COUNT(DISTINCT CASE WHEN color_code = 'DF' THEN goods_id END) AS df,
      COUNT(DISTINCT CASE WHEN color_code <> 'DF' THEN goods_id END) AS batch
    FROM stock_balances WHERE qty > 0${wh ? ' AND warehouse_id = ?' : ''}
  `).get(...whParams) as { df: number; batch: number }
  const monthIn = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN color_code = 'DF' THEN qty ELSE 0 END), 0) AS df,
      COALESCE(SUM(CASE WHEN color_code <> 'DF' THEN qty ELSE 0 END), 0) AS batch
    FROM stock_movements WHERE type = 'PURCHASE_IN' AND date LIKE ?${wh ? ' AND warehouse_id = ?' : ''}
  `).get(`${today.slice(0, 7)}%`, ...whParams) as { df: number; batch: number }

  /* ── 低库存 ── */
  const whBalance = wh ? ' AND b.warehouse_id = ?' : ''
  const whMovement = wh ? ' AND warehouse_id = ?' : ''
  /*
   * 只走过调货的编号不算：本仓库有调货记录（直发型，order_id 为空）、且没有任何采购单明细。
   * MIN(order_id IS NULL) 全部是调货记录时为 1，混着采购单明细时为 0
   */
  const excludeDirect = rules.lowStockExcludeDirect
    ? `
        AND g.id NOT IN (
          SELECT goods_id FROM purchase_records WHERE goods_id > 0${whMovement}
          GROUP BY goods_id HAVING MIN(order_id IS NULL) = 1
        )`
    : ''
  const lowStock: LowStockAlert[] = rules.lowStockEnabled
    ? (db.prepare(`
      SELECT g.id, g.code, g.spec, g.unit, s.last_sale,
        COALESCE((SELECT SUM(b.qty) FROM stock_balances b WHERE b.goods_id = g.id${whBalance}), 0) AS qty
      FROM (
        SELECT goods_id, MAX(date) AS last_sale FROM stock_movements
        WHERE type = 'SALES_OUT'${whMovement} GROUP BY goods_id
      ) s
      JOIN goods g ON g.id = s.goods_id
      WHERE s.last_sale >= ?
        AND COALESCE((SELECT SUM(b.qty) FROM stock_balances b WHERE b.goods_id = g.id${whBalance}), 0) < ?${excludeDirect}
      ORDER BY qty, g.code
    `).all(
      ...whParams, ...whParams, shiftIsoDate(today, -rules.lowStockSalesDays), ...whParams, rules.lowStockQty,
      ...(rules.lowStockExcludeDirect ? whParams : []),
    ) as Record<string, unknown>[]).map(row => ({
      goodsId: Number(row.id),
      code: String(row.code ?? ''),
      spec: String(row.spec ?? ''),
      unit: String(row.unit ?? ''),
      qty: roundQty(Number(row.qty ?? 0)),
      lastSaleDate: String(row.last_sale ?? ''),
    }))
    : []

  return {
    rules,
    negativePolicy: getStockNegativePolicy(db),
    negative,
    stale: { rows: stale, valueCents: showCost ? staleValue : null, costMissingRows },
    df: {
      ratio: stats.dfRatio,
      over: rules.dfEnabled && stats.dfRatio * 100 > rules.dfThresholdPct,
      qty: { df: roundQty(stats.dfQty), batch: roundQty(stats.totalQty - stats.dfQty) },
      goods: { df: Number(goods.df ?? 0), batch: Number(goods.batch ?? 0) },
      monthIn: { df: roundQty(Number(monthIn.df ?? 0)), batch: roundQty(Number(monthIn.batch ?? 0)) },
    },
    lowStock,
    badgeCount: negative.length + stale.length + lowStock.length,
  }
}

function cellOf(row: Record<string, unknown>): StockAlertCell {
  return {
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    unit: String(row.unit ?? ''),
    colorCode: String(row.color_code ?? 'DF'),
    warehouseId: Number(row.warehouse_id ?? 0),
    warehouseName: String(row.warehouse_name ?? ''),
    qty: roundQty(Number(row.qty ?? 0)),
  }
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}
