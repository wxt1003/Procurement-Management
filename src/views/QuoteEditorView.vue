<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import Dialog from 'primevue/dialog'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Textarea from 'primevue/textarea'
import { getAttendanceEmployees } from '../services/attendanceService'
import { createGoods, getGoods, getGoodsSpecs, getGoodsUnits, searchByCode } from '../services/goodsService'
import { createQuote, getNextQuoteNo, getQuote, updateQuote } from '../services/quoteService'
import { defaultQuoteCompanyInfo, getQuoteCompanyInfo } from '../services/settingsService'
import { getSuppliers } from '../services/supplierService'
import QuotePrintSheet from '../components/quote/QuotePrintSheet.vue'
import GoodsFormModal from '../components/goods/GoodsFormModal.vue'
import type { AttendanceEmployee, CreateGoodsDto, Goods, Quote, QuoteDraft, QuoteFee, QuotePdfColumn, QuoteStatus, Supplier } from '../types'

type EditorItem = { area: string; product: Goods | null; qty: number | null; unitPrice: number | null; remark: string; searchQuery: string }
type EditorFee = { description: string; amount: number | null }
type QuoteItemCellField = 'area' | 'model' | 'qty' | 'unitPrice' | 'remark'
const route = useRoute(); const router = useRouter(); const toast = useToast()
const loading = ref(true); const saving = ref(false); const quoteId = ref<number | null>(null); const quoteNo = ref(''); const quoteUpdatedAt = ref('')
const allGoods = ref<Goods[]>([])
const employees = ref<AttendanceEmployee[]>([])
const suppliers = ref<Supplier[]>([]); const goodsUnits = ref<string[]>([]); const goodsSpecs = ref<string[]>([])
const quickAddVisible = ref(false); const quickAddCode = ref(''); const quickAddTarget = ref<EditorItem | null>(null)
const modelMatchDialogVisible = ref(false)
const modelMatchQuery = ref('')
const modelMatchCandidates = ref<Goods[]>([])
const modelMatchTarget = ref<EditorItem | null>(null)
const modelMatchTargetIndex = ref<number | null>(null)
const modelMatchSearching = ref(false)
const activeQuoteItemCell = ref<{ rowIndex: number; field: QuoteItemCellField; editing: boolean } | null>(null)
const draggedItemIndex = ref<number | null>(null)
const dragOverItemIndex = ref<number | null>(null)
const pdfPreviewVisible = ref(false)
const pdfDocumentTitle = ref<'报价单' | '出货单'>('报价单')
const flashingItemIndex = ref<number | null>(null)
let blankRowFlashTimer: ReturnType<typeof setTimeout> | null = null
type AutoSaveState = 'idle' | 'pending' | 'waiting' | 'saving' | 'saved' | 'error'
const autoSaveState = ref<AutoSaveState>('idle')
const lastSavedAt = ref('')
const autoSaveReady = ref(false)
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let lastSavedSnapshot = ''
const collapsedCards = reactive({ info: false, customer: false, items: false, remark: false })
const companyInfo = ref({ ...defaultQuoteCompanyInfo })
const pdfColumns: Array<{ key: QuotePdfColumn; label: string }> = [{key:'area',label:'区域'},{key:'brand',label:'品牌'},{key:'model',label:'型号'},{key:'specification',label:'规格'},{key:'unit',label:'单位'},{key:'qty',label:'数量'},{key:'unitPrice',label:'单价'},{key:'amount',label:'金额'},{key:'remark',label:'备注'}]
const statuses = [{label:'草稿',value:'DRAFT'},{label:'已发送',value:'SENT'},{label:'已确认',value:'CONFIRMED'},{label:'已作废',value:'VOID'}]
const form = reactive({ status: 'DRAFT' as QuoteStatus, customerName: '', contact: '', contactPhone: '', address: '', customerRemark: '', quoteDate: new Date().toISOString().slice(0,10), validUntil: new Date(Date.now()+864000000).toISOString().slice(0,10), preparedBy: '', remark: '', feeItems: [] as EditorFee[], pdfColumns: pdfColumns.map(column => column.key), items: [] as EditorItem[] })
const subtotal = computed(() => form.items.reduce((sum, item) => sum + (Number(item.qty) || 0) * (Number(item.unitPrice) || 0), 0))
const totalAmount = computed(() => subtotal.value + form.feeItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0))
const autoSaveLabel = computed(() => ({ idle:'自动保存已开启', pending:'等待自动保存', waiting:'待补全必填项', saving:'正在自动保存…', saved:lastSavedAt.value ? `已自动保存 ${lastSavedAt.value}` : '已自动保存', error:'自动保存失败' }[autoSaveState.value]))
const autoSaveIcon = computed(() => ({
  idle: 'cloud-arrow-up',
  pending: 'clock',
  waiting: 'warning',
  saving: 'sync',
  saved: 'checkmark-circle',
  error: 'warning',
}[autoSaveState.value]))
const previewQuote = computed<Quote>(() => ({ id: quoteId.value || 0, quoteNo: quoteNo.value || '报价单编号', status: form.status, customerName: form.customerName || '未填写客户', contact: form.contact, contactPhone: form.contactPhone, address: form.address, customerRemark: form.customerRemark, quoteDate: form.quoteDate, validUntil: form.validUntil, preparedBy: form.preparedBy, remark: form.remark, freightDesc: form.feeItems[0]?.description || '', freightAmount: Number(form.feeItems[0]?.amount) || 0, otherDesc: form.feeItems[1]?.description || '', otherAmount: Number(form.feeItems[1]?.amount) || 0, feeItems: form.feeItems.map(item => ({ description: item.description, amount: Number(item.amount) || 0 })), itemSubtotal: subtotal.value, totalAmount: totalAmount.value, pdfColumns: form.pdfColumns, createdAt: '', updatedAt: '', items: form.items.filter(item => item.product).map((item, index) => ({ goodsId: item.product!.id, area: item.area, brand: item.product!.brand, model: item.product!.code, specification: item.product!.spec, specUnit: item.product!.specUnit, unit: item.product!.unit, qty: Number(item.qty) || 0, unitPrice: Number(item.unitPrice) || 0, remark: item.remark, amount: (Number(item.qty) || 0) * (Number(item.unitPrice) || 0), sortOrder: index })) }))
function money(value: number) { return '¥' + Number(value || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
function rowNo(index: number) { return '#' + String(index + 1).padStart(3, '0') }
function hasQuoteItemCellData(item: EditorItem, field: QuoteItemCellField) {
  if (field === 'model') return !!item.product || !!item.searchQuery.trim()
  if (field === 'qty' || field === 'unitPrice') return item[field] !== null
  return item[field].trim().length > 0
}
function isQuoteItemCellSelected(index: number, field: QuoteItemCellField) {
  return activeQuoteItemCell.value?.rowIndex === index && activeQuoteItemCell.value.field === field
}
function isQuoteItemCellEditing(index: number, field: QuoteItemCellField) {
  return isQuoteItemCellSelected(index, field) && activeQuoteItemCell.value?.editing === true
}
function shouldShowQuoteItemCellEditor(item: EditorItem, index: number, field: QuoteItemCellField) {
  return isQuoteItemCellEditing(index, field) || !hasQuoteItemCellData(item, field)
}
function getQuoteCellInputElement(row: HTMLElement | null, field: QuoteItemCellField): HTMLInputElement | null {
  if (!row) return null
  const selector = field === 'area'
    ? '.quote-area-control'
    : field === 'model'
      ? '.quote-model-control'
      : field === 'qty'
        ? '.quote-qty-control'
        : field === 'unitPrice'
          ? '.quote-price-control'
          : '.quote-remark-control'
  const el = row.querySelector(selector) as HTMLElement | null
  if (!el) return null
  if (el instanceof HTMLInputElement) return el
  return el.querySelector('input')
}
function selectQuoteItemCell(index: number, field: QuoteItemCellField) {
  activeQuoteItemCell.value = { rowIndex: index, field, editing: false }
}
function beginQuoteItemCellEdit(index: number, field: QuoteItemCellField, event?: MouseEvent | KeyboardEvent) {
  const item = form.items[index]
  if (item && field === 'model' && !item.searchQuery && item.product?.code) {
    item.searchQuery = item.product.code
  }
  activeQuoteItemCell.value = { rowIndex: index, field, editing: true }
  const row = event && 'currentTarget' in event && event.currentTarget
    ? (event.currentTarget as HTMLElement).closest('tr')
    : document.querySelector<HTMLElement>(`tr[data-item-index="${index}"]`)
  nextTick(() => {
    const input = getQuoteCellInputElement(row, field)
    input?.focus({ preventScroll: true })
    input?.select()
  })
}
function finishQuoteItemCellEdit(item: EditorItem, index: number, field: QuoteItemCellField) {
  if (!isQuoteItemCellEditing(index, field)) return
  activeQuoteItemCell.value = hasQuoteItemCellData(item, field) ? { rowIndex: index, field, editing: false } : null
}
function quoteItemModelLabel(item: EditorItem) { return item.product?.code || item.searchQuery }
function toggleCard(key: keyof typeof collapsedCards) { collapsedCards[key] = !collapsedCards[key] }
function isBlankItem(item: EditorItem) { return !item.area.trim() && !item.product && !item.searchQuery.trim() && item.qty == null && item.unitPrice == null && !item.remark.trim() }
function flashBlankItem(index: number) { flashingItemIndex.value = null; if (blankRowFlashTimer) clearTimeout(blankRowFlashTimer); nextTick(() => { flashingItemIndex.value = index; document.querySelector<HTMLElement>(`tr[data-item-index="${index}"]`)?.scrollIntoView({ behavior:'smooth', block:'nearest' }); blankRowFlashTimer = setTimeout(() => { flashingItemIndex.value = null; blankRowFlashTimer = null }, 2000) }) }
function addItem() { const blankIndex = form.items.findIndex(isBlankItem); if (blankIndex >= 0) { flashBlankItem(blankIndex); return } form.items.push({ area: '', product: null, qty: null, unitPrice: null, remark: '', searchQuery: '' }) }
async function handleDetailEnter(event: KeyboardEvent) { const target = event.target as HTMLInputElement | null; if (!target || target.tagName !== 'INPUT' || target.readOnly || target.disabled) return; const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('.items-card tbody input:not([readonly]):not([disabled])')); const index = inputs.indexOf(target); if (index < 0) return; event.preventDefault(); if (index < inputs.length - 1) { inputs[index + 1].focus(); inputs[index + 1].select(); return } form.items.push({ area: '', product: null, qty: null, unitPrice: null, remark: '', searchQuery: '' }); await nextTick(); const nextInputs = Array.from(document.querySelectorAll<HTMLInputElement>('.items-card tbody input:not([readonly]):not([disabled])')); nextInputs[index + 1]?.focus() }
function removeItem(index: number) { form.items.splice(index, 1) }
function onItemDragStart(event: DragEvent, index: number) {
  draggedItemIndex.value = index
  event.dataTransfer?.setData('text/plain', String(index))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
function onItemDragOver(event: DragEvent, index: number) {
  if (draggedItemIndex.value === null || draggedItemIndex.value === index) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dragOverItemIndex.value = index
}
function onItemDrop(event: DragEvent, targetIndex: number) {
  event.preventDefault()
  const sourceIndex = draggedItemIndex.value
  if (sourceIndex === null || sourceIndex === targetIndex) { draggedItemIndex.value = null; dragOverItemIndex.value = null; return }
  const [item] = form.items.splice(sourceIndex, 1)
  form.items.splice(sourceIndex < targetIndex ? targetIndex - 1 : targetIndex, 0, item)
  activeQuoteItemCell.value = null
  draggedItemIndex.value = null
  dragOverItemIndex.value = null
}
function onItemDragEnd() { draggedItemIndex.value = null; dragOverItemIndex.value = null }
function addFee() { form.feeItems.push({ description: '', amount: null }) }
function removeFee(index: number) { form.feeItems.splice(index, 1) }
function focusQuoteItemField(index: number, field: QuoteItemCellField) {
  const item = form.items[index]
  if (item && field === 'model' && !item.searchQuery && item.product?.code) {
    item.searchQuery = item.product.code
  }
  activeQuoteItemCell.value = { rowIndex: index, field, editing: true }
  nextTick(() => {
    const row = document.querySelector<HTMLElement>(`tr[data-item-index="${index}"]`)
    const input = getQuoteCellInputElement(row, field)
    input?.focus({ preventScroll: true })
    input?.select()
  })
}
function applyMatchedProduct(item: EditorItem, product: Goods, index: number) {
  item.product = product
  item.searchQuery = product.code
  focusQuoteItemField(index, 'qty')
}
function closeModelMatchDialog(refocusModel = false) {
  const targetIndex = modelMatchTargetIndex.value
  modelMatchDialogVisible.value = false
  modelMatchCandidates.value = []
  modelMatchTarget.value = null
  modelMatchTargetIndex.value = null
  if (refocusModel && targetIndex !== null) focusQuoteItemField(targetIndex, 'model')
}
function chooseModelMatch(product: Goods) {
  const item = modelMatchTarget.value
  const index = modelMatchTargetIndex.value
  if (!item || index === null) return
  closeModelMatchDialog()
  applyMatchedProduct(item, product, index)
}
async function handleModelEnter(event: KeyboardEvent, item: EditorItem, index: number) {
  const query = (event.target as HTMLInputElement | null)?.value.trim() || item.searchQuery.trim()
  item.searchQuery = query
  if (!query || modelMatchSearching.value) {
    if (!query) toast.add({ severity: 'warn', summary: '请输入型号', life: 1600 })
    return
  }

  modelMatchSearching.value = true
  try {
    const matches = await searchByCode(query)
    if (matches.length === 1) {
      applyMatchedProduct(item, matches[0], index)
      return
    }

    item.product = null
    modelMatchTarget.value = item
    modelMatchTargetIndex.value = index
    modelMatchQuery.value = query
    modelMatchCandidates.value = matches
    modelMatchDialogVisible.value = true
  } catch (error) {
    toast.add({ severity: 'error', summary: '型号查询失败', detail: error instanceof Error ? error.message : String(error), life: 3000 })
  } finally {
    modelMatchSearching.value = false
  }
}
function openQuickAdd(item: EditorItem) { const code = item.searchQuery.trim(); if (!code) return; quickAddTarget.value = item; quickAddCode.value = code; quickAddVisible.value = true }
function openStandaloneGoodsAdd() { quickAddTarget.value = null; quickAddCode.value = ''; quickAddVisible.value = true }
function closeQuickAdd() { quickAddVisible.value = false; quickAddTarget.value = null; quickAddCode.value = '' }
function createGoodsFromModelMatch() {
  const item = modelMatchTarget.value
  if (!item) return
  closeModelMatchDialog()
  openQuickAdd(item)
}
async function handleQuickGoodsSave(data: CreateGoodsDto) {
  try {
    const target = quickAddTarget.value
    const targetIndex = target ? form.items.indexOf(target) : -1
    const created = await createGoods(data)
    allGoods.value = [...allGoods.value, created]
    if (target) {
      target.product = created
      target.searchQuery = created.code
    }
    closeQuickAdd()
    if (targetIndex >= 0) focusQuoteItemField(targetIndex, 'qty')
    toast.add({severity:'success',summary: target ? '商品已新增并带入报价' : '商品已新增',detail:created.code,life:2200})
  } catch (error) {
    toast.add({severity:'error',summary:'新增商品失败',detail:error instanceof Error ? error.message : String(error),life:3200})
  }
}
async function reloadGoodsUnits() { goodsUnits.value = await getGoodsUnits() }
async function reloadGoodsSpecs() { goodsSpecs.value = await getGoodsSpecs() }
function toDraft(): QuoteDraft { const feeItems: QuoteFee[] = form.feeItems.map(item => ({ description: item.description.trim(), amount: Number(item.amount) || 0 })); return { quoteNo: quoteNo.value, expectedUpdatedAt: quoteUpdatedAt.value, status: form.status, customerName: form.customerName.trim(), contact: form.contact, contactPhone: form.contactPhone, address: form.address, customerRemark: form.customerRemark, quoteDate: form.quoteDate, validUntil: form.validUntil, preparedBy: form.preparedBy, remark: form.remark, freightDesc: feeItems[0]?.description || '', freightAmount: feeItems[0]?.amount || 0, otherDesc: feeItems[1]?.description || '', otherAmount: feeItems[1]?.amount || 0, feeItems, pdfColumns: form.pdfColumns, items: form.items.filter(item => item.product).map(item => ({ goodsId: item.product!.id, area: item.area, qty: Number(item.qty) || 0, unitPrice: Number(item.unitPrice) || 0, remark: item.remark })) } }
function canSave() { return Boolean(form.customerName.trim() && form.address.trim() && form.items.some(item => item.product && (item.qty || 0) > 0)) }
function hasEmptyFee() { return form.feeItems.some(item => !item.description.trim() && (Number(item.amount) || 0) === 0) }
function draftSnapshot() { return JSON.stringify(toDraft()) }
async function persistQuote(options: { notify?: boolean; openPdfPreview?: boolean } = {}) { saving.value = true; try { const saved = quoteId.value ? await updateQuote(quoteId.value, toDraft()) : await createQuote(toDraft()); quoteId.value = saved.id; quoteNo.value = saved.quoteNo; quoteUpdatedAt.value = saved.updatedAt; if (route.params.id !== String(saved.id)) await router.replace('/quote/' + saved.id + '/edit'); lastSavedSnapshot = draftSnapshot(); lastSavedAt.value = new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}); autoSaveState.value = 'saved'; if (options.notify) toast.add({severity:'success',summary:'报价单已保存',detail:saved.quoteNo,life:1800}); if (options.openPdfPreview) { pdfDocumentTitle.value = '报价单'; await nextTick(); pdfPreviewVisible.value = true } return true } catch (error) { const message = error instanceof Error ? error.message : String(error); const conflict = message.includes('其他客户端更新'); autoSaveState.value = 'error'; if (options.notify || conflict) toast.add({severity:conflict ? 'warn' : 'error',summary:conflict ? '报价单已在其他客户端修改' : '保存失败',detail:message,life:conflict ? 5000 : 3200}); return false } finally { saving.value = false } }
async function save(openPdfPreview = false) { if (autoSaveTimer) { clearTimeout(autoSaveTimer); autoSaveTimer = null } if (!canSave()) { autoSaveState.value = 'waiting'; toast.add({severity:'warn',summary:'请补全客户名称、地址和至少一条有效报价明细',life:2500}); return } if (hasEmptyFee()) { autoSaveState.value = 'waiting'; toast.add({severity:'warn',summary:'请填写费用名称或输入非 0 的费用金额',detail:'未填写的空白费用可直接删除。',life:3000}); return } await persistQuote({ notify:true, openPdfPreview }) }
async function runAutoSave() { autoSaveTimer = null; if (!canSave() || hasEmptyFee()) { autoSaveState.value = 'waiting'; return } const snapshot = draftSnapshot(); if (snapshot === lastSavedSnapshot) { autoSaveState.value = 'saved'; return } if (saving.value) { scheduleAutoSave(700); return } autoSaveState.value = 'saving'; await persistQuote() }
function scheduleAutoSave(delay = 1200) { if (!autoSaveReady.value) return; if (autoSaveTimer) clearTimeout(autoSaveTimer); autoSaveState.value = 'pending'; autoSaveTimer = setTimeout(runAutoSave, delay) }
function togglePdfDocumentTitle() { pdfDocumentTitle.value = pdfDocumentTitle.value === '报价单' ? '出货单' : '报价单' }
function generatePdf() { const oldTitle = document.title; document.title = `${pdfDocumentTitle.value}-${quoteNo.value || '未命名'}`; window.print(); setTimeout(() => { document.title = oldTitle }, 600) }
async function load() { loading.value = true; autoSaveReady.value = false; try { [allGoods.value, employees.value, suppliers.value, goodsUnits.value, goodsSpecs.value] = await Promise.all([getGoods(), getAttendanceEmployees(), getSuppliers(), getGoodsUnits(), getGoodsSpecs()]); const id = Number(route.params.id); if (!Number.isFinite(id) || id <= 0) { quoteNo.value = await getNextQuoteNo(); addItem() } else { const quote = await getQuote(id); quoteId.value = quote.id; quoteNo.value = quote.quoteNo; quoteUpdatedAt.value = quote.updatedAt; Object.assign(form, { status: quote.status, customerName: quote.customerName, contact: quote.contact, contactPhone: quote.contactPhone, address: quote.address, customerRemark: quote.customerRemark, quoteDate: quote.quoteDate, validUntil: quote.validUntil, preparedBy: quote.preparedBy, remark: quote.remark, feeItems: quote.feeItems.map(item => ({ description: item.description, amount: item.amount })), pdfColumns: quote.pdfColumns, items: (quote.items || []).map(item => ({ area: item.area, product: allGoods.value.find(goods => goods.id === item.goodsId) || { id:item.goodsId, code:item.model, brand:item.brand, spec:item.specification, specUnit:item.specUnit, unit:item.unit, supplierId:0, supplierName:'', price:item.unitPrice, remark:'' }, qty:item.qty, unitPrice:item.unitPrice, remark:item.remark || '', searchQuery:item.model })) }) } await nextTick(); lastSavedSnapshot = quoteId.value ? draftSnapshot() : ''; autoSaveState.value = quoteId.value ? 'saved' : 'idle'; autoSaveReady.value = true } finally { loading.value = false } }
watch(form, () => scheduleAutoSave(), { deep:true })
onMounted(() => { load(); getQuoteCompanyInfo().then(info => { companyInfo.value = info }) })
onBeforeUnmount(() => { if (autoSaveTimer) clearTimeout(autoSaveTimer); if (blankRowFlashTimer) clearTimeout(blankRowFlashTimer) })
</script>

