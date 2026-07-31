<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, onActivated, onDeactivated, nextTick } from 'vue'
import { useToast } from 'primevue/usetoast'
import type { ToastMessageOptions } from 'primevue/toast'
import { useConfirm } from 'primevue/useconfirm'
import DataTable, { type DataTableRowContextMenuEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import ColumnGroup from 'primevue/columngroup'
import Row from 'primevue/row'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import Dialog from 'primevue/dialog'
import DatePicker from 'primevue/datepicker'
import Tag from 'primevue/tag'
import AutoComplete from 'primevue/autocomplete'
import { getPurchaseRecords, getDashboardStats, createPurchaseRecord, updatePurchaseRecord, deletePurchaseRecord, getPurchaseAddresses } from '../services/purchaseService'
import { searchByCode, createGoods, getGoodsUnits, getGoodsSpecs } from '../services/goodsService'
import { getSuppliers } from '../services/supplierService'
import { getPaymentMethods } from '../services/settingsService'
import GoodsPickerModal from '../components/purchase/GoodsPickerModal.vue'
import PurchasePaymentDialog from '../components/purchase/PurchasePaymentDialog.vue'
import GoodsFormModal from '../components/goods/GoodsFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import { downloadExcel as downloadExcelFile } from '../utils/excel'
import { errMsg } from '../utils/errors'
import type { PurchaseRecord, PurchaseFilters, Goods, StockStatus, QtyDirection, DashboardStats, Supplier } from '../types'

// ─── State ─────────────────────────────────────────────────────────────────
const records = ref<PurchaseRecord[]>([])
const stats = ref<DashboardStats | null>(null)
const total = ref(0)
const page = ref(1)
const pageSize = ref(25)
const loading = ref(false)
const exporting = ref(false)
const selected = ref<PurchaseRecord[]>([])
const purchaseCopyDialogVisible = ref(false)
const purchaseCopyRows = ref<PurchaseRecord[]>([])

const toast = useToast()
const PURCHASE_TOAST_LIFE = 3000
function showToast(message: ToastMessageOptions) {
  toast.add({ ...message, life: PURCHASE_TOAST_LIFE })
}
const confirm = useConfirm()

const SL = ['未入库', '已入库', '已打单'] as const

const STOCK_OPTIONS = [
  { label: '未入库',       value: 0 as StockStatus },
  { label: '已入库',       value: 1 as StockStatus },
  { label: '已打单',       value: 2 as StockStatus },
]
const PAY_OPTIONS = [
  { label: '未付款',       value: 0 as const },
  { label: '已付款',       value: 1 as const },
]
const QTY_OPTIONS = [
  { label: '显示进货（数量 > 0）', value: 'in'  as QtyDirection },
  { label: '显示退货（数量 < 0）', value: 'out' as QtyDirection },
]

const filters = reactive<{
  dateFrom: Date | null
  dateTo:   Date | null
  search:   string
  stockStatus: StockStatus | null
  payStatus:   0 | 1 | null
  supplierId:  number | null
  qtyDirection: QtyDirection | null
}>({
  dateFrom: null, dateTo: null, search: '',
  stockStatus: null, payStatus: null, supplierId: null, qtyDirection: null,
})


// Supplier options for filter dropdown
const suppliers = ref<Supplier[]>([])
const selectedSupplier = ref<Supplier | null>(null)
const supplierSuggestions = ref<Supplier[]>([])

// Translate legacy English supplier type values to Chinese labels
const SUPPLIER_TYPE_LABEL: Record<string, string> = {
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}
function supplierTypeLabel(type: string) {
  return SUPPLIER_TYPE_LABEL[type] ?? type
}

const SUPPLIER_TYPE_COLORS = [
  { background: '#e0f2fe', color: '#0369a1' },
  { background: '#fef3c7', color: '#b45309' },
  { background: '#d1fae5', color: '#047857' },
  { background: '#fce7f3', color: '#be185d' },
  { background: '#ede9fe', color: '#6d28d9' },
  { background: '#ccfbf1', color: '#0f766e' },
  { background: '#fee2e2', color: '#b91c1c' },
  { background: '#e0e7ff', color: '#4338ca' },
  { background: '#ecfccb', color: '#4d7c0f' },
  { background: '#ffedd5', color: '#c2410c' },
]

function supplierTypeStyle(type?: string | null) {
  const normalized = supplierTypeLabel(type ?? '').trim()
  if (!normalized) return { background: '#e2e8f0', color: '#64748b' }

  let hash = 0
  for (const char of normalized) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  }
  return SUPPLIER_TYPE_COLORS[hash % SUPPLIER_TYPE_COLORS.length]
}

function searchSupplierFilter(event: { query: string }) {
  const q = event.query.trim().toLowerCase()
  if (!q) {
    supplierSuggestions.value = suppliers.value.slice(0, 50)
    return
  }
  supplierSuggestions.value = suppliers.value.filter(s =>
    s.name.toLowerCase().includes(q) ||
    (s.address || '').toLowerCase().includes(q) ||
    (s.phone || '').includes(q)
  ).slice(0, 50)
}

function onFilterSupplierSelect(event: { value: Supplier }) {
  filters.supplierId = event.value.id
  applyFilters()
}

function onFilterSupplierClear() {
  filters.supplierId = null
  selectedSupplier.value = null
  applyFilters()
}

// ─── Address autocomplete (form input) ─────────────────────────────────────
const addressSuggestions = ref<string[]>([])

async function searchAddresses(event: { query: string }) {
  // AutoComplete in free-text mode passes the typed string as event.query.
  // Pull matching distinct addresses from existing purchase records.
  addressSuggestions.value = await getPurchaseAddresses(event.query)
}

// ─── Form ──────────────────────────────────────────────────────────────────
type FormState = {
  date: Date
  code: string
  goodsId: number | null
  spec: string
  specUnit: string
  unit: string
  supplierName: string
  supplierId: number | null
  qty: number | null
  price: number | null
  address: string
  remark: string
}

const form = reactive<FormState>({
  date: new Date(),
  code: '',
  goodsId: null,
  spec: '',
  specUnit: '',
  unit: '',
  supplierName: '',
  supplierId: null,
  qty: null,
  price: null,
  address: '',
  remark: '',
})

const supplierErr = ref(false)
const codeErr = ref(false)
const specErr = ref(false)
const unitErr = ref(false)
const priceErr = ref(false)
const editingRecord = ref<PurchaseRecord | null>(null)
const codeInput = ref<any>(null)
const qtyInput = ref<any>(null)
const priceInput = ref<any>(null)
const addressInput = ref<any>(null)
const remarkInput = ref<any>(null)
const subtotal = computed(() =>
  form.qty != null && form.price != null ? Number((form.qty * form.price).toFixed(2)) : null
)

function focusInput(inputRef: any) {
  const target = inputRef?.value
  const input = target?.$el?.querySelector?.('input')
    ?? target?.input
    ?? target?.$el
    ?? target
  input?.focus?.()
  input?.select?.()
}

function focusCodeInput() {
  nextTick(() => focusInput(codeInput))
}

function focusNextEntryInput(current: 'code' | 'qty' | 'price' | 'address' | 'remark') {
  if (current === 'code') focusInput(qtyInput)
  else if (current === 'qty') focusInput(priceInput)
  else if (current === 'price') focusInput(addressInput)
  else if (current === 'address') focusInput(remarkInput)
  else focusInput(codeInput)
}

async function onCodeEnter() {
  await onCodeInput()
  await nextTick()
  focusNextEntryInput('code')
}

// Autofill strip is shown once a goods item has been resolved
const hasAutofill = computed(() =>
  Boolean(form.supplierName || form.spec || form.specUnit || form.unit)
)

function formatSpecDisplay(spec: string, specUnit?: string | null) {
  const cleanSpec = String(spec ?? '').trim()
  const cleanUnit = String(specUnit ?? '').trim()
  if (!cleanSpec || !cleanUnit) return cleanSpec
  const escapedUnit = cleanUnit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`\\d+(?:\\.\\d+)?\\s*${escapedUnit}\\b`, 'i').test(cleanSpec)) return cleanSpec
  return cleanSpec.replace(/\d+(?:\.\d+)?/g, value => `${value}${cleanUnit}`)
}

// Tracks the last code that was successfully resolved against the goods catalog.
// Used to detect when the user types a code that hasn't been verified yet.
const verifiedCode = ref('')
const goodsLookupMiss = ref(false)

// Auto-clear field errors when user (or autofill) updates the value
watch(() => form.code, (newCode) => {
  codeErr.value = false
  goodsLookupMiss.value = false
  if (newCode.trim() !== verifiedCode.value) {
    // User is editing the code away from the last verified value —
    // drop the autofilled goods info so a fresh lookup is required before save.
    form.goodsId = null
    form.spec = ''
    form.specUnit = ''
    form.unit = ''
    form.supplierId = null
    form.supplierName = ''
    verifiedCode.value = ''
  }
})
watch(() => form.spec,         () => { specErr.value     = false })
watch(() => form.unit,         () => { unitErr.value     = false })
watch(() => form.supplierName, () => { supplierErr.value = false })
watch(() => form.price,        () => { priceErr.value    = false })

// ─── Goods picker modal ────────────────────────────────────────────────────
const pickerVisible = ref(false)
const pickerGoods = ref<Goods[]>([])

function fillGoods(g: Goods) {
  // Set verifiedCode first so the form.code watcher does not wipe the autofill
  verifiedCode.value = g.code
  form.goodsId = g.id
  form.code = g.code
  form.spec = g.spec
  form.specUnit = g.specUnit
  form.unit = g.unit
  form.supplierId = g.supplierId
  form.supplierName = g.supplierName
  form.price = g.price
  goodsLookupMiss.value = false
  supplierErr.value = false
}

function clearAutoFill() {
  form.goodsId = null
  form.spec = ''
  form.specUnit = ''
  form.unit = ''
  form.supplierId = null
  form.supplierName = ''
  form.price = null
  verifiedCode.value = ''
}

async function onCodeInput() {
  const code = form.code.trim()
  goodsLookupMiss.value = false
  if (!code) { clearAutoFill(); return }
  const results = await searchByCode(code)
  if (results.length === 1) {
    fillGoods(results[0])
  } else if (results.length > 1) {
    goodsLookupMiss.value = false
    pickerGoods.value = results
    pickerVisible.value = true
  } else {
    clearAutoFill()
    goodsLookupMiss.value = true
  }
}

function onPickerSelect(g: Goods) {
  fillGoods(g)
  pickerVisible.value = false
}

// ─── Reset / Save form ─────────────────────────────────────────────────────
function resetForm() {
  editingRecord.value = null
  form.date = new Date()
  form.supplierName = ''
  form.supplierId = null
  form.code = ''
  form.goodsId = null
  form.spec = ''
  form.specUnit = ''
  form.unit = ''
  form.price = null
  form.qty = null
  form.address = ''
  form.remark = ''
  verifiedCode.value = ''
  goodsLookupMiss.value = false
  supplierErr.value = false
  codeErr.value = false
  specErr.value = false
  unitErr.value = false
  priceErr.value = false
  focusCodeInput()
}

