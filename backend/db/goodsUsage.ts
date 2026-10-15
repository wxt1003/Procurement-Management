/**
 * 商品被哪些「还没完成」的单据用着（2026-10-15）。
 *
 * 编号合并、删除商品档案之前都要查：这些单据审核 / 过账时还会按 goods_id 去动库存或带出商品，
 * 档案没了或换了，会入错库、过账报错。用户定：有这类单据就**先拦下，处理完再合并 / 删除**。
 *
 * 算「未完成」的：
 * · 待审核的进货记录（submit_status = 1，审核后入库）
 * · 未提完的采购单（已开单、这个编号还有未提货量）和采购单草稿（明细在 draft_items JSON 里）
 * · 销售出库 / 退货单草稿、盘点单草稿、报价单草稿
 * 已发出 / 已确认的报价单不拦：它不动库存，合并时把关联改到保留编号即可（见 goodsMerge.ts）。
 */
import { type AppDatabase } from './core'

export interface GoodsPendingDoc {
  goodsId: number
  /** 给人看的一句话 */
  text: string
  /** 「去处理」跳转的前端路由 */
  route: string
}

const qtyText = (value: unknown) => String(Math.round(Number(value ?? 0) * 10000) / 10000)

export function findPendingDocsForGoods(db: AppDatabase, goodsIds: number[]): GoodsPendingDoc[] {
  const ids = [...new Set(goodsIds.filter(id => id > 0))]
  if (ids.length === 0) return []
  const json = JSON.stringify(ids)
  const docs: GoodsPendingDoc[] = []

  const inbound = db.prepare(`
    SELECT goods_id, date, code, color_code, qty, unit FROM purchase_records
    WHERE submit_status = 1 AND goods_id IN (SELECT value FROM json_each(?))
    ORDER BY date, id
  `).all(json) as Array<Record<string, unknown>>
  for (const row of inbound) {
    docs.push({
      goodsId: Number(row.goods_id),
      text: `待审核的进货记录 · ${row.date} · ${row.code}${row.color_code ? ` 色号 ${row.color_code}` : ''} · ${qtyText(row.qty)} ${row.unit ?? ''}`.trim(),
      route: '/stock-inbound',
    })
  }

  const openOrders = db.prepare(`
    SELECT r.goods_id, o.id, o.order_no, r.code, r.qty - r.picked_qty AS remaining, r.unit
    FROM purchase_records r
    JOIN purchase_orders o ON o.id = r.order_id
    WHERE o.status = 'OPEN' AND r.qty - r.picked_qty > 0 AND r.goods_id IN (SELECT value FROM json_each(?))
    ORDER BY o.date, o.id
  `).all(json) as Array<Record<string, unknown>>
  for (const row of openOrders) {
    docs.push({
      goodsId: Number(row.goods_id),
      text: `未提完的采购单 ${row.order_no} · ${row.code} 还剩 ${qtyText(row.remaining)} ${row.unit ?? ''}`.trim(),
      route: `/purchase/orders/${row.id}`,
    })
  }

  const draftOrders = db.prepare(`
    SELECT id, date, supplier_name, draft_items FROM purchase_orders WHERE status = 'DRAFT' AND draft_items <> ''
  `).all() as Array<Record<string, unknown>>
  const wanted = new Set(ids)
  for (const order of draftOrders) {
    let items: Array<Record<string, unknown>> = []
    try {
      const parsed = JSON.parse(String(order.draft_items))
      if (Array.isArray(parsed)) items = parsed
    } catch {
      continue
    }
    for (const item of items) {
      const goodsId = Number(item.goodsId ?? 0)
      if (!wanted.has(goodsId)) continue
      docs.push({
        goodsId,
        text: `采购单草稿 · ${order.date} · ${order.supplier_name || '未选供货商'} · ${item.code ?? ''}`,
        route: `/purchase/orders/${order.id}`,
      })
    }
  }

  const salesDrafts = db.prepare(`
    SELECT DISTINCT i.goods_id, o.id, o.doc_type, o.date, o.address, i.code
    FROM sales_order_items i
    JOIN sales_orders o ON o.id = i.order_id
    WHERE o.status = 'DRAFT' AND i.goods_id IN (SELECT value FROM json_each(?))
    ORDER BY o.date, o.id
  `).all(json) as Array<Record<string, unknown>>
  for (const row of salesDrafts) {
    const isReturn = row.doc_type === 'RETURN'
    docs.push({
      goodsId: Number(row.goods_id),
      text: `${isReturn ? '销售退货单' : '销售单'}草稿 · ${row.date}${row.address ? ` · ${row.address}` : ''} · ${row.code}`,
      route: isReturn ? `/sales-orders/returns/${row.id}/edit` : `/sales-orders/${row.id}`,
    })
  }

  const countDrafts = db.prepare(`
    SELECT DISTINCT i.goods_id, o.id, o.order_no, o.date
    FROM stock_count_items i
    JOIN stock_count_orders o ON o.id = i.order_id
    WHERE o.status = 'DRAFT' AND i.goods_id IN (SELECT value FROM json_each(?))
    ORDER BY o.date, o.id
  `).all(json) as Array<Record<string, unknown>>
  for (const row of countDrafts) {
    docs.push({ goodsId: Number(row.goods_id), text: `盘点单草稿 ${row.order_no} · ${row.date}`, route: `/stock/counts/${row.id}` })
  }

  const quoteDrafts = db.prepare(`
    SELECT DISTINCT i.goods_id, q.id, q.quote_no, q.customer_name
    FROM quote_items i
    JOIN quotes q ON q.id = i.quote_id
    WHERE q.status = 'DRAFT' AND i.goods_id IN (SELECT value FROM json_each(?))
    ORDER BY q.id
  `).all(json) as Array<Record<string, unknown>>
  for (const row of quoteDrafts) {
    docs.push({
      goodsId: Number(row.goods_id),
      text: `报价单草稿 ${row.quote_no}${row.customer_name ? ` · ${row.customer_name}` : ''}`,
      route: `/quote/${row.id}/edit`,
    })
  }

  return docs
}

/** 已发出 / 已确认 / 作废的报价单里用到这些商品的张数（按商品）。合并时改挂到保留编号 */
export function countIssuedQuotesForGoods(db: AppDatabase, goodsIds: number[]): Map<number, number> {
  const rows = db.prepare(`
    SELECT i.goods_id, COUNT(DISTINCT i.quote_id) AS n
    FROM quote_items i JOIN quotes q ON q.id = i.quote_id
    WHERE q.status <> 'DRAFT' AND i.goods_id IN (SELECT value FROM json_each(?))
    GROUP BY i.goods_id
  `).all(JSON.stringify(goodsIds)) as Array<{ goods_id: number; n: number }>
  return new Map(rows.map(row => [Number(row.goods_id), Number(row.n)]))
}