<template>
  <div class="quote-editor-page" role="main" aria-label="报价单编辑工作台">
    <main class="editor-main" :class="{ loading }" aria-label="报价单表单与明细">
      <header class="editor-header">
        <Button
          text
          rounded
          aria-label="返回报价列表"
          class="fui-back-btn"
          @click="router.push('/quote')"
        >
          <FluentIcon name="chevron-left" :size="16" />
        </Button>
        <div>
          <div class="title-line">
            <h1>{{ quoteId ? '编辑报价单' : '新建报价单' }}</h1>
            <span class="status-pill" :class="form.status.toLowerCase()">
              {{ statuses.find(item => item.value === form.status)?.label }}
            </span>
          </div>
        </div>
        <div class="auto-save-status" :class="autoSaveState" role="status" aria-live="polite">
          <FluentIcon :name="autoSaveIcon" :size="14" :class="{ spin: autoSaveState === 'saving' }" />
          <span>{{ autoSaveLabel }}</span>
        </div>
        <div class="header-actions">
          <Button
            label="保存报价单"
            severity="secondary"
            outlined
            :loading="saving"
            class="fui-btn-secondary"
            @click="save()"
          />
          <Button
            :loading="saving"
            class="fui-btn-primary"
            @click="save(true)"
          >
            <FluentIcon name="pdf" :size="14" />
            <span>预览 / 生成 PDF</span>
          </Button>
        </div>
      </header>

      <!-- 1. 报价单信息 -->
      <section class="form-card" role="group" aria-label="报价单信息" :class="{ collapsed: collapsedCards.info }">
        <header class="card-heading" @click="toggleCard('info')">
          <h2><span class="step-badge">1</span>报价单信息</h2>
          <Button
            text
            rounded
            size="small"
            :aria-label="collapsedCards.info ? '展开报价单信息' : '收起报价单信息'"
            @click.stop="toggleCard('info')"
          >
            <FluentIcon :name="collapsedCards.info ? 'chevron-down' : 'chevron-up'" :size="14" />
          </Button>
        </header>
        <div v-show="!collapsedCards.info" class="form-grid quote-info-grid">
          <div class="f-field">
            <label for="quote-no-input">报价单编号（自动生成）</label>
            <InputText id="quote-no-input" :model-value="quoteNo || '保存后自动生成'" readonly class="f-input" />
          </div>
          <div class="f-field">
            <label for="quote-date-input"><span class="field-label">报价日期 <em class="req">*</em></span></label>
            <InputText id="quote-date-input" v-model="form.quoteDate" type="date" class="f-input" />
          </div>
          <div class="f-field">
            <label for="quote-valid-until-input"><span class="field-label">有效期至 <em class="req">*</em></span></label>
            <InputText id="quote-valid-until-input" v-model="form.validUntil" type="date" class="f-input" />
          </div>
          <div class="f-field">
            <label for="quote-prepared-by">制单人</label>
            <Select
              inputId="quote-prepared-by"
              v-model="form.preparedBy"
              :options="employees"
              option-label="name"
              option-value="name"
              filter
              placeholder="选择员工"
              class="f-select"
            />
          </div>
        </div>
      </section>

      <!-- 2. 报价对象 -->
      <section class="form-card" role="group" aria-label="报价对象" :class="{ collapsed: collapsedCards.customer }">
        <header class="card-heading" @click="toggleCard('customer')">
          <h2><span class="step-badge">2</span>报价对象</h2>
          <Button
            text
            rounded
            size="small"
            :aria-label="collapsedCards.customer ? '展开报价对象' : '收起报价对象'"
            @click.stop="toggleCard('customer')"
          >
            <FluentIcon :name="collapsedCards.customer ? 'chevron-down' : 'chevron-up'" :size="14" />
          </Button>
        </header>
        <div v-show="!collapsedCards.customer" class="form-grid quote-customer-grid">
          <div class="f-field">
            <label for="quote-customer-name"><span class="field-label">客户名称 <em class="req">*</em></span></label>
            <InputText id="quote-customer-name" v-model="form.customerName" placeholder="填写意向客户名称" class="f-input" />
          </div>
          <div class="f-field">
            <label for="quote-contact-phone">联系方式</label>
            <InputText id="quote-contact-phone" v-model="form.contactPhone" placeholder="联系电话" class="f-input" />
          </div>
          <div class="f-field">
            <label for="quote-address"><span class="field-label">收货地址 <em class="req">*</em></span></label>
            <InputText id="quote-address" v-model="form.address" placeholder="填写项目或收货地址" class="f-input" />
          </div>
          <div class="f-field">
            <label for="quote-customer-remark">备注</label>
            <InputText id="quote-customer-remark" v-model="form.customerRemark" placeholder="填写客户或项目备注（选填）" class="f-input" />
          </div>
        </div>
      </section>

      <!-- 3. 报价明细 -->
      <section class="items-card" role="region" aria-label="报价明细表格" :class="{ collapsed: collapsedCards.items }">
        <header class="card-heading" @click="toggleCard('items')">
          <div class="heading-left">
            <h2><span class="step-badge">3</span>报价明细</h2>
          </div>
          <div class="item-actions" @click.stop>
            <Button
              severity="secondary"
              outlined
              class="fui-btn-secondary"
              @click="openStandaloneGoodsAdd"
            >
              <FluentIcon name="add" :size="14" />
              <span>新增商品</span>
            </Button>
            <details>
              <summary><FluentIcon name="grid" :size="14" /> PDF字段配置</summary>
              <div class="column-picker">
                <label v-for="column in pdfColumns" :key="column.key">
                  <Checkbox v-model="form.pdfColumns" :input-id="'col-' + column.key" :value="column.key" />
                  {{ column.label }}
                </label>
              </div>
            </details>
            <Button
              text
              rounded
              size="small"
              :aria-label="collapsedCards.items ? '展开报价明细' : '收起报价明细'"
              @click.stop="toggleCard('items')"
            >
              <FluentIcon :name="collapsedCards.items ? 'chevron-down' : 'chevron-up'" :size="14" />
            </Button>
          </div>
        </header>
        <table v-show="!collapsedCards.items" class="items-table" @keydown.enter="handleDetailEnter">
          <thead>
            <tr>
              <th>序号</th>
              <th>区域位置</th>
              <th>品牌</th>
              <th>型号 / 商品</th>
              <th>规格</th>
              <th class="text-center">单位</th>
              <th class="text-right">数量</th>
              <th class="text-right">单价</th>
              <th class="text-right">金额</th>
              <th>备注</th>
              <th class="text-center"></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(item, index) in form.items"
              :key="index"
              :data-item-index="index"
              :class="{
                'blank-row-flash': flashingItemIndex === index,
                'item-row-dragging': draggedItemIndex === index,
                'item-row-drag-over': dragOverItemIndex === index
              }"
              @dragover="onItemDragOver($event, index)"
              @drop="onItemDrop($event, index)"
            >
              <td class="row-seq">
                <div class="row-seq-content">
                  <span>{{ rowNo(index) }}</span>
                  <button
                    type="button"
                    class="item-drag-handle"
                    draggable="true"
                    aria-label="拖动调整明细顺序"
                    title="拖动调整顺序"
                    @dragstart="onItemDragStart($event, index)"
                    @dragend="onItemDragEnd"
                  >
                    <FluentIcon name="more-vertical" :size="14" />
                  </button>
                </div>
              </td>
              <td class="input-cell">
                <InputText
                  v-if="shouldShowQuoteItemCellEditor(item, index, 'area')"
                  v-model="item.area"
                  placeholder="输入区域"
                  class="cell-input quote-area-control"
                  @focus="activeQuoteItemCell = { rowIndex: index, field: 'area', editing: true }"
                  @blur="finishQuoteItemCellEdit(item, index, 'area')"
                />
                <button
                  v-else
                  type="button"
                  class="quote-item-cell-view"
                  :class="{ selected: isQuoteItemCellSelected(index, 'area') }"
                  :title="item.area"
                  @click="selectQuoteItemCell(index, 'area')"
                  @dblclick="beginQuoteItemCellEdit(index, 'area', $event)"
                  @keydown.enter.prevent="beginQuoteItemCellEdit(index, 'area', $event)"
                  @keydown.f2.prevent="beginQuoteItemCellEdit(index, 'area', $event)"
                >
                  {{ item.area }}
                </button>
              </td>
              <td class="readonly-cell">
                <span class="cell-text" :class="{ 'has-val': item.product?.brand }">{{ item.product?.brand || '—' }}</span>
              </td>
              <td class="input-cell autocomplete-cell">
                <InputText
                  v-if="shouldShowQuoteItemCellEditor(item, index, 'model')"
                  v-model="item.searchQuery"
                  placeholder="输入型号"
                  class="cell-input quote-model-control"
                  @focus="activeQuoteItemCell = { rowIndex: index, field: 'model', editing: true }"
                  @input="item.product = null"
                  @blur="finishQuoteItemCellEdit(item, index, 'model')"
                  @keydown.enter.stop.prevent="handleModelEnter($event, item, index)"
                />
                <button
                  v-else
                  type="button"
                  class="quote-item-cell-view"
                  :class="{ selected: isQuoteItemCellSelected(index, 'model') }"
                  :title="quoteItemModelLabel(item)"
                  @click="selectQuoteItemCell(index, 'model')"
                  @dblclick="beginQuoteItemCellEdit(index, 'model', $event)"
                  @keydown.enter.prevent="beginQuoteItemCellEdit(index, 'model', $event)"
                  @keydown.f2.prevent="beginQuoteItemCellEdit(index, 'model', $event)"
                >
                  {{ quoteItemModelLabel(item) }}
                </button>
              </td>
              <td class="readonly-cell">
                <span class="cell-text" :class="{ 'has-val': item.product?.spec }">{{ item.product?.spec || '—' }}</span>
              </td>
              <td class="readonly-cell text-center">
                <span v-if="item.product?.unit" class="unit-badge">{{ item.product.unit }}</span>
                <span v-else class="unit-badge empty">—</span>
              </td>
              <td class="input-cell numeric-cell">
                <InputNumber
                  v-if="shouldShowQuoteItemCellEditor(item, index, 'qty')"
                  v-model="item.qty"
                  :min="0"
                  :min-fraction-digits="0"
                  :max-fraction-digits="2"
                  placeholder="0"
                  class="cell-input quote-qty-control"
                  @focus="activeQuoteItemCell = { rowIndex: index, field: 'qty', editing: true }"
                  @blur="finishQuoteItemCellEdit(item, index, 'qty')"
                />
                <button
                  v-else
                  type="button"
                  class="quote-item-cell-view quote-item-cell-view--number"
                  :class="{ selected: isQuoteItemCellSelected(index, 'qty') }"
                  @click="selectQuoteItemCell(index, 'qty')"
                  @dblclick="beginQuoteItemCellEdit(index, 'qty', $event)"
                  @keydown.enter.prevent="beginQuoteItemCellEdit(index, 'qty', $event)"
                  @keydown.f2.prevent="beginQuoteItemCellEdit(index, 'qty', $event)"
                >
                  {{ Number(item.qty).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) }}
                </button>
              </td>
              <td class="input-cell numeric-cell">
                <InputNumber
                  v-if="shouldShowQuoteItemCellEditor(item, index, 'unitPrice')"
                  v-model="item.unitPrice"
                  mode="currency"
                  currency="CNY"
                  locale="zh-CN"
                  :min="0"
                  placeholder="0.00"
                  class="cell-input quote-price-control"
                  @focus="activeQuoteItemCell = { rowIndex: index, field: 'unitPrice', editing: true }"
                  @blur="finishQuoteItemCellEdit(item, index, 'unitPrice')"
                />
                <button
                  v-else
                  type="button"
                  class="quote-item-cell-view quote-item-cell-view--number"
                  :class="{ selected: isQuoteItemCellSelected(index, 'unitPrice') }"
                  @click="selectQuoteItemCell(index, 'unitPrice')"
                  @dblclick="beginQuoteItemCellEdit(index, 'unitPrice', $event)"
                  @keydown.enter.prevent="beginQuoteItemCellEdit(index, 'unitPrice', $event)"
                  @keydown.f2.prevent="beginQuoteItemCellEdit(index, 'unitPrice', $event)"
                >
                  {{ money(item.unitPrice || 0) }}
                </button>
              </td>
              <td class="amount-cell text-right">
                {{ money((item.qty || 0) * (Number(item.unitPrice) || 0)) }}
              </td>
              <td class="input-cell">
                <InputText
                  v-if="shouldShowQuoteItemCellEditor(item, index, 'remark')"
                  v-model="item.remark"
                  placeholder="备注说明"
                  class="cell-input quote-remark-control"
                  @focus="activeQuoteItemCell = { rowIndex: index, field: 'remark', editing: true }"
                  @blur="finishQuoteItemCellEdit(item, index, 'remark')"
                />
                <button
                  v-else
                  type="button"
                  class="quote-item-cell-view"
                  :class="{ selected: isQuoteItemCellSelected(index, 'remark') }"
                  :title="item.remark"
                  @click="selectQuoteItemCell(index, 'remark')"
                  @dblclick="beginQuoteItemCellEdit(index, 'remark', $event)"
                  @keydown.enter.prevent="beginQuoteItemCellEdit(index, 'remark', $event)"
                  @keydown.f2.prevent="beginQuoteItemCellEdit(index, 'remark', $event)"
                >
                  {{ item.remark }}
                </button>
              </td>
              <td class="action-cell text-center">
                <Button
                  class="delete-btn quote-item-delete-btn"
                  text
                  severity="danger"
                  aria-label="删除明细"
                  @click="removeItem(index)"
                >
                  <FluentIcon name="delete" :size="14" />
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
        <button v-show="!collapsedCards.items" class="add-line" type="button" @click="addItem">
          <FluentIcon name="add" :size="14" /> 继续添加报价明细...
        </button>
      </section>

      <!-- 4. 批注或特殊说明 -->
      <section class="form-card" role="group" aria-label="批注或特殊说明" :class="{ collapsed: collapsedCards.remark }">
        <header class="card-heading" @click="toggleCard('remark')">
          <h2><span class="step-badge">4</span>批注或特殊说明</h2>
          <Button
            text
            rounded
            size="small"
            :aria-label="collapsedCards.remark ? '展开批注' : '收起批注'"
            @click.stop="toggleCard('remark')"
          >
            <FluentIcon :name="collapsedCards.remark ? 'chevron-down' : 'chevron-up'" :size="14" />
          </Button>
        </header>
        <div v-show="!collapsedCards.remark" class="f-field">
          <Textarea
            id="quote-remark-textarea"
            v-model="form.remark"
            auto-resize
            rows="2"
            placeholder="例如：价格包含上楼、货品花色以现场确认样品为准……"
            class="f-textarea"
            aria-label="批注或特殊说明"
          />
        </div>
      </section>

      <!-- 5. 附加费用与汇总 -->
      <section class="fee-grid">
        <div class="fee-card" role="group" aria-label="附加费用">
          <header>
            <h2>附加费用</h2>
            <Button
              text
              size="small"
              class="fui-btn-text"
              @click="addFee"
            >
              <FluentIcon name="add" :size="14" />
              <span>添加费用</span>
            </Button>
          </header>
          <p v-if="!form.feeItems.length" class="fee-empty">暂无附加费用，可按需添加。</p>
          <div v-for="(fee, index) in form.feeItems" :key="index" class="fee-row">
            <InputText
              v-model="fee.description"
              placeholder="费用说明，例如：搬运费"
              class="f-input fee-desc-input"
              aria-label="费用说明"
            />
            <InputNumber
              v-model="fee.amount"
              mode="currency"
              currency="CNY"
              locale="zh-CN"
              placeholder="0.00"
              class="f-input-number fee-amount-input"
              aria-label="费用金额"
            />
            <Button
              class="fee-delete-btn"
              text
              severity="danger"
              aria-label="删除费用"
              title="删除费用"
              @click="removeFee(index)"
            >
              <FluentIcon name="delete" :size="14" />
            </Button>
          </div>
        </div>

        <div class="summary-card" role="region" aria-label="报价汇总">
          <header class="summary-header">
            <h2>报价汇总</h2>
          </header>
          <div class="summary-content">
            <div>
              <span>商品小计</span>
              <b>{{ money(subtotal) }}</b>
            </div>
            <div v-for="(fee, index) in form.feeItems" :key="index">
              <span>{{ fee.description || '未命名费用' }}</span>
              <b>{{ money(fee.amount || 0) }}</b>
            </div>
            <div class="grand">
              <span>报价汇总</span>
              <strong>{{ money(totalAmount) }}</strong>
            </div>
          </div>
        </div>
      </section>
    </main>

    <aside class="preview-panel" role="complementary" aria-label="A4 报价单实时预览">
      <header>
        <span>报价单预览 · A4</span>
        <span>实时更新</span>
      </header>
      <div class="paper-shell">
        <QuotePrintSheet :quote="previewQuote" :company-info="companyInfo" preview />
      </div>
      <p>生成 PDF 前会先保存当前内容，确保报价编号与打印内容一致。</p>
    </aside>
  </div>

  <GoodsFormModal
    :visible="quickAddVisible"
    :editing="null"
    :initial-code="quickAddCode"
    :suppliers="suppliers"
    :goods-units="goodsUnits"
    :goods-specs="goodsSpecs"
    @save="handleQuickGoodsSave"
    @unit-added="reloadGoodsUnits"
    @spec-added="reloadGoodsSpecs"
    @close="closeQuickAdd"
  />

  <Dialog
    v-model:visible="modelMatchDialogVisible"
    modal
    :draggable="false"
    class="quote-model-match-dialog f-dialog"
    :style="{ width: '660px', maxWidth: 'calc(100vw - 32px)' }"
    @hide="closeModelMatchDialog(true)"
  >
    <template #header>
      <div class="model-match-dialog-header">
        <span class="model-match-header-icon">
          <FluentIcon :name="modelMatchCandidates.length ? 'search' : 'warning'" :size="18" />
        </span>
        <div>
          <strong>{{ modelMatchCandidates.length ? '选择匹配型号' : '未找到匹配型号' }}</strong>
          <small v-if="modelMatchCandidates.length">找到 {{ modelMatchCandidates.length }} 个相似结果，请确认需要带入的商品</small>
          <small v-else>商品档案中没有与当前输入匹配的型号</small>
        </div>
      </div>
    </template>
    <div v-if="modelMatchCandidates.length" class="model-match-content">
      <div class="model-match-query-bar">
        <span><FluentIcon name="search" :size="12" />搜索型号</span>
        <strong>{{ modelMatchQuery }}</strong>
        <em>{{ modelMatchCandidates.length }} 个候选</em>
      </div>
      <div class="model-match-list">
        <button
          v-for="product in modelMatchCandidates"
          :key="product.id"
          type="button"
          :aria-label="`选择型号 ${product.code}`"
          @click="chooseModelMatch(product)"
        >
          <span class="model-match-product-icon"><FluentIcon name="package" :size="14" /></span>
          <span class="model-match-main">
            <span class="model-match-title-row">
              <strong class="model-match-code">{{ product.code }}</strong>
              <em v-if="product.brand">{{ product.brand }}</em>
            </span>
            <span class="model-match-meta">
              <span><FluentIcon name="ruler-measure" :size="12" />{{ product.spec || '未设置规格' }}<template v-if="product.specUnit"> {{ product.specUnit }}</template></span>
              <span><FluentIcon name="package" :size="12" />{{ product.unit || '未设置单位' }}</span>
              <span><FluentIcon name="building-store" :size="12" />{{ product.supplierName || '未关联供货商' }}</span>
            </span>
          </span>
          <span class="model-match-select">选择<FluentIcon name="chevron-right" :size="12" /></span>
        </button>
      </div>
    </div>
    <div v-else class="model-match-empty">
      <span class="model-match-empty-icon"><FluentIcon name="box-dismiss" :size="32" /></span>
      <span class="model-match-empty-query">{{ modelMatchQuery }}</span>
      <strong>这个型号还没有商品档案</strong>
      <p>可以直接创建新商品。新增完成后会自动带入当前报价明细，单价仍由你手动填写。</p>
    </div>
    <template #footer>
      <div class="model-match-footer">
        <small v-if="modelMatchCandidates.length">点击候选项即可带入，不会自动填充价格</small>
        <span v-else></span>
        <Button
          label="取消"
          severity="secondary"
          outlined
          class="fui-btn-secondary"
          @click="closeModelMatchDialog(true)"
        />
        <Button
          v-if="!modelMatchCandidates.length"
          class="fui-btn-primary"
          @click="createGoodsFromModelMatch"
        >
          <FluentIcon name="add" :size="14" />
          <span>新增商品</span>
        </Button>
      </div>
    </template>
  </Dialog>

  <Dialog
    v-model:visible="pdfPreviewVisible"
    modal
    :closable="false"
    :draggable="false"
    :header="pdfDocumentTitle + ' PDF 预览'"
    class="pdf-preview-dialog f-dialog"
    :style="{ width: '94vw', maxWidth: '1440px' }"
  >
    <div class="pdf-preview-stage">
      <div class="pdf-preview-paper">
        <QuotePrintSheet
          :quote="previewQuote"
          :company-info="companyInfo"
          :document-title="pdfDocumentTitle"
          preview
          large-preview
        />
      </div>
    </div>
    <template #footer>
      <div class="pdf-preview-actions">
        <Button
          label="退出"
          severity="secondary"
          outlined
          class="fui-btn-secondary"
          @click="pdfPreviewVisible = false"
        />
        <Button
          severity="secondary"
          outlined
          class="fui-btn-secondary"
          @click="togglePdfDocumentTitle"
        >
          <FluentIcon name="arrow-swap" :size="14" />
          <span>{{ pdfDocumentTitle === '报价单' ? '转换为出货单' : '切换为报价单' }}</span>
        </Button>
        <Button
          class="fui-btn-primary"
          @click="generatePdf"
        >
          <FluentIcon name="pdf" :size="14" />
          <span>{{ '生成' + pdfDocumentTitle + ' PDF' }}</span>
        </Button>
      </div>
    </template>
  </Dialog>

  <QuotePrintSheet
    v-if="quoteId"
    :quote="previewQuote"
    :company-info="companyInfo"
    :document-title="pdfDocumentTitle"
  />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 DESIGN SYSTEM TOKENS (LIGHT & DARK)
