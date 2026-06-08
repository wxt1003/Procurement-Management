<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, onActivated, nextTick } from 'vue'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import ColumnGroup from 'primevue/columngroup'
import Row from 'primevue/row'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import DatePicker from 'primevue/datepicker'
import Tag from 'primevue/tag'
import Dialog from 'primevue/dialog'
import AutoComplete from 'primevue/autocomplete'
import { getPurchaseRecords, getDashboardStats, createPurchaseRecord, updatePurchaseRecord, deletePurchaseRecord, getPurchaseAddresses } from '../services/purchaseService'
import { searchByCode, createGoods, getGoodsUnits, getGoodsSpecs } from '../services/goodsService'
import { getSuppliers } from '../services/supplierService'
import { getPaymentMethods } from '../services/settingsService'
import { checkApiHealth } from '../services/api'
import GoodsPickerModal from '../components/purchase/GoodsPickerModal.vue'
import GoodsFormModal from '../components/goods/GoodsFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import type { PurchaseRecord, PurchaseFilters, Goods, StockStatus, QtyDirection, DashboardStats, Supplier } from '../types'

// ─── State ─────────────────────────────────────────────────────────────────
const records = ref<PurchaseRecord[]>([])
const stats = ref<DashboardStats | null>(null)
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const loading = ref(false)
const exporting = ref(false)
const apiOnline = ref<boolean | null>(null)
const apiChecking = ref(false)
const lastApiCheckAt = ref<Date | null>(null)
let apiHealthTimer: number | null = null
const selected = ref<PurchaseRecord[]>([])

const toast = useToast()
const confirm = useConfirm()

const SL = ['未入库', '已入库', '已打单'] as const
type StockSeverity = 'secondary' | 'success' | 'info'
const SL_SEVERITY: StockSeverity[] = ['secondary', 'success', 'info']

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

const systemStatus = computed(() => {
  if (apiChecking.value && apiOnline.value == null) {
    return { text: '检查连接中', detail: '正在连接 Node API', tone: 'checking', icon: 'ti ti-loader-2' }
  }
  if (apiOnline.value === false) {
    return { text: '连接异常', detail: 'Node API 未连接', tone: 'error', icon: 'ti ti-alert-triangle' }
  }
  if (loading.value || exporting.value) {
    return { text: '正在同步', detail: 'Node API 连接正常', tone: 'syncing', icon: 'ti ti-refresh' }
  }
  return { text: '系统就绪', detail: 'Node API 连接正常', tone: 'ready', icon: 'ti ti-plug-connected' }
})

const lastApiCheckLabel = computed(() => {
  if (!lastApiCheckAt.value) return '未检查'
  return lastApiCheckAt.value.toLocaleTimeString('zh-CN', { hour12: false })
})

async function refreshApiHealth() {
  apiChecking.value = true
  try {
    apiOnline.value = await checkApiHealth()
    lastApiCheckAt.value = new Date()
  } finally {
    apiChecking.value = false
  }
}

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
  Boolean(form.supplierName || form.spec || form.unit)
)

// Tracks the last code that was successfully resolved against the goods catalog.
// Used to detect when the user types a code that hasn't been verified yet.
const verifiedCode = ref('')

