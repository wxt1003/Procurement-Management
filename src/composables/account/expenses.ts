import { computed, ref, watch, type Ref } from 'vue'
import type { AccountEntryDraft, ExpenseSubtype, PurchasePaymentDiffReason, PurchasePaymentItem, PurchaseRecord, PurchaseSupplierSummary } from '../../types'
import type { EntryRow } from './types'
import {
  allowedPurchaseDiffReasons,
  expenseSubtypeOf,
  formatPurchaseSubject,
  formatTrackingSubject,
  isClosingPurchaseDiffReason,
  isPurchasePaymentDiffReason,
  normalizeTrackingNumber,
  purchasePaymentItemKey,
  trackingNumberIssue,
} from '../../domain/accountExpense'
import { getLogisticsPayments } from '../../services/accountService'
import { apiGet, ApiError } from '../../services/api'
import { getPurchasePaymentCandidates } from '../../services/purchaseService'
import { cloneValue, createCommandId } from './entryRules'
import { moneyToCents, centsToMoney } from '../../utils/money'
import { errMsg } from '../../utils/errors'

export interface ExpenseDraftOptions {
  onSave: (entries: EntryRow[]) => void
  onDelete?: (syncKey: string) => void
  getRows: () => EntryRow[]
  getBaselineRows?: () => EntryRow[]
  deletedSyncKeys?: string[]
}
export interface ExpenseSelectedItem {
  record: PurchaseRecord
  amount: number | null
  diffReason: PurchasePaymentDiffReason | ''
  diffNote: string
  /** 历史已保存且未填差异原因的差额记录：未改金额时不强制补选 */
  legacyNoReasonAmountCents: number | null
  noteTouched: boolean
}
interface Deps {
  readOnly: Readonly<Ref<boolean>>
  canEditPurchase: Readonly<Ref<boolean>>
  rows: Ref<EntryRow[]>
  paymentMethods: Ref<string[]>
  flush: () => Promise<void>
  changed: () => void
  commitPayments: (entries: AccountEntryDraft[], commandId: string) => Promise<boolean | void>
  revokePayment?: (row: EntryRow) => Promise<void>
  onClose: () => void
}
interface TrackingField { key: number; value: string; error: string; note: string; checking: boolean; token: number }
function recordFromPurchaseItem(item: PurchasePaymentItem, row: EntryRow): PurchaseRecord {
  return {
    id: item.purchaseOrderId ? -item.purchaseOrderId : item.purchaseRecordId,
    purchaseOrderId: item.purchaseOrderId,
    warehouseId: item.warehouseId ?? row.purchasePayment?.warehouseId ?? 0,
    date: item.date || row.date,
    goodsId: 0,
    code: item.code || '',
    spec: item.spec || '',
    unit: item.unit || '片',
    qty: item.qty ?? (item.amount > 0 ? -1 : 1),
    supplierId: 0,
    supplierName: item.supplierName || '',
    price: item.price ?? 0,
    subtotal: item.subtotal ?? 0,
    stockStatus: 0,
    submitStatus: 0,
    receivedQty: 0,
    submittedBy: 0,
    submittedAt: '',
    rejectReason: '',
    intendedLedgerId: null,
    payStatus: item.diffReason === 'PARTIAL_PAYMENT' ? 0 : 1,
    paymentVersion: item.expectedPaymentVersion ?? row.purchasePayment?.expectedPaymentVersion ?? 1,
    payAmount: item.orderPaidAmount ?? -item.amount,
    payDate: row.date,
    payMethod: row.paymentMethod,
    payDiffReason: isPurchasePaymentDiffReason(item.diffReason) ? item.diffReason : '',
    payDiffNote: item.diffReason === 'OTHER' ? String(item.diffNote ?? '').trim() : '',
    orderPayableAmount: item.orderPayableAmount,
    address: '',
    remark: '',
  }
}
export function expenseItemDiffCents(item: Pick<ExpenseSelectedItem, 'record' | 'amount'>): number | null {
  if (item.amount == null || !Number.isFinite(item.amount) || item.amount <= 0) return null
  return Math.round(item.amount * 100) - Math.round(Math.abs(item.record.subtotal) * 100)
}
export function isExpenseItemLegacyExempt(item: ExpenseSelectedItem): boolean {
  if (item.legacyNoReasonAmountCents == null || item.amount == null || !Number.isFinite(item.amount)) return false
  return Math.round(item.amount * 100) === item.legacyNoReasonAmountCents
}
export function createAccountExpenses(deps: Deps) {
  const expenseKind = ref<ExpenseSubtype | null>(null), expenseBusy = ref(false), expenseLoading = ref(false), expenseError = ref('')
  const expenseTarget = ref<EntryRow | null>(null), expenseMethod = ref('')
  const expenseTracking = ref<TrackingField[]>([])
  const expenseStep = ref<'supplier' | 'records'>('supplier')
  const expenseCandidates = ref<PurchaseRecord[]>([]), expenseSelected = ref<ExpenseSelectedItem[]>([])
  const expenseSubmitAttempted = ref(false)
  const expenseSearch = ref(''), expenseStatus = ref<'all'|'in'|'out'>('all'), expenseSupplier = ref<string | null>(null)
  const expenseSupplierSearch = ref(''), expensePendingSwitchSupplier = ref<string | null>(null)
  const expensePage = ref(1), expenseCandidateTotal = ref(0), expenseSuppliers = ref<string[]>([])
  const expenseSupplierSummaries = ref<PurchaseSupplierSummary[]>([])
  const expenseCandidateError = ref(''), expensePendingRequest = ref<{entries: EntryRow[], commandId: string} | null>(null)
  const expenseOwnedIds = ref<number[]>([])
  let options: ExpenseDraftOptions | undefined, fieldKey = 0, session = 0, requestNumber = 0, resettingFilters = false
  const createTrackingField = (value = ''): TrackingField => ({ key: ++fieldKey, value, error: '', note: '', checking: false, token: 0 })
  const expenseTrackingInput = ref<TrackingField>(createTrackingField(''))
  const expenseEditorVisible = computed(() => expenseKind.value !== null)
  const expenseEditing = computed(() => Boolean(expenseKind.value === 'PURCHASE' && expenseTarget.value && (expenseTarget.value.purchaseItems?.length || expenseTarget.value.purchaseRecordId)))
  const expenseTrackingPreviewChips = computed(() => {
    const chips = expenseTracking.value
      .map(field => ({
        key: `saved-${field.key}`,
        fieldKey: field.key,
        value: normalizeTrackingNumber(field.value),
        isDraft: false,
        error: field.error,
        note: field.note,
      }))
      .filter(chip => Boolean(chip.value))
    const input = expenseTrackingInput.value
    const draftValue = normalizeTrackingNumber(input.value)
    if (draftValue && !trackingNumberIssue(draftValue) && !chips.some(chip => chip.value === draftValue)) {
      chips.push({
        key: `draft-${input.key}`,
        fieldKey: input.key,
        value: draftValue,
        isDraft: true,
        error: input.error,
        note: input.note,
      })
    }
    return chips
  })
  const expensePreview = computed(() => formatTrackingSubject(expenseTrackingPreviewChips.value.map(chip => chip.value)))
  const expensePaymentTotal = computed(() => centsToMoney(expenseSelected.value.filter(item => item.record.qty > 0).reduce((sum,item)=>sum+moneyToCents(item.amount ?? 0),0)))
  const expenseRefundTotal = computed(() => centsToMoney(expenseSelected.value.filter(item => item.record.qty < 0).reduce((sum,item)=>sum+moneyToCents(item.amount ?? 0),0)))
  const expenseNetTotal = computed(() => centsToMoney(moneyToCents(expenseRefundTotal.value) - moneyToCents(expensePaymentTotal.value)))
  const expensePages = computed(() => Math.max(1, Math.ceil(expenseCandidateTotal.value / 8)))
  const filteredExpenseSuppliers = computed(() => {
    const q = expenseSupplierSearch.value.trim().toLowerCase()
    return q ? expenseSupplierSummaries.value.filter(item => item.name.toLowerCase().includes(q)) : expenseSupplierSummaries.value
  })
  const activeSupplierSummary = computed<PurchaseSupplierSummary>(() =>
    expenseSupplierSummaries.value.find(item => item.name === expenseSupplier.value) ?? {
      name: expenseSupplier.value ?? '', payCount: 0, refundCount: 0, payDue: 0, refundDue: 0, latestDate: '', totalCount: 0,
    },
  )
  const frozen = computed(() => expenseBusy.value || Boolean(expensePendingRequest.value))
  function addExpenseTracking(value = '') { expenseTracking.value.push(createTrackingField(value)) }
  function changeExpenseTracking(field: TrackingField, value: string) {
    field.value=value;field.token++;field.error='';field.note='';field.checking=false;expenseError.value=''
  }
  function removeExpenseTracking(key: number) {
    const idx = expenseTracking.value.findIndex(item => item.key === key)
    if (idx < 0) return
    const removed = normalizeTrackingNumber(expenseTracking.value[idx].value)
    expenseTracking.value.splice(idx, 1)
    expenseError.value = ''
    if (
      expenseTrackingInput.value.error === '本次输入的物流单号重复'
      && normalizeTrackingNumber(expenseTrackingInput.value.value) === removed
    ) {
      expenseTrackingInput.value.error = ''
    }
  }
  function clearExpenseTracking() {
    expenseTracking.value = []
    expenseTrackingInput.value = createTrackingField('')
    expenseError.value = ''
  }
  function localRows() { return options?.getRows() ?? deps.rows.value }
  function baselineRows() {
    if (!options) return deps.rows.value.filter(row => Boolean(row.version && !row.purchasePayment))
    if (options.getBaselineRows) return options.getBaselineRows()
    return options.getRows().filter(row => Boolean(row.version && !row.purchasePayment))
  }
  function orderPaidCentsInRow(row: EntryRow | undefined, orderId: number): number {
    if (!row?.purchaseItems?.length) return 0
    return row.purchaseItems
      .filter(it => it.purchaseOrderId === orderId)
      .reduce((sum, it) => sum + Math.abs(moneyToCents(it.amount)), 0)
  }
  function getOrderDraftContext(targetRow: EntryRow | null) {
    const active = localRows()
    const baseline = baselineRows()
    const baselineByKey = new Map(baseline.map(row => [String(row.syncKey ?? ''), row]))
    const activeByKey = new Map(active.map(row => [String(row.syncKey ?? ''), row]))
    const targetKey = String(targetRow?.syncKey ?? '')
    const targetBaseline = baselineByKey.get(targetKey)
    const targetInBaseline = Boolean(targetBaseline)
    const targetId = targetBaseline ? Number(targetBaseline.id ?? 0) : 0
    const targetActiveIndex = targetInBaseline ? -1 : active.findIndex(row => String(row.syncKey ?? '') === targetKey)
    const isBeforeTarget = (syncKey: string) => {
      if (syncKey === targetKey) return false
      const otherBaseline = baselineByKey.get(syncKey)
      if (targetInBaseline) {
        return Boolean(otherBaseline && Number(otherBaseline.id ?? 0) < targetId)
      }
      if (otherBaseline) return true
      const otherIndex = active.findIndex(row => String(row.syncKey ?? '') === syncKey)
      if (otherIndex < 0) return false
      return targetActiveIndex < 0 ? true : otherIndex < targetActiveIndex
    }
    const isAfterTarget = (syncKey: string) => syncKey !== targetKey && !isBeforeTarget(syncKey)
    const isRowItemClosing = (row: EntryRow, item: PurchasePaymentItem, recordPayStatus?: number): boolean => {
      if (isClosingPurchaseDiffReason(item.diffReason)) return true
      if (item.diffReason === 'PARTIAL_PAYMENT') return false
      const baseRow = baselineByKey.get(String(row.syncKey ?? ''))
      const baseMatch = baseRow?.purchaseItems?.find(it => purchasePaymentItemKey(it) === purchasePaymentItemKey(item))
      const isUnmodifiedPersisted = Boolean(
        row.version
        && !row.purchasePayment
        && (!options || (
          baseMatch
          && moneyToCents(baseMatch.amount) === moneyToCents(item.amount)
          && String(baseMatch.diffReason ?? '') === String(item.diffReason ?? '')
        )),
      )
      if (isUnmodifiedPersisted) return recordPayStatus === 1
      const draftDueCents = Math.abs(moneyToCents(item.subtotal ?? 0))
      const draftPaidCents = Math.abs(moneyToCents(item.amount))
      return draftDueCents > 0 && draftPaidCents >= draftDueCents
    }
    const allKeys = new Set<string>([...baselineByKey.keys(), ...activeByKey.keys()])
    const adjustOrderCandidate = (record: PurchaseRecord): { record: PurchaseRecord; closedByPrior: boolean } => {
      if (!options || !record.purchaseOrderId) return { record, closedByPrior: false }
      const orderId = record.purchaseOrderId
      const ownedByTargetBaseline = Boolean(targetBaseline && orderPaidCentsInRow(targetBaseline, orderId) > 0)
      let deltaCents = 0
      let closedByPrior = false
      for (const syncKey of allKeys) {
        if (syncKey === targetKey) continue
        const before = isBeforeTarget(syncKey)
        const baseRow = baselineByKey.get(syncKey)
        const activeRow = activeByKey.get(syncKey)
        const basePaid = orderPaidCentsInRow(baseRow, orderId)
        const activePaid = orderPaidCentsInRow(activeRow, orderId)
        if (ownedByTargetBaseline) {
          if (before) deltaCents += activePaid - basePaid
        } else {
          // Server due already deducted all baseline rows (basePaid); reflect edits/deletes on baseline rows
          // and add newly staged rows strictly before target.
          if (baseRow || before) deltaCents += activePaid - basePaid
        }
        if (before && activeRow) {
          const matched = activeRow.purchaseItems?.find(it => it.purchaseOrderId === orderId)
          if (matched && isRowItemClosing(activeRow, matched, record.payStatus)) {
            closedByPrior = true
          }
        }
      }
      if (deltaCents === 0 && !closedByPrior) return { record, closedByPrior: false }
      const nextDueCents = moneyToCents(record.subtotal) - deltaCents
      const nextPaidCents = Math.max(0, moneyToCents(record.payAmount ?? 0) + deltaCents)
      return {
        record: {
          ...record,
          subtotal: centsToMoney(nextDueCents),
          payAmount: centsToMoney(nextPaidCents),
          ...(nextDueCents <= 0 && !ownedByTargetBaseline ? { payStatus: 1 as const } : {}),
        },
        closedByPrior: closedByPrior || (!ownedByTargetBaseline && nextDueCents <= 0),
      }
    }
    return { active, baselineByKey, isBeforeTarget, isAfterTarget, isRowItemClosing, adjustOrderCandidate }
  }
  async function checkExpenseTracking(field: TrackingField): Promise<boolean> {
    const value=normalizeTrackingNumber(field.value);field.value=value
    const token=++field.token, currentSession=session
    field.error='';field.note=''
    if (!value) return true
    const issue=trackingNumberIssue(value)
    if (issue) {field.error=issue;return false}
    if (expenseTracking.value.some(other=>other.key!==field.key&&normalizeTrackingNumber(other.value)===value)) {field.error='本次输入的物流单号重复';return false}
    const draft=localRows().find(row=>row.syncKey!==expenseTarget.value?.syncKey && expenseSubtypeOf(row)==='LOGISTICS' && row.trackingNumbers?.some(number=>normalizeTrackingNumber(number)===value))
    field.checking=true
    try {
      const paid=await getLogisticsPayments(value,expenseTarget.value?.syncKey)
      if (session!==currentSession || field.token!==token || field.value!==value) return false
      const replaced = paid.filter(row => {
        if (!options) return false
        if (options.deletedSyncKeys?.includes(row.syncKey)) return true
        const desired = localRows().find(entry => entry.syncKey === row.syncKey)
        return desired && (expenseSubtypeOf(desired) !== 'LOGISTICS' || desired.amount >= 0 || !desired.trackingNumbers?.includes(value))
      })
      const match=paid.find(row=>!replaced.includes(row))
      if (match) {field.error=`该物流单号已付款 · ${match.date} / ${match.paymentMethod} / ${match.subject}`;return false}
      if (draft) {field.error=options?'对账助手中已有该单号的待同步记录':'本页已有该单号的待录入记录';return false}
      field.note=replaced.length?'原付款记录已在助手中标记删除或替换，将在同步时更新':'';return true
    } catch(error) {
      if(session===currentSession&&field.token===token)field.error=`历史付款查询失败，请重试：${errMsg(error)}`
      return false
    } finally {if(session===currentSession&&field.token===token)field.checking=false}
  }
  async function commitExpenseTrackingInput(): Promise<boolean> {
    const input = expenseTrackingInput.value
    if (!input.value.trim()) {
      input.error = '请先输入物流单号'
      return false
    }
    if (expenseTracking.value.length >= 200) {
      input.error = '每笔物流费最多登记 200 个单号'
      return false
    }
    if (!await checkExpenseTracking(input)) return false
    expenseTracking.value.push({
      key: ++fieldKey,
      value: input.value,
      error: '',
      note: input.note,
      checking: false,
      token: input.token,
    })
    expenseTrackingInput.value = createTrackingField('')
    return true
  }
  async function loadExpenseCandidates() {
    if(expenseKind.value!=='PURCHASE')return
    const request=++requestNumber, currentSession=session
    expenseLoading.value=true;expenseCandidateError.value=''
    try {
      const data=await getPurchasePaymentCandidates({
        search:expenseSearch.value,
        supplierName:expenseSupplier.value??undefined,
        includeEntrySyncKey:expenseEditing.value?expenseTarget.value?.syncKey:undefined,
        payStatus:0,
        qtyDirection:expenseStatus.value==='all'?undefined:expenseStatus.value,
        page:expensePage.value,
        pageSize:8,
      })
      if(request!==requestNumber||currentSession!==session)return
      const ctx = getOrderDraftContext(expenseTarget.value)
      const selectedOrderIds = new Set(expenseSelected.value.map(item => item.record.purchaseOrderId).filter((id): id is number => Boolean(id)))
      const adjustedRows: PurchaseRecord[] = []
      const removedBySupplier = new Map<string, { dueCents: number; count: number }>()
      const deltaBySupplier = new Map<string, number>()
      let excludedCount = 0
      for (const row of data.rows) {
        if (!options || !row.purchaseOrderId) {
          adjustedRows.push(row)
          continue
        }
        const { record: adjusted, closedByPrior } = ctx.adjustOrderCandidate(row)
        const isSelectedHere = selectedOrderIds.has(row.purchaseOrderId)
        const supplierKey = row.supplierName.trim()
        if (closedByPrior && !isSelectedHere) {
          excludedCount += 1
          const cur = removedBySupplier.get(supplierKey) ?? { dueCents: 0, count: 0 }
          cur.dueCents += Math.abs(moneyToCents(row.subtotal))
          cur.count += 1
          removedBySupplier.set(supplierKey, cur)
          continue
        }
        const dueDiffCents = moneyToCents(adjusted.subtotal) - moneyToCents(row.subtotal)
        if (dueDiffCents !== 0) {
          deltaBySupplier.set(supplierKey, (deltaBySupplier.get(supplierKey) ?? 0) + dueDiffCents)
        }
        adjustedRows.push(adjusted)
      }
      expenseCandidates.value = adjustedRows
      expenseCandidateTotal.value = Math.max(0, data.total - excludedCount)
      const rawSummaries = data.supplierSummaries ?? data.suppliers.map(name => ({
        name, payCount: 0, refundCount: 0, payDue: 0, refundDue: 0, latestDate: '', totalCount: 0,
      }))
      expenseSupplierSummaries.value = options
        ? rawSummaries.map(summary => {
            const removed = removedBySupplier.get(summary.name)
            const diffCents = deltaBySupplier.get(summary.name) ?? 0
            if (!removed && diffCents === 0) return summary
            const nextPayCount = Math.max(0, summary.payCount - (removed?.count ?? 0))
            const nextTotalCount = Math.max(0, summary.totalCount - (removed?.count ?? 0))
            const nextPayDueCents = Math.max(0, moneyToCents(summary.payDue) - (removed?.dueCents ?? 0) + diffCents)
            return {
              ...summary,
              payCount: nextPayCount,
              totalCount: nextTotalCount,
              payDue: centsToMoney(nextPayDueCents),
            }
          }).filter(summary => summary.totalCount > 0 || summary.name === expenseSupplier.value)
        : rawSummaries
      expenseSuppliers.value = expenseSupplierSummaries.value.map(summary => summary.name)
      // 对账助手重开草稿时，同步把右侧已选采购单的剩余应付对齐到最新草稿余额
      if (options && expenseSelected.value.length) {
        const byOrderId = new Map(adjustedRows.filter(r => r.purchaseOrderId).map(r => [r.purchaseOrderId!, r]))
        for (const selected of expenseSelected.value) {
          if (!selected.record.purchaseOrderId) continue
          const fresh = byOrderId.get(selected.record.purchaseOrderId)
          if (!fresh) continue
          selected.record = { ...selected.record, subtotal: fresh.subtotal, payAmount: fresh.payAmount }
          syncExpenseItemDiff(selected)
        }
      }
    } catch(error){if(request===requestNumber&&currentSession===session)expenseCandidateError.value=errMsg(error)}
    finally {if(request===requestNumber&&currentSession===session)expenseLoading.value=false}
  }
  function enterSupplierStep() {
    expenseStep.value='supplier';expensePendingSwitchSupplier.value=null;expenseError.value=''
  }
  function enterSupplierRecords(name: string) {
    resettingFilters = true
    expenseSupplier.value=name;expenseStep.value='records';expensePendingSwitchSupplier.value=null
    expensePage.value=1;expenseSearch.value='';expenseStatus.value='all';expenseError.value=''
    resettingFilters = false
    void loadExpenseCandidates()
  }
  function pickExpenseSupplier(name: string) {
    if(expenseSelected.value.length && expenseSupplier.value && expenseSupplier.value !== name) {
      expensePendingSwitchSupplier.value = name
      return
    }
    enterSupplierRecords(name)
  }
  function confirmSwitchExpenseSupplier() {
    if(!expensePendingSwitchSupplier.value) return
    const next = expensePendingSwitchSupplier.value
    expenseSelected.value = []
    expensePendingSwitchSupplier.value = null
    enterSupplierRecords(next)
  }
  function cancelSwitchExpenseSupplier() {
    expensePendingSwitchSupplier.value = null
  }
  function toggleExpensePurchase(record: PurchaseRecord) {
    const index=expenseSelected.value.findIndex(item=>item.record.id===record.id)
    if(index>=0)expenseSelected.value.splice(index,1)
    else expenseSelected.value.push({
      record,
      amount: Math.abs(record.subtotal),
      diffReason: '',
      diffNote: '',
      legacyNoReasonAmountCents: null,
      noteTouched: false,
    })
    expenseError.value=''
  }
  function syncExpenseItemDiff(item: ExpenseSelectedItem) {
    const diff = expenseItemDiffCents(item)
    if (diff == null || diff === 0) {
      item.diffReason = ''
      item.diffNote = ''
      item.noteTouched = false
      return
    }
    const allowed = allowedPurchaseDiffReasons({ isOrder: Boolean(item.record.purchaseOrderId), diffCents: diff })
    if (item.diffReason && !allowed.includes(item.diffReason)) {
      item.diffReason = ''
      item.diffNote = ''
      item.noteTouched = false
    } else if (item.diffReason !== 'OTHER') {
      item.diffNote = ''
    }
  }
  function setExpenseItemDiffReason(item: ExpenseSelectedItem, reason: PurchasePaymentDiffReason) {
    item.diffReason = reason
    if (reason !== 'OTHER') {
      item.diffNote = ''
      item.noteTouched = false
    }
    expenseError.value = ''
  }
  function restoreExpenseItemFullAmount(item: ExpenseSelectedItem) {
    item.amount = Math.abs(item.record.subtotal)
    item.diffReason = ''
    item.diffNote = ''
    item.noteTouched = false
    expenseError.value = ''
  }
  function closeExpenseEditor() {
    if(frozen.value){expenseError.value='请先重试并确认本次提交结果';return}
    session++;requestNumber++;expenseKind.value=null;expenseSubmitAttempted.value=false;options=undefined;deps.onClose()
  }
  async function openExpenseEditor(row: EntryRow, subtype: ExpenseSubtype, draftOptions?: ExpenseDraftOptions) {
    if(deps.readOnly.value||expenseEditorVisible.value)return
    const hasLinkedPurchase = Boolean(row.purchaseItems?.length || row.purchaseRecordId)
    if(subtype==='PURCHASE'&&!deps.canEditPurchase.value&&!hasLinkedPurchase)throw new Error('需要编辑进货管理权限才能登记货款')
    session++;options=draftOptions;expenseKind.value=subtype;expenseBusy.value=true;expenseError.value='';expensePendingRequest.value=null
    try {
      if(!options)await deps.flush()
      expenseTarget.value=cloneValue((!options&&deps.rows.value.find(item=>item.syncKey===row.syncKey))||row)
      expenseMethod.value=row.paymentMethod||deps.paymentMethods.value[0]||''
      expenseTracking.value=[]
      expenseTrackingInput.value=createTrackingField('')
      if(subtype==='LOGISTICS') {
        if(expenseSubtypeOf(row)==='LOGISTICS'&&row.trackingNumbers?.length) {
          row.trackingNumbers.forEach(number=>addExpenseTracking(number))
        }
      } else {
        resettingFilters = true
        expenseSelected.value=[];expenseSubmitAttempted.value=false;expenseSearch.value='';expenseStatus.value='all';expenseSupplier.value=null
        expenseSupplierSearch.value='';expensePendingSwitchSupplier.value=null;expensePage.value=1
        expenseSuppliers.value=[];expenseSupplierSummaries.value=[];expenseStep.value='supplier';expenseOwnedIds.value=[]
        const target = expenseTarget.value!
        const isPersistedEntry = Boolean(target.version && !target.purchasePayment)
        if(target.purchaseItems?.length) {
          const items = await Promise.all(target.purchaseItems.map(async item => {
            const record = item.code && item.supplierName
              ? recordFromPurchaseItem(item, target)
              : { ...(await apiGet<PurchaseRecord>(`/api/purchases/${item.purchaseRecordId}`)), paymentVersion: item.expectedPaymentVersion ?? target.purchasePayment?.expectedPaymentVersion ?? 1 }
            const absAmount = Math.abs(item.amount)
            const absCents = Math.abs(moneyToCents(item.amount))
            const dueCents = Math.abs(moneyToCents(record.subtotal))
            const diffReason: PurchasePaymentDiffReason | '' = isPurchasePaymentDiffReason(item.diffReason) ? item.diffReason : ''
            const diffNote = diffReason === 'OTHER' ? String(item.diffNote ?? '').trim() : ''
            const legacyNoReasonAmountCents = isPersistedEntry && !diffReason && absCents !== dueCents ? absCents : null
            return { record, amount: absAmount, diffReason, diffNote, legacyNoReasonAmountCents, noteTouched: false }
          }))
          expenseSelected.value = items
          expenseOwnedIds.value = items.map(item => item.record.id)
          expenseSupplier.value = items[0]?.record.supplierName.trim() || null
          expenseStep.value = expenseSupplier.value ? 'records' : 'supplier'
        } else if(target.purchaseRecordId) {
          const record = await apiGet<PurchaseRecord>(`/api/purchases/${target.purchaseRecordId}`)
          const paymentVersion = target.purchasePayment?.expectedPaymentVersion ?? record.paymentVersion ?? 1
          const absAmount = Math.abs(target.amount)
          const absCents = Math.abs(moneyToCents(target.amount))
          const dueCents = Math.abs(moneyToCents(record.subtotal))
          const diffReason: PurchasePaymentDiffReason | '' = isPurchasePaymentDiffReason(record.payDiffReason) ? record.payDiffReason : ''
          const diffNote = diffReason === 'OTHER' ? String(record.payDiffNote ?? '').trim() : ''
          const legacyNoReasonAmountCents = isPersistedEntry && !diffReason && absCents !== dueCents ? absCents : null
          expenseSelected.value = [{
            record: { ...record, paymentVersion },
            amount: absAmount,
            diffReason,
            diffNote,
            legacyNoReasonAmountCents,
            noteTouched: false,
          }]
          expenseOwnedIds.value = [record.id]
          expenseSupplier.value = record.supplierName.trim() || null
          expenseStep.value = expenseSupplier.value ? 'records' : 'supplier'
        }
        resettingFilters = false
        await loadExpenseCandidates()
      }
    } catch(error){resettingFilters=false;expenseError.value=errMsg(error)}finally{expenseBusy.value=false}
  }
  async function saveExpenseEditor() {
    if(expenseBusy.value||!expenseTarget.value)return
    if(deps.readOnly.value){expenseError.value='往日流水当前为只读，暂不可修改';return}
    expenseBusy.value=true;expenseError.value=''
    try {
      const target=expenseTarget.value
      if(expenseKind.value==='LOGISTICS') {
        if(expenseTrackingInput.value.value.trim()) {
          const committed = await commitExpenseTrackingInput()
          if(!committed) throw new Error(expenseTrackingInput.value.error || '请检查物流单号，至少填写一条有效且未重复付款的单号')
        }
        const checked=await Promise.all(expenseTracking.value.map(checkExpenseTracking))
        const numbers=expenseTracking.value.map(field=>normalizeTrackingNumber(field.value)).filter(Boolean)
        if(!numbers.length||numbers.length>200||checked.some(ok=>!ok)) {
          const firstError = expenseTracking.value.find(field=>field.error)?.error
          throw new Error(firstError || '请检查物流单号，至少填写一条有效且未重复付款的单号')
        }
        const draft:EntryRow={...cloneValue(target),entryType:'费用',expenseSubtype:'LOGISTICS',purchaseRecordId:null,purchaseItems:[],purchasePayment:undefined,trackingNumbers:numbers,subject:formatTrackingSubject(numbers),depositId:null,linkedDeposit:undefined,debtLedgerId:null}
        if(options)options.onSave([draft]);else{const live=deps.rows.value.find(row=>row.syncKey===target.syncKey);if(!live)throw new Error('目标流水已不存在');Object.assign(live,draft);deps.changed()}
      } else {
        if(!deps.canEditPurchase.value)throw new Error('需要编辑进货管理权限才能登记货款')
        expenseSubmitAttempted.value = true
        if(!expensePendingRequest.value) {
          if(!expenseSupplier.value)throw new Error('请先选择供应商，再勾选未付款或待退款记录')
          if(!expenseSelected.value.length||expenseSelected.value.length>100)throw new Error(expenseEditing.value?'请至少保留一条调货记录；如需全部取消，请点击左下角「撤销本笔货款」':'请选择 1 至 100 条调货记录')
          if(!expenseMethod.value)throw new Error('请选择收付款方式')
          const ctx = getOrderDraftContext(target)
          const items: PurchasePaymentItem[] = expenseSelected.value.map(selected => {
            const { record, amount } = selected
            if(amount==null||!Number.isFinite(amount)||moneyToCents(amount)<=0||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw new Error('每笔实际金额必须大于 0，最多两位小数')
            const sourceKey = purchasePaymentItemKey({ purchaseRecordId: record.purchaseOrderId ? 0 : record.id, purchaseOrderId: record.purchaseOrderId })
            syncExpenseItemDiff(selected)
            const diffCents = moneyToCents(amount) - Math.abs(moneyToCents(record.subtotal))
            const isOrder = Boolean(record.purchaseOrderId)
            const label = record.code || record.spec || '货款'
            let diffReason: PurchasePaymentDiffReason | '' = ''
            let diffNote = ''
            if (diffCents !== 0) {
              const allowed = allowedPurchaseDiffReasons({ isOrder, diffCents })
              const legacyExempt = isExpenseItemLegacyExempt(selected)
              if (!selected.diffReason) {
                if (!legacyExempt) throw new Error(`请为「${label}」选择差异原因`)
              } else if (!allowed.includes(selected.diffReason)) {
                throw new Error(`「${label}」所选差异原因不适用于当前金额差异`)
              } else {
                diffReason = selected.diffReason
                if (diffReason === 'OTHER') {
                  diffNote = selected.diffNote.trim()
                  if (!diffNote) throw new Error(`请填写「${label}」的差异原因说明`)
                  if (diffNote.length > 200) throw new Error(`「${label}」的差异原因说明不能超过 200 个字符`)
                }
              }
            }
            const thisOrderCloses = isOrder && (diffCents >= 0 || isClosingPurchaseDiffReason(diffReason))
            const conflictRow = ctx.active.find(row => {
              const otherKey = String(row.syncKey ?? '')
              if (otherKey === String(target.syncKey ?? '')) return false
              if (!record.purchaseOrderId) {
                return row.purchaseRecordId === record.id || row.purchaseItems?.some(it => purchasePaymentItemKey(it) === sourceKey)
              }
              const matched = row.purchaseItems?.find(it => purchasePaymentItemKey(it) === sourceKey)
              if (!matched) return false
              if (ctx.isBeforeTarget(otherKey)) {
                return ctx.isRowItemClosing(row, matched, record.payStatus)
              }
              // 排在当前流水之后的同单付款：若当前流水试图直接结清则拦截，保留分批付款时允许编辑
              return thisOrderCloses
            })
            if (conflictRow) {
              if (record.purchaseOrderId && ctx.isAfterTarget(String(conflictRow.syncKey ?? ''))) {
                throw new Error(`采购单「${record.code}」存在后续付款流水，请先调整或移除后续流水后再结清`)
              }
              throw new Error(`货款「${record.supplierName} / ${record.code} ${record.spec}」已在其他流水或助手草稿中关联`)
            }
            const signedAmount = centsToMoney(moneyToCents(amount))*(record.qty<0?1:-1)
            return {
              purchaseRecordId: record.purchaseOrderId ? 0 : record.id,
              purchaseOrderId: record.purchaseOrderId,
              amount: signedAmount,
              ...(diffReason ? { diffReason } : {}),
              ...(diffNote ? { diffNote } : {}),
              expectedPaymentVersion: record.paymentVersion ?? 1,
              warehouseId: record.warehouseId ?? 0,
              code: record.code,
              spec: record.spec,
              date: record.date,
              qty: record.qty,
              subtotal: record.subtotal,
              supplierName: record.supplierName,
              price: record.price,
              unit: record.unit,
              ...(record.orderPayableAmount == null ? {} : { orderPayableAmount: record.orderPayableAmount }),
              ...(record.purchaseOrderId ? { orderPaidAmount: Number(record.payAmount ?? 0) } : {}),
            }
          })
          const netCents = items.reduce((sum, item) => sum + moneyToCents(item.amount), 0)
          // Local drafts (new rows, non-PURCHASE conversions, or existing unsynced drafts) must not look server-settled before sync.
          const isDraftOnlyPurchase = Boolean(options && (!target.version || expenseSubtypeOf(target) !== 'PURCHASE' || target.purchasePayment))
          const draftPayment = isDraftOnlyPurchase
            ? { expectedPaymentVersion: items[0].expectedPaymentVersion ?? 1, warehouseId: items[0].warehouseId ?? 0 }
            : undefined
          const draft: EntryRow = {
            ...cloneValue(target),
            id: target.id ?? target.syncKey!,
            syncKey: target.syncKey!,
            version: target.version ?? 0,
            date: target.date,
            direction: netCents >= 0 ? 'INCOME' : 'EXPENSE',
            entryType: '费用',
            expenseSubtype: 'PURCHASE',
            purchaseRecordId: items.length === 1 ? items[0].purchaseRecordId || null : null,
            purchaseItems: items,
            purchasePayment: draftPayment,
            trackingNumbers: [],
            subject: formatPurchaseSubject(expenseSupplier.value, items),
            paymentMethod: expenseMethod.value,
            amount: centsToMoney(netCents),
            depositId: null,
            linkedDeposit: undefined,
            debtLedgerId: null,
          }
          if(options){options.onSave([draft]);expenseBusy.value=false;closeExpenseEditor();return}
          expensePendingRequest.value={entries:[draft],commandId:createCommandId()}
        }
        const request=expensePendingRequest.value!
        const committed = await deps.commitPayments(request.entries,request.commandId)
        expensePendingRequest.value=null
        if (committed === false) return
      }
      expenseBusy.value=false;closeExpenseEditor()
    } catch(error){
      if(error instanceof ApiError&&error.status>=400&&error.status<500)expensePendingRequest.value=null
      expenseError.value=errMsg(error)+(expensePendingRequest.value?'；提交结果尚未确认，请重试原请求。':'')
    } finally {expenseBusy.value=false}
  }
  async function revokeExpensePayment() {
    if (deps.readOnly.value) { expenseError.value = '往日流水当前为只读，暂不可修改'; return }
    if (!deps.canEditPurchase.value) { expenseError.value = '撤销货款需要编辑进货管理权限'; return }
    if(expenseBusy.value||!expenseTarget.value)return
    const target = expenseTarget.value
    if(options?.onDelete) {
      options.onDelete(String(target.syncKey ?? ''))
      closeExpenseEditor()
      return
    }
    if(!deps.revokePayment) return
    expenseBusy.value=true;expenseError.value=''
    try {
      await deps.revokePayment(target)
      expenseBusy.value=false
      closeExpenseEditor()
    } catch(error) {
      expenseError.value=errMsg(error)
    } finally {expenseBusy.value=false}
  }
  watch([expenseSupplier,expenseStatus],()=>{if(resettingFilters)return;expensePage.value=1;void loadExpenseCandidates()},{flush:'sync'})
  watch(expensePage,()=>{if(resettingFilters)return;void loadExpenseCandidates()},{flush:'sync'})
  return {
    expenseCanEditPurchase: deps.canEditPurchase,
    expenseKind,expenseEditorVisible,expenseBusy,expenseLoading,expenseError,expenseTarget,expenseMethod,expenseTracking,expenseTrackingInput,expenseTrackingPreviewChips,
    expenseStep,expenseCandidates,expenseSelected,expenseSubmitAttempted,expenseSearch,expenseStatus,expenseSupplier,expenseSupplierSearch,
    expensePendingSwitchSupplier,expensePage,expenseCandidateTotal,expenseSuppliers,expenseSupplierSummaries,
    filteredExpenseSuppliers,activeSupplierSummary,expenseOwnedIds,expenseCandidateError,expensePendingRequest,
    expenseEditing,expensePreview,expensePaymentTotal,expenseRefundTotal,expenseNetTotal,expensePages,expenseFrozen:frozen,
    openExpenseEditor,closeExpenseEditor,saveExpenseEditor,revokeExpensePayment,addExpenseTracking,changeExpenseTracking,
    checkExpenseTracking,commitExpenseTrackingInput,removeExpenseTracking,clearExpenseTracking,loadExpenseCandidates,toggleExpensePurchase,
    syncExpenseItemDiff,setExpenseItemDiffReason,restoreExpenseItemFullAmount,
    enterSupplierStep,enterSupplierRecords,
    pickExpenseSupplier,confirmSwitchExpenseSupplier,cancelSwitchExpenseSupplier,
  }
}
