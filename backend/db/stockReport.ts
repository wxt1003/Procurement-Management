/**
 * 进销存汇总表（M6 · T6.1）。原型见 specs/002-inventory/prototypes/m6-reports.html 的「进销存汇总」。
 *
 * 唯一恒等式：**期初 + 本期各类入 − 本期各类出 = 期末**。
 *
 * 口径：
 * · **数量全部从 stock_movements 现算**，不读 stock_balances——结存表是冗余，拿冗余做报表等于自欺。
 *   每一笔流水按日期落到「期初」或「本期」，按来源单据归到一列，所以恒等式按构造成立。
 * · 本期按来源分列：建账（OPENING）、采购入、采购退、销售出、销售退、盘盈亏、红冲。
 *   **红冲单独一列**：冲销单记在红冲那天（可能和原单不在同一期），折进原单那一列会让
 *   「本期销售出」出现负数，看不出是怎么回事。
 * · 金额（销售额、毛利）与销售业务页的统计**同一口径**：已过账的出库 / 退货单，
 *   被红冲的原单和冲销单都不计；毛利按明细行的成本快照算，缺快照的行整行不进毛利，单独数出来；
 *   单据费用挂在单头上分不到编号，这里不含（销售业务页的「销售金额」含）。
 * · 盘盈亏金额 = 盘点流水的数量 × 流水上记的单位成本。M6 之前过账的盘点流水没有成本，
 *   按「缺成本」数出来，不当成 0。
 * · 毛利与盘盈亏金额都是成本信息，没有「看成本」权限时置 null（后端脱敏，不只是前端隐藏）。
 */
import { type AppDatabase, createValidationError, nowLocal, readPositiveInteger, readPositiveNumber } from './core'
import { canViewCost } from './permission'

export type StockSummaryGroupBy = 'goods' | 'batch'

export interface StockSummaryFilters {
  dateFrom?: unknown
  dateTo?: unknown
  /** goods = 按编号（默认），batch = 按编号 × 色号 */
  groupBy?: unknown
  warehouseId?: unknown
  /** 编号 / 供货商 / 品牌 / 规格（按批次时含色号）任一模糊匹配 */
  search?: unknown
  /** 隐藏本期没有任何变动的行（只有期初结存、原样留到期末的） */
  hideIdle?: unknown
  page?: unknown
  pageSize?: unknown
}

/** 一行的数量与金额。汇总行（totals）也是这个形状 */
export interface StockSummaryFigures {
  openingQty: number
  /** 期初建账（OPENING 流水）。日常期间多半是 0，界面上全为 0 时整列不显示 */
  buildQty: number
  purchaseInQty: number
  /** 采购退货出库，正数 */
  purchaseReturnQty: number
  /** 销售出库，正数 */
  salesOutQty: number
  salesReturnQty: number
  /** 盘盈为正、盘亏为负 */
  adjustQty: number
  /** 红冲，带符号：冲掉出库单为正（货回库）、冲掉入库单为负 */
  reversalQty: number
  /** 编号合并转入（正）/ 转出（负）。不算盘盈亏，全店合计为 0 */
  mergeQty: number
  closingQty: number
  /** 销售净额（出库货款 − 退货货款，不含单据费用），整数分 */
  salesCents: number
  /** 毛利，整数分。无「看成本」权限时为 null */
  grossProfitCents: number | null
  /** 没有成本快照、没算进毛利的销售明细行数 */
  costMissingLines: number
  /** 盘盈亏金额，整数分，盘亏为负。无「看成本」权限时为 null */
  adjustValueCents: number | null
  /** 没有单位成本、没算进盘盈亏金额的盘点流水条数 */
  adjustCostMissing: number
}

export interface StockSummaryRow extends StockSummaryFigures {
  goodsId: number
  code: string
  supplierName: string
  brand: string
  spec: string
  unit: string
  /** 商品绑定的规格 id，前端折合用 */
  specId: number
  /** 按批次汇总时是色号；按编号汇总时为空串 */
  colorCode: string
}

