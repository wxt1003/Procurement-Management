import { type AppDatabase, centsToMoney, createValidationError, moneyToCents, nowLocal } from '../core'
import { isClosingPurchaseDiffReason } from '../../../src/domain/accountExpense'

export interface OrderPaymentBaseline {
  amount: number
  date: string | null
  method: string | null
}

export interface OrderPaymentLink {
  syncKey: string
  entryId?: number
  orderIndex?: number
  date: string
  paymentMethod: string
  amountCents: number
  diffReason: string
  diffNote: string
}

/** Canonical chronological order for multi-installment order payments: (date ASC, entry_id ASC, batch order). */
export function compareOrderPaymentLinks(a: OrderPaymentLink, b: OrderPaymentLink) {
  const dateCmp = a.date.localeCompare(b.date)
  if (dateCmp !== 0) return dateCmp
  const aId = a.entryId && a.entryId > 0 ? a.entryId : Number.MAX_SAFE_INTEGER
  const bId = b.entryId && b.entryId > 0 ? b.entryId : Number.MAX_SAFE_INTEGER
  if (aId !== bId) return aId - bId
  return (a.orderIndex ?? 0) - (b.orderIndex ?? 0)
}

export const ORDER_PAYABLE_SQL = `COALESCE((SELECT SUM(subtotal + fee_amount) FROM purchase_records WHERE order_id = o.id), 0)
  + COALESCE((SELECT SUM(amount) FROM purchase_order_fees WHERE order_id = o.id), 0)`

function buildPurchasePaymentSourcesSql(orderDueExpr: string) {
  return `
  SELECT pr.id, pr.date, pr.goods_id, pr.code, pr.spec, pr.unit, pr.qty,
    pr.supplier_id, pr.supplier_name, pr.price, pr.subtotal, pr.warehouse_id,
    pr.payment_version, pr.pay_status, pr.pay_amount, pr.pay_date, pr.pay_method,
    pr.pay_diff_reason, pr.pay_diff_note, NULL AS order_payable_amount,
    pr.address, pr.remark, NULL AS order_id, NULL AS purchase_order_id, NULL AS order_status
  FROM purchase_records pr WHERE pr.order_id IS NULL
  UNION ALL
  SELECT -o.id, o.date, 0, o.order_no,
    '采购单 · ' || (SELECT COUNT(*) FROM purchase_records WHERE order_id = o.id) || ' 个编号',
    '单', 1, o.supplier_id, o.supplier_name, 0,
    ${orderDueExpr}, o.warehouse_id,
    o.payment_version, o.pay_status, o.pay_amount, o.pay_date, o.pay_method,
    o.pay_diff_reason, o.pay_diff_note, ROUND(${ORDER_PAYABLE_SQL}, 2) AS order_payable_amount,
    '', o.remark, o.id, o.id, o.status
  FROM purchase_orders o
  WHERE o.status = 'OPEN'`
}

/** A negative candidate id keeps order and transfer selections distinct; persisted references remain positive. */
export const PURCHASE_PAYMENT_SOURCES_SQL = buildPurchasePaymentSourcesSql(
  `ROUND(${ORDER_PAYABLE_SQL} - COALESCE(o.pay_amount, 0), 2)`,
)

/** When editing an existing entry, compute pre-entry balance (base + strictly earlier payments in (date, id) order). */
export function purchasePaymentSourcesSqlForEntry(includeEntrySyncKey: string): { sql: string; params: unknown[] } {
  const cleanKey = includeEntrySyncKey.trim()
  if (!cleanKey) return { sql: PURCHASE_PAYMENT_SOURCES_SQL, params: [] }
  const ownedExists = `EXISTS (
    SELECT 1 FROM account_entry_purchase_order_items ti
    JOIN account_entries te ON te.id = ti.entry_id
    WHERE ti.purchase_order_id = o.id AND te.sync_key = ?
  )`
  const priorBeforeTarget = `COALESCE((
    SELECT SUM(-prev.amount_cents) / 100.0
    FROM account_entry_purchase_order_items prev
    JOIN account_entries pe ON pe.id = prev.entry_id
    JOIN account_entries te ON te.sync_key = ?
    WHERE prev.purchase_order_id = o.id
      AND (pe.date < te.date OR (pe.date = te.date AND pe.id < te.id))
  ), 0)`
  const orderDueExpr = `CASE WHEN ${ownedExists}
    THEN ROUND((${ORDER_PAYABLE_SQL}) - (COALESCE(o.ledger_base_pay_amount, 0) + ${priorBeforeTarget}), 2)
    ELSE ROUND((${ORDER_PAYABLE_SQL}) - COALESCE(o.pay_amount, 0), 2)
  END`
  return {
    sql: buildPurchasePaymentSourcesSql(orderDueExpr),
    params: [cleanKey, cleanKey],
  }
}

