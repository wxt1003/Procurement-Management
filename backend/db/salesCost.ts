/**
 * 销售明细的成本快照，给毛利用。
 *
 * **过账那一刻记下成本**（2026-09-30 用户决定），而不是统计时现算：之后同一批次再进货、
 * 价格不同，已经卖掉的货的成本也不该跟着变，否则历史月份的毛利会被改写。
 *
 * 成本口径：这个「编号 × 色号」批次在过账时的**加权平均入库成本**——
 * 所有带成本的入库流水（qty > 0 且 cost_cents > 0），Σ(数量 × 单位成本) ÷ Σ数量。
 * 不分仓库：成本是批次的属性，和放在哪个仓库无关。
 * 落到明细行上的是**整行成本**（整数分），不是单位成本，毛利按行相减不再有舍入。
 * 找不到任何带成本的入库（期初盘点进来、从没走过入库审核）时记 NULL，毛利统计时单独数出来，
 * 不当成 0——当成 0 会让毛利虚高。
 *
 * 退货行同样快照（退回来的货按当时的加权平均成本冲减）；红冲单照抄原单的快照。
 */
import { type AppDatabase } from './core'

/** 批次当前的加权平均入库单位成本（分，可带小数）；没有带成本的入库时为 null */
export function getBatchAverageCostCents(db: AppDatabase, goodsId: number, colorCode: string): number | null {
  const row = db.prepare(`
    SELECT SUM(qty * cost_cents) AS amount, SUM(qty) AS qty
    FROM stock_movements
    WHERE goods_id = ? AND color_code = ? AND qty > 0 AND cost_cents > 0
  `).get(goodsId, colorCode) as { amount: number | null; qty: number | null } | undefined
  const qty = Number(row?.qty ?? 0)
  if (!(qty > 0)) return null
  return Number(row?.amount ?? 0) / qty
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