function dateToIso(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function isoToDate(value: string) {
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(y, (m || 1) - 1, d || 1)
  return Number.isNaN(date.getTime()) ? new Date() : date
}

function isRecordEditable(r: PurchaseRecord) {
  // Editing is only allowed before the record is stocked or paid.
  return r.stockStatus === 0 && r.payStatus === 0
}

function recordLockReason(r: PurchaseRecord) {
  const parts: string[] = []
  if (r.stockStatus !== 0) parts.push(SL[r.stockStatus] ?? '已入库')
  if (r.payStatus === 1) parts.push('已付款')
  return parts.join('、')
}

function openEdit(r: PurchaseRecord) {
  if (!isRecordEditable(r)) {
    showToast({
      severity: 'warn',
      summary: '该记录不可编辑',
      detail: `状态：${recordLockReason(r)}，请先撤销入库或付款`,
      life: 3500,
    })
    return
  }
  editingRecord.value = r
  form.date = isoToDate(r.date)
  // Mark the existing code as verified so editing other fields does not
  // accidentally invalidate the autofilled goods info.
  verifiedCode.value = r.code
  form.goodsId = r.goodsId
  form.code = r.code
  form.spec = r.spec
  form.specUnit = r.specUnit || ''
  form.unit = r.unit
  form.supplierId = r.supplierId
  form.supplierName = r.supplierName
  form.qty = r.qty
  form.price = r.price
  form.address = r.address
  form.remark = r.remark
  supplierErr.value = false
}

async function doSave() {
  // Guard: cannot save edits to a record that has since become non-editable
  // (e.g. another user/tab marked it stocked or paid).
  if (editingRecord.value && !isRecordEditable(editingRecord.value)) {
    showToast({
      severity: 'warn',
      summary: '该记录已不可编辑',
      detail: `状态：${recordLockReason(editingRecord.value)}`,
      life: 3500,
    })
    resetForm()
    return
  }

  // ── Validate required fields ──────────────────────────────────────────
  let hasError = false
  let codeUnverified = false

  const trimmedCode = form.code.trim()
  if (!trimmedCode) {
    codeErr.value = true
    hasError = true
  } else if (trimmedCode !== verifiedCode.value || !form.goodsId) {
    // The typed code has not been confirmed against the goods catalog.
    // Try a final silent lookup so users do not have to press Enter explicitly.
    const results = await searchByCode(trimmedCode)
    if (results.length === 1) {
      fillGoods(results[0])
    } else if (results.length > 1) {
      pickerGoods.value = results
      pickerVisible.value = true
      showToast({ severity: 'warn', summary: '请先选择商品', detail: '存在多个匹配编号，请在弹窗中选择', life: 3000 })
      return
    } else {
      codeErr.value = true
      codeUnverified = true
      hasError = true
    }
  }
  if (!form.spec.trim()) {
    specErr.value = true
    hasError = true
  }
  if (!form.unit.trim()) {
    unitErr.value = true
    hasError = true
  }
  if (!form.supplierName.trim()) {
    supplierErr.value = true
    hasError = true
  }
  if (form.qty == null || form.qty === 0) {
    hasError = true
  }
  if (form.price == null || form.price <= 0) {
    priceErr.value = true
    hasError = true
  }

  if (hasError) {
    if (codeUnverified) {
      showToast({
        severity: 'warn',
        summary: '编号未匹配到商品',
        detail: `「${trimmedCode}」不在商品库中，请检查编号或先在商品管理中创建`,
        life: 4000,
      })
      return
    }
    // Show a single toast pointing to the root cause
    const missing = [
      codeErr.value && '编号',
      specErr.value && '规格',
      unitErr.value && '单位',
      supplierErr.value && '供货商',
      (form.qty == null || form.qty === 0) && '数量（不能为0）',
      priceErr.value && '单价（必须大于0）',
    ].filter(Boolean).join('、')
    showToast({ severity: 'warn', summary: '请补全必填项', detail: `缺少：${missing}`, life: 3000 })
    return
  }

  // ── Build payload & save ──────────────────────────────────────────────
  const payload = {
    date: dateToIso(form.date),
    goodsId: form.goodsId ?? 0,
    code: form.code,
    spec: form.spec,
    unit: form.unit,
    qty: form.qty ?? 0,
    supplierId: form.supplierId ?? 0,
    supplierName: form.supplierName,
    price: form.price ?? 0,
    address: form.address,
    remark: form.remark,
  }
  try {
    if (editingRecord.value) {
      await updatePurchaseRecord(editingRecord.value.id, payload)
      showToast({ severity: 'success', summary: '已更新进货记录', detail: form.code, life: 2000 })
    } else {
      await createPurchaseRecord({
        ...payload,
        stockStatus: 0,
        payStatus: 0,
        payAmount: null,
        payDate: null,
        payMethod: null,
      })
      showToast({ severity: 'success', summary: '已新增进货记录', detail: form.code, life: 2000 })
    }
    resetForm()
    await loadRecords()
    focusCodeInput()
  } catch (error) {
    showToast({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 4000 })
  }
}

function removeRecord(r: PurchaseRecord) {
  confirm.require({
    message: `确认删除进货记录「${r.code} ${r.spec}」？`,
    header: '删除确认',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '删除',
    acceptClass: 'p-button-danger',
    accept: async () => {
      try {
        await deletePurchaseRecord(r.id)
        selected.value = selected.value.filter(item => item.id !== r.id)
        if (editingRecord.value?.id === r.id) resetForm()
        showToast({ severity: 'info', summary: '已删除', detail: r.code, life: 2000 })
        await loadRecords()
      } catch (error) {
        showToast({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 4000 })
      }
    },
  })
}

// ─── Inline status update ──────────────────────────────────────────────────
async function cycleStockStatus(r: PurchaseRecord) {
  const next = ((r.stockStatus + 1) % 3) as StockStatus
  await updatePurchaseRecord(r.id, { stockStatus: next })
  await loadRecords()
}

const paymentTarget = ref<PurchaseRecord | null>(null)
const paymentAmount = ref<number | null>(null)
const paymentDefaultAmount = ref<number>(0)
const paymentMethod = ref<string | null>(null)
const paymentMethods = ref<string[]>([])
const paymentErr = ref('')
const paymentSaving = ref(false)

// Return-style record (qty < 0 → subtotal < 0). The "payment" then represents
// money refunded by the supplier, so the amount must be negative.
const isReturnPayment = computed(() => paymentDefaultAmount.value < 0)
const paymentDefaultAbs = computed(() => Math.abs(paymentDefaultAmount.value))

const paymentExceeds = computed(() => {
  const v = paymentAmount.value
  if (v == null || !Number.isFinite(v)) return false
  // Compare absolute magnitudes so "exceeds" works for both purchase and return rows.
  // Use a small epsilon to avoid float-rounding false positives.
  return Math.abs(v) - paymentDefaultAbs.value > 0.005
})
const paymentOverage = computed(() =>
  paymentExceeds.value && paymentAmount.value != null
    ? Math.abs(paymentAmount.value) - paymentDefaultAbs.value
    : 0
)

async function cyclePayStatus(r: PurchaseRecord) {
  if (r.payStatus === 1) {
    // Confirm before reverting to unpaid to prevent accidental clicks
    confirm.require({
      message: `确认将「${r.code} ${r.spec}」的付款状态撤销为未付款？`,
      header: '撤销付款确认',
      icon: 'pi pi-exclamation-triangle',
      rejectLabel: '取消',
      acceptLabel: '确认撤销',
      acceptClass: 'p-button-danger',
      accept: async () => {
        await updatePurchaseRecord(r.id, { payStatus: 0, payAmount: null, payDate: null, payMethod: null })
        await loadRecords()
        showToast({ severity: 'info', summary: '已撤销付款', detail: r.code, life: 2000 })
      },
    })
    return
  }
  paymentTarget.value = r
  paymentDefaultAmount.value = Number(r.subtotal.toFixed(2))
  paymentAmount.value = paymentDefaultAmount.value
  paymentMethod.value = null
  paymentErr.value = ''
}

function closePaymentDialog() {
  if (paymentSaving.value) return
  paymentTarget.value = null
  paymentAmount.value = null
  paymentDefaultAmount.value = 0
  paymentMethod.value = null
  paymentErr.value = ''
}

function formatCurrency(v: number) {
  return v.toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' })
}

function formatSignedNumber(value: number, digits = 0) {
  const n = Number(value || 0)
  const formatted = Math.abs(n).toFixed(digits)
  return n < 0 ? `(${formatted})` : formatted
}

function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text)
  }

  const el = document.createElement('textarea')
  el.value = text
  el.setAttribute('readonly', '')
  el.style.position = 'fixed'
  el.style.opacity = '0'
  document.body.appendChild(el)
  el.select()
  document.execCommand('copy')
  document.body.removeChild(el)
  return Promise.resolve()
}

function purchaseQuantityCopyText(row: PurchaseRecord) {
  const amount = String(Number(row.qty || 0))
  const unit = String(row.unit || '').trim()
  return unit ? `${amount} ${unit}` : amount
}

function purchaseNoteCopyText(row: PurchaseRecord) {
  return [row.address, row.remark]
    .map(value => String(value || '').trim())
    .filter(Boolean)
    .join('\n')
}

async function copyPurchaseCell(value: unknown, label: string) {
  const text = String(value ?? '').trim()
  if (!text) return

  try {
    await copyTextToClipboard(text)
    showToast({ severity: 'success', summary: `${label}已复制`, detail: text })
  } catch (error) {
    showToast({ severity: 'error', summary: '复制失败', detail: errMsg(error) })
  }
}

function fillDefaultPaymentAmount() {
  paymentAmount.value = paymentDefaultAmount.value
  if (paymentErr.value) paymentErr.value = ''
}

function selectPaymentMethod(method: string) {
  paymentMethod.value = method
  paymentErr.value = ''
}

function onPaymentMethodKeydown(event: KeyboardEvent, method: string) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  if (!paymentMethods.value.length) return

  event.preventDefault()
  const currentIndex = paymentMethods.value.indexOf(method)
  const lastIndex = paymentMethods.value.length - 1
  let nextIndex = currentIndex >= 0 ? currentIndex : 0

  if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = lastIndex
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = nextIndex <= 0 ? lastIndex : nextIndex - 1
  else nextIndex = nextIndex >= lastIndex ? 0 : nextIndex + 1

  selectPaymentMethod(paymentMethods.value[nextIndex])
  nextTick(() => {
    const buttons = document.querySelectorAll<HTMLButtonElement>('.payment-method-tag')
    buttons[nextIndex]?.focus()
  })
}

async function confirmPayment() {
  if (!paymentTarget.value || paymentSaving.value) return
  const v = paymentAmount.value
  if (v == null || !Number.isFinite(v)) {
    paymentErr.value = '请输入有效的付款金额'
    return
  }
  // Sign check: return rows expect a refund (≤ 0), purchase rows expect a payment (≥ 0).
  if (isReturnPayment.value && v > 0) {
    paymentErr.value = '退货记录的付款金额应为 0 或负数（退款）'
    return
  }
  if (!isReturnPayment.value && v < 0) {
    paymentErr.value = '请输入 0 或正数的付款金额'
    return
  }
  if (!paymentMethod.value) {
    paymentErr.value = '请选择付款方式'
    return
  }

  // If the entered amount exceeds the record subtotal (in magnitude), double-check.
  if (paymentExceeds.value) {
    const overage = paymentOverage.value
    const verb = isReturnPayment.value ? '应退' : '应付'
    confirm.require({
      message: `输入金额 ${formatCurrency(v)} 高于${verb}金额 ${formatCurrency(paymentDefaultAmount.value)}，` +
               `多出 ${formatCurrency(overage)}，确认按此金额${isReturnPayment.value ? '退款' : '付款'}？`,
      header: `${isReturnPayment.value ? '退款' : '付款'}金额超出确认`,
      icon: 'pi pi-exclamation-triangle',
      rejectLabel: '再核对',
      acceptLabel: isReturnPayment.value ? '确认退款' : '确认付款',
      acceptClass: 'p-button-warning',
      accept: () => { void doConfirmPayment() },
    })
    return
  }

  await doConfirmPayment()
}