// Auto-clear field errors when user (or autofill) updates the value
watch(() => form.code, (newCode) => {
  codeErr.value = false
  if (newCode.trim() !== verifiedCode.value) {
    // User is editing the code away from the last verified value —
    // drop the autofilled goods info so a fresh lookup is required before save.
    form.goodsId = null
    form.spec = ''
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
  form.unit = g.unit
  form.supplierId = g.supplierId
  form.supplierName = g.supplierName
  form.price = g.price
  supplierErr.value = false
}

function clearAutoFill() {
  form.goodsId = null
  form.spec = ''
  form.unit = ''
  form.supplierId = null
  form.supplierName = ''
  form.price = null
  verifiedCode.value = ''
}

async function onCodeInput() {
  const code = form.code.trim()
  if (!code) { clearAutoFill(); return }
  const results = await searchByCode(code)
  if (results.length === 1) {
    fillGoods(results[0])
  } else if (results.length > 1) {
    pickerGoods.value = results
    pickerVisible.value = true
  } else {
    clearAutoFill()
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
  form.unit = ''
  form.price = null
  form.qty = null
  form.address = ''
  form.remark = ''
  verifiedCode.value = ''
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
    toast.add({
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
    toast.add({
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
      toast.add({ severity: 'warn', summary: '请先选择商品', detail: '存在多个匹配编号，请在弹窗中选择', life: 3000 })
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
      toast.add({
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
    toast.add({ severity: 'warn', summary: '请补全必填项', detail: `缺少：${missing}`, life: 3000 })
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
      toast.add({ severity: 'success', summary: '已更新进货记录', detail: form.code, life: 2000 })
    } else {
      await createPurchaseRecord({
        ...payload,
        stockStatus: 0,
        payStatus: 0,
        payAmount: null,
        payDate: null,
        payMethod: null,
      })
      toast.add({ severity: 'success', summary: '已新增进货记录', detail: form.code, life: 2000 })
    }
    resetForm()
    await loadRecords()
    focusCodeInput()
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 4000 })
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
        toast.add({ severity: 'info', summary: '已删除', detail: r.code, life: 2000 })
        await loadRecords()
      } catch (e: any) {
        toast.add({ severity: 'error', summary: '删除失败', detail: e?.message || String(e), life: 4000 })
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
        toast.add({ severity: 'info', summary: '已撤销付款', detail: r.code, life: 2000 })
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

function fillDefaultPaymentAmount() {
  paymentAmount.value = paymentDefaultAmount.value
  if (paymentErr.value) paymentErr.value = ''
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
    toast.add({ severity: 'success', summary: '已设为已付款', life: 2000 })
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
    apiOnline.value = true
    lastApiCheckAt.value = new Date()
  } catch (e) {
    apiOnline.value = false
    lastApiCheckAt.value = new Date()
    toast.add({ severity: 'error', summary: 'Node API 连接异常', detail: e instanceof Error ? e.message : String(e), life: 4000 })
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

// ─── Excel export ──────────────────────────────────────────────────────────
function escapeExcel(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function downloadExcel(rows: PurchaseRecord[]) {
  const headers = ['进货日期', '编号', '规格', '数量', '单位', '供货商', '单价', '小计', '入库状态', '付款状态', '付款金额', '付款日期', '客户地址', '备注']
  const body = rows.map(r => [
    r.date, r.code, r.spec, r.qty, r.unit, r.supplierName,
    r.price, r.subtotal.toFixed(2),
    SL[r.stockStatus] ?? '',
    r.payStatus === 1 ? '已付款' : '未付款',
    r.payAmount != null ? r.payAmount.toFixed(2) : '',
    r.payDate ?? '',
    r.address, r.remark,
  ])
  const html = `<!doctype html>
<html><head><meta charset="utf-8">
<style>table{border-collapse:collapse}th,td{border:1px solid #999;padding:4px 8px;white-space:nowrap}.num{mso-number-format:"0.00"}.text{mso-number-format:"\\@"}</style>
</head><body><table>
<thead><tr>${headers.map(h => `<th>${escapeExcel(h)}</th>`).join('')}</tr></thead>
<tbody>${body.map(row => `<tr>${row.map((cell, i) => `<td class="${[6, 7, 10].includes(i) ? 'num' : 'text'}">${escapeExcel(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
</table></body></html>`
  const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `purchase-records-${new Date().toISOString().slice(0, 10)}.xls`
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

async function exportExcel() {
  if (exporting.value) return
  exporting.value = true
  try {
    if (selected.value.length > 0) {
      downloadExcel(selected.value)
      toast.add({ severity: 'success', summary: '导出成功', detail: `${selected.value.length} 条已选记录`, life: 2000 })
      return
    }
    const result = await getPurchaseRecords(buildRecordFilters(1, Math.max(total.value, pageSize.value)))
    if (result.rows.length === 0) {
      toast.add({ severity: 'warn', summary: '没有可导出的进货记录', life: 2000 })
      return
    }
    downloadExcel(result.rows)
    toast.add({ severity: 'success', summary: '导出成功', detail: `${result.rows.length} 条`, life: 2000 })
  } finally {
    exporting.value = false
  }
}

// ─── F1/F2 shortcuts ───────────────────────────────────────────────────────
async function onPurchaseShortcut(e: KeyboardEvent) {
  // Don't fire while any modal is open (payment / picker / quick-add)
  if (paymentTarget.value || pickerVisible.value || quickAddVisible.value) return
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
    quickAddPrefill.value = { id: 0, code, spec: '', unit: '', supplierId: 0, supplierName: '', price: 0, remark: '' }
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

async function onQuickAddSave(data: { code: string; spec: string; unit: string; supplierId: number; supplierName: string; price: number; remark: string }) {
  try {
    const created = await createGoods({
      code: data.code,
      spec: data.spec,
      unit: data.unit,
      supplierId: data.supplierId,
      supplierName: data.supplierName,
      price: data.price,
      remark: data.remark,
    })
    quickAddVisible.value = false
    // Auto-fill the purchase form with the newly created goods
    fillGoods(created)
    toast.add({ severity: 'success', summary: '商品已创建', detail: `${created.code} ${created.spec}`, life: 2500 })
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '创建商品失败', detail: e?.message || String(e), life: 4000 })
  }
}

async function loadPaymentMethodOptions() {
  paymentMethods.value = await getPaymentMethods()
}

onMounted(() => {
  refreshApiHealth()
  apiHealthTimer = window.setInterval(refreshApiHealth, 10_000)
  loadRecords()
  loadSuppliers()
  loadGoodsMeta()
  loadPaymentMethodOptions()
  focusCodeInput()
  window.addEventListener('keydown', onPurchaseShortcut)
})
onActivated(focusCodeInput)
onBeforeUnmount(() => {
  if (apiHealthTimer) {
    window.clearInterval(apiHealthTimer)
    apiHealthTimer = null
  }
  window.removeEventListener('keydown', onPurchaseShortcut)
})
</script>

<template>
  <div class="purchase-page">
    <div class="kpi-row">
      <div class="kpi-item c-primary">
        <span class="kpi-lbl">本月进货 (Monthly Purchase)</span>
        <span class="kpi-val">¥{{ stats?.monthlyAmount?.toLocaleString() ?? '—' }}</span>
		<p>扣除退货的本月进货总金额</p>
        <i class="ti ti-shopping-cart"></i>
      </div>
      <div class="kpi-item c-warn">
        <span class="kpi-lbl">未入库 (Unstocked)</span>
        <span class="kpi-val">{{ stats?.unstockedCount ?? '—' }}</span>
		<p>所有未入库的进货记录</p>
        <i class="ti ti-package-off"></i>
      </div>
      <div class="kpi-item c-warn">
        <span class="kpi-lbl">未开票 (Uninvoiced)</span>
        <span class="kpi-val">{{ stats?.uninvoicedCount ?? '—' }}</span>
		<p>已入库未开票的进货记录数</p>
        <i class="ti ti-receipt-off"></i>
      </div>
      <div class="kpi-item c-danger">
        <span class="kpi-lbl">未付款（{{ stats?.unpaidSupplierCount ?? 0 }}家） (Unpaid Amount)</span>
        <span class="kpi-val">¥{{ stats?.unpaidAmount?.toLocaleString() ?? '—' }}</span>
		<p>截止当前所有未付款的金额</p>
        <i class="ti ti-cash-off"></i>
      </div>
      <div class="kpi-item">
        <span class="kpi-lbl">总记录（本月{{ stats?.monthlyRecords ?? 0 }}） (Total Records)</span>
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

            <div class="entry-autofill" :class="{ 'is-empty': !hasAutofill, 'is-invalid': supplierErr || specErr || unitErr }">
              <template v-if="hasAutofill">
                <span class="entry-autofill-label">
                  <i class="ti ti-sparkles"></i>识别信息
                </span>
                <span v-if="form.supplierName" class="entry-chip is-supplier"
                      :class="{ 'is-invalid': supplierErr }"
                      :title="form.supplierName">
                  <i class="ti ti-building-store"></i>{{ form.supplierName }}
                </span>
                <span v-if="form.supplierName && (form.spec || form.unit)" class="entry-autofill-divider" aria-hidden="true"></span>
                <span v-if="form.spec" class="entry-chip" :class="{ 'is-invalid': specErr }">
                  <i class="ti ti-ruler-measure"></i>{{ form.spec }}
                </span>
                <span v-if="form.spec && form.unit" class="entry-autofill-divider" aria-hidden="true"></span>
                <span v-if="form.unit" class="entry-chip is-unit" :class="{ 'is-invalid': unitErr }">
                  <i class="ti ti-package"></i>{{ form.unit }}
                </span>
              </template>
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
          <InputText v-model="filters.search" class="filter-input filter-span"
                     placeholder="编号 / 规格 / 供货商…" @keyup.enter="applyFilters" />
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
      striped-rows
      scrollable
      scroll-height="flex"
      :row-hover="true"
      :row-class="(data: PurchaseRecord) => data.qty < 0 ? 'row-return' : ''"
      class="pv-datatable"
    >
      <template #empty>
        <div class="pv-empty">暂无数据</div>
      </template>
      <template #loading>
        <div class="pv-empty">加载中…</div>
      </template>

      <Column selection-mode="multiple" header-style="width:36px" />
      <Column field="date" header="进货日期" style="width:104px">
        <template #body="{ data }">
          <span class="purchase-date-cell">{{ data.date }}</span>
        </template>
      </Column>
      <Column field="supplierName" header="供货商" style="width:auto">
        <template #body="{ data }">
          <span class="pv-supplier-cell">
            <span class="supplier-kind" :title="data.supplierType ? supplierTypeLabel(data.supplierType) : '供货商'">
              {{ data.supplierType ? supplierTypeLabel(data.supplierType) : '供货商' }}
            </span>
            <span class="supplier-name">{{ data.supplierName }}</span>
          </span>
        </template>
      </Column>
      <Column header="编号 / 规格" style="width:auto">
        <template #body="{ data }">
          <div class="goods-cell">
            <span class="goods-code pv-mono pv-semibold-number" :class="{ 'is-return': data.qty < 0 }">{{ data.code }}</span>
            <span class="goods-spec" :class="{ 'pv-muted': !data.spec }">{{ data.spec || '—' }}</span>
          </div>
        </template>
      </Column>
      <Column field="qty" header="数量(单位)" style="width:100px" header-class="pv-header-right" header-style="text-align:right" body-style="text-align:right">
        <template #body="{ data }">
          <span class="qty-cell pv-num" :class="{ 'is-return': data.qty < 0 }">
            <span class="pv-semibold-number">{{ data.qty }}</span>
            <span class="qty-unit">{{ data.unit }}</span>
          </span>
        </template>
      </Column>
      <Column field="price" header="单价" style="width:96px" header-class="pv-header-right" header-style="text-align:right" body-style="text-align:right">
        <template #body="{ data }">
          <span class="pv-num pv-price">¥{{ Number(data.price).toFixed(2) }}</span>
        </template>
      </Column>
      <Column field="subtotal" header="小计" style="width:120px" header-class="pv-header-right" header-style="text-align:right" body-style="text-align:right">
        <template #body="{ data }">
          <strong class="pv-num pv-subtotal pv-semibold-number" :class="{ 'is-return': data.subtotal < 0 }">¥{{ Number(data.subtotal).toFixed(2) }}</strong>
        </template>
      </Column>
      <Column header="入库状态" style="width:112px" header-class="pv-header-center" header-style="text-align:center" body-style="text-align:center">
        <template #body="{ data }">
          <div class="status-stack">
            <Tag
              :value="SL[data.stockStatus]"
              :severity="SL_SEVERITY[data.stockStatus]"
              class="tag-click"
              @click="cycleStockStatus(data)"
              v-tooltip.top="'点击切换'"
            />
          </div>
        </template>
      </Column>
      <Column header="付款状态" style="width:120px" header-class="pv-header-center" header-style="text-align:center" body-style="text-align:center">
        <template #body="{ data }">
          <div class="status-stack">
            <Tag
              v-if="data.payStatus !== 1"
              value="未付款"
              severity="warn"
              class="tag-click"
              @click="cyclePayStatus(data)"
              v-tooltip.top="'点击设为已付款'"
            />
            <div v-else class="paid-info" @click="cyclePayStatus(data)" v-tooltip.top="'点击撤销付款'">
              <strong class="paid-amount">¥{{ data.payAmount?.toFixed(2) }}<span v-if="data.payMethod" class="paid-method">（{{ data.payMethod }}）</span></strong>
              <span class="paid-date">{{ data.payDate }}</span>
            </div>
          </div>
        </template>
      </Column>
      <Column header="备注 / 地址" style="min-width:180px">
        <template #body="{ data }">
          <div class="note-cell">
            <span class="note-address" :class="{ 'pv-muted': !data.address }">{{ data.address || '—' }}</span>
            <span v-if="data.remark" class="note-remark">{{ data.remark }}</span>
          </div>
        </template>
      </Column>
      <Column header="操作" header-style="width:80px" body-style="width:80px;text-align:center">
        <template #body="{ data }">
          <Button
            v-if="isRecordEditable(data)"
            icon="ti ti-edit"
            severity="secondary" text rounded size="small"
            v-tooltip.top="'编辑'"
            @click.stop="openEdit(data)"
          />
          <Button
            v-else
            icon="ti ti-lock"
            severity="secondary" text rounded size="small" disabled
            v-tooltip.top="`${recordLockReason(data)}状态下，不可编辑`"
          />
          <Button icon="ti ti-trash" severity="danger" text rounded size="small" v-tooltip.top="'删除'" @click.stop="removeRecord(data)" />
        </template>
      </Column>

      <!-- Footer summary row for the visible page -->
      <ColumnGroup type="footer">
        <Row>
          <Column footer="本页合计：" :colspan="4" footer-style="text-align:right" />
          <Column :footer="String(totalQty)" />
          <Column :colspan="1" />
          <Column :footer="`¥${totalSub.toFixed(2)}`" footer-style="color:#c62828;font-weight:700" />
          <Column :colspan="4" />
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

  <div class="purchase-status-bar" :class="`is-${systemStatus.tone}`" role="status" aria-live="polite">
    <span class="purchase-status-ready">
      <span class="purchase-status-dot"></span>
      <span class="purchase-status-text">
        <i :class="systemStatus.icon"></i>
        <span>{{ systemStatus.text }}</span>
        <small>{{ systemStatus.detail }} · {{ lastApiCheckLabel }}</small>
      </span>
    </span>
    <span class="purchase-status-divider"></span>
    <span class="purchase-status-shortcut"><kbd>F1</kbd> 保存</span>
    <span class="purchase-status-shortcut"><kbd>F2</kbd> 清空</span>
  </div>
  </div>

  <!-- ─── Goods picker ───────────────────────────────────────────────── -->
  <GoodsPickerModal
    :visible="pickerVisible"
    :code="form.code"
    :goods="pickerGoods"
    @select="onPickerSelect"
    @close="pickerVisible = false"
  />

  <!-- ─── Payment dialog ─────────────────────────────────────────────── -->
  <Dialog
    :visible="!!paymentTarget"
    @update:visible="(v: boolean) => { if (!v) closePaymentDialog() }"
    modal
    :style="{ width: '560px' }"
    :draggable="false"
    :dismissable-mask="!paymentSaving"
    :closable="!paymentSaving"
    :pt="{
      root:    { class: 'payment-dialog' },
      header:  { style: 'padding: 16px 20px; border-bottom: 1px solid #e5e7eb;' },
      content: { style: 'padding: 0; background: #f8fafc;' },
      footer:  { style: 'padding: 12px 20px; border-top: 1px solid #e5e7eb; background: #fff;' },
    }"
  >
    <template #header>
      <div class="payment-dialog-hd">
        <span class="payment-dialog-hd-icon" :class="{ 'is-return': isReturnPayment }">
          <i :class="isReturnPayment ? 'ti ti-arrow-back-up' : 'ti ti-cash'"></i>
        </span>
        <div class="payment-dialog-hd-text">
          <span class="payment-dialog-hd-title">{{ isReturnPayment ? '登记退款' : '登记付款' }}</span>
          <span class="payment-dialog-hd-sub">
            {{ isReturnPayment ? '输入实际收到的退款金额（负数）并选择退款方式' : '输入实际付款金额并选择付款方式' }}
          </span>
        </div>
      </div>
    </template>

    <div v-if="paymentTarget" class="payment-body">
      <!-- Record summary -->
      <section class="payment-summary">
        <div class="payment-summary-main">
          <span class="payment-summary-code">{{ paymentTarget.code }}</span>
          <span class="payment-summary-spec">{{ paymentTarget.spec }}</span>
        </div>
        <div class="payment-summary-meta">
          <span><i class="ti ti-calendar"></i>{{ paymentTarget.date }}</span>
          <span><i class="ti ti-building-store"></i>{{ paymentTarget.supplierName }}</span>
          <span><i class="ti ti-package"></i>{{ paymentTarget.qty }} {{ paymentTarget.unit }}</span>
        </div>
      </section>

      <!-- Amount section -->
      <section class="payment-section">
        <header class="payment-section-hd">
          <span class="payment-section-title">{{ isReturnPayment ? '退款金额' : '付款金额' }}</span>
          <span class="payment-section-aside">
            {{ isReturnPayment ? '应退' : '应付' }} <strong>{{ formatCurrency(paymentDefaultAmount) }}</strong>
          </span>
        </header>
        <div class="payment-amount-wrap" :class="{ 'is-over': paymentExceeds, 'is-return': isReturnPayment }">
          <span class="payment-amount-currency" aria-hidden="true">¥</span>
          <InputNumber
            v-model="paymentAmount"
            :min="isReturnPayment ? undefined : 0"
            :max="isReturnPayment ? 0 : undefined"
            :max-fraction-digits="2"
            mode="decimal" locale="zh-CN"
            :input-style="{ width: '100%' }"
            autofocus
            class="payment-amount-input"
            @keyup.enter="confirmPayment"
          />
          <button
            type="button"
            class="payment-amount-reset"
            v-tooltip.top="`恢复默认 ${formatCurrency(paymentDefaultAmount)}`"
            :disabled="paymentAmount === paymentDefaultAmount"
            @click="fillDefaultPaymentAmount"
          >
            <i class="ti ti-rotate"></i>
            <span>恢复</span>
          </button>
        </div>
        <div class="payment-amount-foot">
          <span v-if="paymentExceeds" class="payment-amount-warning">
            <i class="ti ti-alert-triangle"></i>
            高于{{ isReturnPayment ? '应退' : '应付' }} {{ formatCurrency(paymentOverage) }}，保存时需再次确认
          </span>
          <span v-else-if="isReturnPayment" class="payment-amount-foot-hint payment-amount-foot-return">
            <i class="ti ti-info-circle"></i>
            退货记录请输入 0 或负数表示实际退款
          </span>
          <span v-else class="payment-amount-foot-hint">
            <i class="ti ti-info-circle"></i>
            按 <kbd>Enter</kbd> 快速保存
          </span>
        </div>
      </section>

      <!-- Payment method section -->
      <section class="payment-section">
        <header class="payment-section-hd">
          <span class="payment-section-title">付款方式</span>
          <span v-if="paymentMethod" class="payment-section-aside payment-section-aside-active">
            <i class="ti ti-check"></i>已选择 {{ paymentMethod }}
          </span>
        </header>
        <div class="payment-method-tags" role="radiogroup" aria-label="付款方式">
          <button
            v-for="m in paymentMethods"
            :key="m"
            type="button"
            role="radio"
            :aria-checked="paymentMethod === m"
            class="payment-method-tag"
            :class="{ 'is-active': paymentMethod === m }"
            @click="paymentMethod = m; paymentErr = ''"
          >
            <i class="ti ti-check payment-method-tag-check" aria-hidden="true"></i>
            <span class="payment-method-tag-label">{{ m }}</span>
          </button>
          <span v-if="!paymentMethods.length" class="payment-method-empty">未配置付款方式，请前往设置页添加</span>
        </div>
      </section>

      <p v-if="paymentErr" class="payment-error">
        <i class="ti ti-alert-circle"></i>{{ paymentErr }}
      </p>
    </div>

    <template #footer>
      <div class="payment-footer">
        <Button label="取消" severity="secondary" outlined :disabled="paymentSaving" @click="closePaymentDialog" />
        <Button :label="paymentSaving ? '保存中…' : '保存付款'" icon="ti ti-device-floppy"
                :loading="paymentSaving" @click="confirmPayment" />
      </div>
    </template>
  </Dialog>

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
.kpi-val       { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; font-weight: 900; color: #1a2745; font-variant-numeric: tabular-nums; -webkit-text-stroke: .35px currentColor; }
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

/* Payment info (dual-line cell) */
.paid-info     { display: inline-flex; flex-direction: column; align-items: center; line-height: 1.25;
                 cursor: pointer; padding: 2px 6px; border-radius: 3px; transition: background .12s; }
.paid-info:hover { background: #edf3fc; }
.paid-amount   { font-size: 12px; font-weight: 700; color: #0d6e56; font-variant-numeric: tabular-nums; }
.paid-method   { font-weight: 500; color: #3b5998; }
.paid-date     { font-size: 10px; color: #888; }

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
    "value icon";
  align-items: center;
  column-gap: 12px;
  padding: 14px 16px;
  border: 1px solid #e2e8f0;
  border-left: 4px solid #94a3b8;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
  transition: box-shadow .18s ease;
}
.kpi-item:hover {
  box-shadow: 0 6px 12px rgba(15, 23, 42, .12);
}
.kpi-item i {
  grid-area: icon;
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 0;
  background: transparent;
  font-size: 30px;
  opacity: .2;
}
.kpi-val {
  grid-area: value;
  min-width: 0;
  font-size: 19px;
  line-height: 1.2;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-weight: 900;
  color: #0f172a;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-text-stroke: .35px currentColor;
}
.kpi-lbl {
  grid-area: label;
  min-width: 0;
  margin-bottom: 4px;
  font-size: 10.5px;
  font-weight: 650;
  color: #64748b;
  letter-spacing: .04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-item.c-primary { border-left-color: #3b5998; }
.kpi-item.c-warn { border-left-color: #b56c00; }
.kpi-item.c-danger { border-left-color: #c62828; }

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
.filter-panel-hd {
  background: transparent;
  border-bottom: 0;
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
.panel-title-wrap i { font-size: 17px; color: #3b5998; }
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

.purchase-status-bar {
  position: fixed;
  right: 18px;
  bottom: 16px;
  z-index: 50;
  display: inline-flex;
  align-items: center;
  gap: 12px;
  padding: 8px 14px;
  border: 1px solid rgba(255, 255, 255, .2);
  border-radius: 999px;
  background: rgba(59, 89, 152, .92);
  box-shadow: 0 8px 24px rgba(15, 23, 42, .2);
  color: #fff;
  font-size: 11px;
  backdrop-filter: blur(8px);
}
.purchase-status-bar.is-error {
  background: rgba(185, 28, 28, .94);
}
.purchase-status-bar.is-syncing,
.purchase-status-bar.is-checking {
  background: rgba(181, 108, 0, .94);
}
.purchase-status-ready,
.purchase-status-shortcut {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.purchase-status-ready { font-weight: 600; }
.purchase-status-text {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.purchase-status-text > i {
  font-size: 14px;
}
.purchase-status-bar.is-syncing .purchase-status-text > i,
.purchase-status-bar.is-checking .purchase-status-text > i {
  animation: purchase-status-spin 1s linear infinite;
}
.purchase-status-text small {
  margin-left: 3px;
  color: rgba(255, 255, 255, .78);
  font-size: 10px;
  font-weight: 500;
}
.purchase-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #34d399;
  box-shadow: 0 0 0 3px rgba(52, 211, 153, .16);
  animation: purchase-status-pulse 1.8s ease-in-out infinite;
}
.purchase-status-bar.is-error .purchase-status-dot {
  background: #fecaca;
  box-shadow: 0 0 0 3px rgba(254, 202, 202, .18);
}
.purchase-status-bar.is-syncing .purchase-status-dot,
.purchase-status-bar.is-checking .purchase-status-dot {
  background: #fde68a;
  box-shadow: 0 0 0 3px rgba(253, 230, 138, .18);
}
.purchase-status-divider {
  width: 1px;
  height: 13px;
  background: rgba(255, 255, 255, .22);
}
.purchase-status-shortcut kbd {
  min-width: 22px;
  padding: 0 4px;
  border: 1px solid rgba(255, 255, 255, .22);
  border-radius: 3px;
  background: rgba(255, 255, 255, .1);
  color: inherit;
  font-family: inherit;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}
@keyframes purchase-status-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: .45; }
}
@keyframes purchase-status-spin {
  to { transform: rotate(360deg); }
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
  min-height: 38px;
  padding: 7px 10px;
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
  background: #f4f7ff;
}
.entry-subtotal-value {
  font-size: 19px;
  font-weight: 800;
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
  justify-content: flex-end;
}
:deep(.pv-datatable .p-datatable-thead > tr > th.pv-header-center .p-datatable-column-header-content) {
  justify-content: center;
}
:deep(.pv-datatable .p-datatable-tbody > tr > td) {
  padding: 9px 12px;
  border-color: #eef2f7;
  vertical-align: middle;
}
:deep(.pv-datatable .p-datatable-tbody > tr:hover > td) {
  background: #f8fafc;
}
:deep(.pv-datatable .p-datatable-tbody > tr:not(.row-return):hover > td:first-child) {
  box-shadow: inset 4px 0 0 0 #00236f;
}
:deep(.pv-datatable .p-datatable-tbody > tr.row-return > td:first-child) {
  box-shadow: inset 4px 0 0 0 #047857;
}
:deep(.pv-datatable .p-datatable-tbody > tr.row-return > td) {
  background: inherit !important;
  color: inherit;
}
:deep(.pv-datatable .p-datatable-tbody > tr.row-return:hover > td) {
  background: #f8fafc !important;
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
  color: #00236f !important;
}
.goods-spec,
.note-address {
  min-width: 0;
  color: #64748b;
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
  justify-content: flex-end;
  gap: 5px;
  width: 100%;
  font-size: 13.5px;
  font-weight: 900 !important;
  color: #000 !important;
}
.pv-price { color: #000; }
.qty-unit {
  display: inline-block;
  color: #94a3b8;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
}
.status-stack {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.pv-subtotal,
:deep(.pv-subtotal) {
  font-size: 13.5px;
  color: #0369a1 !important;
  font-weight: 600 !important;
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
  color: #94a3b8;
  font-size: 11px;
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

/* ── Payment dialog ─────────────────────────────────────────────── */
.payment-dialog-hd { display: flex; align-items: center; gap: 12px; }
.payment-dialog-hd-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px;
  border-radius: 10px;
  background: linear-gradient(135deg, #3b5998 0%, #2b5797 100%);
  color: #fff; font-size: 20px;
  flex-shrink: 0;
}
.payment-dialog-hd-icon.is-return {
  background: linear-gradient(135deg, #16a34a 0%, #15803d 100%);
}
.payment-dialog-hd-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.payment-dialog-hd-title { font-size: 15px; font-weight: 700; color: #0f172a; line-height: 1.2; }
.payment-dialog-hd-sub   { font-size: 12px; color: #6b7280; line-height: 1.2; }

.payment-body { display: flex; flex-direction: column; padding: 16px 20px 4px; gap: 14px; }

/* Record summary card */
.payment-summary {
  padding: 12px 14px;
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  display: flex; flex-direction: column; gap: 6px;
}
.payment-summary-main { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex-wrap: wrap; }
.payment-summary-code {
  font-size: 14px; font-weight: 700; color: #1f2937;
  font-variant-numeric: tabular-nums;
  padding: 1px 8px;
  background: #f1f5f9;
  border-radius: 4px;
}
.payment-summary-spec { font-size: 13px; color: #475569; font-weight: 500; }
.payment-summary-meta {
  display: flex; flex-wrap: wrap; gap: 4px 14px;
  font-size: 12px; color: #6b7280;
}
.payment-summary-meta span { display: inline-flex; align-items: center; gap: 4px; }
.payment-summary-meta i { font-size: 13px; opacity: .7; }

/* Section block */
.payment-section {
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 12px 14px;
  display: flex; flex-direction: column; gap: 8px;
}
.payment-section-hd {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px;
}
.payment-section-title {
  font-weight: 600; color: #334155;
  letter-spacing: .04em;
}
.payment-section-aside {
  font-size: 12px; color: #64748b;
  font-variant-numeric: tabular-nums;
}
.payment-section-aside strong { color: #0f172a; font-weight: 700; }
.payment-section-aside-active {
  display: inline-flex; align-items: center; gap: 4px;
  color: var(--p-primary-700, #2b5797); font-weight: 600;
}
.payment-section-aside-active i { font-size: 14px; }

/* Currency-styled amount input */
.payment-amount-wrap {
  position: relative;
  display: flex; align-items: stretch;
  height: 56px;
  background: linear-gradient(135deg, #f8fafc 0%, #eef2f7 100%);
  border: 1px solid #cbd5e1;
  border-radius: 10px;
  transition: border-color .15s, box-shadow .15s, background-color .15s;
}
.payment-amount-wrap:focus-within {
  border-color: var(--p-primary-500, #3b5998);
  background: #fff;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--p-primary-500, #3b5998) 18%, transparent);
}
.payment-amount-wrap.is-over {
  border-color: #f59e0b;
  background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%);
}
.payment-amount-wrap.is-over:focus-within {
  box-shadow: 0 0 0 3px rgba(245, 158, 11, .22);
}
.payment-amount-wrap.is-return {
  background: linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%);
  border-color: #86efac;
}
.payment-amount-wrap.is-return:focus-within {
  border-color: #16a34a;
  box-shadow: 0 0 0 3px rgba(22, 163, 74, .22);
}
/* When both is-over and is-return, the over warning takes precedence */
.payment-amount-wrap.is-over.is-return {
  background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%);
  border-color: #f59e0b;
}

.payment-amount-currency {
  display: inline-flex; align-items: center; justify-content: center;
  width: 44px;
  font-size: 26px; font-weight: 700;
  color: #64748b;
  border-right: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  user-select: none;
}
.payment-amount-wrap.is-over .payment-amount-currency { color: #b45309; }
.payment-amount-wrap.is-return .payment-amount-currency { color: #15803d; }
.payment-amount-wrap.is-over.is-return .payment-amount-currency { color: #b45309; }
.payment-amount-wrap:focus-within .payment-amount-currency { color: var(--p-primary-700, #2b5797); }

:deep(.payment-amount-input.p-inputnumber) { flex: 1; min-width: 0; }
:deep(.payment-amount-input.p-inputnumber input) {
  width: 100%; height: 54px;
  padding: 0 14px;
  border: none !important;
  background: transparent !important;
  box-shadow: none !important;
  font-size: 26px; font-weight: 700;
  color: #0f172a;
  letter-spacing: .02em;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
:deep(.payment-amount-input.p-inputnumber input:focus) { box-shadow: none !important; }
.payment-amount-wrap.is-over :deep(.payment-amount-input.p-inputnumber input) { color: #92400e; }
.payment-amount-wrap.is-return :deep(.payment-amount-input.p-inputnumber input) { color: #15803d; }
.payment-amount-wrap.is-over.is-return :deep(.payment-amount-input.p-inputnumber input) { color: #92400e; }

.payment-amount-reset {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  padding: 0 12px;
  border: none;
  background: transparent;
  color: #64748b;
  font: inherit; font-size: 12px; font-weight: 500;
  cursor: pointer;
  border-left: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  border-radius: 0 10px 10px 0;
  transition: background-color .12s, color .12s;
}
.payment-amount-reset:hover:not(:disabled) {
  background: color-mix(in srgb, var(--p-primary-500, #3b5998) 8%, transparent);
  color: var(--p-primary-600, #2d4373);
}
.payment-amount-reset:disabled { opacity: .35; cursor: default; }
.payment-amount-reset i { font-size: 15px; }

.payment-amount-foot {
  display: flex; align-items: center; min-height: 18px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.payment-amount-foot-hint {
  display: inline-flex; align-items: center; gap: 4px;
  color: #94a3b8;
}
.payment-amount-foot-hint kbd {
  padding: 0 4px; font-size: 10px;
  background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 3px;
  color: #475569; font-family: inherit;
}
.payment-amount-foot-return { color: #15803d; }
.payment-amount-warning {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 9px;
  background: #fef3c7;
  border: 1px solid #fcd34d;
  border-radius: 11px;
  color: #92400e;
  font-weight: 600;
}
.payment-amount-warning i { font-size: 13px; }

.payment-method-tags {
  display: flex; flex-wrap: wrap; gap: 6px;
}
.payment-method-tag {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 6px 14px;
  background: #fff;
  border: 1px solid #d1d5db;
  border-radius: 18px;
  /* Keep weight constant across states so selecting a tag never reflows widths */
  font: inherit; font-size: 12px; font-weight: 600; color: #4b5563;
  cursor: pointer;
  transition: background-color .12s, border-color .12s, color .12s, box-shadow .12s;
}
.payment-method-tag:hover {
  background: #f3f4f6;
  border-color: #9ca3af;
  color: #1f2937;
}
.payment-method-tag.is-active {
  background: var(--p-primary-500, #3b5998);
  border-color: var(--p-primary-500, #3b5998);
  color: var(--p-primary-contrast-color, #fff);
  /* Inset ring instead of outset shadow so neighbours don't reflow */
  box-shadow: inset 0 0 0 1px color-mix(in srgb, white 55%, transparent);
}
.payment-method-tag.is-active:hover {
  background: var(--p-primary-600, #2d4373);
  border-color: var(--p-primary-600, #2d4373);
  color: var(--p-primary-contrast-color, #fff);
}
/* Always reserve space for the check icon; only its opacity toggles */
.payment-method-tag-check {
  font-size: 14px; width: 14px; flex-shrink: 0;
  opacity: 0;
  transition: opacity .12s;
}
.payment-method-tag.is-active .payment-method-tag-check { opacity: 1; }
.payment-method-tag-label { line-height: 1; }
.payment-method-empty {
  font-size: 12px; color: #9ca3af; font-style: italic;
}
.payment-error {
  display: flex; align-items: center; gap: 6px;
  margin: 0;
  padding: 8px 12px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 6px;
  color: #b91c1c; font-size: 12px; font-weight: 500;
}
.payment-error i { font-size: 15px; }

.payment-footer { display: flex; justify-content: flex-end; gap: 8px; }
</style>
