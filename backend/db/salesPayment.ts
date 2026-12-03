/**
 * 销售单收银台的收款明细：组合支付 + 抹零（2026-10-07 用户定；2026-12-02 支持向上抹零）。
 *
 * 一张单「已付款（已退款）」时，钱是怎么收的逐笔记在 `sales_order_payments`，每笔一种付款方式；
 * 实收与单据合计的差额必须显式记成抹零（`sales_orders.round_off_cents`），不设上限：
 * · `roundOffCents > 0`：正常抹零（少收 / 少退，如 31.60 实收 31.00，记 +60）
 * · `roundOffCents < 0`：向上抹零（多收 / 多退，如 31.60 实收 32.00，记 -40）
 *
 * 硬约束：**各笔之和 + 抹零 = 单据合计**——差额无论是少收还是多收，都必须显式记成抹零，
 * 不能悄悄不平。出库单、退货单同一套规则（退货单同样支持正常抹零和向上抹零）。
 *
 * 单头上的两列保留，作汇总用，现有的欠款状态、「未记账」统计都不用改：
 * · `payment_method`：空串 = 未付款；一种方式 = 方式名；多种 = 「组合」
 * · `paid_cents`：各笔之和（实收 / 实退）
 *
 * 过账（已付款）或补登付款时，按这里的明细同步写每日流水，见 money/salesPaymentEntries.ts。
 */
import type { SalesOrderPayment } from '../models'
import { type AppDatabase, createValidationError } from './core'
import { getPaymentMethods } from './settings'

/** 多种方式组合付款时，单头 payment_method 记这个 */
export const COMBINED_PAYMENT_METHOD = '组合'

export interface SalesPaymentFields {
  /** 新接口：逐笔收款 [{ method, amountCents }]；空数组 = 未付款 */
  payments?: unknown
  /** 抹零金额（整数分，正数为正常抹零，负数为向上抹零），只和 payments 一起用 */
  roundOffCents?: unknown
  /** 老接口：一种付款方式 + 实收金额，差额按抹零（少收为正、多收为负）。新前端不再用 */
  paymentMethod?: unknown
  paidCents?: unknown
}

interface PaymentPlan {
  payments: SalesOrderPayment[]
  roundOffCents: number
}

export function getOrderPayments(db: AppDatabase, orderId: number): SalesOrderPayment[] {
  return (db.prepare('SELECT method, amount_cents FROM sales_order_payments WHERE order_id = ? ORDER BY seq, id')
    .all(orderId) as Array<{ method: string; amount_cents: number }>)
    .map(row => ({ method: String(row.method), amountCents: Number(row.amount_cents) }))
}

function yuan(cents: number) {
  return `¥${(Math.abs(cents) / 100).toFixed(2)}`
}

/** 操作日志用：「微信 ¥3000.00 + 现金 ¥3368.00，抹零 ¥0.50」或「微信 ¥32.00，向上抹零 ¥0.40」 */
export function describePayments(payments: SalesOrderPayment[], roundOffCents: number) {
  const parts = payments.map(payment => `${payment.method} ${yuan(payment.amountCents)}`).join(' + ')
  if (roundOffCents > 0) return `${parts}，抹零 ${yuan(roundOffCents)}`
  if (roundOffCents < 0) return `${parts}，向上抹零 ${yuan(roundOffCents)}`
  return parts
}

function readCents(value: unknown, message: string): number {
  const number = Number(value)
  if (value === null || value === '' || !Number.isFinite(number)) throw createValidationError(message)
  return Math.round(number)
}

/** 把请求里的收款字段读成计划；两种字段都没传返回 undefined（= 沿用原来的登记） */
function readPaymentPlan(data: SalesPaymentFields, totalCents: number, isReturn: boolean): PaymentPlan | undefined {
  if (data.payments !== undefined) {
    if (!Array.isArray(data.payments)) throw createValidationError('收款明细格式无效')
    const payments = (data.payments as Array<Record<string, unknown> | null>).map(raw => ({
      method: String(raw?.method ?? '').trim(),
      amountCents: readCents(raw?.amountCents, `每笔${isReturn ? '退款' : '收款'}金额要填数字`),
    }))
    const roundOffCents = data.roundOffCents === undefined || data.roundOffCents === null || data.roundOffCents === ''
      ? 0
      : readCents(data.roundOffCents, '抹零金额要填数字')
    return { payments, roundOffCents }
  }
  if (data.paymentMethod !== undefined) {
    const method = String(data.paymentMethod ?? '').trim()
    if (!method) return { payments: [], roundOffCents: 0 }
    const hasAmount = data.paidCents !== undefined && data.paidCents !== null && data.paidCents !== ''
    const paid = hasAmount ? Number(data.paidCents) : totalCents
    if (!Number.isFinite(paid) || paid < 0) throw createValidationError('实收金额不能为负数')
    const amountCents = Math.round(paid)
    return { payments: [{ method, amountCents }], roundOffCents: totalCents - amountCents }
  }
  return undefined
}

