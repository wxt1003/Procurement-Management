import { computed, ref, watch, type Ref } from 'vue'
import type { AccountEntryDraft, ExpenseSubtype, PurchasePaymentItem, PurchaseRecord, PurchaseSupplierSummary } from '../../types'
import type { EntryRow } from './types'
import { expenseSubtypeOf, formatPurchaseSubject, formatTrackingSubject, normalizeTrackingNumber, trackingNumberIssue, purchasePaymentItemKey } from '../../domain/accountExpense'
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
  deletedSyncKeys?: string[]
}
interface Deps {
  readOnly: Readonly<Ref<boolean>>
  canEditPurchase: Readonly<Ref<boolean>>
  rows: Ref<EntryRow[]>
  paymentMethods: Ref<string[]>
  flush: () => Promise<void>
  changed: () => void
  commitPayments: (entries: AccountEntryDraft[], commandId: string) => Promise<void>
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
    payStatus: 1,
    paymentVersion: item.expectedPaymentVersion ?? row.purchasePayment?.expectedPaymentVersion ?? 1,
    payAmount: -item.amount,
    payDate: row.date,
    payMethod: row.paymentMethod,
    address: '',
    remark: '',
  }
}
export function createAccountExpenses(deps: Deps) {
  const expenseKind = ref<ExpenseSubtype | null>(null), expenseBusy = ref(false), expenseLoading = ref(false), expenseError = ref('')
  const expenseTarget = ref<EntryRow | null>(null), expenseMethod = ref('')
  const expenseTracking = ref<TrackingField[]>([])
  const expenseStep = ref<'supplier' | 'records'>('supplier')
  const expenseCandidates = ref<PurchaseRecord[]>([]), expenseSelected = ref<Array<{record: PurchaseRecord, amount: number | null}>>([])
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
      expenseCandidates.value=data.rows;expenseCandidateTotal.value=data.total;expenseSuppliers.value=data.suppliers
      expenseSupplierSummaries.value = data.supplierSummaries ?? data.suppliers.map(name => ({
        name, payCount: 0, refundCount: 0, payDue: 0, refundDue: 0, latestDate: '', totalCount: 0,
      }))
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
    else expenseSelected.value.push({record,amount:Math.abs(record.subtotal)})
    expenseError.value=''
  }
  function closeExpenseEditor() {
    if(frozen.value){expenseError.value='请先重试并确认本次提交结果';return}
    session++;requestNumber++;expenseKind.value=null;options=undefined;deps.onClose()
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
        expenseSelected.value=[];expenseSearch.value='';expenseStatus.value='all';expenseSupplier.value=null
        expenseSupplierSearch.value='';expensePendingSwitchSupplier.value=null;expensePage.value=1
        expenseSuppliers.value=[];expenseSupplierSummaries.value=[];expenseStep.value='supplier';expenseOwnedIds.value=[]
        const target = expenseTarget.value!
        if(target.purchaseItems?.length) {
          const items = await Promise.all(target.purchaseItems.map(async item => {
            const record = item.code && item.supplierName
              ? recordFromPurchaseItem(item, target)
              : { ...(await apiGet<PurchaseRecord>(`/api/purchases/${item.purchaseRecordId}`)), paymentVersion: item.expectedPaymentVersion ?? target.purchasePayment?.expectedPaymentVersion ?? 1 }
            return { record, amount: Math.abs(item.amount) }
          }))
          expenseSelected.value = items
          expenseOwnedIds.value = items.map(item => item.record.id)
          expenseSupplier.value = items[0]?.record.supplierName.trim() || null
          expenseStep.value = expenseSupplier.value ? 'records' : 'supplier'
        } else if(target.purchaseRecordId) {
          const record = await apiGet<PurchaseRecord>(`/api/purchases/${target.purchaseRecordId}`)
          const paymentVersion = target.purchasePayment?.expectedPaymentVersion ?? record.paymentVersion ?? 1
          expenseSelected.value = [{ record: { ...record, paymentVersion }, amount: Math.abs(target.amount) }]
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
        if(!expensePendingRequest.value) {
          if(!expenseSupplier.value)throw new Error('请先选择供应商，再勾选未付款或待退款记录')
          if(!expenseSelected.value.length||expenseSelected.value.length>100)throw new Error(expenseEditing.value?'请至少保留一条调货记录；如需全部取消，请点击左下角「撤销本笔货款」':'请选择 1 至 100 条调货记录')
          if(!expenseMethod.value)throw new Error('请选择收付款方式')
          const items: PurchasePaymentItem[] = expenseSelected.value.map(({record,amount}) => {
            if(amount==null||!Number.isFinite(amount)||moneyToCents(amount)<=0||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw new Error('每笔实际金额必须大于 0，最多两位小数')
            const sourceKey = purchasePaymentItemKey({ purchaseRecordId: record.purchaseOrderId ? 0 : record.id, purchaseOrderId: record.purchaseOrderId })
            if(localRows().some(row=>row.syncKey!==target.syncKey && ((!record.purchaseOrderId && row.purchaseRecordId===record.id) || row.purchaseItems?.some(it=>purchasePaymentItemKey(it)===sourceKey))))throw new Error(`货款「${record.supplierName} / ${record.code} ${record.spec}」已在其他流水或助手草稿中关联`)
            const signedAmount = centsToMoney(moneyToCents(amount))*(record.qty<0?1:-1)
            return {
              purchaseRecordId: record.purchaseOrderId ? 0 : record.id,
              purchaseOrderId: record.purchaseOrderId,
              amount: signedAmount,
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
        await deps.commitPayments(request.entries,request.commandId)
        expensePendingRequest.value=null
      }
      expenseBusy.value=false;closeExpenseEditor()
    } catch(error){
      if(error instanceof ApiError&&error.status>=400&&error.status<500)expensePendingRequest.value=null
      expenseError.value=errMsg(error)+(expensePendingRequest.value?'；提交结果尚未确认，请重试原请求。':'')
    } finally {expenseBusy.value=false}
  }
  async function revokeExpensePayment() {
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
    expenseStep,expenseCandidates,expenseSelected,expenseSearch,expenseStatus,expenseSupplier,expenseSupplierSearch,
    expensePendingSwitchSupplier,expensePage,expenseCandidateTotal,expenseSuppliers,expenseSupplierSummaries,
    filteredExpenseSuppliers,activeSupplierSummary,expenseOwnedIds,expenseCandidateError,expensePendingRequest,
    expenseEditing,expensePreview,expensePaymentTotal,expenseRefundTotal,expenseNetTotal,expensePages,expenseFrozen:frozen,
    openExpenseEditor,closeExpenseEditor,saveExpenseEditor,revokeExpensePayment,addExpenseTracking,changeExpenseTracking,
    checkExpenseTracking,commitExpenseTrackingInput,removeExpenseTracking,clearExpenseTracking,loadExpenseCandidates,toggleExpensePurchase,enterSupplierStep,enterSupplierRecords,
    pickExpenseSupplier,confirmSwitchExpenseSupplier,cancelSwitchExpenseSupplier,
  }
}
