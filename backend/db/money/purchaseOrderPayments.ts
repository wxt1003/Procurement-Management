import { type AppDatabase, createValidationError, nowLocal } from '../core'

export interface OrderPaymentBaseline { amount: number; date: string | null; method: string | null }

const orderPayable = `COALESCE((SELECT SUM(subtotal + fee_amount) FROM purchase_records WHERE order_id = o.id), 0)
  + COALESCE((SELECT SUM(amount) FROM purchase_order_fees WHERE order_id = o.id), 0)`

/** A negative candidate id keeps order and transfer selections distinct; persisted references remain positive. */
export const PURCHASE_PAYMENT_SOURCES_SQL = `
  SELECT pr.id, pr.date, pr.goods_id, pr.code, pr.spec, pr.unit, pr.qty,
    pr.supplier_id, pr.supplier_name, pr.price, pr.subtotal, pr.warehouse_id,
    pr.payment_version, pr.pay_status, pr.pay_amount, pr.pay_date, pr.pay_method,
    pr.address, pr.remark, NULL AS order_id, NULL AS purchase_order_id, NULL AS order_status
  FROM purchase_records pr WHERE pr.order_id IS NULL
  UNION ALL
  SELECT -o.id, o.date, 0, o.order_no,
    '采购单 · ' || (SELECT COUNT(*) FROM purchase_records WHERE order_id = o.id) || ' 个编号',
    '单', 1, o.supplier_id, o.supplier_name, 0,
    ROUND(${orderPayable} - COALESCE(i.previous_pay_amount, o.pay_amount, 0), 2), o.warehouse_id,
    o.payment_version, o.pay_status, o.pay_amount, o.pay_date, o.pay_method,
    '', o.remark, o.id, o.id, o.status
  FROM purchase_orders o
  LEFT JOIN account_entry_purchase_order_items i ON i.purchase_order_id = o.id
  WHERE o.status = 'OPEN'`

export function orderPaymentBaseline(db: AppDatabase, orderId: number): OrderPaymentBaseline {
  const row = db.prepare(`
    SELECT COALESCE(i.previous_pay_amount, o.pay_amount, 0) AS amount,
      CASE WHEN i.entry_id IS NOT NULL THEN i.previous_pay_date ELSE o.pay_date END AS date,
      CASE WHEN i.entry_id IS NOT NULL THEN i.previous_pay_method ELSE o.pay_method END AS method
    FROM purchase_orders o LEFT JOIN account_entry_purchase_order_items i ON i.purchase_order_id = o.id
    WHERE o.id = ?`).get(orderId) as OrderPaymentBaseline
  return row
}

export function writeOrderPayment(db: AppDatabase, orderId: number, payment: OrderPaymentBaseline) {
  db.prepare(`UPDATE purchase_orders AS o SET pay_amount = ?, pay_date = ?, pay_method = ?,
    pay_status = CASE WHEN (${orderPayable}) > 0 AND ? >= ROUND(${orderPayable}, 2) THEN 1 ELSE 0 END,
    updated_at = ? WHERE id = ?`).run(payment.amount, payment.date, payment.method, payment.amount, nowLocal(), orderId)
}

export function guardLinkedOrderPayment(db: AppDatabase, orderId: number) {
  if (db.prepare('SELECT 1 FROM account_entry_purchase_order_items WHERE purchase_order_id = ?').get(orderId)) {
    throw createValidationError('此采购单已关联货款流水，请在每日流水中编辑或撤销本笔货款')
  }
}