═══════════════════════════════════════════════════ */
:root {
  /* Brand Ramp */
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-subtle-hover: #CFE4FA;
  --fui-brand-border: #B4D6FA;
  --fui-brand-foreground: #0F6CBD;
  --fui-on-brand: #FFFFFF;

  /* Neutral Backgrounds */
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, 0.04);
  --fui-neutral-pressed: rgba(0, 0, 0, 0.07);
  --fui-neutral-selected: #EBF3FC;

  /* Text & Foreground */
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  /* Strokes & Borders */
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E0E0E0;
  --fui-stroke-subtle: #F0F0F0;
  --fui-stroke-focus-1: #000000;
  --fui-stroke-focus-2: #FFFFFF;
  --fui-dialog-overlay: rgba(0, 0, 0, 0.32);

  /* Status Colors */
  --fui-status-success-bg: #DFF6DD;
  --fui-status-success-fg: #0E700E;
  --fui-status-success-stroke: #B1E5AF;

  --fui-status-warning-bg: #FFF4CE;
  --fui-status-warning-fg: #835B00;
  --fui-status-warning-stroke: #FFE17B;

  --fui-status-danger-bg: #FDF3F4;
  --fui-status-danger-fg: #BC1010;
  --fui-status-danger-stroke: #F8B6BC;

  --fui-status-info-bg: #EFF6FC;
  --fui-status-info-fg: #0F6CBD;
  --fui-status-info-stroke: #B8D9F8;

  /* Radii */
  --fui-radius-none: 0px;
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-xl: 12px;
  --fui-radius-full: 9999px;

  /* Elevation */
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.12), 0 4px 8px rgba(0, 0, 0, 0.14);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.12), 0 16px 32px rgba(0, 0, 0, 0.16);

  /* Fonts */
  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);
}