function validatePlan(db: AppDatabase, plan: PaymentPlan, totalCents: number, isReturn: boolean) {
  const word = isReturn ? '退款' : '收款'
  if (plan.payments.length === 0) {
    plan.roundOffCents = 0
    return
  }
  if (!(totalCents > 0)) {
    throw createValidationError(`单据合计为 0，不能登记${word}`)
  }
  const known = new Set(getPaymentMethods(db))
  const seen = new Set<string>()
  for (const payment of plan.payments) {
    if (!payment.method) throw createValidationError(`请选择${word}方式`)
    if (!known.has(payment.method)) {
      throw createValidationError(`付款方式「${payment.method}」不存在或已停用，请重新选择`)
    }
    if (seen.has(payment.method)) throw createValidationError(`「${payment.method}」记了两笔，同一种方式只能记一笔`)
    seen.add(payment.method)
    if (!(payment.amountCents > 0)) throw createValidationError(`「${payment.method}」的${word}金额要大于 0`)
  }

  const paid = plan.payments.reduce((sum, payment) => sum + payment.amountCents, 0)
  const settled = paid + plan.roundOffCents
  if (settled > totalCents) {
    const roundOffNote = plan.roundOffCents > 0
      ? ` 加抹零 ${yuan(plan.roundOffCents)}`
      : plan.roundOffCents < 0
        ? ` 减向上抹零 ${yuan(plan.roundOffCents)}`
        : ''
    throw createValidationError(
      `${word}合计 ${yuan(paid)}${roundOffNote}`
      + ` 超过了单据合计 ${yuan(totalCents)}（多${isReturn ? '退' : '收'} ${yuan(settled - totalCents)}）：`
      + `请核对${word}金额，或者把差额记成向上抹零`,
    )
  }
  if (settled < totalCents) {
    throw createValidationError(
      `还差 ${yuan(totalCents - settled)} 没${isReturn ? '退' : '收'}齐：请补上${word}，或者把差额记成抹零`,
    )
  }
}

/**
 * 写收款登记。**在 recalcTotals 之后调用**——要按最新合计校验。
 *
 * 请求里没带收款字段（payments / paymentMethod）时沿用原来的登记；合计变了的话：
 * 只有一笔的跟着合计走（这一笔 = 合计 − 抹零），多笔的不知道该改哪一笔，退回未付款。
 * 前端收银台是同一个规则，所以界面上看到的和存下来的一致。
 */
export function applyOrderPayments(
  db: AppDatabase,
  orderId: number,
  data: SalesPaymentFields,
  options: { isReturn: boolean; required?: boolean },
) {
  const row = db.prepare('SELECT total_cents, payment_method, round_off_cents FROM sales_orders WHERE id = ?')
    .get(orderId) as { total_cents: number; payment_method: string; round_off_cents: number }
  const totalCents = Number(row.total_cents ?? 0)
  let plan = readPaymentPlan(data, totalCents, options.isReturn)

  if (plan === undefined) {
    if (options.required) throw createValidationError(`请选择${options.isReturn ? '退款' : '付款'}方式`)
    const current = getOrderPayments(db, orderId)
    if (current.length === 0) return
    const roundOff = Number(row.round_off_cents ?? 0)
    const paid = current.reduce((sum, payment) => sum + payment.amountCents, 0)
    if (totalCents > 0 && paid + roundOff === totalCents) return
    plan = current.length === 1 && totalCents > 0 && totalCents - roundOff > 0
      ? { payments: [{ method: current[0].method, amountCents: totalCents - roundOff }], roundOffCents: roundOff }
      : { payments: [], roundOffCents: 0 }
  }

  validatePlan(db, plan, totalCents, options.isReturn)
  if (options.required && plan.payments.length === 0) {
    throw createValidationError(`请选择${options.isReturn ? '退款' : '付款'}方式`)
  }

  db.prepare('DELETE FROM sales_order_payments WHERE order_id = ?').run(orderId)
  const insert = db.prepare('INSERT INTO sales_order_payments (order_id, seq, method, amount_cents) VALUES (?, ?, ?, ?)')
  plan.payments.forEach((payment, index) => insert.run(orderId, index, payment.method, payment.amountCents))

  const method = plan.payments.length === 0 ? ''
    : plan.payments.length === 1 ? plan.payments[0].method
      : COMBINED_PAYMENT_METHOD
  const paid = plan.payments.reduce((sum, payment) => sum + payment.amountCents, 0)
  db.prepare('UPDATE sales_orders SET payment_method = ?, paid_cents = ?, round_off_cents = ? WHERE id = ?')
    .run(method, paid, plan.roundOffCents, orderId)
}