export function readOrderHeaderForPayment(db: AppDatabase, orderId: number) {
  return db.prepare(`
    SELECT o.id, o.order_no, o.date, o.supplier_id, o.supplier_name, o.warehouse_id,
      o.status, o.payment_version, o.pay_status, o.pay_amount, o.pay_date, o.pay_method,
      o.pay_diff_reason, o.pay_diff_note,
      o.ledger_base_pay_amount, o.ledger_base_pay_date, o.ledger_base_pay_method,
      ROUND(${ORDER_PAYABLE_SQL}, 2) AS payable_amount
    FROM purchase_orders o
    WHERE o.id = ?
  `).get(orderId) as {
    id: number
    order_no: string
    date: string
    supplier_id: number
    supplier_name: string
    warehouse_id: number
    status: string
    payment_version: number
    pay_status: number
    pay_amount: number
    pay_date: string | null
    pay_method: string | null
    pay_diff_reason: string
    pay_diff_note: string
    ledger_base_pay_amount: number | null
    ledger_base_pay_date: string | null
    ledger_base_pay_method: string | null
    payable_amount: number
  } | undefined
}

export function readOrderPaymentLinks(db: AppDatabase, orderId: number): OrderPaymentLink[] {
  const rows = db.prepare(`
    SELECT e.sync_key, e.id AS entry_id, e.date, e.payment_method,
           i.amount_cents, i.diff_reason, i.diff_note
    FROM account_entry_purchase_order_items i
    JOIN account_entries e ON e.id = i.entry_id
    WHERE i.purchase_order_id = ?
    ORDER BY e.date ASC, e.id ASC, i.position ASC
  `).all(orderId) as Array<Record<string, unknown>>
  return rows.map(row => ({
    syncKey: String(row.sync_key ?? ''),
    entryId: Number(row.entry_id ?? 0),
    date: String(row.date ?? ''),
    paymentMethod: String(row.payment_method ?? ''),
    amountCents: Number(row.amount_cents ?? 0),
    diffReason: String(row.diff_reason ?? ''),
    diffNote: String(row.diff_note ?? ''),
  }))
}

export function resolveOrderLedgerBase(
  order: NonNullable<ReturnType<typeof readOrderHeaderForPayment>>,
): OrderPaymentBaseline {
  if (order.ledger_base_pay_amount != null) {
    return {
      amount: Number(order.ledger_base_pay_amount),
      date: order.ledger_base_pay_date,
      method: order.ledger_base_pay_method,
    }
  }
  return {
    amount: Number(order.pay_amount ?? 0),
    date: order.pay_date,
    method: order.pay_method,
  }
}

export function applyOrderPaymentFromLinks(
  db: AppDatabase,
  orderId: number,
  base: OrderPaymentBaseline,
  links: OrderPaymentLink[],
) {
  const order = readOrderHeaderForPayment(db, orderId)
  if (!order) return
  const payableCents = moneyToCents(order.payable_amount)
  const baseCents = moneyToCents(base.amount)

  if (links.length === 0) {
    const restoredAmount = centsToMoney(baseCents)
    const payStatus = payableCents > 0 && baseCents >= payableCents ? 1 : 0
    db.prepare(`
      UPDATE purchase_orders
      SET pay_amount = ?, pay_date = ?, pay_method = ?, pay_status = ?,
          pay_diff_reason = '', pay_diff_note = '',
          ledger_base_pay_amount = NULL, ledger_base_pay_date = NULL, ledger_base_pay_method = NULL,
          updated_at = ?
      WHERE id = ?
    `).run(restoredAmount, base.date, base.method, payStatus, nowLocal(), orderId)
    return
  }

  // Purchase order ledger items have negative amount_cents (expense), so paid = -amount_cents.
  const linkedPaidCents = links.reduce((sum, link) => sum - Number(link.amountCents), 0)
  const totalPaidCents = baseCents + linkedPaidCents
  const totalPaid = centsToMoney(totalPaidCents)
  const latest = links[links.length - 1]
  const closingLink = [...links].reverse().find(link => isClosingPurchaseDiffReason(link.diffReason))
  const settledByAmount = payableCents > 0 && totalPaidCents >= payableCents
  const payStatus = settledByAmount || Boolean(closingLink) ? 1 : 0
  const payDiffReason = payStatus === 1 && totalPaidCents !== payableCents
    ? (closingLink?.diffReason ?? '')
    : ''
  const payDiffNote = payDiffReason === 'OTHER' ? (closingLink?.diffNote ?? '') : ''

  const unchanged = order.ledger_base_pay_amount != null
    && moneyToCents(order.pay_amount) === totalPaidCents
    && Number(order.pay_status) === payStatus
    && String(order.pay_date ?? '') === latest.date
    && String(order.pay_method ?? '') === latest.paymentMethod
    && String(order.pay_diff_reason ?? '') === payDiffReason
    && String(order.pay_diff_note ?? '') === payDiffNote
  if (unchanged) return

  db.prepare(`
    UPDATE purchase_orders
    SET pay_amount = ?, pay_date = ?, pay_method = ?, pay_status = ?,
        pay_diff_reason = ?, pay_diff_note = ?,
        ledger_base_pay_amount = ?, ledger_base_pay_date = ?, ledger_base_pay_method = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    totalPaid, latest.date, latest.paymentMethod, payStatus,
    payDiffReason, payDiffNote,
    centsToMoney(baseCents), base.date, base.method,
    nowLocal(), orderId,
  )
}

export function guardLinkedOrderPayment(db: AppDatabase, orderId: number) {
  if (db.prepare('SELECT 1 FROM account_entry_purchase_order_items WHERE purchase_order_id = ?').get(orderId)) {
    throw createValidationError('此采购单已关联货款流水，请在每日流水中编辑或撤销本笔货款')
  }
}
