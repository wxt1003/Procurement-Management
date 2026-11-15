import { computed, ref, watch, type Ref } from 'vue'
import type { AccountEntryDraft, ExpenseSubtype, PurchaseRecord } from '../../types'
import type { EntryRow } from './types'
import { expenseSubtypeOf, formatTrackingSubject, normalizeTrackingNumber, trackingNumberIssue } from '../../domain/accountExpense'
import { getLogisticsPayments } from '../../services/accountService'
import { apiGet, ApiError } from '../../services/api'
import { getPurchasePaymentCandidates } from '../../services/purchaseService'
import { cloneValue, createAccountEntrySyncKey, createCommandId, isPurchasePaymentRow } from './entryRules'
import { moneyToCents, centsToMoney } from '../../utils/money'
import { errMsg } from '../../utils/errors'

export interface ExpenseDraftOptions {
  onSave: (entries: EntryRow[]) => void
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
  onClose: () => void
}
interface TrackingField { key: number; value: string; error: string; note: string; checking: boolean; token: number }
export function createAccountExpenses(deps: Deps) {
  const expenseKind = ref<ExpenseSubtype | null>(null), expenseBusy = ref(false), expenseLoading = ref(false), expenseError = ref('')
  const expenseTarget = ref<EntryRow | null>(null), expenseMethod = ref('')
  const expenseTracking = ref<TrackingField[]>([])
  const expenseCandidates = ref<PurchaseRecord[]>([]), expenseSelected = ref<Array<{record: PurchaseRecord, amount: number | null}>>([])
  const expenseSearch = ref(''), expenseStatus = ref<'all'|'in'|'out'>('all'), expenseSupplier = ref<string | null>(null)
  const expensePage = ref(1), expenseCandidateTotal = ref(0), expenseSuppliers = ref<string[]>([])
  const expenseCandidateError = ref(''), expensePendingRequest = ref<{entries: EntryRow[], commandId: string} | null>(null)
  let options: ExpenseDraftOptions | undefined, fieldKey = 0, session = 0, requestNumber = 0
  const expenseEditorVisible = computed(() => expenseKind.value !== null)
  const expenseLinked = computed(() => Boolean(expenseTarget.value && isPurchasePaymentRow(expenseTarget.value)))
  const expensePreview = computed(() => formatTrackingSubject(expenseTracking.value.map(field => normalizeTrackingNumber(field.value)).filter(Boolean)))
  const expensePaymentTotal = computed(() => centsToMoney(expenseSelected.value.filter(item => item.record.qty > 0).reduce((sum,item)=>sum+moneyToCents(item.amount ?? 0),0)))
  const expenseRefundTotal = computed(() => centsToMoney(expenseSelected.value.filter(item => item.record.qty < 0).reduce((sum,item)=>sum+moneyToCents(item.amount ?? 0),0)))
  const expensePages = computed(() => Math.max(1, Math.ceil(expenseCandidateTotal.value / 8)))
  const frozen = computed(() => expenseBusy.value || Boolean(expensePendingRequest.value))
  function addExpenseTracking(value = '') { expenseTracking.value.push({key:++fieldKey,value,error:'',note:'',checking:false,token:0}) }
  function changeExpenseTracking(field: TrackingField, value: string) {
    field.value=value;field.token++;field.error='';field.note='';field.checking=false;expenseError.value=''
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
      field.note=replaced.length?'原付款记录已在助手中标记删除或替换，将在同步时更新':'未发现其他付款记录';return true
    } catch(error) {
      if(session===currentSession&&field.token===token)field.error=`历史付款查询失败，请重试：${errMsg(error)}`
      return false
    } finally {if(session===currentSession&&field.token===token)field.checking=false}
  }
  async function loadExpenseCandidates() {
    if(expenseKind.value!=='PURCHASE'||expenseLinked.value)return
    const request=++requestNumber, currentSession=session
    expenseLoading.value=true;expenseCandidateError.value=''
    try {
      const data=await getPurchasePaymentCandidates({search:expenseSearch.value,supplierName:expenseSupplier.value??undefined,payStatus:0,qtyDirection:expenseStatus.value==='all'?undefined:expenseStatus.value,page:expensePage.value,pageSize:8})
      if(request!==requestNumber||currentSession!==session)return
      expenseCandidates.value=data.rows;expenseCandidateTotal.value=data.total;expenseSuppliers.value=data.suppliers
    } catch(error){if(request===requestNumber&&currentSession===session)expenseCandidateError.value=errMsg(error)}
    finally {if(request===requestNumber&&currentSession===session)expenseLoading.value=false}
  }
  function toggleExpensePurchase(record: PurchaseRecord) {
    const index=expenseSelected.value.findIndex(item=>item.record.id===record.id)
    if(index>=0)expenseSelected.value.splice(index,1)
    else expenseSelected.value.push({record,amount:Math.abs(record.subtotal)})
  }
  function closeExpenseEditor() {
    if(frozen.value){expenseError.value='请先重试并确认本次提交结果';return}
    session++;requestNumber++;expenseKind.value=null;options=undefined;deps.onClose()
  }
  async function openExpenseEditor(row: EntryRow, subtype: ExpenseSubtype, draftOptions?: ExpenseDraftOptions) {
    if(deps.readOnly.value||expenseEditorVisible.value)return
    if(subtype==='PURCHASE'&&!deps.canEditPurchase.value&&!isPurchasePaymentRow(row))throw new Error('需要编辑进货管理权限才能登记货款')
    session++;options=draftOptions;expenseKind.value=subtype;expenseBusy.value=true;expenseError.value='';expensePendingRequest.value=null
    try {
      if(!options)await deps.flush()
      expenseTarget.value=cloneValue((!options&&deps.rows.value.find(item=>item.syncKey===row.syncKey))||row)
      expenseMethod.value=row.paymentMethod||deps.paymentMethods.value[0]||''
      expenseTracking.value=[]
      if(subtype==='LOGISTICS') {
        (expenseSubtypeOf(row)==='LOGISTICS'&&row.trackingNumbers?.length?row.trackingNumbers:['']).forEach(number=>addExpenseTracking(number))
      } else {
        expenseSelected.value=[];expenseSearch.value='';expenseStatus.value='all';expenseSupplier.value=null;expensePage.value=1;expenseSuppliers.value=[]
        if(row.purchasePayment&&row.purchaseRecordId) {
          // A restored assistant draft keeps its expected version; fetching fresh candidates must not silently upgrade it.
          const record=await apiGet<PurchaseRecord>(`/api/purchases/${row.purchaseRecordId}`)
          expenseSelected.value=[{record:{...record,paymentVersion:row.purchasePayment.expectedPaymentVersion},amount:Math.abs(row.amount)}]
        }
        if(!expenseLinked.value) await loadExpenseCandidates()
      }
    } catch(error){expenseError.value=errMsg(error)}finally{expenseBusy.value=false}
  }
  async function saveExpenseEditor() {
    if(expenseBusy.value||!expenseTarget.value)return
    expenseBusy.value=true;expenseError.value=''
    try {
      const target=expenseTarget.value
      if(expenseKind.value==='LOGISTICS') {
        const checked=await Promise.all(expenseTracking.value.map(checkExpenseTracking))
        const numbers=expenseTracking.value.map(field=>normalizeTrackingNumber(field.value)).filter(Boolean)
        if(!numbers.length||numbers.length>200||checked.some(ok=>!ok))throw new Error('请检查物流单号，至少填写一条有效且未重复付款的单号')
        const draft:EntryRow={...cloneValue(target),entryType:'费用',expenseSubtype:'LOGISTICS',purchaseRecordId:null,purchasePayment:undefined,trackingNumbers:numbers,subject:formatTrackingSubject(numbers),depositId:null,linkedDeposit:undefined,debtLedgerId:null}
        if(options)options.onSave([draft]);else{const live=deps.rows.value.find(row=>row.syncKey===target.syncKey);if(!live)throw new Error('目标流水已不存在');Object.assign(live,draft);deps.changed()}
      } else {
        if(expenseLinked.value)return
        if(!expensePendingRequest.value) {
          if(!expenseSelected.value.length||expenseSelected.value.length>100)throw new Error('请选择1至100条调货记录')
          if(!expenseMethod.value)throw new Error('请选择收付款方式')
          const drafts=expenseSelected.value.map(({record,amount},index):EntryRow=>{
            if(amount==null||!Number.isFinite(amount)||moneyToCents(amount)<=0||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw new Error('每笔实际金额必须大于0，最多两位小数')
            if(localRows().some(row=>row.syncKey!==target.syncKey&&row.purchaseRecordId===record.id))throw new Error(`调货「${record.supplierName} / ${record.code} ${record.spec}」已在其他流水或助手草稿中关联`)
            const key=index===0?target.syncKey!:createAccountEntrySyncKey()
            return {...cloneValue(target),id:index===0?target.id:key,syncKey:key,version:index===0?target.version:0,date:target.date,entryType:'费用',expenseSubtype:'PURCHASE',purchaseRecordId:record.id,trackingNumbers:[],purchasePayment:{expectedPaymentVersion:record.paymentVersion??1,warehouseId:record.warehouseId??0},subject:`${record.supplierName} / ${record.code} ${record.spec}`,paymentMethod:expenseMethod.value,amount:centsToMoney(moneyToCents(amount))*(record.qty<0?1:-1),depositId:null,linkedDeposit:undefined,debtLedgerId:null}
          })
          if(options){options.onSave(drafts);expenseBusy.value=false;closeExpenseEditor();return}
          expensePendingRequest.value={entries:drafts,commandId:createCommandId()}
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
  watch([expenseSupplier,expenseStatus],()=>{expensePage.value=1;void loadExpenseCandidates()})
  watch(expensePage,()=>{void loadExpenseCandidates()})
  return {expenseKind,expenseEditorVisible,expenseBusy,expenseLoading,expenseError,expenseTarget,expenseMethod,expenseTracking,expenseCandidates,expenseSelected,expenseSearch,expenseStatus,expenseSupplier,expensePage,expenseCandidateTotal,expenseSuppliers,expenseCandidateError,expensePendingRequest,expenseLinked,expensePreview,expensePaymentTotal,expenseRefundTotal,expensePages,expenseFrozen:frozen,openExpenseEditor,closeExpenseEditor,saveExpenseEditor,addExpenseTracking,changeExpenseTracking,checkExpenseTracking,loadExpenseCandidates,toggleExpensePurchase}
}