.dark,
[data-theme="dark"] {
  --fui-brand: #115EA3;
  --fui-brand-hover: #0F6CBD;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #0E2942;
  --fui-brand-subtle-hover: #12385C;
  --fui-brand-border: #1E4976;
  --fui-brand-foreground: #479EF5;
  --fui-on-brand: #FFFFFF;

  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, 0.06);
  --fui-neutral-pressed: rgba(255, 255, 255, 0.09);
  --fui-neutral-selected: #0E2942;

  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;

  --fui-stroke-1: #525252;
  --fui-stroke-2: #3D3D3D;
  --fui-stroke-subtle: #292929;
  --fui-stroke-focus-1: #FFFFFF;
  --fui-stroke-focus-2: #000000;
  --fui-dialog-overlay: rgba(0, 0, 0, 0.54);

  --fui-status-success-bg: #0B2912;
  --fui-status-success-fg: #54B054;
  --fui-status-success-stroke: #1B5E28;

  --fui-status-warning-bg: #2B2004;
  --fui-status-warning-fg: #FCE183;
  --fui-status-warning-stroke: #6B531D;

  --fui-status-danger-bg: #381316;
  --fui-status-danger-fg: #F8727E;
  --fui-status-danger-stroke: #782229;

  --fui-status-info-bg: #0A243D;
  --fui-status-info-fg: #6EB3F7;
  --fui-status-info-stroke: #164877;

  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.28), 0 1px 2px rgba(0, 0, 0, 0.32);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.28), 0 4px 8px rgba(0, 0, 0, 0.32);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.28), 0 16px 32px rgba(0, 0, 0, 0.36);
}

