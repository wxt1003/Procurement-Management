/**
 * 销售明细的成本快照，给毛利用。
 *
 * **过账那一刻记下成本**（2026-09-30 用户决定），而不是统计时现算：之后同一批次再进货、
 * 价格不同，已经卖掉的货的成本也不该跟着变，否则历史月份的毛利会被改写。
 *
 * 成本口径：这个「编号 × 色号」批次在过账时的**加权平均入库成本**——
 * 所有带成本的采购入库和期初建账流水（PURCHASE_IN / OPENING 且 qty > 0、cost_cents > 0），
 * Σ(数量 × 单位成本) ÷ Σ数量。
 * 期初建账算进来（2026-10-11 用户定）：从旧系统迁移的库存带着进价建账，不算进来的话
 * 这批货卖出去全是「找不到成本」，毛利算不出。
 * 销售退货、盘盈的流水也带成本，但那是按这个均价记的，再算进均价里就成了自己算自己，所以不认。
 * 编号合并的「合并调入」（2026-10-15）算进来：它带的是被合并批次的加权平均成本，数量是被合并批次的现结存，
 * 合并后这个批次的均价就是两边的加权平均。
 * 不分仓库：成本是批次的属性，和放在哪个仓库无关。
 * 落到明细行上的是**整行成本**（整数分），不是单位成本，毛利按行相减不再有舍入。
 * 登记的新色号（2026-10-25）还没有带成本的入库时，用登记时填的参考进价兜底。
 * 找不到任何带成本的入库（期初建账没填成本、商品档案也没进价，又从没走过入库审核）、也没有参考进价时记 NULL，
 * 毛利统计时单独数出来，不当成 0——当成 0 会让毛利虚高。
 *
 * 退货行同样快照（退回来的货按当时的加权平均成本冲减）；红冲单照抄原单的快照。
 */
import { type AppDatabase } from './core'

/**
 * 批次加权平均入库单位成本的 SQL 片段（分，可带小数；没有带成本的入库时为 NULL）。
 * 两个参数是 SQL 表达式，各会用到两次：参数化查询要传命名参数（'@goodsId'、'@colorCode'，按对象绑定），传 'b.goods_id' 就是相关子查询——
 * 报表、呆滞库存的占用资金都按行套用它，口径只写这一处。
 */
export function batchAverageCostSql(goodsIdExpr: string, colorCodeExpr: string): string {
  // 没有带成本的入库时，退回登记新色号时填的参考进价（2026-10-25 用户定：货没到先卖，毛利按它算）。
  // 参考进价按仓库登记，成本不分仓库，取最高的那个（同一色号在几个仓库都登记的情况很少）
  return `COALESCE((
    SELECT SUM(avg_m.qty * avg_m.cost_cents) * 1.0 / SUM(avg_m.qty)
    FROM stock_movements avg_m
    WHERE avg_m.goods_id = ${goodsIdExpr} AND avg_m.color_code = ${colorCodeExpr}
      AND avg_m.type IN ('PURCHASE_IN', 'OPENING', 'MERGE_IN') AND avg_m.qty > 0 AND avg_m.cost_cents > 0
      AND avg_m.source_type <> 'stock_count_reversal'
      AND (avg_m.source_type <> 'stock_count_item' OR NOT EXISTS (
        SELECT 1 FROM stock_movements rev WHERE rev.source_type = 'stock_count_reversal' AND rev.source_line_id = avg_m.source_line_id
      ))
  ), (
    SELECT MAX(avg_r.ref_cost_cents) FROM stock_batch_registry avg_r
    WHERE avg_r.goods_id = ${goodsIdExpr} AND avg_r.color_code = ${colorCodeExpr} AND avg_r.ref_cost_cents > 0
  ))`
}

/** 批次当前的加权平均入库单位成本（分，可带小数）；没有带成本的入库时为 null */
export function getBatchAverageCostCents(db: AppDatabase, goodsId: number, colorCode: string): number | null {
  const row = db.prepare(`SELECT ${batchAverageCostSql('@goodsId', '@colorCode')} AS unit`)
    .get({ goodsId, colorCode }) as { unit: number | null } | undefined
  return row?.unit == null ? null : Number(row.unit)
}

/** 给一张单的全部明细记下成本快照。已经有快照的行不动 */
export function snapshotOrderItemCosts(db: AppDatabase, orderId: number) {
  const items = db.prepare(`
    SELECT id, goods_id, color_code, qty FROM sales_order_items
    WHERE order_id = ? AND cost_amount_cents IS NULL
  `).all(orderId) as Array<{ id: number; goods_id: number; color_code: string; qty: number }>
  const update = db.prepare('UPDATE sales_order_items SET cost_amount_cents = ? WHERE id = ?')
  for (const item of items) {
    const unit = getBatchAverageCostCents(db, Number(item.goods_id), String(item.color_code ?? 'DF'))
    if (unit === null) continue
    update.run(Math.round(unit * Number(item.qty ?? 0)), item.id)
  }
}

/**
 * 启动时补快照：成本快照上线之前过账的出库 / 退货单按**现在**的加权平均成本补一次。
 * 只补还是 NULL 的行，重复执行无害；当时找不到成本的行下次启动会再试（期间可能补了入库成本）。
 */
export function backfillSalesItemCosts(db: AppDatabase) {
  const orders = db.prepare(`
    SELECT DISTINCT o.id FROM sales_orders o
    JOIN sales_order_items i ON i.order_id = o.id
    WHERE o.status = 'POSTED' AND o.doc_type IN ('OUT', 'RETURN') AND i.cost_amount_cents IS NULL
  `).all() as Array<{ id: number }>
  if (orders.length === 0) return
  db.transaction(() => {
    for (const order of orders) snapshotOrderItemCosts(db, order.id)
  })()
}