async function doConfirmPayment() {
  if (!paymentTarget.value || paymentSaving.value) return
  if (paymentAmount.value == null || !paymentMethod.value) return
  const now = new Date()
  paymentSaving.value = true
  paymentErr.value = ''
  try {
    await updatePurchaseRecord(paymentTarget.value.id, {
      payStatus: 1,
      payAmount: paymentAmount.value,
      payDate: dateToIso(now),
      payMethod: paymentMethod.value,
    })
    paymentSaving.value = false
    closePaymentDialog()
    await loadRecords()
    showToast({ severity: 'success', summary: '已设为已付款', life: 2000 })
  } catch (err: any) {
    paymentSaving.value = false
    paymentErr.value = err?.message || '保存失败，请重试'
  }
}

// ─── Loading & filtering ───────────────────────────────────────────────────
function buildRecordFilters(targetPage = page.value, targetPageSize = pageSize.value): PurchaseFilters {
  const clean: PurchaseFilters = { page: targetPage, pageSize: targetPageSize }
  if (filters.dateFrom) clean.dateFrom = dateToIso(filters.dateFrom)
  if (filters.dateTo)   clean.dateTo   = dateToIso(filters.dateTo)
  if (filters.stockStatus != null) clean.stockStatus = filters.stockStatus
  if (filters.payStatus   != null) clean.payStatus   = filters.payStatus
  if (filters.supplierId  != null) clean.supplierId  = filters.supplierId
  if (filters.qtyDirection != null) clean.qtyDirection = filters.qtyDirection
  if (filters.search.trim())       clean.search      = filters.search.trim()
  return clean
}

async function loadRecords() {
  loading.value = true
  try {
    const [result, s] = await Promise.all([
      getPurchaseRecords(buildRecordFilters()),
      getDashboardStats(),
    ])
    records.value = result.rows
    total.value = result.total
    stats.value = s
  } catch (e) {
    showToast({ severity: 'error', summary: 'Node API 连接异常', detail: e instanceof Error ? e.message : String(e), life: 4000 })
  } finally {
    loading.value = false
  }
}

function applyFilters() {
  page.value = 1
  loadRecords()
}

function onPageChange(p: number) {
  page.value = p
  loadRecords()
}

function onPageSizeChange(size: number) {
  pageSize.value = size
  page.value = 1
  loadRecords()
}

function resetFilters() {
  filters.dateFrom = null
  filters.dateTo = null
  filters.stockStatus = null
  filters.payStatus = null
  filters.supplierId = null
  filters.qtyDirection = null
  filters.search = ''
  selectedSupplier.value = null
  page.value = 1
  loadRecords()
}

// ─── Footer totals (current page only — server-paged) ──────────────────────
const totalQty = computed(() => records.value.reduce((s, r) => s + r.qty, 0))
const totalSub = computed(() => records.value.reduce((s, r) => s + r.subtotal, 0))
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

// ─── Excel export ──────────────────────────────────────────────────────────
function downloadExcel(rows: PurchaseRecord[]) {
  downloadExcelFile({
    filename: `purchase-records-${new Date().toISOString().slice(0, 10)}.xls`,
    headers: ['进货日期', '编号', '规格', '数量', '单位', '供货商', '单价', '小计', '入库状态', '付款状态', '付款金额', '付款日期', '客户地址', '备注'],
    rows,
    mapRow: row => [
      row.date,
      row.code,
      row.spec,
      row.qty,
      row.unit,
      row.supplierName,
      row.price,
      row.subtotal.toFixed(2),
      SL[row.stockStatus] ?? '',
      row.payStatus === 1 ? '已付款' : '未付款',
      row.payAmount != null ? row.payAmount.toFixed(2) : '',
      row.payDate ?? '',
      row.address,
      row.remark,
    ],
    cellClass: (_cell, index) => [6, 7, 10].includes(index) ? 'num' : 'text',
  })
}
async function exportExcel() {
  if (exporting.value) return
  exporting.value = true
  try {
    if (selected.value.length > 0) {
      downloadExcel(selected.value)
      showToast({ severity: 'success', summary: '导出成功', detail: `${selected.value.length} 条已选记录`, life: 2000 })
      return
    }
    const result = await getPurchaseRecords(buildRecordFilters(1, Math.max(total.value, pageSize.value)))
    if (result.rows.length === 0) {
      showToast({ severity: 'warn', summary: '没有可导出的进货记录', life: 2000 })
      return
    }
    downloadExcel(result.rows)
    showToast({ severity: 'success', summary: '导出成功', detail: `${result.rows.length} 条`, life: 2000 })
  } finally {
    exporting.value = false
  }
}

// ─── F1/F2 shortcuts ───────────────────────────────────────────────────────
function formatPurchaseCopySpec(row: PurchaseRecord) {
  return formatSpecDisplay(row.spec, row.specUnit).replace(/\s*mm\b/gi, '').trim()
}

function formatPurchaseClipboardRow(row: PurchaseRecord) {
  return [
    row.supplierName || '',
    row.code,
    formatPurchaseCopySpec(row),
    formatSignedNumber(row.qty),
    row.unit || '',
    Number(row.price || 0).toFixed(2),
  ].join(' | ')
}

function getPurchaseCopyRows() {
  return purchaseCopyRows.value.length > 0 ? purchaseCopyRows.value : selected.value
}

async function copySelectedPurchaseRows() {
  const rows = getPurchaseCopyRows()
  if (rows.length === 0) {
    showToast({ severity: 'warn', summary: '请先选择进货记录', life: 1600 })
    return
  }

  const text = rows.map(formatPurchaseClipboardRow).join('\n')
  try {
    await copyTextToClipboard(text)
    showToast({ severity: 'success', summary: '已复制为文本', detail: `${rows.length} 条记录`, life: 1800 })
  } catch (error) {
    showToast({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2500 })
  }
}

function buildPurchaseCopyImageBlob(rows: PurchaseRecord[]) {
  const headers = ['供货商', '编号', '规格', '数量', '单位', '单价']
  const body = rows.map(row => [
    row.supplierName || '',
    row.code,
    formatPurchaseCopySpec(row),
    formatSignedNumber(row.qty),
    row.unit || '',
    Number(row.price || 0).toFixed(2),
  ])

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.reject(new Error('无法创建图片'))

  const dpr = Math.max(1, window.devicePixelRatio || 1)
  const paddingX = 16
  const tablePadding = 18
  const headerHeight = 38
  const rowHeight = 36
  const font = '14px Microsoft YaHei, PingFang SC, Arial, sans-serif'
  const headerFont = '700 14px Microsoft YaHei, PingFang SC, Arial, sans-serif'
  const minWidths = [160, 120, 220, 92, 82, 96]

  ctx.font = font
  const colWidths = headers.map((header, index) => {
    const values = [header, ...body.map(row => row[index] || '')]
    const measured = Math.ceil(Math.max(...values.map(value => ctx.measureText(value).width)) + paddingX * 2)
    return Math.max(minWidths[index], measured)
  })

  const width = tablePadding * 2 + colWidths.reduce((sum, width) => sum + width, 0)
  const height = tablePadding * 2 + headerHeight + rowHeight * Math.max(1, body.length)
  canvas.width = Math.ceil(width * dpr)
  canvas.height = Math.ceil(height * dpr)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  ctx.scale(dpr, dpr)

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = '#d1d5db'
  ctx.lineWidth = 1

  let x = tablePadding
  const y = tablePadding
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(tablePadding, y, width - tablePadding * 2, headerHeight)
  ctx.font = headerFont
  ctx.fillStyle = '#111827'
  headers.forEach((header, index) => {
    ctx.fillText(header, x + paddingX, y + 24)
    x += colWidths[index]
  })

  ctx.font = font
  body.forEach((row, rowIndex) => {
    const rowY = y + headerHeight + rowIndex * rowHeight
    ctx.fillStyle = rowIndex % 2 === 0 ? '#ffffff' : '#f9fafb'
    ctx.fillRect(tablePadding, rowY, width - tablePadding * 2, rowHeight)
    ctx.fillStyle = '#1f2937'
    x = tablePadding
    row.forEach((value, index) => {
      ctx.fillText(value || '-', x + paddingX, rowY + 23)
      x += colWidths[index]
    })
  })

  x = tablePadding
  ctx.strokeStyle = '#d1d5db'
  ctx.strokeRect(tablePadding, y, width - tablePadding * 2, headerHeight + rowHeight * Math.max(1, body.length))
  for (const colWidth of colWidths.slice(0, -1)) {
    x += colWidth
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x, y + headerHeight + rowHeight * Math.max(1, body.length))
    ctx.stroke()
  }
  for (let i = 1; i <= body.length; i += 1) {
    const lineY = y + headerHeight + rowHeight * i
    ctx.beginPath()
    ctx.moveTo(tablePadding, lineY)
    ctx.lineTo(width - tablePadding, lineY)
    ctx.stroke()
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('生成图片失败'))
    }, 'image/png')
  })
}

async function copyPurchaseRowsAsImage() {
  const rows = getPurchaseCopyRows()
  if (rows.length === 0) {
    showToast({ severity: 'warn', summary: '请先选择进货记录', life: 1600 })
    return
  }
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    showToast({ severity: 'error', summary: '当前环境不支持复制图片', life: 2600 })
    return
  }

  try {
    const blob = await buildPurchaseCopyImageBlob(rows)
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    showToast({ severity: 'success', summary: '已复制为图片', detail: `${rows.length} 条记录`, life: 1800 })
  } catch (error) {
    showToast({ severity: 'error', summary: '复制图片失败', detail: errMsg(error), life: 3000 })
  }
}

function openPurchaseCopyDialog() {
  if (selected.value.length === 0) {
    showToast({ severity: 'warn', summary: '请先选择进货记录', life: 1800 })
    return
  }
  purchaseCopyRows.value = selected.value.slice()
  purchaseCopyDialogVisible.value = true
}

function onPurchaseRowContextMenu(event: DataTableRowContextMenuEvent) {
  event.originalEvent.preventDefault()
  openPurchaseCopyDialog()
}

async function onPurchaseShortcut(e: KeyboardEvent) {
  // Don't fire while any modal is open (payment / picker / quick-add)
  if (paymentTarget.value || pickerVisible.value || quickAddVisible.value || purchaseCopyDialogVisible.value) return
  if (e.key !== 'F1' && e.key !== 'F2') return
  e.preventDefault()
  // Force the focused input to commit its pending value to v-model.
  // PrimeVue's InputNumber only updates v-model on input/blur, so pressing F1
  // while still inside the field would otherwise save stale data.
  const active = document.activeElement
  if (active instanceof HTMLElement && typeof active.blur === 'function') {
    active.blur()
  }
  await nextTick()
  if (e.key === 'F1') doSave()
  else if (e.key === 'F2') resetForm()
}

async function loadSuppliers() {
  try {
    suppliers.value = await getSuppliers()
  } catch {
    suppliers.value = []
  }
}

// ─── Quick-add goods modal ─────────────────────────────────────────────────
const quickAddVisible = ref(false)
const goodsUnits = ref<string[]>([])
const goodsSpecs = ref<string[]>([])
const quickAddPrefill = ref<Goods | null>(null)

function openQuickAddGoods() {
  // Pre-fill with current code so the user doesn't have to re-type it
  const code = form.code.trim()
  if (code) {
    quickAddPrefill.value = { id: 0, code, brand: '', spec: '', specUnit: '', unit: '', supplierId: 0, supplierName: '', price: 0, remark: '' }
  } else {
    quickAddPrefill.value = null
  }
  quickAddVisible.value = true
}