/* ═══════════════════════════════════════════════════
   PAGE LAYOUT & HOST
═══════════════════════════════════════════════════ */
.quote-editor-page {
  height: 100%;
  min-height: 0;
  display: flex;
  background: var(--fui-neutral-bg-3);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
}

.quote-editor-page :deep(.p-component) {
  font-family: var(--fui-font-base);
}

.editor-main {
  flex: 1;
  min-width: 700px;
  overflow: auto;
  padding: 16px 24px 28px;
}

/* ═══════════════════════════════════════════════════
   HEADER & ACTIONS
═══════════════════════════════════════════════════ */
.editor-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
  position: sticky;
  z-index: 8;
  top: -16px;
  padding: 10px 0;
  background: var(--fui-neutral-bg-3);
}

:deep(.fui-back-btn.p-button) {
  width: 32px;
  height: 32px;
  color: var(--fui-text-2) !important;
}

:deep(.fui-back-btn.p-button:hover) {
  background: var(--fui-neutral-hover) !important;
  color: var(--fui-text-1) !important;
}

.title-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.title-line h1 {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 20px;
  font-weight: 600;
  line-height: 26px;
}

/* ── Status Pill (Fluent 2) ── */
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  height: 22px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  border: 1px solid transparent;
  user-select: none;
}