export interface StockSummaryReport {
  dateFrom: string
  dateTo: string
  groupBy: StockSummaryGroupBy
  rows: StockSummaryRow[]
  totals: StockSummaryFigures
  total: number
  page: number
  columns: { build: boolean; reversal: boolean; merge: boolean }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function getStockSummaryReport(db: AppDatabase, filters: StockSummaryFilters = {}): StockSummaryReport {
  const today = nowLocal().slice(0, 10)
  const dateTo = readDate(filters.dateTo, '结束日期') ?? today
  const dateFrom = readDate(filters.dateFrom, '起始日期') ?? `${dateTo.slice(0, 7)}-01`
  if (dateFrom > dateTo) throw createValidationError('起始日期不能晚于结束日期')

  const groupBy: StockSummaryGroupBy = String(filters.groupBy ?? '') === 'batch' ? 'batch' : 'goods'
  const byBatch = groupBy === 'batch'
  const warehouseId = readPositiveNumber(filters.warehouseId) ?? 0
  const search = String(filters.search ?? '').trim()
  const params = { dateFrom, dateTo, warehouseId }

  const keyCols = byBatch ? 'goods_id, color_code' : 'goods_id'
  const colorSelect = byBatch ? 'color_code' : "'' AS color_code"
  const movementWarehouse = warehouseId ? 'AND m.warehouse_id = @warehouseId' : ''
  const salesWarehouse = warehouseId ? 'AND o.warehouse_id = @warehouseId' : ''

  /* 期初只加总数量。只有本期流水需要关联来源单据、识别红冲和计算盘盈亏。 */
  const quantities = db.prepare(`
    WITH mv AS (
      SELECT m.goods_id, ${colorSelect}, SUM(m.qty) AS qty, 0 AS cost_cents,
             0 AS reversed_adjust, 'opening' AS cat
      FROM stock_movements m
      WHERE m.date < @dateFrom ${movementWarehouse}
      GROUP BY ${keyCols}
      UNION ALL
      SELECT m.goods_id, m.color_code, m.qty, m.cost_cents,
        (m.source_type = 'stock_count_reversal' AND m.type = 'COUNT_ADJUST') AS reversed_adjust,
        CASE
          WHEN m.source_type = 'stock_count_reversal' OR so.doc_type = 'REVERSAL' OR io.doc_type = 'REVERSAL' THEN 'reversal'
          WHEN m.type = 'OPENING' THEN 'build'
          WHEN m.type = 'PURCHASE_IN' THEN 'purchase_in'
          WHEN m.type = 'PURCHASE_RETURN_OUT' THEN 'purchase_return'
          WHEN m.type = 'SALES_OUT' THEN 'sales_out'
          WHEN m.type = 'SALES_RETURN_IN' THEN 'sales_return'
          WHEN m.type IN ('MERGE_IN', 'MERGE_OUT') THEN 'merge'
          ELSE 'adjust'
        END AS cat
      FROM stock_movements m
      LEFT JOIN sales_order_items si ON m.source_type = 'sales_order_item' AND si.id = m.source_line_id
      LEFT JOIN sales_orders so ON so.id = si.order_id
      LEFT JOIN stock_inbound_items ii ON m.source_type = 'stock_inbound_item' AND ii.id = m.source_line_id
      LEFT JOIN stock_inbound_orders io ON io.id = ii.order_id
      WHERE m.date BETWEEN @dateFrom AND @dateTo ${movementWarehouse}
    )
    SELECT goods_id, ${colorSelect},
      SUM(CASE WHEN cat = 'opening' THEN qty ELSE 0 END) AS opening,
      SUM(CASE WHEN cat = 'build' THEN qty ELSE 0 END) AS build,
      SUM(CASE WHEN cat = 'purchase_in' THEN qty ELSE 0 END) AS purchase_in,
      SUM(CASE WHEN cat = 'purchase_return' THEN -qty ELSE 0 END) AS purchase_return,
      SUM(CASE WHEN cat = 'sales_out' THEN -qty ELSE 0 END) AS sales_out,
      SUM(CASE WHEN cat = 'sales_return' THEN qty ELSE 0 END) AS sales_return,
      SUM(CASE WHEN cat = 'adjust' THEN qty ELSE 0 END) AS adjust,
      SUM(CASE WHEN cat = 'reversal' THEN qty ELSE 0 END) AS reversal,
      SUM(CASE WHEN cat = 'merge' THEN qty ELSE 0 END) AS merge_qty,
      SUM(qty) AS closing,
      SUM(cat <> 'opening') AS period_moves,
      SUM(CASE WHEN cat = 'adjust' OR reversed_adjust THEN qty * cost_cents ELSE 0 END) AS adjust_value,
      SUM(CASE WHEN cat = 'adjust' AND cost_cents = 0 THEN 1 ELSE 0 END) AS adjust_missing
    FROM mv
    GROUP BY ${keyCols}
  `).all(params) as Array<Record<string, number | string>>

  /* 金额：与销售业务页的统计同一口径（见文件头） */
  const amounts = db.prepare(`
    SELECT i.goods_id, ${byBatch ? 'i.color_code' : "'' AS color_code"},
      SUM(CASE WHEN o.doc_type = 'RETURN' THEN -i.amount_cents ELSE i.amount_cents END) AS sales,
      SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0
        ELSE (CASE WHEN o.doc_type = 'RETURN' THEN -1 ELSE 1 END) * (i.amount_cents - i.cost_amount_cents) END) AS profit,
      SUM(i.cost_amount_cents IS NULL) AS missing
    FROM sales_order_items i
    JOIN sales_orders o ON o.id = i.order_id
    WHERE o.status = 'POSTED' AND o.doc_type IN ('OUT', 'RETURN') AND o.reversed_by_id = 0
      AND o.date BETWEEN @dateFrom AND @dateTo
      ${salesWarehouse}
    GROUP BY ${byBatch ? 'i.goods_id, i.color_code' : 'i.goods_id'}
  `).all(params) as Array<Record<string, number | string>>

  const keyOf = (row: Record<string, number | string>) => `${row.goods_id}\u0000${row.color_code ?? ''}`
  const amountByKey = new Map(amounts.map(row => [keyOf(row), row]))

  const goodsIds = [...new Set(quantities.map(row => Number(row.goods_id)))]
  const goodsInfo = new Map<number, Record<string, unknown>>()
  if (goodsIds.length > 0) {
    const infoRows = db.prepare(`
      SELECT g.id, g.code, g.brand, g.spec, g.unit, g.spec_id, COALESCE(s.name, '') AS supplier_name
      FROM goods g
      LEFT JOIN suppliers s ON s.id = g.supplier_id
      WHERE g.id IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(goodsIds)) as Record<string, unknown>[]
    for (const info of infoRows) goodsInfo.set(Number(info.id), info)
    // 档案已删除的（编号合并后删掉的被合并编号）：编号、规格、单位取流水上的快照
    const missing = goodsIds.filter(id => !goodsInfo.has(id))
    if (missing.length > 0) {
      const snapshots = db.prepare(`
        SELECT m.goods_id AS id, m.code, m.spec, m.unit
        FROM stock_movements m
        WHERE m.id IN (
          SELECT MAX(id) FROM stock_movements WHERE goods_id IN (SELECT value FROM json_each(?)) GROUP BY goods_id
        )
      `).all(JSON.stringify(missing)) as Record<string, unknown>[]
      for (const snap of snapshots) goodsInfo.set(Number(snap.id), { ...snap, brand: '', spec_id: 0, supplier_name: '' })
    }
  }

  const showCost = canViewCost(db)
  const needle = search.toLowerCase()
  const hideIdle = readBoolean(filters.hideIdle)

  const rows: StockSummaryRow[] = []
  for (const q of quantities) {
    const amount = amountByKey.get(keyOf(q))
    const periodMoves = Number(q.period_moves ?? 0)
    const opening = roundQty(Number(q.opening ?? 0))
    const closing = roundQty(Number(q.closing ?? 0))
    // 期初、期末都是 0，本期也没动过：早就清完的货，没有可看的
    if (periodMoves === 0 && opening === 0 && closing === 0 && !amount) continue
    if (hideIdle && periodMoves === 0 && !amount) continue

    const info = goodsInfo.get(Number(q.goods_id)) ?? {}
    const row: StockSummaryRow = {
      goodsId: Number(q.goods_id),
      code: String(info.code ?? ''),
      supplierName: String(info.supplier_name ?? ''),
      brand: String(info.brand ?? ''),
      spec: String(info.spec ?? ''),
      unit: String(info.unit ?? ''),
      specId: Number(info.spec_id ?? 0),
      colorCode: String(q.color_code ?? ''),
      openingQty: opening,
      buildQty: roundQty(Number(q.build ?? 0)),
      purchaseInQty: roundQty(Number(q.purchase_in ?? 0)),
      purchaseReturnQty: roundQty(Number(q.purchase_return ?? 0)),
      salesOutQty: roundQty(Number(q.sales_out ?? 0)),
      salesReturnQty: roundQty(Number(q.sales_return ?? 0)),
      adjustQty: roundQty(Number(q.adjust ?? 0)),
      reversalQty: roundQty(Number(q.reversal ?? 0)),
      mergeQty: roundQty(Number(q.merge_qty ?? 0)),
      closingQty: closing,
      salesCents: Number(amount?.sales ?? 0),
      grossProfitCents: showCost ? Number(amount?.profit ?? 0) : null,
      costMissingLines: Number(amount?.missing ?? 0),
      adjustValueCents: showCost ? Math.round(Number(q.adjust_value ?? 0)) : null,
      adjustCostMissing: Number(q.adjust_missing ?? 0),
    }
    if (needle && ![row.code, row.supplierName, row.brand, row.spec, byBatch ? row.colorCode : '']
      .some(text => text.toLowerCase().includes(needle))) continue
    rows.push(row)
  }

  rows.sort((a, b) => a.code.localeCompare(b.code, 'zh-CN') || a.goodsId - b.goodsId || a.colorCode.localeCompare(b.colorCode))
  const total = rows.length
  const pageSize = readPositiveInteger(filters.pageSize)
  const boundedSize = pageSize ? Math.min(pageSize, 200) : Math.max(1, total)
  const page = pageSize
    ? Math.min(readPositiveInteger(filters.page) ?? 1, Math.max(1, Math.ceil(total / boundedSize)))
    : 1
  const offset = (page - 1) * boundedSize
  return {
    dateFrom, dateTo, groupBy, total, page,
    rows: pageSize ? rows.slice(offset, offset + boundedSize) : rows,
    totals: sumFigures(rows, showCost),
    columns: {
      build: rows.some(row => row.buildQty !== 0),
      reversal: rows.some(row => row.reversalQty !== 0),
      merge: rows.some(row => row.mergeQty !== 0),
    },
  }
}

const QTY_FIELDS = [
  'openingQty', 'buildQty', 'purchaseInQty', 'purchaseReturnQty', 'salesOutQty',
  'salesReturnQty', 'adjustQty', 'reversalQty', 'mergeQty', 'closingQty',
] as const

/**
 * 合计行。数量跨编号相加只是个体量感——不同规格的「片」大小不同，不是可换算的业务量；
 * 金额相加才有意义。
 */
function sumFigures(rows: StockSummaryRow[], showCost: boolean): StockSummaryFigures {
  const totals: StockSummaryFigures = {
    openingQty: 0, buildQty: 0, purchaseInQty: 0, purchaseReturnQty: 0, salesOutQty: 0,
    salesReturnQty: 0, adjustQty: 0, reversalQty: 0, mergeQty: 0, closingQty: 0,
    salesCents: 0,
    grossProfitCents: showCost ? 0 : null,
    costMissingLines: 0,
    adjustValueCents: showCost ? 0 : null,
    adjustCostMissing: 0,
  }
  for (const row of rows) {
    for (const field of QTY_FIELDS) totals[field] += row[field]
    totals.salesCents += row.salesCents
    totals.costMissingLines += row.costMissingLines
    totals.adjustCostMissing += row.adjustCostMissing
    if (totals.grossProfitCents !== null) totals.grossProfitCents += row.grossProfitCents ?? 0
    if (totals.adjustValueCents !== null) totals.adjustValueCents += row.adjustValueCents ?? 0
  }
  for (const field of QTY_FIELDS) totals[field] = roundQty(totals[field])
  return totals
}

function readDate(value: unknown, label: string): string | null {
  const text = String(value ?? '').trim()
  if (!text) return null
  if (!ISO_DATE.test(text)) throw createValidationError(`${label}格式应为 YYYY-MM-DD`)
  return text
}

function readBoolean(value: unknown): boolean {
  const text = String(value ?? '').trim().toLowerCase()
  return value === true || text === 'true' || text === '1'
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}