async function loadGoodsMeta() {
  const [units, specs] = await Promise.all([getGoodsUnits(), getGoodsSpecs()])
  goodsUnits.value = units
  goodsSpecs.value = specs
}

async function onQuickAddSave(data: { code: string; brand: string; spec: string; specUnit: string; unit: string; supplierId: number; supplierName: string; price: number; remark: string }) {
  try {
    const created = await createGoods({
      code: data.code,
      brand: data.brand,
      spec: data.spec,
      specUnit: data.specUnit,
      unit: data.unit,
      supplierId: data.supplierId,
      supplierName: data.supplierName,
      price: data.price,
      remark: data.remark,
    })
    quickAddVisible.value = false
    // Auto-fill the purchase form with the newly created goods
    fillGoods(created)
    showToast({ severity: 'success', summary: '商品已创建', detail: `${created.code} ${created.spec}`, life: 2500 })
  } catch (error) {
    showToast({ severity: 'error', summary: '创建商品失败', detail: errMsg(error), life: 4000 })
  }
}

async function loadPaymentMethodOptions() {
  paymentMethods.value = await getPaymentMethods()
}

let purchaseShortcutActive = false

function enablePurchaseShortcut() {
  if (purchaseShortcutActive) return
  window.addEventListener('keydown', onPurchaseShortcut)
  purchaseShortcutActive = true
}

function disablePurchaseShortcut() {
  if (!purchaseShortcutActive) return
  window.removeEventListener('keydown', onPurchaseShortcut)
  purchaseShortcutActive = false
}

onMounted(() => {
  loadRecords()
  loadSuppliers()
  loadGoodsMeta()
  loadPaymentMethodOptions()
  focusCodeInput()
})

onActivated(() => {
  enablePurchaseShortcut()
  focusCodeInput()
})

onDeactivated(disablePurchaseShortcut)
onBeforeUnmount(disablePurchaseShortcut)
</script>

