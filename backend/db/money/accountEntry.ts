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

import type { AppDatabase } from '../core'
import {
  expenseSubtypeOf,
  EXPENSE_SUBTYPES,
  formatTrackingSubject,
  isPurchasePaymentDiffReason,
  normalizeTrackingNumber,
  purchasePaymentItemKey,
  trackingNumberIssue,
  type PurchasePaymentDiffReason,
} from '../../../src/domain/accountExpense'
import { readPurchaseItems, readTrackingNumbers } from './accountExpenses'
import { LINKED_DEBT_RECEIPT_SOURCE } from './debt'

export interface NormalizedPurchaseItem {
  purchaseRecordId: number
  purchaseOrderId?: number
  amount: number
  amountCents: number
  diffReason: PurchasePaymentDiffReason | ''
  diffNote: string
  expectedPaymentVersion: number | null
  warehouseId: number | null
}

export type NormalizedAccountEntry = ReturnType<typeof normalizeAccountEntryInput>

export function rowToAccountEntry(row: Record<string, unknown>, db?: AppDatabase) {
  const depositId = Number(row.deposit_id ?? 0)
  const debtLedgerId = Number(row.debt_ledger_id ?? 0)
  const orderAmountCents = row.order_amount_cents == null ? null : Number(row.order_amount_cents)
  const settlementDepositId = Number(row.settlement_deposit_id ?? 0)
  const expenseSubtype = expenseSubtypeOf({ entryType: String(row.entry_type), expenseSubtype: String(row.expense_subtype ?? '') })
  const purchaseItems = db && (expenseSubtype === 'PURCHASE' || row.purchase_record_id != null)
    ? readPurchaseItems(db, Number(row.id))
    : []
  const legacyPurchaseId = Number(row.purchase_record_id) || null
  const linkedDebtReceipt = db && row.entry_type === '欠款入账' && debtLedgerId
    ? db.prepare(`
        SELECT id FROM debt_transactions WHERE source_type = ? AND source_key = ? AND deleted_at = ''
      `).get(LINKED_DEBT_RECEIPT_SOURCE, row.sync_key) as { id: number } | undefined
    : undefined
  const purchaseRecordId = purchaseItems.length === 1
    ? purchaseItems[0].purchaseRecordId || null
    : purchaseItems.length > 1
      ? null
      : legacyPurchaseId
  return {
    id: Number(row.id),
    syncKey: String(row.sync_key ?? ''),
    version: Math.max(1, Number(row.version ?? 1)),
    sortOrder: Math.max(0, Number(row.sort_order ?? 0)),
    date: String(row.date ?? ''),
    direction: String(row.direction ?? 'EXPENSE') === 'INCOME' ? 'INCOME' : 'EXPENSE',
    entryType: normalizeAccountEntryType(row.entry_type),
    expenseSubtype,
    purchaseRecordId,
    purchaseItems,
    trackingNumbers: db && expenseSubtype === 'LOGISTICS' ? readTrackingNumbers(db, Number(row.id)) : [],
    subject: String(row.subject ?? ''),
    paymentMethod: String(row.payment_method ?? ''),
    depositId: Number.isFinite(depositId) && depositId > 0 ? depositId : null,
    debtLedgerId: Number.isFinite(debtLedgerId) && debtLedgerId > 0 ? debtLedgerId : null,
    ...(linkedDebtReceipt ? { linkedDebtTransactionId: linkedDebtReceipt.id } : {}),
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
  if (data.expenseSubtype != null && !EXPENSE_SUBTYPES.some(item => item.value === data.expenseSubtype)) throw createValidationError('费用子类无效')
  const expenseSubtype = expenseSubtypeOf({ entryType: String(data.entryType), expenseSubtype: data.expenseSubtype as string })
  const hasRawPurchaseItems = Array.isArray(data.purchaseItems) && data.purchaseItems.length > 0
  if (entryType !== '费用' && (data.expenseSubtype != null || data.purchaseRecordId != null || hasRawPurchaseItems || (Array.isArray(data.trackingNumbers) && data.trackingNumbers.length))) throw createValidationError('非费用流水不能携带费用字段')
  if (data.trackingNumbers != null && !Array.isArray(data.trackingNumbers)) throw createValidationError('物流单号必须为列表')
  const trackingNumbers = ((data.trackingNumbers ?? []) as unknown[]).map(value => {
    if (typeof value !== 'string') throw createValidationError('物流单号无效')
    const number = normalizeTrackingNumber(value)
    if (trackingNumberIssue(number)) throw createValidationError(trackingNumberIssue(number))
    return number
  })
  if (trackingNumbers.length > 200 || new Set(trackingNumbers).size !== trackingNumbers.length) throw createValidationError('物流单号重复或数量超过200个')
  if (expenseSubtype !== 'LOGISTICS' && trackingNumbers.length) throw createValidationError('非物流费不能携带物流单号')
  if (expenseSubtype === 'LOGISTICS' && !trackingNumbers.length) throw createValidationError('请通过物流弹窗填写至少一个单号')

  let legacyPurchasePayment: { expectedPaymentVersion: number; warehouseId: number } | null = null
  if (data.purchasePayment != null) {
    if (typeof data.purchasePayment !== 'object' || Array.isArray(data.purchasePayment)) throw createValidationError('付款草稿格式无效')
    const value = data.purchasePayment as Record<string, unknown>
    legacyPurchasePayment = { expectedPaymentVersion: Number(value.expectedPaymentVersion), warehouseId: Number(value.warehouseId) }
    if (!Number.isSafeInteger(legacyPurchasePayment.expectedPaymentVersion) || legacyPurchasePayment.expectedPaymentVersion < 1 || !Number.isSafeInteger(legacyPurchasePayment.warehouseId) || legacyPurchasePayment.warehouseId < 1) throw createValidationError('付款来源版本或仓库无效')
  }

  let purchaseItems: NormalizedPurchaseItem[] = []
  if (data.purchaseItems != null && !Array.isArray(data.purchaseItems)) throw createValidationError('货款关联明细格式无效')
  if (expenseSubtype !== 'PURCHASE') {
    if (data.purchaseRecordId != null || hasRawPurchaseItems || legacyPurchasePayment != null) throw createValidationError('货款关联无效')
  } else if (hasRawPurchaseItems) {
    const rawList = data.purchaseItems as unknown[]
    if (rawList.length > 100) throw createValidationError('每笔货款最多关联100条调货记录')
    purchaseItems = rawList.map(raw => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw createValidationError('货款关联明细格式无效')
      const obj = raw as Record<string, unknown>
      const recordId = Number(obj.purchaseRecordId)
      const orderId = obj.purchaseOrderId == null ? undefined : Number(obj.purchaseOrderId)
      if (orderId !== undefined
        ? !Number.isSafeInteger(orderId) || orderId <= 0 || recordId !== 0
        : !Number.isSafeInteger(recordId) || recordId <= 0) throw createValidationError('货款关联无效')
      const rawAmount = Number(obj.amount)
      const itemCents = moneyToCents(obj.amount)
      if (!Number.isFinite(rawAmount) || itemCents === 0 || Math.abs(rawAmount * 100 - itemCents) > 0.00001) {
        throw createValidationError('货款金额必须有效且最多两位小数')
      }
      const verRaw = obj.expectedPaymentVersion ?? legacyPurchasePayment?.expectedPaymentVersion
      const whRaw = obj.warehouseId ?? legacyPurchasePayment?.warehouseId
      const ver = verRaw == null ? null : Number(verRaw)
      const wh = whRaw == null ? null : Number(whRaw)
      if (ver != null && (!Number.isSafeInteger(ver) || ver < 1)) throw createValidationError('付款来源版本无效')
      if (wh != null && (!Number.isSafeInteger(wh) || wh < 1)) throw createValidationError('付款来源仓库无效')
      const rawDiffReason = obj.diffReason == null ? '' : String(obj.diffReason).trim()
      if (rawDiffReason && !isPurchasePaymentDiffReason(rawDiffReason)) throw createValidationError('货款差异原因无效')
      const diffReason: PurchasePaymentDiffReason | '' = rawDiffReason ? rawDiffReason as PurchasePaymentDiffReason : ''
      const rawDiffNote = String(obj.diffNote ?? '').trim()
      if (rawDiffNote.length > 200) throw createValidationError('差异原因说明不能超过 200 个字符')
      if (diffReason === 'OTHER' && !rawDiffNote) throw createValidationError('选择「其他」差异原因时必须填写说明')
      const diffNote = diffReason === 'OTHER' ? rawDiffNote : ''
      return {
        purchaseRecordId: recordId,
        purchaseOrderId: orderId,
        amount: centsToMoney(itemCents),
        amountCents: itemCents,
        diffReason,
        diffNote,
        expectedPaymentVersion: ver,
        warehouseId: wh,
      }
    })
    if (new Set(purchaseItems.map(purchasePaymentItemKey)).size !== purchaseItems.length) throw createValidationError('同一调货记录或采购单不能重复关联')
    const sumCents = purchaseItems.reduce((sum, item) => sum + item.amountCents, 0)
    if (amountCents !== sumCents) throw createValidationError('货款合计金额与调货明细不一致')
  } else {
    const singleId = data.purchaseRecordId == null ? null : Number(data.purchaseRecordId)
    if (!singleId || !Number.isSafeInteger(singleId) || singleId <= 0) throw createValidationError('请选择需要关联的调货记录')
    if (!Number.isFinite(Number(data.amount)) || Math.abs(Number(data.amount) * 100 - amountCents) > 0.00001) throw createValidationError('货款金额必须有效且最多两位小数')
    purchaseItems = [{
      purchaseRecordId: singleId,
      amount: cleanAmount,
      amountCents,
      diffReason: '',
      diffNote: '',
      expectedPaymentVersion: legacyPurchasePayment?.expectedPaymentVersion ?? null,
      warehouseId: legacyPurchasePayment?.warehouseId ?? null,
    }]
  }

  const purchaseRecordId = purchaseItems.length === 1 ? purchaseItems[0].purchaseRecordId || null : null
  const purchasePayment = purchaseItems.length === 1 && purchaseItems[0].expectedPaymentVersion != null && purchaseItems[0].warehouseId != null
    ? { expectedPaymentVersion: purchaseItems[0].expectedPaymentVersion, warehouseId: purchaseItems[0].warehouseId }
    : legacyPurchasePayment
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
    expenseSubtype, purchaseRecordId, purchaseItems, trackingNumbers, purchasePayment,
    subject: expenseSubtype === 'LOGISTICS' ? formatTrackingSubject(trackingNumbers) : String(data.subject ?? '').trim(),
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
  if (text === '成本') return '费用'
  if (text === '定金') return '定金'
  if (text === '单据号') return '销售单'
  return ['费用', '成本', '销售单', '欠款入账', '其他'].includes(text) ? text : '费用'
}