.status-pill::before {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  content: '';
}

.status-pill.draft {
  background: var(--fui-neutral-bg-5);
  color: var(--fui-text-2);
  border-color: var(--fui-stroke-2);
}

.status-pill.sent {
  background: var(--fui-status-info-bg);
  color: var(--fui-status-info-fg);
  border-color: var(--fui-status-info-stroke);
}

.status-pill.confirmed {
  background: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
  border-color: var(--fui-status-success-stroke);
}

.status-pill.void {
  background: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
  border-color: var(--fui-status-danger-stroke);
}

/* ── Auto-save indicator (Fluent 2 Semantic Tint) ── */
.auto-save-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  height: 26px;
  border-radius: var(--fui-radius-full);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  transition: all 0.15s ease;
  user-select: none;
}

.auto-save-status i {
  font-size: 14px;
}

.auto-save-status.idle {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
  border: 1px solid var(--fui-brand-border);
}

.auto-save-status.saved {
  background: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
  border: 1px solid var(--fui-status-success-stroke);
}

.auto-save-status.saving,
.auto-save-status.pending {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
  border: 1px solid var(--fui-brand-border);
}

.auto-save-status.saving i {
  animation: f-spin 0.8s linear infinite;
  color: var(--fui-brand);
}

.auto-save-status.waiting {
  background: var(--fui-status-warning-bg);
  color: var(--fui-status-warning-fg);
  border: 1px solid var(--fui-status-warning-stroke);
}