<template>
  <div class="purchase-page">
    <div class="kpi-row">
      <div class="kpi-item c-primary">
        <span class="kpi-lbl">本月进货</span>
        <span class="kpi-val">¥{{ stats?.monthlyAmount?.toLocaleString() ?? '—' }}</span>
        <p>扣除退货的本月进货总金额</p>
        <i class="ti ti-shopping-cart"></i>
      </div>
      <div class="kpi-item c-warn">
        <span class="kpi-lbl">未入库</span>
        <span class="kpi-val">{{ stats?.unstockedCount ?? '—' }}</span>
        <p>所有未入库的进货记录</p>
        <i class="ti ti-package-off"></i>
      </div>
      <div class="kpi-item c-warn">
        <span class="kpi-lbl">未开票</span>
        <span class="kpi-val">{{ stats?.uninvoicedCount ?? '—' }}</span>
        <p>已入库未开票的进货记录数</p>
        <i class="ti ti-receipt-off"></i>
      </div>
      <div class="kpi-item c-danger is-priority">
        <span class="kpi-lbl">未付款（{{ stats?.unpaidSupplierCount ?? 0 }}家）</span>
        <span class="kpi-val">¥{{ stats?.unpaidAmount?.toLocaleString() ?? '—' }}</span>
        <p>截止当前所有未付款的金额</p>
        <i class="ti ti-cash-off"></i>
      </div>
      <div class="kpi-item">
        <span class="kpi-lbl">总记录（本月{{ stats?.monthlyRecords ?? 0 }}）</span>
        <span class="kpi-val">{{ stats?.totalRecords ?? '—' }}</span>
        <p>当月的所有进货、退货记录条目</p>
        <i class="ti ti-list-check"></i>
      </div>
    </div>

    <div class="purchase-content-grid">
      <section class="form-panel">
        <header class="form-panel-hd">
          <div class="panel-title-wrap">
            <i class="ti ti-plus"></i>
            <span class="form-panel-title">{{ editingRecord ? '编辑进货记录' : '新增进货记录' }}</span>
          </div>
          <span v-if="editingRecord" class="entry-edit-pill" role="status" aria-live="polite">
            <i class="ti ti-pencil"></i>
            <span>正在编辑</span>
            <span class="entry-edit-pill-meta">{{ editingRecord.date }} · {{ editingRecord.code }}</span>
          </span>
          <span class="form-panel-hint">
            <span><kbd>F1</kbd> 保存</span>
            <span><kbd>F2</kbd> 清空</span>
          </span>
        </header>

        <div class="entry-form">
          <div class="entry-main">
            <div class="entry-row">
              <div class="entry-field f-date">
                <label class="entry-label">进货时间</label>
                <DatePicker v-model="form.date" date-format="yy/mm/dd" show-icon icon-display="input" class="entry-input" />
              </div>
              <div class="entry-field f-code">
                <label class="entry-label is-req">商品编号</label>
                <div class="entry-code-wrap" :class="{ 'is-invalid': codeErr }">
                  <InputText ref="codeInput" v-model="form.code" placeholder="输入商品编号 回车查询..." class="entry-code-input" @keydown.enter.prevent="onCodeEnter" />
                  <button type="button" class="entry-code-btn" v-tooltip.top="'回车或点击自动查询'" @click="onCodeInput">
                    <i class="ti ti-bolt"></i>
                    <span>查询</span>
                  </button>
                  <button type="button" class="entry-code-btn entry-code-add-btn" v-tooltip.top="'快速新增商品'" @click="openQuickAddGoods">
                    <i class="ti ti-plus"></i>
                    <span>新增</span>
                  </button>
                </div>
              </div>
              <div class="entry-field f-qty">
                <label class="entry-label is-req">数量</label>
                <InputNumber ref="qtyInput" v-model="form.qty" :allow-empty="true" placeholder="0" class="entry-input" @keydown.enter.prevent="focusNextEntryInput('qty')" />
              </div>
              <div class="entry-field f-price">
                <label class="entry-label is-req">单价</label>
                <InputNumber ref="priceInput" v-model="form.price" :min="0" :allow-empty="true" :max-fraction-digits="2"
                             mode="currency" currency="CNY" locale="zh-CN" placeholder="¥0.00"
                             :class="['entry-input', { 'p-invalid': priceErr }]"
                             @keydown.enter.prevent="focusNextEntryInput('price')" />
              </div>
            </div>

            <div class="entry-autofill" :class="{ 'is-empty': !hasAutofill && !goodsLookupMiss, 'is-miss': goodsLookupMiss, 'is-invalid': supplierErr || specErr || unitErr }">
              <template v-if="hasAutofill">
                <span class="entry-autofill-label">
                  <i class="ti ti-sparkles"></i>识别信息
                </span>
                <span v-if="form.supplierName" class="entry-chip is-supplier"
                      :class="{ 'is-invalid': supplierErr }"
                      v-tooltip.top="form.supplierName"
                      :aria-label="`供货商：${form.supplierName}`">
                  <i class="ti ti-building-store"></i>{{ form.supplierName }}
                </span>
                <span v-if="form.supplierName && (form.spec || form.unit)" class="entry-autofill-divider" aria-hidden="true"></span>
                <span v-if="form.spec" class="entry-chip" :class="{ 'is-invalid': specErr }">
                  <i class="ti ti-ruler-measure"></i>{{ formatSpecDisplay(form.spec, form.specUnit) }}
                </span>
                <span v-if="form.spec && form.unit" class="entry-autofill-divider" aria-hidden="true"></span>
                <span v-if="form.unit" class="entry-chip is-unit" :class="{ 'is-invalid': unitErr }">
                  <i class="ti ti-package"></i>{{ form.unit }}
                </span>
                <button type="button" class="entry-autofill-add-link" @click="openQuickAddGoods">
                  信息不正确？点击新增
                </button>
              </template>
              <span v-else-if="goodsLookupMiss" class="entry-autofill-miss">
                <i class="ti ti-alert-triangle"></i>
                未匹配到商品编号「{{ form.code.trim() }}」，请检查编号或点击“新增”创建商品档案
              </span>
              <span v-else class="entry-autofill-hint">
                <i class="ti ti-info-circle"></i>输入编号回车后将在此显示商品信息（供货商、规格、单位）
              </span>
            </div>

            <div class="entry-row entry-row-secondary">
              <div class="entry-field f-address">
                <label class="entry-label">收货地址</label>
                <AutoComplete
                  ref="addressInput"
                  v-model="form.address"
                  :suggestions="addressSuggestions"
                  placeholder="收货地址（可选）"
                  class="entry-input entry-address"
                  dropdown
                  :input-style="{ width: '100%' }"
                  empty-search-message="无匹配地址"
                  @complete="searchAddresses"
                  @keydown.enter.prevent="focusNextEntryInput('address')"
                />
              </div>
              <div class="entry-field f-remark">
                <label class="entry-label">备注</label>
                <InputText ref="remarkInput" v-model="form.remark" placeholder="添加备注信息（可选）" class="entry-input" @keydown.enter.prevent="focusNextEntryInput('remark')" />
              </div>
            </div>
          </div>

          <aside class="entry-aside">
            <div class="entry-field entry-subtotal">
              <div class="entry-subtotal-box">
                <span class="entry-subtotal-label">小计金额</span>
                <span class="entry-subtotal-value">{{ subtotal != null ? `¥${subtotal.toFixed(2)}` : '¥0.00' }}</span>
              </div>
            </div>
            <button type="button" class="entry-action-btn entry-commit-btn" @click="doSave">
              <i class="ti ti-device-floppy"></i>
              <span>{{ editingRecord ? '更新记录' : '保存记录' }}</span>
              <kbd class="entry-action-kbd">F1</kbd>
            </button>
            <button type="button" class="entry-action-btn entry-reset-btn" v-tooltip.bottom="editingRecord ? '取消编辑 (F2)' : '重置表单 (F2)'" @click="resetForm">
              <i class="ti ti-refresh"></i>
              <span>{{ editingRecord ? '取消编辑' : '重置表单' }}</span>
              <kbd class="entry-action-kbd">F2</kbd>
            </button>
          </aside>
        </div>
      </section>

      <aside class="filter-panel">
        <header class="filter-panel-hd">
          <div class="panel-title-wrap">
            <i class="ti ti-filter"></i>
            <span>筛选与查询</span>
          </div>
          <Button
            :icon="exporting ? 'pi pi-spinner pi-spin' : 'ti ti-file-spreadsheet'"
            :label="selected.length ? `导出已选(${selected.length})` : '导出'"
            size="small" severity="secondary" outlined
            :disabled="exporting || total === 0"
            @click="exportExcel"
          />
        </header>
        <div class="filter-grid">
          <InputText v-model="filters.search" class="filter-input filter-span"
                     placeholder="编号 / 规格 / 供货商…" @keyup.enter="applyFilters" />
          <AutoComplete
            v-model="selectedSupplier"
            :suggestions="supplierSuggestions"
            option-label="name"
            placeholder="全部供货商"
            force-selection
            dropdown
            empty-search-message="未找到匹配的供货商"
            class="pv-supplier-filter filter-span"
            :input-style="{ width: '100%' }"
            @complete="searchSupplierFilter"
            @item-select="onFilterSupplierSelect"
            @clear="onFilterSupplierClear"
          >
            <template #option="{ option }">
              <div class="supplier-option">
                <div class="supplier-option-main">
                  <span class="supplier-option-name">{{ option.name }}</span>
                  <Tag
                    v-if="option.type"
                    :value="supplierTypeLabel(option.type)"
                    severity="secondary"
                    class="supplier-option-tag"
                  />
                </div>
                <div v-if="option.address || option.phone" class="supplier-option-meta">
                  <span v-if="option.address"><i class="ti ti-map-pin"></i>{{ option.address }}</span>
                  <span v-if="option.phone"><i class="ti ti-phone"></i>{{ option.phone }}</span>
                </div>
              </div>
            </template>
          </AutoComplete>
          <div class="filter-field">
            <label class="entry-label">起始日期</label>
            <DatePicker v-model="filters.dateFrom" date-format="yy-mm-dd" show-icon icon-display="input"
                        class="filter-input" placeholder="起" @date-select="applyFilters" @clear="applyFilters" />
          </div>
          <div class="filter-field">
            <label class="entry-label">结束日期</label>
            <DatePicker v-model="filters.dateTo" date-format="yy-mm-dd" show-icon icon-display="input"
                        class="filter-input" placeholder="止" @date-select="applyFilters" @clear="applyFilters" />
          </div>
          <Select v-model="filters.stockStatus" :options="STOCK_OPTIONS" option-label="label" option-value="value"
                  placeholder="全部入库状态" show-clear class="filter-input" @change="applyFilters" />
          <Select v-model="filters.payStatus" :options="PAY_OPTIONS" option-label="label" option-value="value"
                  placeholder="全部付款状态" show-clear class="filter-input" @change="applyFilters" />
          <Select v-model="filters.qtyDirection" :options="QTY_OPTIONS" option-label="label" option-value="value"
                  placeholder="进货 or 退货" show-clear class="filter-input filter-span" @change="applyFilters" />
          <div class="filter-actions filter-span">
            <Button icon="ti ti-search" label="立即查询" @click="applyFilters" />
            <Button icon="ti ti-refresh" label="重置筛选" severity="secondary" outlined @click="resetFilters" />
          </div>
        </div>
      </aside>
    </div>

    <div class="pv-table-wrap">
    <DataTable
      v-model:selection="selected"
      :value="records"
      :loading="loading"
      data-key="id"
      size="small"
      scrollable
      scroll-height="flex"
      :row-hover="true"
      context-menu
      :row-class="(data: PurchaseRecord) => data.qty < 0 ? 'row-return' : ''"
      @row-contextmenu="onPurchaseRowContextMenu"
      class="pv-datatable"
    >
      <template #empty>
        <div class="pv-empty">暂无数据</div>
      </template>
      <template #loading>
        <div class="pv-empty">加载中…</div>
      </template>

      <Column selection-mode="multiple" header-style="width:36px" />
      <Column field="date" header="进货日期" style="width:120px">
        <template #body="{ data }">
          <span class="purchase-date-cell">{{ data.date }}</span>
        </template>
      </Column>
      <Column field="supplierName" header="供货商" style="width:auto">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="pv-supplier-cell">
              <span
                class="supplier-kind"
                :style="supplierTypeStyle(data.supplierType)"
                v-tooltip.top="data.supplierType ? supplierTypeLabel(data.supplierType) : '供货商'"
              >
                {{ data.supplierType ? supplierTypeLabel(data.supplierType) : '供货商' }}
              </span>
              <span class="supplier-name">{{ data.supplierName }}</span>
            </span>
            <button
              v-if="data.supplierName"
              type="button"
              class="cell-copy-btn"
              aria-label="复制供货商"
              title="复制供货商"
              @click.stop="copyPurchaseCell(data.supplierName, '供货商')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="code" header="编号" style="width:220px">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="goods-code pv-mono pv-semibold-number">{{ data.code }}</span>
            <button
              v-if="data.code"
              type="button"
              class="cell-copy-btn"
              aria-label="复制编号"
              title="复制编号"
              @click.stop="copyPurchaseCell(data.code, '编号')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="spec" header="规格" style="width:140px">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="goods-spec" :class="{ 'pv-muted': !data.spec }">{{ formatSpecDisplay(data.spec, data.specUnit) || '—' }}</span>
            <button
              v-if="formatSpecDisplay(data.spec, data.specUnit)"
              type="button"
              class="cell-copy-btn"
              aria-label="复制规格"
              title="复制规格"
              @click.stop="copyPurchaseCell(formatSpecDisplay(data.spec, data.specUnit), '规格')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="qty" header="数量(单位)" style="width:100px" header-style="text-align:left" body-style="text-align:left">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="qty-cell pv-num" :class="{ 'pv-negative-number': Number(data.qty) < 0 }">
              <span class="pv-semibold-number">{{ formatSignedNumber(data.qty) }}</span>
              <span class="qty-unit">{{ data.unit }}</span>
            </span>
            <button
              type="button"
              class="cell-copy-btn"
              aria-label="复制数量和单位"
              title="复制数量和单位"
              @click.stop="copyPurchaseCell(purchaseQuantityCopyText(data), '数量和单位')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="price" header="单价" style="width:96px" header-style="text-align:left" body-style="text-align:left">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="pv-num pv-price">¥{{ Number(data.price).toFixed(2) }}</span>
            <button
              type="button"
              class="cell-copy-btn"
              aria-label="复制单价"
              title="复制单价"
              @click.stop="copyPurchaseCell(Number(data.price).toFixed(2), '单价')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="subtotal" header="小计" style="width:120px" header-style="text-align:left" body-style="text-align:left">
        <template #body="{ data }">
          <div class="copyable-cell">
            <strong class="pv-num pv-subtotal pv-semibold-number" :class="{ 'pv-negative-number': Number(data.subtotal) < 0 }">¥{{ formatSignedNumber(data.subtotal, 2) }}</strong>
            <button
              type="button"
              class="cell-copy-btn"
              aria-label="复制小计"
              title="复制小计"
              @click.stop="copyPurchaseCell(Number(data.subtotal).toFixed(2), '小计')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column header="入库状态" style="width:112px" header-class="pv-header-center" header-style="text-align:center" body-style="text-align:center">
        <template #body="{ data }">
          <div class="status-stack">
            <button
              type="button"
              class="status-pill status-pill--stock"
              :class="`status-pill--stock-${data.stockStatus}`"
              title="点击切换"
              @click="cycleStockStatus(data)"
            >
              {{ SL[data.stockStatus] }}
            </button>
          </div>
        </template>
      </Column>
      <Column header="付款状态" style="width:136px" header-class="pv-header-center" header-style="text-align:center" body-style="text-align:center">
        <template #body="{ data }">
          <div class="status-stack">
            <button
              v-if="data.payStatus !== 1"
              type="button"
              class="status-pill status-pill--pay-unpaid"
              title="Set paid"
              @click="cyclePayStatus(data)"
            >
              未付款
            </button>
            <div v-else class="paid-info" title="点击撤销付款" @click="cyclePayStatus(data)">
              <strong class="paid-amount">¥{{ data.payAmount?.toFixed(2) }}<span v-if="data.payMethod" class="paid-method">（{{ data.payMethod }}）</span></strong>
              <span v-if="data.payDate" class="paid-date">{{ data.payDate }}</span>
            </div>
          </div>
        </template>
      </Column>
      <Column header="备注 / 地址" style="min-width:284px">
        <template #body="{ data }">
          <div class="note-cell">
            <div class="copyable-cell copyable-cell--note">
              <div class="note-text">
                <span class="note-address" :class="{ 'pv-muted': !data.address }">{{ data.address || '—' }}</span>
                <span v-if="data.remark" class="note-remark">{{ data.remark }}</span>
              </div>
              <button
                v-if="purchaseNoteCopyText(data)"
                type="button"
                class="cell-copy-btn"
                aria-label="复制备注和地址"
                title="复制备注和地址"
                @click.stop="copyPurchaseCell(purchaseNoteCopyText(data), '备注和地址')"
              >
                <i class="ti ti-copy"></i>
              </button>
            </div>
            <div class="action-button-row">
              <button
                v-if="isRecordEditable(data)"
                type="button"
                class="row-action-btn"
                aria-label="编辑"
                title="编辑"
                @click.stop="openEdit(data)"
              >
                <i class="ti ti-edit"></i>
              </button>
              <button
                v-else
                type="button"
                class="row-action-btn row-action-btn--disabled"
                aria-label="不可编辑"
                disabled
                :title="`${recordLockReason(data)}状态下，不可编辑`"
              >
                <i class="ti ti-lock"></i>
              </button>
              <button
                type="button"
                class="row-action-btn row-action-btn--danger"
                aria-label="删除"
                title="删除"
                @click.stop="removeRecord(data)"
              >
                <i class="ti ti-trash"></i>
              </button>
            </div>
          </div>
        </template>
      </Column>

      <!-- Footer summary row for the visible page -->
      <ColumnGroup type="footer">
        <Row>
          <Column :footer="`本页合计（共 ${totalPages} 页）：`" :colspan="5" footer-style="text-align:right" />
          <Column :footer="formatSignedNumber(totalQty)" />
          <Column :colspan="1" />
          <Column :footer="`¥${formatSignedNumber(totalSub, 2)}`" footer-style="color:#2b5797;font-weight:700" />
          <Column :colspan="3" />
        </Row>
      </ColumnGroup>
    </DataTable>
  </div>

  <Pagination
    :total="total"
    :page="page"
    :pageSize="pageSize"
    @change="onPageChange"
    @update:pageSize="onPageSizeChange"
  />

  </div>

  <!-- ─── Goods picker ───────────────────────────────────────────────── -->
  <Dialog
    v-model:visible="purchaseCopyDialogVisible"
    modal
    header="复制进货记录"
    :draggable="false"
    :style="{ width: '820px', maxWidth: 'calc(100vw - 32px)' }"
    class="purchase-copy-dialog"
  >
    <div class="purchase-copy-body">
      <div class="purchase-copy-summary">
        <span>已选 {{ purchaseCopyRows.length }} 条记录</span>
      </div>
      <div class="purchase-copy-table-wrap">
        <table class="purchase-copy-table">
          <thead>
            <tr>
              <th>供货商</th>
              <th>编号</th>
              <th>规格</th>
              <th>数量</th>
              <th>单位</th>
              <th>单价</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in purchaseCopyRows" :key="row.id">
              <td :title="row.supplierName || ''">{{ row.supplierName || '-' }}</td>
              <td>{{ row.code }}</td>
              <td>{{ formatPurchaseCopySpec(row) }}</td>
              <td>{{ formatSignedNumber(row.qty) }}</td>
              <td>{{ row.unit }}</td>
              <td>{{ Number(row.price || 0).toFixed(2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <template #footer>
      <div class="purchase-copy-actions">
        <Button label="复制为文本" icon="ti ti-copy" severity="secondary" outlined @click="copySelectedPurchaseRows" />
        <Button label="复制为图片" icon="ti ti-photo" @click="copyPurchaseRowsAsImage" />
      </div>
    </template>
  </Dialog>
  <GoodsPickerModal
    :visible="pickerVisible"
    :code="form.code"
    :goods="pickerGoods"
    @select="onPickerSelect"
    @close="pickerVisible = false"
  />

  <PurchasePaymentDialog
    :target="paymentTarget"
    v-model:amount="paymentAmount"
    :default-amount="paymentDefaultAmount"
    :method="paymentMethod"
    :methods="paymentMethods"
    :error="paymentErr"
    :saving="paymentSaving"
    :is-return="isReturnPayment"
    :exceeds="paymentExceeds"
    :overage="paymentOverage"
    @close="closePaymentDialog"
    @confirm="confirmPayment"
    @fill-default="fillDefaultPaymentAmount"
    @select-method="selectPaymentMethod"
    @method-keydown="onPaymentMethodKeydown"
  />

  <!-- ─── Quick-add goods modal ──────────────────────────────────────── -->
  <GoodsFormModal
    :visible="quickAddVisible"
    :editing="quickAddPrefill"
    :suppliers="suppliers"
    :goods-units="goodsUnits"
    :goods-specs="goodsSpecs"
    @save="onQuickAddSave"
    @close="quickAddVisible = false"
    @unit-added="loadGoodsMeta"
    @spec-added="loadGoodsMeta"
  />
</template>

<style scoped>
/* ── KPI row (inside form panel) ───────────────────────────────── */
.kpi-row       { display: flex; align-items: center; gap: 18px; padding: 4px 6px 10px; margin-bottom: 8px; border-bottom: 1px solid #e5e9ef; flex-wrap: wrap; }
.kpi-item      { display: inline-flex; align-items: baseline; gap: 6px; font-size: 12px; color: #666; }
.kpi-item i    { font-size: 14px; color: #999; align-self: center; }
.kpi-item p    { margin: 0; color: #94a3b8; font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-val       { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; font-weight: 900; color: #1a2745; font-variant-numeric: tabular-nums; }
.kpi-lbl       { color: #888; }
.kpi-item.c-primary i, .kpi-item.c-primary .kpi-val { color: #3b5998; }
.kpi-item.c-warn    i, .kpi-item.c-warn    .kpi-val { color: #b56c00; }
.kpi-item.c-danger  i, .kpi-item.c-danger  .kpi-val { color: #c62828; }

/* ── Form panel ─────────────────────────────────────────────────── */
.form-panel    { background: #fff; border-bottom: 1px solid #d0d8e4; padding: 10px 14px 12px; flex-shrink: 0; }
.form-panel-hd { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #3b5998; margin-bottom: 10px; padding-bottom: 6px; border-bottom: 1px solid #e5e9ef; }
.form-panel-hd i      { font-size: 14px; }
.form-panel-hint      { font-size: 11px; color: #999; font-weight: 400; margin-right: auto; }

/* Editing-state pill (shown in form header when editingRecord is set) */
.entry-edit-pill {
  display: inline-flex; align-items: center; gap: 4px;
  margin-left: 8px;
  padding: 2px 8px;
  background: #fef3c7;
  border: 1px solid #fcd34d;
  border-radius: 10px;
  font-size: 11px; font-weight: 600;
  color: #92400e;
  letter-spacing: .04em;
  animation: entry-edit-pulse 1.6s ease-in-out infinite;
}
.entry-edit-pill i { font-size: 12px; }
.entry-edit-pill-meta {
  margin-left: 4px; padding-left: 6px;
  border-left: 1px solid #fcd34d;
  font-weight: 500; color: #b45309;
  font-variant-numeric: tabular-nums;
}
@keyframes entry-edit-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(217, 119, 6, 0); }
  50%      { box-shadow: 0 0 0 3px rgba(217, 119, 6, .15); }
}

/* ── Entry form (3-row main + side action column) ──────────────── */
.entry-form    {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 200px;
  gap: 14px;
  max-width: 1200px;
}

.entry-main    { display: flex; flex-direction: column; gap: 8px; min-width: 0; }

.entry-row     { display: flex; align-items: stretch; gap: 12px; }

.entry-field   { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.f-date        { width: 200px; flex-shrink: 0; }
.f-code        { flex: 1; min-width: 240px; }
.f-qty         { width: 120px; flex-shrink: 0; }
.f-price       { width: 140px; flex-shrink: 0; }
.f-address     { flex: 1; min-width: 0; }
.f-remark      { flex: 1; min-width: 0; }

.entry-label   {
  font-size: 11px; font-weight: 500; color: #6b7280;
  letter-spacing: .02em;
}
.entry-label.is-req::after { content: ' *'; color: #d93025; font-weight: 600; }

/* All inputs share consistent height/styling */
.entry-input        { width: 100%; }
:deep(.entry-input.p-datepicker)        { width: 100%; }
:deep(.entry-input input)               { width: 100%; height: 32px; font-size: 12px; }
:deep(input.entry-input)                { width: 100%; height: 32px; font-size: 12px; }
:deep(.entry-input.p-inputnumber)       { width: 100%; }
:deep(.entry-input.p-inputnumber input) { width: 100%; height: 32px; font-size: 12px; }
:deep(.entry-address.p-autocomplete)        { width: 100%; }
:deep(.entry-address.p-autocomplete input)  { width: 100%; }

/* Code input with inline action button */
.entry-code-wrap {
  display: flex; align-items: stretch;
  height: 32px; border: 1px solid #d1d5db; border-radius: 6px;
  background: #fff; overflow: hidden;
  transition: border-color .15s, box-shadow .15s;
}
.entry-code-wrap:focus-within {
  border-color: var(--p-primary-500, #3b5998);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--p-primary-500, #3b5998) 18%, transparent);
}
.entry-code-wrap.is-invalid {
  border-color: #d93025;
  box-shadow: 0 0 0 3px rgba(217,48,37,.10);
}
:deep(.entry-code-input)                { flex: 1; min-width: 0; border: none !important; box-shadow: none !important; height: 30px; }
:deep(.entry-code-input:focus)          { border: none !important; box-shadow: none !important; }

.entry-code-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  padding: 0 12px;
  border: none; background: transparent;
  cursor: pointer; color: var(--p-primary-500, #3b5998);
  font-family: inherit; font-size: 12px; font-weight: 600;
  border-left: 1px solid #e5e7eb;
  transition: background .12s, color .12s;
}
.entry-code-btn i { font-size: 14px; }
.entry-code-btn:hover {
  background: color-mix(in srgb, var(--p-primary-500, #3b5998) 8%, white);
  color: var(--p-primary-700, #2b5797);
}

.entry-code-add-btn {
  color: #16a34a;
  border-left: 1px solid #e5e7eb;
}
.entry-code-add-btn:hover {
  background: #f0fdf4;
  color: #15803d;
}

/* Autofill strip */
.entry-autofill {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  min-height: 30px;
  padding: 4px 10px;
  background: color-mix(in srgb, var(--p-primary-500, #3b5998) 5%, white);
  border: 1px dashed color-mix(in srgb, var(--p-primary-500, #3b5998) 25%, white);
  border-radius: 6px;
  transition: background .15s, border-color .15s;
}
.entry-autofill.is-empty {
  background: #f9fafb;
  border-color: #e5e7eb;
}
.entry-autofill.is-invalid {
  background: #fef2f2;
  border-color: #fca5a5;
  border-style: solid;
}
.entry-autofill.is-miss {
  background: #fff7ed;
  border-color: #fb923c;
  border-style: solid;
}
.entry-autofill-label {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 11px; font-weight: 600;
  color: var(--p-primary-700, #2b5797);
  letter-spacing: .04em;
}
.entry-autofill-label i { font-size: 13px; }
.entry-autofill-hint {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; color: #9ca3af; font-style: italic;
}
.entry-autofill-hint i { font-size: 14px; }
.entry-autofill-miss {
  display: inline-flex; align-items: center; gap: 7px;
  min-width: 0;
  font-size: 12px;
  font-weight: 700;
  color: #c2410c;
}
.entry-autofill-miss i { font-size: 15px; flex-shrink: 0; }
.entry-autofill-add-link {
  border: 0;
  background: transparent;
  color: #2563eb;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  padding: 3px 2px;
  cursor: pointer;
}
.entry-autofill-add-link:hover {
  color: #1d4ed8;
  text-decoration: underline;
}
.entry-autofill-divider {
  width: 1px;
  height: 14px;
  flex: 0 0 1px;
  background: #cbd5e1;
}

.entry-chip {
  display: inline-flex; align-items: center; gap: 4px;
  height: 22px; padding: 0 9px;
  background: #fff;
  border: 1px solid color-mix(in srgb, var(--p-primary-500, #3b5998) 30%, white);
  border-radius: 11px;
  font-size: 12px; color: var(--p-primary-700, #2b5797); font-weight: 600;
  line-height: 1; white-space: nowrap;
  max-width: 220px; overflow: hidden; text-overflow: ellipsis;
}
.entry-chip i { font-size: 13px; flex-shrink: 0; opacity: .8; }
.entry-chip.is-supplier {
  max-width: 280px;
  background: var(--p-primary-500, #3b5998);
  border-color: var(--p-primary-500, #3b5998);
  color: var(--p-primary-contrast-color, #fff);
}
.entry-chip.is-supplier i { opacity: 1; }
.entry-chip.is-unit {
  background: #f0fdf4; border-color: #bbf7d0; color: #166534;
}
.entry-chip.is-invalid {
  background: #fef2f2 !important; border-color: #fca5a5 !important; color: #d93025 !important;
}

/* ── Side action column ────────────────────────────────────────── */
.entry-aside {
  display: flex; flex-direction: column; gap: 8px;
  min-width: 0;
  align-self: stretch;
}
.entry-subtotal {
  flex: 0 0 auto;
}
.entry-subtotal-box {
  display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 5px;
  width: 100%; height: 32px; padding: 0 12px;
  background: linear-gradient(135deg,
    color-mix(in srgb, var(--p-primary-500, #3b5998) 10%, white) 0%,
    color-mix(in srgb, var(--p-primary-500, #3b5998) 4%, white) 100%);
  border: 1px solid color-mix(in srgb, var(--p-primary-500, #3b5998) 22%, white);
  border-radius: 6px;
}
.entry-subtotal-label {
  font-size: 11px;
  font-weight: 600;
  color: #64748b;
  line-height: 1;
}
.entry-subtotal-value {
  font-size: 15px; font-weight: 700;
  color: var(--p-primary-700, #2b5797);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.entry-action-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  font-family: inherit; font-weight: 600;
  letter-spacing: .04em;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color .15s, border-color .15s, color .15s, box-shadow .15s;
}
.entry-action-btn i { font-size: 16px; }
.entry-action-kbd {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 22px; height: 16px; padding: 0 5px;
  margin-left: 2px;
  border: 1px solid currentColor;
  border-radius: 3px;
  font-family: inherit; font-size: 10px; font-weight: 600;
  opacity: .6;
}
.entry-commit-btn {
  flex: 1 1 0;
  min-height: 32px;
  font-size: 14px;
  border: 1px solid var(--p-primary-500, #3b5998);
  background: var(--p-primary-500, #3b5998);
  color: var(--p-primary-contrast-color, #fff);
}
.entry-commit-btn:hover  { background: var(--p-primary-600, #2d4373); border-color: var(--p-primary-600, #2d4373); }
.entry-commit-btn:active { background: var(--p-primary-700, #23355c); border-color: var(--p-primary-700, #23355c); }
.entry-reset-btn {
  flex: 0 0 32px;
  height: 32px;
  font-size: 13px;
  border: 1px solid #d1d5db;
  background: #fff; color: #6b7280;
}
.entry-reset-btn:hover  { background: #f3f4f6; border-color: #9ca3af; color: #374151; }
.entry-reset-btn:active { background: #e5e7eb; }

.entry-row-secondary { /* alias kept for symmetry; row-level rules already apply */ }

/* ── Filter / Table layout ──────────────────────────────────────── */
.pv-filter     { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: #ebeef2; border-bottom: 1px solid #c0c0c0; flex-shrink: 0; }
.pv-label      { font-size: 12px; color: #555; }
.pv-spacer     { flex: 1; }

/* ── Supplier autocomplete in filter bar ────────────────────────── */
.pv-supplier-filter { width: 200px; display: inline-flex; }
:deep(.pv-supplier-filter.p-autocomplete) { width: 200px; }
:deep(.pv-supplier-filter.p-autocomplete input) { width: 100%; }

.supplier-option       { display: flex; flex-direction: column; gap: 3px; padding: 2px 0; min-width: 0; }
.supplier-option-main  { display: flex; align-items: center; gap: 8px; min-width: 0; }
.supplier-option-name  { font-size: 13px; font-weight: 600; color: #1a2745; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:deep(.supplier-option-tag) { font-size: 10px; padding: 1px 6px; }
.supplier-option-meta  { display: flex; gap: 12px; font-size: 11px; color: #888; }
.supplier-option-meta span { display: inline-flex; align-items: center; gap: 3px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.supplier-option-meta i { font-size: 12px; opacity: .7; }
.pv-table-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 6px 10px 0; background: #fff; overflow: hidden; }
.pv-datatable  { flex: 1; min-height: 0; }
.pv-empty      { padding: 30px; text-align: center; color: #bbb; font-size: 13px; }
.pv-muted      { color: #bbb; }
.pv-mono       { font-family: inherit; font-size: inherit; }
.pv-num        { font-variant-numeric: tabular-nums; }
.pv-semibold-number { font-family: 'PingFangSC-Semibold', var(--font-sans); font-weight: 600; }
.pv-subtotal   { color: #2b5797; }

/* Supplier cell with type tag */
.pv-supplier-cell { display: inline-flex; align-items: center; gap: 6px; }
:deep(.pv-supplier-type-tag) { font-size: 10px; padding: 1px 6px; flex-shrink: 0; }

/* Clickable status tags */
:deep(.tag-click) { cursor: pointer; user-select: none; transition: opacity .12s; }
:deep(.tag-click:hover) { opacity: .8; }

/* Return row: only the leading bar indicates return status */
:deep(.row-return) { background-color: inherit !important; }
:deep(.row-return:hover) { background-color: inherit !important; }
:deep(.row-return td) { color: inherit; }

/* Payment info: amount, method and date remain visible; hover only describes the reversal action. */
.paid-info {
  box-sizing: border-box;
  width: 112px;
  max-width: 112px;
  min-height: 42px;
  height: 42px;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  overflow: hidden;
  padding: 4px 10px;
  border: 1px solid #bbf7d0;
  border-radius: 8px;
  background: #eefdf3;
  color: #166534;
  line-height: 1.1;
  cursor: pointer;
  transition: background .12s ease, border-color .12s ease;
}
.paid-info:hover { background: #dcfce7; border-color: #86efac; }
.paid-amount {
  display: block;
  width: 100%;
  min-width: 0;
  overflow: hidden;
  color: #166534;
  font-size: 12px;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
}
.paid-method { display: inline; color: #15803d; font-size: 11px; font-weight: 650; }
.paid-date {
  display: block;
  width: 100%;
  min-width: 0;
  overflow: hidden;
  color: #6b7280;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
}

/* ── Rebuilt purchase workspace ─────────────────────────────────── */
.purchase-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  background: #f8fafc;
  overflow: hidden;
}

.purchase-content-grid {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(320px, 1fr);
  gap: 12px;
  flex-shrink: 0;
}

.kpi-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
  padding: 0;
  margin: 0;
  border: 0;
}
.kpi-item {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "label icon"
    "value icon"
    "desc icon";
  align-items: center;
  column-gap: 12px;
  row-gap: 3px;
  padding: 11px 14px;
  border: 1px solid #e2e8f0;
  border-left: 4px solid #94a3b8;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
  transition: box-shadow .18s ease;
}
.kpi-item:hover {
  border-color: #cbd5e1;
  box-shadow: 0 2px 5px rgba(15, 23, 42, .08);
}
.kpi-item i {
  grid-area: icon;
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 0;
  background: transparent;
  font-size: 26px;
  opacity: .16;
}
.kpi-val {
  grid-area: value;
  min-width: 0;
  font-size: 18px;
  line-height: 1.2;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-weight: 900;
  color: #0f172a;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-lbl {
  grid-area: label;
  min-width: 0;
  margin-bottom: 4px;
  font-size: 10px;
  font-weight: 650;
  color: #64748b;
  letter-spacing: .04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-item p {
  grid-area: desc;
  min-width: 0;
  margin: 0;
  color: #94a3b8;
  font-size: 10.5px;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-item.c-primary { border-left-color: var(--pm-color-primary); }
.kpi-item.c-warn { border-left-color: #b56c00; }
.kpi-item.c-danger { border-left-color: #c62828; }
.kpi-item.is-priority .kpi-val {
  font-size: 21px;
  font-weight: 950;
  color: #b91c1c;
}

.form-panel,
.filter-panel,
.pv-table-wrap {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
}

.form-panel {
  padding: 0;
  border-bottom: 1px solid #e2e8f0;
  overflow: hidden;
}
.form-panel-hd,
.filter-panel-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
  padding: 12px 16px;
  border-bottom: 1px solid #e5e7eb;
  background: #f8fafc;
  color: #1f3f77;
}
.panel-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 14px;
  font-weight: 750;
  color: #0f172a;
}
.panel-title-wrap i { font-size: 17px; color: var(--pm-color-primary); }
.form-panel-hint {
  display: inline-flex;
  align-items: center;
  gap: 16px;
  margin-right: 0;
  margin-left: auto;
  font-size: 12px;
  color: #64748b;
}
.form-panel-hint > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.form-panel-hint kbd {
  min-width: 23px;
  padding: 1px 5px;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  background: #e5e7eb;
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, .75);
  color: #475569;
  font-family: inherit;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}


.entry-form {
  grid-template-columns: minmax(0, 1fr) 178px;
  gap: 16px;
  max-width: none;
  padding: 16px;
}
.entry-row { gap: 12px; }
.f-date { width: 170px; }
.f-code { min-width: 260px; }
.f-qty { width: 116px; }
.f-price { width: 140px; }
.entry-label {
  font-size: 12px;
  font-weight: 650;
  color: #64748b;
}
:deep(.entry-input input),
:deep(input.entry-input),
:deep(.entry-input.p-inputnumber input) {
  height: 36px;
  font-size: 13px;
}
.entry-code-wrap {
  height: 36px;
  border-radius: 8px;
}
:deep(.entry-code-input) { height: 34px; }
.entry-autofill {
  min-height: 34px;
  padding: 5px 10px;
  border-radius: 8px;
  background: #f8fafc;
}
.entry-aside {
  display: grid;
  grid-template-rows: minmax(64px, 1fr) 38px 38px;
  gap: 10px;
  height: 100%;
}
.entry-subtotal {
  min-height: 0;
}
.entry-subtotal-box {
  height: 100%;
  border-radius: 8px;
  background: #f8faff;
}
.entry-subtotal-value {
  font-size: 19px;
  font-weight: 800;
  color: var(--pm-color-primary);
}
.entry-commit-btn { min-height: 38px; height: 38px; }
.entry-reset-btn { height: 38px; }

.filter-panel {
  min-width: 0;
  overflow: hidden;
}
.filter-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 14px;
}
.filter-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.filter-span { grid-column: 1 / -1; }
.filter-panel .filter-span { grid-column: auto; }
.filter-input,
:deep(.filter-input.p-datepicker),
:deep(.filter-input.p-select),
:deep(.filter-input.p-inputtext) {
  width: 100%;
}
:deep(.filter-input input),
:deep(.filter-input.p-select) {
  height: 34px;
  font-size: 12px;
}
.filter-actions {
  display: flex;
  gap: 8px;
}
.filter-actions :deep(.p-button) { flex: 1; }
.pv-supplier-filter,
:deep(.pv-supplier-filter.p-autocomplete) {
  width: 100%;
}

.pv-table-wrap {
  flex: 1;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}
.pv-datatable { min-height: 0; }
:deep(.pv-datatable .p-datatable-header) { border: 0; }
:deep(.pv-datatable .p-datatable-thead > tr > th) {
  padding: 10px 12px;
  background: #f8fafc;
  color: #64748b;
  font-size: 11.5px;
  font-weight: 750;
  border-color: #e2e8f0;
}
:deep(.pv-datatable .p-datatable-thead > tr > th.pv-header-right .p-datatable-column-header-content) {
  justify-content: flex-start;
}
:deep(.pv-datatable .p-datatable-thead > tr > th.pv-header-center .p-datatable-column-header-content) {
  justify-content: center;
}
.purchase-date-cell {
  font-variant-numeric: tabular-nums;
  color: #475569;
  white-space: nowrap;
}
.pv-supplier-cell {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.supplier-kind {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  max-width: 72px;
  padding: 0 6px;
  border-radius: 6px;
  background: #eaf0fb;
  color: #1f3f77;
  font-size: 11px;
  font-weight: 750;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.supplier-name {
  min-width: 0;
  font-weight: 650;
  color: #1f2937;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.goods-cell,
.note-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.goods-cell {
  gap: 0;
  line-height: 1.25;
}
.goods-code,
:deep(.goods-code) {
  font-size: 13.5px;
  font-weight: 600 !important;
  color: var(--pm-color-primary) !important;
}
.goods-spec,
.note-address {
  min-width: 0;
  color: #3b3b3b;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.goods-spec {
  font-size: 11px;
  line-height: 1.2;
}
.qty-cell {
  display: inline-flex;
  align-items: baseline;
  justify-content: flex-start;
  gap: 5px;
  width: 100%;
  font-size: 13.5px;
  font-weight: 650 !important;
  color: #334155 !important;
}
.pv-price { color: #334155; }
.qty-unit {
  display: inline-block;
  color: #94a3b8;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
}
.status-stack {
  min-height: 32px;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
}
.pv-subtotal,
:deep(.pv-subtotal) {
  font-size: 13.5px;
  color: #2b5797 !important;
  font-weight: 800 !important;
}
.goods-code.is-return,
:deep(.goods-code.is-return),
.qty-cell.is-return,
:deep(.qty-cell.is-return),
.pv-subtotal.is-return,
:deep(.pv-subtotal.is-return) {
  color: #047857 !important;
}
.note-remark {
  min-width: 0;
  color: #3b3b3b;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (max-width: 1280px) {
  .purchase-content-grid { grid-template-columns: 1fr; }
  .filter-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .filter-panel .filter-span { grid-column: auto; }
  .filter-actions { grid-column: span 2; }
}

@media (max-width: 980px) {
  .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .entry-form { grid-template-columns: 1fr; }
  .entry-row { flex-wrap: wrap; }
  .f-date, .f-code, .f-qty, .f-price { width: auto; flex: 1 1 180px; }
  .filter-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

/* Purchase table visual cleanup */
:deep(.pv-datatable .p-datatable-tbody > tr > td) {
  font-size: 12.5px;
  color: #334155;
}
:deep(.pv-datatable .p-datatable-tbody > tr:not(.row-return):hover > td:first-child) {
  box-shadow: inset 4px 0 0 0 #64748b;
}
.supplier-kind {
  height: 18px;
  max-width: 68px;
  padding: 0 6px;
  border: 1px solid #dbe3ef !important;
  background: #f8fafc !important;
  color: #64748b !important;
  font-size: 10.5px;
  font-weight: 600;
}
.supplier-name {
  color: #334155;
  font-weight: 600;
}
.goods-code,
:deep(.goods-code),
.qty-cell,
:deep(.qty-cell),
.pv-subtotal,
:deep(.pv-subtotal) {
  color: #334155 !important;
  font-size: 12.5px;
  font-weight: 650 !important;
}
.goods-spec,
.note-address,
.note-remark {
  color: #475569;
  font-size: 12px;
  line-height: 1.25;
}
.qty-unit {
  color: #94a3b8;
  font-size: 11px;
}
.pv-price {
  color: #334155;
  font-size: 12.5px;
}
.status-stack {
  min-height: 28px;
}
:deep(.tag-click.p-tag) {
  height: 22px;
  padding: 0 8px;
  border: 1px solid #dbe3ef;
  border-radius: 999px;
  background: #f8fafc !important;
  color: #475569 !important;
  font-size: 11.5px;
  font-weight: 600;
}
:deep(.tag-click.p-tag .p-tag-label) {
  line-height: 20px;
}
:deep(.tag-click.p-tag-warn) {
  border-color: #fed7aa;
  background: #fff7ed !important;
  color: #9a3412 !important;
}
:deep(.tag-click.p-tag-success) {
  border-color: #bbf7d0;
  background: #f0fdf4 !important;
  color: #166534 !important;
}
/* Purchase table: clean inventory-list visual refresh */
.pv-table-wrap {
  flex: 1;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
}

.pv-datatable {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  color: #1f2937;
  font-size: 13px;
}

:deep(.pv-datatable .p-datatable-table-container),
:deep(.pv-datatable .p-datatable-wrapper) {
  border-radius: 8px;
  background: #fff;
}

:deep(.pv-datatable table) {
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 0;
}

:deep(.pv-datatable .p-datatable-thead > tr > th) {
  height: 48px;
  padding: 0 16px;
  border-width: 0 0 1px 0;
  border-color: #e5e7eb;
  background: #f8fafc;
  color: #374151;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0;
  vertical-align: middle;
  white-space: nowrap;
}

:deep(.pv-datatable .p-datatable-thead > tr > th:first-child) {
  padding-left: 18px;
  border-top-left-radius: 8px;
}

:deep(.pv-datatable .p-datatable-thead > tr > th:last-child) {
  padding-right: 18px;
  border-top-right-radius: 8px;
}

:deep(.pv-datatable .p-datatable-column-header-content) {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

:deep(.pv-datatable .p-datatable-tbody > tr) {
  height: 64px;
  background: #fff;
  cursor: default;
  transition: background-color .14s ease, box-shadow .14s ease;
}

:deep(.pv-datatable .p-datatable-tbody > tr > td) {
  height: 64px;
  padding: 7px 16px;
  border-width: 0;
  border-color: transparent;
  background: inherit;
  color: #1f2937;
  font-size: 13px;
  line-height: 1.35;
  vertical-align: middle;
}

:deep(.pv-datatable .p-datatable-tbody > tr:hover > td),
:deep(.pv-datatable .p-datatable-tbody > tr.p-highlight > td),
:deep(.pv-datatable .p-datatable-tbody > tr.p-row-selected > td) {
  background: #eef4fb;
}

:deep(.pv-datatable .p-datatable-tbody > tr:hover > td:first-child),
:deep(.pv-datatable .p-datatable-tbody > tr.p-highlight > td:first-child),
:deep(.pv-datatable .p-datatable-tbody > tr.p-row-selected > td:first-child) {
  box-shadow: inset 3px 0 0 #94a3b8;
}

:deep(.pv-datatable .p-datatable-tbody > tr.row-return > td:first-child),
:deep(.pv-datatable .p-datatable-tbody > tr.row-return:hover > td:first-child) {
  box-shadow: inset 3px 0 0 #10b981;
}

:deep(.pv-datatable .p-datatable-tbody > tr.row-return > td),
:deep(.pv-datatable .p-datatable-tbody > tr.row-return:hover > td) {
  background: #f0fdf4 !important;
}

:deep(.pv-datatable .p-datatable-tfoot > tr > td) {
  height: 46px;
  padding: 10px 16px;
  border-width: 1px 0 0 0;
  border-color: #e5e7eb;
  background: #f8fafc;
  color: #475569;
  font-size: 12.5px;
  font-weight: 650;
}

.purchase-date-cell,
.pv-price,
.pv-num {
  color: #1f2937;
  font-variant-numeric: tabular-nums;
}

.pv-supplier-cell {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.supplier-kind {
  flex-shrink: 0;
  height: 20px;
  max-width: 76px;
  padding: 0 7px;
  border: 1px solid #d1d5db !important;
  border-radius: 5px;
  background: #f8fafc !important;
  color: #64748b !important;
  font-size: 11px;
  font-weight: 600;
}

.supplier-name,
.goods-code,
:deep(.goods-code),
.qty-cell,
:deep(.qty-cell),
.pv-subtotal,
:deep(.pv-subtotal) {
  color: #111827 !important;
  font-size: 13px;
  font-weight: 700 !important;
}

.pv-negative-number,
.pv-negative-number .qty-unit,
:deep(.pv-negative-number),
:deep(.pv-negative-number .qty-unit) {
  color: #dc2626 !important;
}

.goods-spec,
.note-address,
.note-remark,
.qty-unit,
.pv-muted {
  color: #6b7280;
  font-size: 12px;
}

.note-cell {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  min-width: 0;
  gap: 12px;
}

.note-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.note-address,
.note-remark,
.supplier-name,
.goods-spec {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.copyable-cell {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  padding-right: 27px;
}

.copyable-cell--note {
  align-self: stretch;
}

.copyable-cell > :not(.cell-copy-btn) {
  min-width: 0;
}

.cell-copy-btn {
  position: absolute;
  top: 50%;
  right: 0;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background: rgba(255, 255, 255, .96);
  color: #64748b;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .1);
  opacity: 0;
  transform: translateY(-50%) scale(.92);
  pointer-events: none;
  cursor: pointer;
  transition: opacity .12s ease, transform .12s ease, border-color .12s ease, background .12s ease, color .12s ease;
}

.cell-copy-btn i {
  font-size: 12px;
}

.copyable-cell:hover .cell-copy-btn,
.copyable-cell:focus-within .cell-copy-btn {
  opacity: 1;
  transform: translateY(-50%) scale(1);
  pointer-events: auto;
}

.cell-copy-btn:hover,
.cell-copy-btn:focus-visible {
  border-color: #93c5fd;
  outline: none;
  background: #eff6ff;
  color: #1d4ed8;
}

.status-stack {
  min-height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.status-pill {
  min-width: 72px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 12px;
  border: 1px solid #d1d5db;
  border-radius: 999px;
  background: #f8fafc;
  color: #374151;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  user-select: none;
  transition: opacity .12s ease, background .12s ease, border-color .12s ease, color .12s ease;
}

.status-pill:hover {
  opacity: .8;
}

.status-pill--stock-0 {
  border-color: #fed7aa;
  background: #fff7ed;
  color: #c2410c;
}

.status-pill--stock-1 {
  border-color: #bbf7d0;
  background: #eefdf3;
  color: #166534;
}

.status-pill--stock-2 {
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #1d4ed8;
}

.status-pill--pay-unpaid {
  border-color: #e7ddca;
  background: #f7f3ec;
  color: #7c531c;
}

:deep(.tag-click.p-tag) {
  min-width: 72px;
  height: 28px;
  justify-content: center;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid #d1d5db;
  background: #f8fafc !important;
  color: #374151 !important;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
}

:deep(.tag-click.p-tag-success) {
  border-color: #bbf7d0;
  background: #eefdf3 !important;
  color: #166534 !important;
}

:deep(.tag-click.p-tag-danger) {
  border-color: #fecaca;
  background: #fff1f2 !important;
  color: #dc2626 !important;
}

:deep(.tag-click.p-tag-warn),
:deep(.tag-click.p-tag-warning) {
  border-color: #e7ddca;
  background: #f7f3ec !important;
  color: #7c531c !important;
}

:deep(.pv-datatable .p-button.p-button-text.p-button-rounded) {
  width: 40px;
  height: 40px;
  margin: 0 2px;
  border: 1px solid #d1d5db;
  border-radius: 7px;
  background: #fff;
  color: #4b5563;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .08);
}

:deep(.pv-datatable .p-button.p-button-text.p-button-rounded:hover) {
  border-color: #cbd5e1;
  background: #f8fafc;
  color: #111827;
}

:deep(.pv-datatable .p-button.p-button-danger.p-button-text.p-button-rounded:hover) {
  border-color: #fecaca;
  background: #fff1f2;
  color: #dc2626;
}

:deep(.pv-datatable .p-checkbox-box) {
  width: 16px;
  height: 16px;
  border-radius: 4px;
}
.action-button-row {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  justify-self: end;
  min-width: 74px;
  opacity: 0;
  transform: translateY(2px);
  transition: opacity .14s ease, transform .14s ease;
  pointer-events: none;
}

.row-action-btn {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background: #fff;
  color: #4b5563;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .06);
  cursor: pointer;
  transition: background .12s ease, border-color .12s ease, color .12s ease, box-shadow .12s ease, transform .12s ease;
}

.row-action-btn i {
  font-size: 13px;
}

.row-action-btn:hover:not(:disabled) {
  border-color: #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .08);
}

.row-action-btn--danger:hover:not(:disabled) {
  border-color: #fecaca;
  background: #fff1f2;
  color: #dc2626;
}

.row-action-btn--disabled,
.row-action-btn:disabled {
  opacity: .58;
  cursor: not-allowed;
  box-shadow: none;
}

:deep(.pv-datatable .p-datatable-tbody > tr:hover > td) .action-button-row,
:deep(.pv-datatable .p-datatable-tbody > tr > td:focus-within) .action-button-row {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}

:deep(.pv-datatable .p-button.p-button-text.p-button-rounded) {
  width: 30px;
  height: 30px;
  margin: 0;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background: #fff;
  color: #4b5563;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .06);
}

:deep(.pv-datatable .p-button.p-button-text.p-button-rounded:hover) {
  border-color: #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .08);
}

:deep(.pv-datatable .p-button.p-button-text.p-button-rounded .p-button-icon) {
  font-size: 13px;
}
/* Purchase table numeric constraints */
:deep(.pv-datatable .p-datatable-tbody > tr > td:nth-child(9)) {
  overflow: hidden;
}
/* Stock status tag color separation */
:deep(.tag-click.p-tag-secondary) {
  border-color: #fed7aa;
  background: #fff7ed !important;
  color: #c2410c !important;
}

:deep(.tag-click.p-tag-info) {
  border-color: #bfdbfe;
  background: #eff6ff !important;
  color: #1d4ed8 !important;
}
.purchase-copy-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.purchase-copy-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #475569;
  font-size: 13px;
}

.purchase-copy-table-wrap {
  max-height: 420px;
  overflow: auto;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
}

.purchase-copy-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  color: #1f2937;
  font-size: 13px;
}

.purchase-copy-table th,
.purchase-copy-table td {
  padding: 10px 12px;
  border-bottom: 1px solid #eef2f7;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.purchase-copy-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: #f8fafc;
  color: #374151;
  font-weight: 750;
}

.purchase-copy-table th:nth-child(1),
.purchase-copy-table td:nth-child(1) { width: 23%; }
.purchase-copy-table th:nth-child(2),
.purchase-copy-table td:nth-child(2) { width: 18%; }
.purchase-copy-table th:nth-child(3),
.purchase-copy-table td:nth-child(3) { width: 25%; }
.purchase-copy-table th:nth-child(4),
.purchase-copy-table td:nth-child(4) { width: 10%; }
.purchase-copy-table th:nth-child(5),
.purchase-copy-table td:nth-child(5) { width: 9%; }
.purchase-copy-table th:nth-child(6),
.purchase-copy-table td:nth-child(6) { width: 15%; }

.purchase-copy-table tbody tr:nth-child(even) td {
  background: #f9fafb;
}

.purchase-copy-table tbody tr:last-child td {
  border-bottom: 0;
}

.purchase-copy-actions {
  width: 100%;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
