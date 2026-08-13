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
const autoSaveIcon = computed(() => ({ idle:'ti ti-cloud-check', pending:'ti ti-clock', waiting:'ti ti-alert-circle', saving:'ti ti-loader-2', saved:'ti ti-cloud-check', error:'ti ti-cloud-off' }[autoSaveState.value]))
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
function selectQuoteItemCell(index: number, field: QuoteItemCellField) {
  activeQuoteItemCell.value = { rowIndex: index, field, editing: false }
}
function beginQuoteItemCellEdit(index: number, field: QuoteItemCellField, event: MouseEvent) {
  activeQuoteItemCell.value = { rowIndex: index, field, editing: true }
  const row = (event.currentTarget as HTMLElement).closest('tr')
  nextTick(() => {
    const selector = field === 'area' ? '.quote-area-control' : field === 'model' ? '.quote-model-control input' : field === 'qty' ? '.quote-qty-control input' : field === 'unitPrice' ? '.quote-price-control input' : '.quote-remark-control'
    const target = row?.querySelector(selector) as HTMLElement | null
    target?.focus({ preventScroll: true })
    if (target instanceof HTMLInputElement) target.select()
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
  activeQuoteItemCell.value = { rowIndex: index, field, editing: true }
  nextTick(() => {
    const row = document.querySelector<HTMLElement>(`tr[data-item-index="${index}"]`)
    const selector = field === 'model'
      ? '.quote-model-control input'
      : field === 'qty'
        ? '.quote-qty-control input'
        : field === 'unitPrice'
          ? '.quote-price-control input'
          : field === 'area'
            ? '.quote-area-control'
            : '.quote-remark-control'
    const input = row?.querySelector<HTMLInputElement>(selector)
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
async function generatePdf() { await nextTick(); const oldTitle = document.title; document.title = pdfDocumentTitle.value + '-' + quoteNo.value; window.print(); setTimeout(() => { document.title = oldTitle }, 600) }
async function load() { loading.value = true; autoSaveReady.value = false; try { [allGoods.value, employees.value, suppliers.value, goodsUnits.value, goodsSpecs.value] = await Promise.all([getGoods(), getAttendanceEmployees(), getSuppliers(), getGoodsUnits(), getGoodsSpecs()]); const id = Number(route.params.id); if (!Number.isFinite(id) || id <= 0) { quoteNo.value = await getNextQuoteNo(); addItem() } else { const quote = await getQuote(id); quoteId.value = quote.id; quoteNo.value = quote.quoteNo; quoteUpdatedAt.value = quote.updatedAt; Object.assign(form, { status: quote.status, customerName: quote.customerName, contact: quote.contact, contactPhone: quote.contactPhone, address: quote.address, customerRemark: quote.customerRemark, quoteDate: quote.quoteDate, validUntil: quote.validUntil, preparedBy: quote.preparedBy, remark: quote.remark, feeItems: quote.feeItems.map(item => ({ description: item.description, amount: item.amount })), pdfColumns: quote.pdfColumns, items: (quote.items || []).map(item => ({ area: item.area, product: allGoods.value.find(goods => goods.id === item.goodsId) || { id:item.goodsId, code:item.model, brand:item.brand, spec:item.specification, specUnit:item.specUnit, unit:item.unit, supplierId:0, supplierName:'', price:item.unitPrice, remark:'' }, qty:item.qty, unitPrice:item.unitPrice, remark:item.remark || '', searchQuery:item.model })) }) } await nextTick(); lastSavedSnapshot = quoteId.value ? draftSnapshot() : ''; autoSaveState.value = quoteId.value ? 'saved' : 'idle'; autoSaveReady.value = true } finally { loading.value = false } }
watch(form, () => scheduleAutoSave(), { deep:true })
onMounted(() => { load(); getQuoteCompanyInfo().then(info => { companyInfo.value = info }) })
onBeforeUnmount(() => { if (autoSaveTimer) clearTimeout(autoSaveTimer); if (blankRowFlashTimer) clearTimeout(blankRowFlashTimer) })
</script>

<template>
  <div class="quote-editor-page">
    <section class="editor-main" :class="{ loading }">
      <header class="editor-header"><Button text rounded icon="ti ti-arrow-left" aria-label="返回报价列表" @click="router.push('/quote')" /><div><div class="title-line"><h1>{{ quoteId ? '编辑报价单' : '新建报价单' }}</h1><span class="status-chip" :class="form.status.toLowerCase()">{{ statuses.find(item => item.value === form.status)?.label }}</span></div></div><div class="auto-save-status" :class="autoSaveState"><i :class="autoSaveIcon"></i><span>{{ autoSaveLabel }}</span></div><div class="header-actions"><Button label="保存报价单" severity="secondary" outlined :loading="saving" @click="save()" /><Button label="预览 / 生成 PDF" icon="ti ti-file-type-pdf" :loading="saving" @click="save(true)" /></div></header>
      <section class="form-card" :class="{ collapsed: collapsedCards.info }"><header class="card-heading" @click="toggleCard('info')"><h2><i>1</i>报价单信息</h2><Button text rounded size="small" :icon="collapsedCards.info ? 'ti ti-chevron-down' : 'ti ti-chevron-up'" :aria-label="collapsedCards.info ? '展开报价单信息' : '收起报价单信息'" @click.stop="toggleCard('info')" /></header><div v-show="!collapsedCards.info" class="form-grid quote-info-grid"><label>报价单编号（自动生成）<InputText :model-value="quoteNo || '保存后自动生成'" readonly /></label><label><span class="field-label">报价日期<em>*</em></span><InputText v-model="form.quoteDate" type="date" /></label><label><span class="field-label">有效期至<em>*</em></span><InputText v-model="form.validUntil" type="date" /></label><label>制单人<Select v-model="form.preparedBy" :options="employees" option-label="name" option-value="name" filter placeholder="选择员工" /></label></div></section>
      <section class="form-card" :class="{ collapsed: collapsedCards.customer }"><header class="card-heading" @click="toggleCard('customer')"><h2><i>2</i>报价对象</h2><Button text rounded size="small" :icon="collapsedCards.customer ? 'ti ti-chevron-down' : 'ti ti-chevron-up'" :aria-label="collapsedCards.customer ? '展开报价对象' : '收起报价对象'" @click.stop="toggleCard('customer')" /></header><div v-show="!collapsedCards.customer" class="form-grid quote-customer-grid"><label><span class="field-label">客户名称<em>*</em></span><InputText v-model="form.customerName" placeholder="填写意向客户名称" /></label><label>联系方式<InputText v-model="form.contactPhone" placeholder="联系电话" /></label><label><span class="field-label">收货地址<em>*</em></span><InputText v-model="form.address" placeholder="填写项目或收货地址" /></label><label>备注<InputText v-model="form.customerRemark" placeholder="填写客户或项目备注（选填）" /></label></div></section>
      <section class="items-card" :class="{ collapsed: collapsedCards.items }">
        <header class="card-heading" @click="toggleCard('items')">
          <div class="heading-left">
            <h2><i>4</i>报价明细</h2>
          </div>
          <div class="item-actions" @click.stop>
            <Button label="新增商品" icon="ti ti-plus" severity="secondary" outlined @click="openStandaloneGoodsAdd" />
            <details>
              <summary><i class="ti ti-columns-3"></i> PDF字段配置</summary>
              <div class="column-picker">
                <label v-for="column in pdfColumns" :key="column.key"><Checkbox v-model="form.pdfColumns" :input-id="'col-'+column.key" :value="column.key" />{{ column.label }}</label>
              </div>
            </details>
            <Button text rounded size="small" :icon="collapsedCards.items ? 'ti ti-chevron-down' : 'ti ti-chevron-up'" :aria-label="collapsedCards.items ? '展开报价明细' : '收起报价明细'" @click.stop="toggleCard('items')" />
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
            <tr v-for="(item,index) in form.items" :key="index" :data-item-index="index" :class="{ 'blank-row-flash': flashingItemIndex === index, 'item-row-dragging': draggedItemIndex === index, 'item-row-drag-over': dragOverItemIndex === index }" @dragover="onItemDragOver($event, index)" @drop="onItemDrop($event, index)">
              <td class="row-seq">
                <div class="row-seq-content">
                  <span>{{ rowNo(index) }}</span>
                  <button type="button" class="item-drag-handle" draggable="true" aria-label="拖动调整明细顺序" title="拖动调整顺序" @dragstart="onItemDragStart($event, index)" @dragend="onItemDragEnd"><i class="ti ti-grip-vertical"></i></button>
                </div>
              </td>
              <td class="input-cell">
                <InputText v-if="shouldShowQuoteItemCellEditor(item, index, 'area')" v-model="item.area" placeholder="输入区域" class="cell-input quote-area-control" @focus="activeQuoteItemCell = { rowIndex: index, field: 'area', editing: true }" @blur="finishQuoteItemCellEdit(item, index, 'area')" />
                <button v-else type="button" class="quote-item-cell-view" :class="{ selected: isQuoteItemCellSelected(index, 'area') }" :title="item.area" @click="selectQuoteItemCell(index, 'area')" @dblclick="beginQuoteItemCellEdit(index, 'area', $event)">{{ item.area }}</button>
              </td>
              <td class="readonly-cell">
                <span class="cell-text" :class="{ 'has-val': item.product?.brand }">{{ item.product?.brand || '—' }}</span>
              </td>
              <td class="input-cell autocomplete-cell">
                <InputText v-if="shouldShowQuoteItemCellEditor(item, index, 'model')" v-model="item.searchQuery" placeholder="输入型号" class="cell-input quote-model-control" @focus="activeQuoteItemCell = { rowIndex: index, field: 'model', editing: true }" @input="item.product = null" @blur="finishQuoteItemCellEdit(item, index, 'model')" @keydown.enter.stop.prevent="handleModelEnter($event,item,index)" />
                <button v-else type="button" class="quote-item-cell-view" :class="{ selected: isQuoteItemCellSelected(index, 'model') }" :title="quoteItemModelLabel(item)" @click="selectQuoteItemCell(index, 'model')" @dblclick="beginQuoteItemCellEdit(index, 'model', $event)">{{ quoteItemModelLabel(item) }}</button>
              </td>
              <td class="readonly-cell">
                <span class="cell-text" :class="{ 'has-val': item.product?.spec }">{{ item.product?.spec || '—' }}</span>
              </td>
              <td class="readonly-cell text-center">
                <span v-if="item.product?.unit" class="unit-badge">{{ item.product.unit }}</span>
                <span v-else class="unit-badge empty">—</span>
              </td>
              <td class="input-cell numeric-cell">
                <InputNumber v-if="shouldShowQuoteItemCellEditor(item, index, 'qty')" v-model="item.qty" :min="0" :min-fraction-digits="0" :max-fraction-digits="2" placeholder="0" class="cell-input quote-qty-control" @focus="activeQuoteItemCell = { rowIndex: index, field: 'qty', editing: true }" @blur="finishQuoteItemCellEdit(item, index, 'qty')" />
                <button v-else type="button" class="quote-item-cell-view quote-item-cell-view--number" :class="{ selected: isQuoteItemCellSelected(index, 'qty') }" @click="selectQuoteItemCell(index, 'qty')" @dblclick="beginQuoteItemCellEdit(index, 'qty', $event)">{{ Number(item.qty).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) }}</button>
              </td>
              <td class="input-cell numeric-cell">
                <InputNumber v-if="shouldShowQuoteItemCellEditor(item, index, 'unitPrice')" v-model="item.unitPrice" mode="currency" currency="CNY" locale="zh-CN" :min="0" placeholder="0.00" class="cell-input quote-price-control" @focus="activeQuoteItemCell = { rowIndex: index, field: 'unitPrice', editing: true }" @blur="finishQuoteItemCellEdit(item, index, 'unitPrice')" />
                <button v-else type="button" class="quote-item-cell-view quote-item-cell-view--number" :class="{ selected: isQuoteItemCellSelected(index, 'unitPrice') }" @click="selectQuoteItemCell(index, 'unitPrice')" @dblclick="beginQuoteItemCellEdit(index, 'unitPrice', $event)">{{ money(item.unitPrice || 0) }}</button>
              </td>
              <td class="amount-cell text-right">
                {{ money((item.qty || 0) * (Number(item.unitPrice) || 0)) }}
              </td>
              <td class="input-cell">
                <InputText v-if="shouldShowQuoteItemCellEditor(item, index, 'remark')" v-model="item.remark" placeholder="备注说明" class="cell-input quote-remark-control" @focus="activeQuoteItemCell = { rowIndex: index, field: 'remark', editing: true }" @blur="finishQuoteItemCellEdit(item, index, 'remark')" />
                <button v-else type="button" class="quote-item-cell-view" :class="{ selected: isQuoteItemCellSelected(index, 'remark') }" :title="item.remark" @click="selectQuoteItemCell(index, 'remark')" @dblclick="beginQuoteItemCellEdit(index, 'remark', $event)">{{ item.remark }}</button>
              </td>
              <td class="action-cell text-center">
                <Button class="delete-btn quote-item-delete-btn" text severity="danger" icon="ti ti-trash" aria-label="删除明细" @click="removeItem(index)" />
              </td>
            </tr>
          </tbody>
        </table>
        <button v-show="!collapsedCards.items" class="add-line" type="button" @click="addItem"><i class="ti ti-plus"></i> 继续添加报价明细...</button>
      </section>
      <section class="form-card" :class="{ collapsed: collapsedCards.remark }"><header class="card-heading" @click="toggleCard('remark')"><h2><i>5</i>批注或特殊说明</h2><Button text rounded size="small" :icon="collapsedCards.remark ? 'ti ti-chevron-down' : 'ti ti-chevron-up'" :aria-label="collapsedCards.remark ? '展开批注' : '收起批注'" @click.stop="toggleCard('remark')" /></header><Textarea v-show="!collapsedCards.remark" v-model="form.remark" auto-resize rows="2" placeholder="例如：价格包含上楼、货品花色以现场确认样品为准……" /></section>
      <section class="fee-grid"><div class="fee-card"><header><h2>附加费用</h2><Button text size="small" label="添加费用" icon="ti ti-plus" @click="addFee" /></header><p v-if="!form.feeItems.length" class="fee-empty">暂无附加费用，可按需添加。</p><div v-for="(fee,index) in form.feeItems" :key="index" class="fee-row"><InputText v-model="fee.description" placeholder="费用说明，例如：搬运费" /><InputNumber v-model="fee.amount" mode="currency" currency="CNY" locale="zh-CN" /><Button class="delete-btn fee-delete-btn" text severity="danger" icon="ti ti-trash" aria-label="删除费用" @click="removeFee(index)" /></div></div><div class="summary-card"><header class="summary-header"><h2>报价汇总</h2></header><div class="summary-content"><div><span>商品小计</span><b>{{ money(subtotal) }}</b></div><div v-for="(fee,index) in form.feeItems" :key="index"><span>{{ fee.description || '未命名费用' }}</span><b>{{ money(fee.amount || 0) }}</b></div><div class="grand"><span>报价汇总</span><strong>{{ money(totalAmount) }}</strong></div></div></div></section>
    </section>
    <aside class="preview-panel"><header><span>报价单预览 · A4</span><span>实时更新</span></header><div class="paper-shell"><QuotePrintSheet :quote="previewQuote" :company-info="companyInfo" preview /></div><p>生成 PDF 前会先保存当前内容，确保报价编号与打印内容一致。</p></aside>
  </div>
  <GoodsFormModal :visible="quickAddVisible" :editing="null" :initial-code="quickAddCode" :suppliers="suppliers" :goods-units="goodsUnits" :goods-specs="goodsSpecs" @save="handleQuickGoodsSave" @unit-added="reloadGoodsUnits" @spec-added="reloadGoodsSpecs" @close="closeQuickAdd" />
  <Dialog
    v-model:visible="modelMatchDialogVisible"
    modal
    :draggable="false"
    class="quote-model-match-dialog"
    :style="{ width: '660px', maxWidth: 'calc(100vw - 32px)' }"
    @hide="closeModelMatchDialog(true)"
  >
    <template #header>
      <div class="model-match-dialog-header">
        <span class="model-match-header-icon">
          <i :class="modelMatchCandidates.length ? 'ti ti-list-search' : 'ti ti-search-off'"></i>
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
        <span><i class="ti ti-search"></i>搜索型号</span>
        <strong>{{ modelMatchQuery }}</strong>
        <em>{{ modelMatchCandidates.length }} 个候选</em>
      </div>
      <div class="model-match-list">
        <button v-for="product in modelMatchCandidates" :key="product.id" type="button" :aria-label="`选择型号 ${product.code}`" @click="chooseModelMatch(product)">
          <span class="model-match-product-icon"><i class="ti ti-package"></i></span>
          <span class="model-match-main">
            <span class="model-match-title-row">
              <strong class="model-match-code">{{ product.code }}</strong>
              <em v-if="product.brand">{{ product.brand }}</em>
            </span>
            <span class="model-match-meta">
              <span><i class="ti ti-ruler-2"></i>{{ product.spec || '未设置规格' }}<template v-if="product.specUnit"> {{ product.specUnit }}</template></span>
              <span><i class="ti ti-box"></i>{{ product.unit || '未设置单位' }}</span>
              <span><i class="ti ti-building-store"></i>{{ product.supplierName || '未关联供货商' }}</span>
            </span>
          </span>
          <span class="model-match-select">选择<i class="ti ti-arrow-right"></i></span>
        </button>
      </div>
    </div>
    <div v-else class="model-match-empty">
      <span class="model-match-empty-icon"><i class="ti ti-package-off"></i></span>
      <span class="model-match-empty-query">{{ modelMatchQuery }}</span>
      <strong>这个型号还没有商品档案</strong>
      <p>可以直接创建新商品。新增完成后会自动带入当前报价明细，单价仍由你手动填写。</p>
    </div>
    <template #footer>
      <div class="model-match-footer">
        <small v-if="modelMatchCandidates.length"><i class="ti ti-pointer"></i>点击候选项即可带入，不会自动填充价格</small>
        <span v-else></span>
        <Button label="取消" severity="secondary" outlined @click="closeModelMatchDialog(true)" />
        <Button v-if="!modelMatchCandidates.length" label="新增商品" icon="ti ti-plus" @click="createGoodsFromModelMatch" />
      </div>
    </template>
  </Dialog>
  <Dialog v-model:visible="pdfPreviewVisible" modal :closable="false" :draggable="false" :header="pdfDocumentTitle + ' PDF 预览'" class="pdf-preview-dialog" :style="{ width: '94vw', maxWidth: '1440px' }">
    <div class="pdf-preview-stage">
      <div class="pdf-preview-paper"><QuotePrintSheet :quote="previewQuote" :company-info="companyInfo" :document-title="pdfDocumentTitle" preview large-preview /></div>
    </div>
    <template #footer><Button label="退出" severity="secondary" outlined @click="pdfPreviewVisible = false" /><Button :label="pdfDocumentTitle === '报价单' ? '转换为出货单' : '切换为报价单'" icon="ti ti-repeat" severity="secondary" outlined @click="togglePdfDocumentTitle" /><Button :label="'生成' + pdfDocumentTitle + ' PDF'" icon="ti ti-file-type-pdf" @click="generatePdf" /></template>
  </Dialog>
  <QuotePrintSheet v-if="quoteId" :quote="previewQuote" :company-info="companyInfo" :document-title="pdfDocumentTitle" />
</template>

<style scoped>
.quote-editor-page{height:100%;min-height:0;display:flex;background:#eef1f6;font-family:var(--font-sans)}.quote-editor-page :deep(.p-component){font-family:var(--font-sans)}.editor-main{flex:1;min-width:720px;overflow:auto;padding:20px 22px 30px 28px}.editor-header{display:flex;align-items:center;gap:10px;margin-bottom:16px}.editor-header h1{margin:0;color:#0f172a;font-size:22px}.editor-header p{margin:3px 0 0;color:#7c8aa0;font-size:12px}.title-line{display:flex;align-items:center;gap:8px}.status-chip{padding:3px 7px;border-radius:5px;background:#e7edf7;color:#60708a;font-size:11px;font-weight:700}.status-chip.sent{background:#e7f1ff;color:#2563b5}.status-chip.confirmed{background:#e9f8ef;color:#087a58}.status-chip.void{background:#fcebed;color:#b42345}.header-actions{display:flex;gap:8px;margin-left:auto}.form-card,.items-card,.fee-card,.summary-card{margin-bottom:12px;border:1px solid #e1e7f0;border-radius:10px;background:#fff;box-shadow:0 1px 2px #18376608}.form-card{padding:16px 18px}.form-card h2,.items-card h2{display:flex;align-items:center;gap:7px;margin:0 0 14px;color:#16233a;font-size:14px}.form-card h2 i,.items-card h2 i{width:20px;height:20px;display:grid;place-items:center;border-radius:50%;color:#00236f;background:#e8f0ff;font-size:11px;font-style:normal}.form-grid{display:grid;gap:12px}.form-grid.four{grid-template-columns:repeat(4,minmax(0,1fr))}.form-grid .wide{grid-column:span 4}.form-grid label,.fee-card label{display:flex;flex-direction:column;gap:6px;color:#6c7b90;font-size:12px;font-weight:650}.form-grid label>span{color:#d92d50}.form-grid :deep(.p-inputtext),.form-grid :deep(.p-select),.form-card :deep(textarea){width:100%}.items-card{overflow:visible}.items-card>header{display:flex;align-items:center;padding:15px 18px 12px}.items-card>header h2{margin:0}.items-card>header>span{margin-left:10px;color:#7c8aa0;font-size:11.5px}.item-actions{display:flex;align-items:center;gap:8px;margin-left:auto}.item-actions details{position:relative}.item-actions summary{padding:7px 9px;border:1px solid #e1e7f0;border-radius:6px;color:#53647c;background:#fff;font-size:12px;cursor:pointer;list-style:none}.column-picker{position:absolute;z-index:5;top:34px;right:0;display:grid;grid-template-columns:1fr 1fr;gap:7px;width:230px;padding:11px;border:1px solid #dce5f1;border-radius:8px;background:#fff;box-shadow:0 12px 25px #1d355720}.column-picker label{display:flex;align-items:center;gap:5px;font-size:12px;color:#53647c}.items-card table{width:100%;border-collapse:collapse;table-layout:fixed}.items-card th{padding:9px 7px;border-top:1px solid #e1e7f0;border-bottom:1px solid #e1e7f0;color:#718096;background:#f8fafc;text-align:left;font-size:11px;letter-spacing:.06em}.items-card td{padding:7px;border-bottom:1px solid #edf1f6}.items-card th:first-child,.items-card td:first-child{padding-left:18px}.items-card th:last-child,.items-card td:last-child{padding-right:14px;text-align:right}.items-card :deep(.p-inputtext),.items-card :deep(.p-inputnumber),.items-card :deep(.p-autocomplete){width:100%;font-size:12px}.amount{color:#172033;font-size:13px;font-weight:750;white-space:nowrap}.add-line{width:100%;padding:10px 18px;border:0;background:#fbfdff;color:#00236f;text-align:left;font:600 11px inherit;cursor:pointer}.add-line:hover{background:#f0f5ff}.fee-grid{display:grid;grid-template-columns:minmax(320px,.95fr) minmax(300px,1.05fr);gap:12px}.fee-card,.summary-card{padding:15px 17px}.fee-card h2{margin:0 0 10px;font-size:13px}.fee-card label{display:grid;grid-template-columns:70px 1fr 110px;align-items:center;margin-top:9px}.fee-card :deep(.p-inputtext),.fee-card :deep(.p-inputnumber){width:100%}.summary-card>div{display:flex;justify-content:space-between;padding:4px 0;color:#718096;font-size:12px}.summary-card b{color:#344156}.summary-card .grand{margin-top:5px;padding-top:10px;border-top:1px dashed #cbd7e7;color:#00236f;font-weight:750}.summary-card strong{color:#00236f;font-size:23px}.preview-panel{width:500px;flex:0 0 500px;overflow:auto;padding:20px 22px 25px 0;border-left:1px solid #dce3ed;background:#e7ebf1}.preview-panel>header{display:flex;justify-content:space-between;margin-bottom:10px;color:#5b6a80;font-size:12px;font-weight:700}.preview-panel>header span:last-child{color:#8b99ac;font-weight:500}.paper-shell{transform-origin:top left;overflow:hidden}.preview-panel>p{margin:10px 2px;color:#728095;font-size:11px;line-height:1.55}@media(max-width:1400px){.preview-panel{width:400px;flex-basis:400px}.editor-main{padding-right:16px}.form-grid.four{grid-template-columns:repeat(2,minmax(0,1fr))}.form-grid .wide{grid-column:span 2}}@media(max-width:1100px){.quote-editor-page{display:block}.editor-main{min-width:0}.preview-panel{width:auto;padding:18px 28px;border-left:0}.paper-shell{max-width:760px;margin:auto}}
</style>
<style scoped>
.quote-editor-page{font-size:17px}
.quote-item-cell-view { width: 100%; height: 30px; overflow: hidden; padding: 5px 8px; border: 1px solid transparent; border-radius: 4px; background: transparent; color: #263348; font: inherit; font-size:12px; text-align: left; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.quote-item-cell-view.selected { border-color: #93c5fd; background: #f8fbff; }
.quote-item-cell-view--number { text-align: right; font-variant-numeric: tabular-nums; }
.form-grid{align-items:end}
.quote-info-grid{grid-template-columns:repeat(4,minmax(0,1fr))}
.quote-customer-grid{grid-template-columns:repeat(4,minmax(0,1fr))}
.quote-customer-grid .wide{grid-column:1/-1}
.form-grid label{min-width:0}
.form-grid .field-label{color:#6c7b90}
.form-grid .field-label em{color:#d92d50;font-style:normal}
/* .add-line styling moved to bottom */
.form-grid :deep(.p-inputtext),.form-grid :deep(.p-select){box-sizing:border-box;height:34px}
.form-grid :deep(.p-select-label){display:flex;align-items:center}
.item-actions summary,.item-actions :deep(.p-button){box-sizing:border-box;height:30px;border:1px solid #e1e7f0;border-radius:6px;background:#fff;color:#53647c;font-size:12px}
.item-actions summary{display:flex;align-items:center;gap:5px;padding:0 10px}
.item-actions :deep(.p-button){padding:0 10px}
.item-actions :deep(.p-button:hover){border-color:#cbd7e7;background:#f8fafc;color:#00236f}
.item-actions .column-picker{top:32px}
.items-card th:nth-child(1){width:8%;min-width:80px}
.items-card th:nth-child(2){width:13%}
.items-card th:nth-child(3){width:8.5%}
.items-card th:nth-child(4){width:13%}
.items-card th:nth-child(5){width:9.5%}
.items-card th:nth-child(6){width:6%}
.items-card th:nth-child(7){width:6%}
.items-card th:nth-child(8){width:8%}
.items-card th:nth-child(9){width:10.5%}
.items-card th:nth-child(10){width:12.5%}
.items-card th:nth-child(11){width:5%}
.product-empty{display:flex;flex-direction:column;align-items:flex-start;gap:5px;padding:9px;color:#7b8799;font-size:12px}
.product-empty :deep(.p-button){height:26px;padding:0 6px;color:#1f4a96;font-size:12px}
:global(.quote-model-match-dialog.p-dialog){overflow:hidden;border:1px solid #d8e2ef;border-radius:14px;background:#fff;box-shadow:0 24px 64px rgba(15,23,42,.22)}
:global(.quote-model-match-dialog .p-dialog-header){padding:17px 20px 15px;border-bottom:1px solid #e8edf4;background:linear-gradient(180deg,#fff 0%,#fbfdff 100%)}
:global(.quote-model-match-dialog .p-dialog-content){padding:16px 20px 18px;background:#fff}
:global(.quote-model-match-dialog .p-dialog-footer){padding:13px 20px;border-top:1px solid #e8edf4;background:#fafcff}
.model-match-dialog-header{min-width:0;display:flex;align-items:center;gap:11px}
.model-match-header-icon{width:38px;height:38px;display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;border:1px solid #cfe0fb;border-radius:10px;background:#eaf2ff;color:#2459a9}
.model-match-header-icon i{font-size:20px}
.model-match-dialog-header>div{min-width:0;display:flex;flex-direction:column;gap:3px}
.model-match-dialog-header strong{color:#15243b;font-size:16px;font-weight:750}
.model-match-dialog-header small{overflow:hidden;color:#7a899d;font-size:12.5px;text-overflow:ellipsis;white-space:nowrap}
.model-match-query-bar{display:flex;align-items:center;gap:9px;margin-bottom:12px;padding:9px 11px;border:1px solid #dce7f5;border-radius:8px;background:#f6f9fd}
.model-match-query-bar>span{display:inline-flex;align-items:center;gap:5px;color:#718096;font-size:11.5px;white-space:nowrap}
.model-match-query-bar>span i{color:#4772ad;font-size:14px}
.model-match-query-bar>strong{min-width:0;overflow:hidden;color:#173f79;font-size:13.5px;font-weight:750;text-overflow:ellipsis;white-space:nowrap}
.model-match-query-bar>em{margin-left:auto;padding:3px 7px;border-radius:999px;background:#e5eefb;color:#41658f;font-size:11px;font-style:normal;font-weight:650;white-space:nowrap}
.model-match-list{max-height:390px;display:flex;flex-direction:column;gap:8px;overflow:auto;padding:1px 3px 1px 1px}
.model-match-list>button{width:100%;display:grid;grid-template-columns:38px minmax(0,1fr) auto;align-items:center;gap:11px;padding:11px 12px;border:1px solid #dce4ee;border-radius:10px;background:#fff;color:#334155;text-align:left;cursor:pointer;transition:transform .12s ease,border-color .12s ease,background .12s ease,box-shadow .12s ease}
.model-match-list>button:hover,.model-match-list>button:focus-visible{transform:translateY(-1px);border-color:#8fb4e7;background:#f8fbff;box-shadow:0 7px 18px rgba(38,83,145,.1);outline:none}
.model-match-product-icon{width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;border-radius:9px;background:#edf3fb;color:#5276a5;transition:background .12s ease,color .12s ease}
.model-match-list>button:hover .model-match-product-icon,.model-match-list>button:focus-visible .model-match-product-icon{background:#dceafe;color:#2459a9}
.model-match-product-icon i{font-size:18px}
.model-match-main{min-width:0;display:flex;flex-direction:column;gap:6px}
.model-match-title-row{min-width:0;display:flex;align-items:center;gap:7px}
.model-match-code{overflow:hidden;color:#173f79;font-size:15px;font-weight:800;letter-spacing:.01em;text-overflow:ellipsis;white-space:nowrap}
.model-match-title-row>em{max-width:130px;overflow:hidden;padding:3px 7px;border:1px solid #d9e2ee;border-radius:999px;background:#f4f7fa;color:#607087;font-size:10.5px;font-style:normal;font-weight:650;text-overflow:ellipsis;white-space:nowrap}
.model-match-meta{min-width:0;display:flex;align-items:center;gap:13px;color:#78879a;font-size:11.5px}
.model-match-meta>span{min-width:0;display:inline-flex;align-items:center;gap:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.model-match-meta>span:first-child{max-width:210px}
.model-match-meta>span:nth-child(3){max-width:150px}
.model-match-meta i{flex:0 0 auto;color:#9aa8b9;font-size:13px}
.model-match-select{display:inline-flex;align-items:center;gap:5px;padding:6px 9px;border:1px solid #d9e4f2;border-radius:7px;background:#f8fafc;color:#52709a;font-size:11.5px;font-weight:700;white-space:nowrap}
.model-match-list>button:hover .model-match-select,.model-match-list>button:focus-visible .model-match-select{border-color:#b8d0f0;background:#eaf2ff;color:#2459a9}
.model-match-select i{font-size:13px}
.model-match-empty{min-height:225px;display:flex;align-items:center;justify-content:center;flex-direction:column;padding:24px;text-align:center}
.model-match-empty-icon{width:58px;height:58px;display:inline-flex;align-items:center;justify-content:center;margin-bottom:12px;border:1px solid #dde5ee;border-radius:15px;background:#f3f6f9;color:#7b899a}
.model-match-empty-icon i{font-size:27px}
.model-match-empty-query{max-width:360px;overflow:hidden;margin-bottom:9px;padding:4px 10px;border-radius:999px;background:#edf3fb;color:#42668f;font-size:12px;font-weight:700;text-overflow:ellipsis;white-space:nowrap}
.model-match-empty strong{color:#1e293b;font-size:16px;font-weight:750}
.model-match-empty p{max-width:430px;margin:7px 0 0;color:#6f7f92;font-size:13px;line-height:1.7}
.model-match-footer{width:100%;display:flex;align-items:center;justify-content:flex-end;gap:8px}
.model-match-footer>small{display:inline-flex;align-items:center;gap:5px;margin-right:auto;color:#8190a2;font-size:11.5px}
.model-match-footer>small i{color:#5e7fa9;font-size:14px}
:global(.quote-model-match-dialog .p-dialog-close-button){width:32px;height:32px;border:1px solid #dbe3ed;border-radius:8px;background:#f8fafc;color:#64748b;box-shadow:none}
:global(.quote-model-match-dialog .p-dialog-close-button:hover){border-color:#cbd5e1;background:#eef2f7;color:#0f172a}
@media(max-width:700px){.model-match-meta>span:nth-child(3){display:none}.model-match-list>button{grid-template-columns:34px minmax(0,1fr)}.model-match-select{display:none}.model-match-product-icon{width:34px;height:34px}.model-match-footer>small{display:none}}
.blank-row-flash td{animation:blank-row-border 2s ease-in-out}
.blank-row-flash td:first-child{border-left:1px solid transparent;animation:blank-row-border 2s ease-in-out,blank-row-left-border 2s ease-in-out}
.blank-row-flash td:last-child{border-right:1px solid transparent;animation:blank-row-border 2s ease-in-out,blank-row-right-border 2s ease-in-out}
@keyframes blank-row-border{0%,50%,100%{border-bottom-color:#edf1f6;background:transparent;box-shadow:inset 0 1px 0 transparent}25%,75%{border-bottom-color:#f59e0b;background:#fff8e6;box-shadow:inset 0 1px 0 #f59e0b}}
@keyframes blank-row-left-border{0%,50%,100%{border-left-color:transparent}25%,75%{border-left-color:#f59e0b}}
@keyframes blank-row-right-border{0%,50%,100%{border-right-color:transparent}25%,75%{border-right-color:#f59e0b}}
.fee-card header{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
.fee-card header h2{margin:0}
.fee-card header :deep(.p-button){height:28px;padding:0 6px;color:#00236f;font-size:12px}
.fee-empty{margin:12px 0 4px;color:#8a98aa;font-size:12px}
.fee-row{display:grid;grid-template-columns:minmax(0,1fr) 120px 48px;gap:7px;align-items:center;margin-top:8px}
.fee-row :deep(.p-inputtext),.fee-row :deep(.p-inputnumber){width:100%}
.fee-row :deep(.p-button){width:30px;height:30px}
.editor-header{position:sticky;z-index:8;top:-20px;padding:10px 0;background:var(--pm-color-page)}
.auto-save-status{display:inline-flex;align-items:center;gap:6px;margin-left:auto;padding:6px 9px;border:1px solid #dbe4ef;border-radius:999px;background:#fff;color:#64748b;font-size:11.5px;font-weight:650;white-space:nowrap}
.auto-save-status i{font-size:14px}.auto-save-status.saved{border-color:#cfe8dc;background:#f2fbf6;color:#087a58}.auto-save-status.pending,.auto-save-status.saving{border-color:#d4e1f3;background:#f3f7fd;color:var(--pm-color-primary)}.auto-save-status.waiting{border-color:#f4dfb1;background:#fffaf0;color:#a26309}.auto-save-status.error{border-color:#f1c9d1;background:#fff5f7;color:#b42345}.auto-save-status.saving i{animation:auto-save-spin 1s linear infinite}
@keyframes auto-save-spin{to{transform:rotate(360deg)}}
.header-actions{margin-left:0}
.card-heading,.summary-header{display:flex;align-items:center;justify-content:space-between;min-height:24px;cursor:pointer;user-select:none}
.form-card .card-heading{margin-bottom:14px}.form-card.collapsed .card-heading{margin-bottom:0}
.form-card .card-heading h2,.summary-header h2{margin:0}
.card-heading>:deep(.p-button),.summary-header>:deep(.p-button),.item-actions :deep(.p-button.p-button-icon-only),.fee-header-actions :deep(.p-button.p-button-icon-only){width:28px;height:28px;padding:0;color:#718096}
.items-card.collapsed>header{padding-bottom:15px}
.summary-header{margin-bottom:8px;cursor:default}.summary-header h2{color:#16233a;font-size:13px}
.summary-card>.summary-content{display:block;padding:0;color:inherit;font-size:inherit}.summary-content>div{display:flex;align-items:center;justify-content:space-between;min-height:28px;padding:4px 0;color:#718096;font-size:12px}.summary-content b{color:#344156}.summary-content .grand{min-height:42px;margin-top:5px;padding-top:10px;border-top:1px dashed #cbd7e7;color:var(--pm-color-primary);font-weight:750}.summary-content .grand span{line-height:1.2}.summary-content strong{display:block;margin:0;color:var(--pm-color-primary);font-size:23px;line-height:1.1}
.row-seq{color:#7b8799;font-size:11.5px;font-weight:750;font-variant-numeric:tabular-nums;white-space:nowrap}
/* Card left border styling */
.form-card,
.items-card,
.fee-card,
.summary-card {
  border-left: 4px solid #00236f !important;
  transition: all 0.2s ease;
}
.form-card.collapsed,
.items-card.collapsed {
  border-left-color: #cbd5e1 !important;
}

/* Header layout styles */
.items-card .card-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 18px 14px;
}
.heading-left {
  display: flex;
  align-items: center;
  gap: 12px;
}
.heading-left h2 {
  margin: 0 !important;
}
.header-tip {
  font-size:12px;
  color: #64748b;
  display: flex;
  align-items: center;
  gap: 4px;
  background: #f1f5f9;
  padding: 3px 8px;
  border-radius: 4px;
  font-weight: 500;
}
.header-tip i {
  font-size:13px;
  color: #64748b;
}

/* details indicator and styles */
.item-actions details summary::-webkit-details-marker {
  display: none;
}
.item-actions details summary:hover {
  border-color: #cbd5e1;
  background: #f8fafc;
  color: #00236f;
}

/* Table overrides */
.items-card .items-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}
.items-card .items-table th {
  padding: 10px 8px;
  border-top: 1px solid #e2e8f0;
  border-bottom: 2px solid #e2e8f0;
  color: #475569;
  background: #f8fafc;
  font-size:12px;
  font-weight: 600;
  letter-spacing: 0.02em;
}
.items-card .items-table td {
  padding: 4px 6px;
  border-bottom: 1px solid #edf1f6;
  vertical-align: middle;
}
.items-card .items-table tr {
  transition: background-color 0.15s ease;
}
.items-card .items-table tr:hover {
  background-color: #f8fafc;
}
.items-card .items-table th:first-child,
.items-card .items-table td:first-child {
  padding-left: 18px;
}
.items-card .items-table th:last-child,
.items-card .items-table td:last-child {
  padding-right: 14px;
}

/* Text alignments */
.text-center {
  text-align: center !important;
}
.text-right {
  text-align: right !important;
}

/* Inputs borderless styling */
.input-cell {
  padding: 2px 4px !important;
}
.cell-input {
  width: 100%;
}
.items-card .items-table :deep(.p-inputtext),
.items-card .items-table :deep(.p-inputnumber-input) {
  width: 100%;
  height: 30px;
  font-size:12px;
  padding: 5px 8px;
  border: 1px solid transparent;
  background-color: transparent;
  box-shadow: none;
  border-radius: 4px;
  transition: all 0.15s ease;
}
.items-card .items-table tr:hover :deep(.p-inputtext),
.items-card .items-table tr:hover :deep(.p-inputnumber-input) {
  border-color: transparent;
  background-color: transparent;
}
.items-card .items-table :deep(.p-inputtext:hover),
.items-card .items-table :deep(.p-inputnumber-input:hover) {
  border-color: transparent !important;
  background-color: transparent !important;
}
.items-card .items-table :deep(.p-inputtext:focus),
.items-card .items-table :deep(.p-inputnumber-input:focus) {
  border-color: transparent !important;
  background-color: #fff !important;
  box-shadow: none !important;
}

/* Readonly Cell styling */
.readonly-cell {
  background-color: transparent;
  color: #64748b;
  font-size:12px;
}
.cell-text {
  display: block;
  padding: 6px 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #94a3b8;
}
.cell-text.has-val {
  color: #334155;
  font-weight: 500;
}
.unit-badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  background: #e2e8f0;
  color: #475569;
  font-size:11px;
  font-weight: 600;
}
.unit-badge.empty {
  background: transparent;
  color: #cbd5e1;
  font-weight: normal;
}

/* Numeric & Amount */
.numeric-cell :deep(.p-inputnumber-input) {
  text-align: right;
}
.amount-cell {
  color: #00236f;
  font-size:13.5px;
  font-weight: 700;
  white-space: nowrap;
  padding-right: 10px !important;
  font-variant-numeric: tabular-nums;
}
.row-seq {
  display: table-cell;
  color: #64748b;
  font-size:12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.row-seq-content { display: inline-flex; align-items: center; gap: 6px; padding-right: 6px; }
.item-drag-handle { width: 20px; height: 22px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 4px; background: transparent; color: #a8b3c2; cursor: grab; flex-shrink: 0; }
.item-drag-handle:hover { background: #eaf2ff; color: #2563eb; }
.item-drag-handle:active { cursor: grabbing; }
.item-row-dragging { opacity: .42; }
.item-row-drag-over td { border-top: 2px solid #60a5fa !important; }

/* Action button fade-in on hover */
.action-cell {
  vertical-align: middle;
}
.delete-btn {
  opacity: 0;
  transform: scale(0.9);
  transition: opacity 0.15s ease, transform 0.15s ease !important;
}
.items-card .items-table tr:hover .delete-btn {
  opacity: 1;
  transform: scale(1);
}
.quote-item-delete-btn {
  width: 28px !important;
  height: 28px !important;
  border-radius: 5px !important;
}
.quote-item-delete-btn:hover {
  background: #fef2f2 !important;
  color: #dc2626 !important;
}

/* Redesigned add line button */
.add-line {
  display: flex !important;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: calc(100% - 32px) !important;
  margin: 12px auto !important;
  height: 36px !important;
  border: 1px dashed #cbd5e1 !important;
  border-radius: 6px !important;
  background: #fff !important;
  color: #00236f !important;
  font-size:13px !important;
  font-weight: 600 !important;
  cursor: pointer;
  transition: all 0.2s ease !important;
  box-shadow: none !important;
  padding: 0 !important;
}
.add-line:hover {
  background-color: #f0f4ff !important;
  border-color: #00236f !important;
  color: #00236f !important;
  box-shadow: 0 2px 4px rgba(0, 35, 111, 0.04) !important;
}
.add-line i {
  font-size:14px;
}
.pdf-preview-stage{display:flex;justify-content:center;min-height:100%;padding:8px 0 28px}
.pdf-preview-paper{width:min(100%,900px);aspect-ratio:210/297}
:global(.pdf-preview-dialog){height:92vh}
:global(.pdf-preview-dialog .p-dialog-header){flex:0 0 auto;padding:16px 20px;border-bottom:1px solid #dce3ed}
:global(.pdf-preview-dialog .p-dialog-title){color:#172033;font-size:17px}
:global(.pdf-preview-dialog .p-dialog-content){flex:1;padding:18px 24px;background:#e7ebf1}
:global(.pdf-preview-dialog .p-dialog-footer){flex:0 0 auto;display:flex;justify-content:flex-end;gap:8px;padding:13px 20px;border-top:1px solid #dce3ed;background:#fff}
@media(max-width:1400px){.quote-info-grid,.quote-customer-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.quote-customer-grid .wide{grid-column:1/-1}}

/* Unify input focus rings on all cards to the brand color */
.form-card :deep(.p-inputtext:focus),
.form-card :deep(.p-select:focus-within),
.fee-card :deep(.p-inputtext:focus),
.fee-card :deep(.p-inputnumber-input:focus),
.form-card :deep(.p-textarea:focus) {
  border-color: #00236f !important;
  box-shadow: 0 0 0 2px rgba(0, 35, 111, 0.12) !important;
}

/* Fee Row input elements styling (unifying with items-table style) */
.fee-row {
  position: relative;
}
.fee-row :deep(.p-inputtext),
.fee-row :deep(.p-inputnumber-input) {
  border: 1px solid #e2e8f0 !important;
  background-color: #fff !important;
  box-shadow: none !important;
  border-radius: 4px !important;
  transition: all 0.15s ease !important;
  padding: 5px 8px !important;
  height: 30px !important;
  font-size:12px !important;
}
/* Highlight input on focus or hover */
.fee-row :deep(.p-inputtext:hover),
.fee-row :deep(.p-inputnumber-input:hover) {
  border-color: #cbd5e1 !important;
}
.fee-row :deep(.p-inputtext:focus),
.fee-row :deep(.p-inputnumber-input:focus) {
  border-color: #00236f !important;
  background-color: #fff !important;
  box-shadow: 0 0 0 2px rgba(0, 35, 111, 0.12) !important;
}

/* Delete button in fee-row fade-in on hover */
.fee-row .delete-btn {
  opacity: 0;
  transform: scale(0.9);
  transition: opacity 0.15s ease, transform 0.15s ease !important;
}
.fee-row:hover .delete-btn {
  opacity: 1;
  transform: scale(1);
}
.fee-row .fee-delete-btn {
  width: 48px !important;
  height: 30px !important;
  border-radius: 6px !important;
}
.fee-row .fee-delete-btn:hover {
  background: #fef2f2 !important;
  color: #dc2626 !important;
}

/* Textarea styling on Remark Card */
.form-card :deep(.p-textarea) {
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 8px 12px;
  transition: all 0.15s ease;
  font-size:13px;
  width: 100%;
}
.form-card :deep(.p-textarea:hover) {
  border-color: #cbd5e1;
}
.form-card :deep(.p-textarea:focus) {
  border-color: #00236f !important;
  box-shadow: 0 0 0 2px rgba(0, 35, 111, 0.12) !important;
}
</style>
