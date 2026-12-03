/**
 * 流水记录明细「支出导致账户余额为负」检测与提醒文案（纯函数）。
 *
 * 口径与顶部余额条（composables/account/balances.ts）一致：
 * 账户余额 = 当天之前承接余额（期初 + 历史流水）+ 当天该账户已保存流水合计。
 *
 * 只在「本笔是支出（amount < 0）」「本次保存相对已保存基线增加了该账户净流出（delta < 0）」
 * 且「保存后该账户余额 < 0」时触发提醒，避免修改备注/科目或调小支出时重复打扰。
 */
import type { AccountEntryDraft } from '../types'
import { centsToMoney, moneyToCents } from '../utils/money'
import { formatMoney } from '../composables/account/format'

export interface NegativeBalanceAlert {
  syncKey: string
  paymentMethod: string
  subject: string
  /** 本笔支出金额（正数，元） */
  expenseAmount: number
  /** 保存前该账户余额（元） */
  balanceBefore: number
  /** 保存后该账户余额（元，必 < 0） */
  balanceAfter: number
  /** 用于去重/暂缓的签名：只随账户与金额变化 */
  signature: string
}

/** 用户在「账户余额将为负数」弹窗中选择「返回修改」时抛出的内部中断标记 */
export class NegativeBalanceCancelledError extends Error {
  constructor() {
    super('请先确认或修改导致余额为负的支出流水')
    this.name = 'NegativeBalanceCancelledError'
  }
}

export function negativeBalanceSignature(paymentMethod: string, amount: number): string {
  return `${paymentMethod.trim()}|${moneyToCents(amount)}`
}

export function detectNegativeBalanceExpense(
  inheritedBalances: Record<string, number>,
  savedEntries: Iterable<AccountEntryDraft>,
  candidate: AccountEntryDraft,
): NegativeBalanceAlert | null {
  const paymentMethod = String(candidate.paymentMethod ?? '').trim()
  if (!paymentMethod) return null

  const nextAmountCents = moneyToCents(candidate.amount)
  if (nextAmountCents >= 0) return null

  const syncKey = String(candidate.syncKey ?? '')
  let balanceBeforeCents = moneyToCents(inheritedBalances[paymentMethod] ?? 0)
  let prevAmountOnSameMethodCents = 0

  for (const row of savedEntries) {
    const rowMethod = String(row.paymentMethod ?? '').trim()
    const rowCents = moneyToCents(row.amount)
    if (rowMethod === paymentMethod) balanceBeforeCents += rowCents
    if (syncKey && String(row.syncKey ?? '') === syncKey && rowMethod === paymentMethod) {
      prevAmountOnSameMethodCents = rowCents
    }
  }

  const deltaCents = nextAmountCents - prevAmountOnSameMethodCents
  if (deltaCents >= 0) return null

  const balanceAfterCents = balanceBeforeCents + deltaCents
  if (balanceAfterCents >= 0) return null

  return {
    syncKey,
    paymentMethod,
    subject: String(candidate.subject ?? '').trim(),
    expenseAmount: centsToMoney(Math.abs(nextAmountCents)),
    balanceBefore: centsToMoney(balanceBeforeCents),
    balanceAfter: centsToMoney(balanceAfterCents),
    signature: negativeBalanceSignature(paymentMethod, candidate.amount),
  }
}

export function formatBalanceYuan(amount: number): string {
  const cents = moneyToCents(amount)
  const absText = formatMoney(centsToMoney(Math.abs(cents)))
  return cents < 0 ? `−¥${absText}` : `¥${absText}`
}

export function formatNegativeBalanceMessage(alert: NegativeBalanceAlert): string {
  const entryDesc = alert.subject
    ? `「${alert.subject}」，支出 ¥${formatMoney(alert.expenseAmount)}`
    : `支出 ¥${formatMoney(alert.expenseAmount)}`
  return `保存该笔支出（${entryDesc}）后，「${alert.paymentMethod}」账户余额将由 ${formatBalanceYuan(alert.balanceBefore)} 变为 ${formatBalanceYuan(alert.balanceAfter)}。\n\n是否继续保存该笔流水记录？`
}
