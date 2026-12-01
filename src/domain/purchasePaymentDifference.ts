import { centsToMoney, tryMoneyToCents } from '../utils/money'

/** Compare settled amounts in cents; old records without an actual amount have no warning. */
export function purchasePaymentDifference(
  payable: number,
  paid: number | null | undefined,
  recorded: boolean,
  refund = false,
  reasonText?: string | null,
): string | null {
  if (!recorded || paid == null) return null
  const payableCents = tryMoneyToCents(payable)
  const paidCents = tryMoneyToCents(paid)
  if (payableCents == null || paidCents == null) return null
  const difference = Math.abs(paidCents) - Math.abs(payableCents)
  if (!difference) return null
  const action = refund ? (difference < 0 ? '少退' : '多退') : (difference < 0 ? '少付' : '多付')
  const amount = centsToMoney(Math.abs(difference)).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const reason = String(reasonText ?? '').trim()
  return reason ? `${action} ¥${amount}（${reason}）` : `${action} ¥${amount}`
}