.auto-save-status.error {
  background: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
  border: 1px solid var(--fui-status-danger-stroke);
}

.header-actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

/* ── Primary & Secondary Buttons ── */
:deep(.fui-btn-primary.p-button) {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand) !important;
  border: 1px solid var(--fui-brand) !important;
  color: var(--fui-on-brand) !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: all 0.12s ease;
}

:deep(.fui-btn-primary.p-button:hover:not(:disabled)) {
  background: var(--fui-brand-hover) !important;
  border-color: var(--fui-brand-hover) !important;
}

:deep(.fui-btn-primary.p-button:active:not(:disabled)) {
  background: var(--fui-brand-pressed) !important;
  border-color: var(--fui-brand-pressed) !important;
}

:deep(.fui-btn-secondary.p-button) {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1) !important;
  border: 1px solid var(--fui-stroke-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: all 0.12s ease;
}

:deep(.fui-btn-secondary.p-button:hover:not(:disabled)) {
  background: var(--fui-neutral-hover) !important;
  border-color: var(--fui-text-3) !important;
}

:deep(.fui-btn-text.p-button) {
  height: 28px;
  padding: 0 8px;
  color: var(--fui-brand) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
}

:deep(.p-button:focus-visible),
.card-heading:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

/* ═══════════════════════════════════════════════════
   FORM CARDS & GRIDS
═══════════════════════════════════════════════════ */
.form-card,
.items-card,
.fee-card,
.summary-card {
  margin-bottom: 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  transition: all 0.15s ease;
}

.form-card {
  padding: 14px 18px 16px;
}

.card-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  user-select: none;
  margin-bottom: 12px;
}

.form-card.collapsed .card-heading {
  margin-bottom: 0;
}

.card-heading h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--fui-text-1);
  font-size: 14px;
  font-weight: 600;
}

.step-badge {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  font-size: 12px;
  font-weight: 600;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  align-items: end;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.f-field label {
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}

.req {
  color: var(--fui-status-danger-fg);
  font-style: normal;
}

:deep(.f-input.p-inputtext),
:deep(.f-select),
:deep(.f-input-number .p-inputnumber-input) {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}

:deep(.f-input.p-inputtext:hover),
:deep(.f-select:hover),
:deep(.f-input-number .p-inputnumber-input:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.f-input.p-inputtext:focus),
:deep(.f-select:focus-within),
:deep(.f-select.p-focus),
:deep(.f-input-number .p-inputnumber-input:focus) {
  border-color: var(--fui-brand) !important;
  outline: none !important;
  box-shadow: none !important;
}

:deep(.f-input.p-inputtext[readonly]:focus) {
  border-color: var(--fui-stroke-1) !important;
  outline: none !important;
  box-shadow: none !important;
}

:deep(.f-input.p-inputtext::placeholder),
:deep(.f-input-number .p-inputnumber-input::placeholder) {
  color: var(--fui-text-3) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

:deep(.f-select .p-select-label) {
  display: flex;
  align-items: center;
  height: 100%;
  padding: 0 0 0 8px;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
}

:deep(.f-textarea.p-textarea) {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}

:deep(.f-textarea.p-textarea:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.f-textarea.p-textarea:focus) {
  border-color: var(--fui-brand) !important;
  outline: none !important;
  box-shadow: none !important;
}

:deep(.f-textarea.p-textarea::placeholder) {
  color: var(--fui-text-3) !important;
  font-size: 13px !important;
}

/* ═══════════════════════════════════════════════════
   ITEMS CARD & TABLE
═══════════════════════════════════════════════════ */
.items-card {
  overflow: visible;
}

.items-card .card-heading {
  padding: 14px 18px 12px;
  margin-bottom: 0;
}

.heading-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.item-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.item-actions details {
  position: relative;
}

.item-actions summary {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
  transition: all 0.12s ease;
}

.item-actions details summary::-webkit-details-marker {
  display: none;
}

.item-actions summary:hover {
  background: var(--fui-neutral-hover);
  border-color: var(--fui-text-3);
}

.column-picker {
  position: absolute;
  z-index: 20;
  top: 36px;
  right: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  width: 230px;
  padding: 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}

.column-picker label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--fui-text-1);
  cursor: pointer;
}

.items-card .items-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.items-card .items-table th {
  padding: 8px 8px;
  height: 32px;
  border-top: 1px solid var(--fui-stroke-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  background: var(--fui-neutral-bg-4);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
}

.items-card .items-table td {
  padding: 3px 6px;
  height: 36px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
  font-size: 13px;
  background: var(--fui-neutral-bg-1);
  transition: background-color 0.1s ease;
}

.items-card .items-table tr:hover td {
  background-color: var(--fui-neutral-hover);
}

.items-card .items-table th:first-child,
.items-card .items-table td:first-child {
  padding-left: 16px;
}

.items-card .items-table th:last-child,
.items-card .items-table td:last-child {
  padding-right: 12px;
}

.items-card th:nth-child(1) { width: 8%; min-width: 80px; }
.items-card th:nth-child(2) { width: 13%; }
.items-card th:nth-child(3) { width: 8.5%; }
.items-card th:nth-child(4) { width: 13%; }
.items-card th:nth-child(5) { width: 9.5%; }
.items-card th:nth-child(6) { width: 6%; }
.items-card th:nth-child(7) { width: 6%; }
.items-card th:nth-child(8) { width: 8%; }
.items-card th:nth-child(9) { width: 10.5%; }
.items-card th:nth-child(10) { width: 12.5%; }
.items-card th:nth-child(11) { width: 5%; }

.text-center { text-align: center !important; }
.text-right { text-align: right !important; }

.input-cell { padding: 2px 4px !important; }
.cell-input { width: 100%; }

.items-card .items-table :deep(.p-inputtext),
.items-card .items-table :deep(.p-inputnumber-input) {
  width: 100%;
  height: 28px;
  font-size: 13px !important;
  font-weight: 400 !important;
  padding: 0 6px !important;
  border: 1px solid transparent !important;
  background-color: transparent !important;
  color: var(--fui-text-1) !important;
  box-shadow: none !important;
  border-radius: var(--fui-radius-sm) !important;
  transition: all 0.12s ease;
}

.items-card .items-table :deep(.p-inputtext::placeholder),
.items-card .items-table :deep(.p-inputnumber-input::placeholder) {
  font-size: 13px !important;
  color: var(--fui-text-3) !important;
}

.items-card .items-table :deep(.p-inputtext:focus),
.items-card .items-table :deep(.p-inputnumber-input:focus) {
  border-color: var(--fui-brand) !important;
  background-color: var(--fui-neutral-bg-1) !important;
  outline: none !important;
  box-shadow: none !important;
}

.quote-item-cell-view {
  width: 100%;
  min-height: 28px;
  display: flex;
  align-items: center;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-1);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: none;
}

.autocomplete-cell .quote-item-cell-view {
  font-weight: 600;
  color: var(--fui-text-1);
}

.items-card .items-table :deep(.quote-model-control.p-inputtext) {
  font-weight: 600 !important;
  color: var(--fui-text-1) !important;
}

.items-card .items-table :deep(.quote-model-control.p-inputtext::placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3) !important;
}

.quote-item-cell-view--number {
  justify-content: flex-end;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.quote-item-cell-view.selected {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.readonly-cell {
  background-color: transparent;
  color: var(--fui-text-2);
  font-size: 13px;
}

.cell-text {
  display: block;
  padding: 4px 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fui-text-3);
}

.cell-text.has-val {
  color: var(--fui-text-1);
}

.unit-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-5);
  color: var(--fui-text-2);
  font-size: 11px;
  font-weight: 500;
}

.unit-badge.empty {
  background: transparent;
  color: var(--fui-text-disabled);
}

