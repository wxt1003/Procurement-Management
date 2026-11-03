/** 销售列表、销售统计和日报共用的金额口径；sales_orders 的别名须为 o。 */
export const SALES_ORDER_DEPOSIT_CENTS_SQL = `(SELECT COALESCE(-SUM(f.amount_cents), 0)
  FROM sales_order_fees f WHERE f.order_id = o.id AND f.deposit_id IS NOT NULL)`

/** 单据合计已含普通费用；加回定金抵扣，不扣收款抹零。退货方向由调用方处理。 */
export const SALES_ORDER_ACTUAL_CENTS_SQL = `(o.total_cents + ${SALES_ORDER_DEPOSIT_CENTS_SQL})`
