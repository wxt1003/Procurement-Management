/**
 * 资金流水单行的「形状」：入参归一化、行映射、以及派生出来的 NormalizedAccountEntry 类型。
 *
 * 单独成文件是为了断开 reconcile ──> account 的反向边：reconcile 只需要这个形状，
 * 不需要 account 的保存/校验逻辑。account 与 reconcile 都从这里取。
 */
import {
  type AccountEntryInput,
  type LinkedDepositInput,
} from '../../models'
import {
  centsToMoney,
  createValidationError,
  moneyToCents,
} from '../core'

export type NormalizedAccountEntry = ReturnType<typeof normalizeAccountEntryInput>

export function rowToAccountEntry(row: Record<string, unknown>) {
  const depositId = Number(row.deposit_id ?? 0)
  const debtLedgerId = Number(row.debt_ledger_id ?? 0)
  const orderAmountCents = row.order_amount_cents == null ? null : Number(row.order_amount_cents)
  const settlementDepositId = Number(row.settlement_deposit_id ?? 0)
  return {
    id: Number(row.id),
    syncKey: String(row.sync_key ?? ''),
    version: Math.max(1, Number(row.version ?? 1)),
    sortOrder: Math.max(0, Number(row.sort_order ?? 0)),
    date: String(row.date ?? ''),
    direction: String(row.direction ?? 'EXPENSE') === 'INCOME' ? 'INCOME' : 'EXPENSE',
    entryType: normalizeAccountEntryType(row.entry_type),
    subject: String(row.subject ?? ''),
    paymentMethod: String(row.payment_method ?? ''),
    depositId: Number.isFinite(depositId) && depositId > 0 ? depositId : null,
    debtLedgerId: Number.isFinite(debtLedgerId) && debtLedgerId > 0 ? debtLedgerId : null,
    orderAmount: orderAmountCents != null && Number.isSafeInteger(orderAmountCents) && orderAmountCents > 0
      ? centsToMoney(orderAmountCents)
      : null,
    settlementDepositId: Number.isFinite(settlementDepositId) && settlementDepositId > 0 ? settlementDepositId : null,
    depositDeduction: centsToMoney(Number(row.deposit_deduction_cents ?? 0)),
    writeOffAmount: centsToMoney(Number(row.write_off_amount_cents ?? 0)),
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

export function normalizeAccountEntryInput(data: AccountEntryInput, date: string) {
  const amountCents = moneyToCents(data.amount)
  const cleanAmount = centsToMoney(amountCents)
  const depositId = Number(data.depositId ?? 0)
  const debtLedgerId = Number(data.debtLedgerId ?? 0)
  const orderAmountCents = moneyToCents(data.orderAmount)
  const settlementDepositId = Number(data.settlementDepositId ?? 0)
  const depositDeductionCents = moneyToCents(data.depositDeduction)
  const writeOffAmountCents = moneyToCents(data.writeOffAmount)
  const entryType = normalizeAccountEntryType(data.entryType)
  if (depositDeductionCents < 0 || writeOffAmountCents < 0) {
    throw createValidationError('抵扣和抹零金额不能为负数')
  }
  if (
    orderAmountCents > 0
    || settlementDepositId > 0
    || depositDeductionCents !== 0
    || writeOffAmountCents !== 0
  ) {
    throw createValidationError('资金流水已不支持结算，请在地址账本中操作付款和定金抵扣')
  }
  if (entryType !== '定金' && Number.isFinite(depositId) && depositId > 0) {
    throw createValidationError('非定金流水不能携带来源定金 ID')
  }
  const rawSyncKey = String(data.syncKey ?? '').trim()
  const syncKey = rawSyncKey
  if (syncKey.length > 128) throw createValidationError('流水同步标识无效')
  const linkedDeposit = data.linkedDeposit && typeof data.linkedDeposit === 'object' && !Array.isArray(data.linkedDeposit)
    ? data.linkedDeposit as LinkedDepositInput
    : null
  return {
    syncKey,
    sortOrder: Number.isSafeInteger(Number(data.sortOrder)) && Number(data.sortOrder) >= 0
      ? Number(data.sortOrder)
      : 0,
    date,
    direction: cleanAmount >= 0 ? 'INCOME' : 'EXPENSE',
    entryType,
    subject: String(data.subject ?? '').trim(),
    paymentMethod: String(data.paymentMethod ?? '').trim(),
    depositId: entryType === '定金' && Number.isFinite(depositId) && depositId > 0 ? depositId : null,
    debtLedgerId: entryType === '欠款入账' && Number.isFinite(debtLedgerId) && debtLedgerId > 0 ? debtLedgerId : null,
    orderAmount: null,
    orderAmountCents: 0,
    settlementDepositId: null,
    depositDeduction: 0,
    depositDeductionCents: 0,
    writeOffAmount: 0,
    writeOffAmountCents: 0,
    amount: cleanAmount,
    amountCents,
    remark: String(data.remark ?? '').trim(),
    linkedDeposit,
  }
}

export function normalizeAccountEntryType(value: unknown) {
  const text = String(value ?? '').trim()
  if (text === '定金') return '定金'
  if (text === '单据号') return '销售单'
  return ['费用', '成本', '销售单', '欠款入账', '其他'].includes(text) ? text : '费用'
}