.numeric-cell :deep(.p-inputnumber-input) {
  text-align: right;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.amount-cell {
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.row-seq {
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 500;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.row-seq-content {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-right: 6px;
}

.item-drag-handle {
  width: 20px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  cursor: grab;
  flex-shrink: 0;
}

.item-drag-handle:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.item-drag-handle:active {
  cursor: grabbing;
}

.item-row-dragging {
  opacity: 0.45;
}

.item-row-drag-over td {
  border-top: 2px solid var(--fui-brand) !important;
}

.blank-row-flash td {
  animation: f-flash-pulse 1.8s ease;
}

@keyframes f-flash-pulse {
  0%, 100% { background-color: var(--fui-neutral-bg-1); }
  30%, 70% { background-color: var(--fui-brand-subtle); }
}

.action-cell {
  vertical-align: middle;
}

.delete-btn {
  opacity: 0;
  transform: scale(0.92);
  transition: opacity 0.12s ease, transform 0.12s ease !important;
}

.items-card .items-table tr:hover .delete-btn {
  opacity: 1;
  transform: scale(1);
}

:deep(.quote-item-delete-btn.p-button) {
  width: 28px !important;
  height: 28px !important;
  border-radius: var(--fui-radius-md) !important;
  color: var(--fui-text-3) !important;
}

:deep(.quote-item-delete-btn.p-button:hover) {
  background: var(--fui-status-danger-bg) !important;
  color: var(--fui-status-danger-fg) !important;
}

.add-line {
  display: flex !important;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: calc(100% - 24px) !important;
  margin: 10px auto !important;
  height: 32px !important;
  border: 1px dashed var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-brand) !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  cursor: pointer;
  transition: all 0.15s ease !important;
  box-shadow: none !important;
  padding: 0 !important;
}

.add-line:hover {
  background-color: var(--fui-brand-subtle) !important;
  border-color: var(--fui-brand) !important;
}

.add-line i {
  font-size: 14px;
}

/* ═══════════════════════════════════════════════════
   FEE GRID & SUMMARY CARD
═══════════════════════════════════════════════════ */
.fee-grid {
  display: grid;
  grid-template-columns: minmax(320px, 0.95fr) minmax(300px, 1.05fr);
  gap: 12px;
}

.fee-card,
.summary-card {
  padding: 14px 18px;
}

.fee-card header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.fee-card header h2 {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
}

.fee-empty {
  margin: 10px 0 4px;
  color: var(--fui-text-3);
  font-size: 12px;
}

.fee-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 120px 32px;
  gap: 8px;
  align-items: center;
  margin-top: 8px;
}

:deep(.fee-delete-btn.p-button) {
  opacity: 1 !important;
  transform: none !important;
  width: 32px !important;
  height: 32px !important;
  padding: 0 !important;
  border-radius: var(--fui-radius-md) !important;
  color: var(--fui-text-3) !important;
  background: transparent !important;
  border: 1px solid transparent !important;
  box-shadow: none !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  transition: all 0.12s ease !important;
}

:deep(.fee-delete-btn.p-button:hover) {
  background: var(--fui-status-danger-bg) !important;
  color: var(--fui-status-danger-fg) !important;
  border-color: var(--fui-status-danger-stroke) !important;
}

:deep(.fee-delete-btn.p-button:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

.summary-header {
  margin-bottom: 8px;
  cursor: default;
}

.summary-header h2 {
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
}

.summary-card > .summary-content {
  display: block;
  padding: 0;
}

.summary-content > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 26px;
  padding: 3px 0;
  color: var(--fui-text-2);
  font-size: 12px;
}

.summary-content b {
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.summary-content .grand {
  min-height: 40px;
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px dashed var(--fui-stroke-2);
  color: var(--fui-brand);
  font-weight: 600;
}

.summary-content strong {
  display: block;
  margin: 0;
  color: var(--fui-brand);
  font-size: 22px;
  line-height: 1.1;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

/* ═══════════════════════════════════════════════════
   PREVIEW ASIDE PANEL
═══════════════════════════════════════════════════ */
.preview-panel {
  width: 500px;
  flex: 0 0 500px;
  overflow: auto;
  padding: 16px 20px 24px;
  border-left: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-4);
}

.preview-panel > header {
  display: flex;
  justify-content: space-between;
  margin-bottom: 10px;
  color: var(--fui-text-1);
  font-size: 12px;
  font-weight: 600;
}

.preview-panel > p {
  margin: 10px 0 0;
  color: var(--fui-text-3);
  font-size: 12px;
  line-height: 1.5;
}

/* ═══════════════════════════════════════════════════
   MODEL MATCH DIALOG & PDF PREVIEW DIALOG
═══════════════════════════════════════════════════ */
:global(.f-dialog.p-dialog) {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2) !important;
  border-radius: var(--fui-radius-lg) !important;
  box-shadow: var(--fui-shadow-dialog) !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.f-dialog .p-dialog-header) {
  padding: 14px 20px 12px !important;
  border-bottom: 1px solid var(--fui-stroke-2) !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.f-dialog .p-dialog-title) {
  color: var(--fui-text-1) !important;
  font-size: 15px !important;
  font-weight: 600 !important;
}

:global(.f-dialog .p-dialog-content) {
  padding: 16px 20px 18px !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.f-dialog .p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1) !important;
  border-top: 1px solid var(--fui-stroke-2) !important;
}

.model-match-dialog-header {
  display: flex;
  align-items: center;
  gap: 10px;
}

.model-match-header-icon {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  display: grid;
  place-items: center;
  font-size: 18px;
}

.model-match-dialog-header strong {
  display: block;
  color: var(--fui-text-1);
  font-size: 15px;
  font-weight: 600;
}

.model-match-dialog-header small {
  color: var(--fui-text-3);
  font-size: 12px;
}

.model-match-query-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  margin-bottom: 12px;
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  font-size: 12px;
  color: var(--fui-text-2);
}

.model-match-query-bar strong {
  color: var(--fui-brand);
  font-size: 13px;
}

.model-match-query-bar em {
  margin-left: auto;
  font-style: normal;
  color: var(--fui-text-3);
}

.model-match-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 360px;
  overflow-y: auto;
}

.model-match-list button {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  text-align: left;
  cursor: pointer;
  transition: all 0.12s ease;
}

.model-match-list button:hover {
  background: var(--fui-neutral-hover);
  border-color: var(--fui-brand);
}

.model-match-product-icon {
  font-size: 20px;
  color: var(--fui-brand);
}

.model-match-main {
  flex: 1;
  min-width: 0;
}

.model-match-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.model-match-code {
  color: var(--fui-text-1);
  font-size: 14px;
}

.model-match-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 3px;
  font-size: 12px;
  color: var(--fui-text-3);
}

.model-match-select {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-brand);
  font-size: 12px;
  font-weight: 600;
}

.model-match-empty {
  text-align: center;
  padding: 24px 16px;
}

.model-match-empty-icon {
  font-size: 40px;
  color: var(--fui-text-disabled);
}

.model-match-empty strong {
  display: block;
  margin: 8px 0 4px;
  color: var(--fui-text-1);
  font-size: 14px;
}

.model-match-empty p {
  margin: 0;
  color: var(--fui-text-3);
  font-size: 12px;
}

.model-match-footer,
.pdf-preview-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}

.model-match-footer small {
  margin-right: auto;
  color: var(--fui-text-3);
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 4px;
}

.pdf-preview-stage {
  display: flex;
  justify-content: center;
  min-height: 100%;
  padding: 8px 0 28px;
}

.pdf-preview-paper {
  width: min(100%, 900px);
  aspect-ratio: 210/297;
}

:global(.pdf-preview-dialog) {
  height: 92vh;
}

/* ═══════════════════════════════════════════════════
   RESPONSIVE & ACCESSIBILITY
═══════════════════════════════════════════════════ */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}

@keyframes f-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@media (max-width: 1400px) {
  .preview-panel {
    width: 400px;
    flex-basis: 400px;
  }
  .editor-main {
    padding-right: 16px;
  }
  .form-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 1100px) {
  .quote-editor-page {
    display: block;
  }
  .editor-main {
    min-width: 0;
  }
  .preview-panel {
    width: auto;
    padding: 16px 24px;
    border-left: 0;
    border-top: 1px solid var(--fui-stroke-2);
  }
  .paper-shell {
    max-width: 760px;
    margin: auto;
  }
}
</style>
