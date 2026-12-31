<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import PrintOnlySheet from '../components/print/PrintOnlySheet.vue'
import DotMatrixSheet from '../components/print/DotMatrixSheet.vue'
import PrintModeDialog from '../components/print/PrintModeDialog.vue'
import { defaultDotMatrixLayout, type DotMatrixKind } from '../domain/dotMatrixLayout'
import { emptyManualDocument, emptyManualItem, manualItemFilled, manualLineCents, manualPrintData, manualTotals, validateManualDocument, type ManualItem } from '../domain/printOnlyDocument'
import { canPrintSilently, useDotMatrixPrint, type PrintChoice } from '../composables/useDotMatrixPrint'
import { useAppToast } from '../composables/useAppToast'
import { isPrintOnlyMode } from '../services/printOnlyMode'
import { formatMoney } from '../utils/money'
import { createPrintOnlyNumbering } from '../domain/printOnlyNumbering'

// Component-local memory only. No services, backend settings, autosave or storage of documents.
const form = reactive(emptyManualDocument())
const numbering = createPrintOnlyNumbering()
watch(() => [form.kind, form.date] as const, ([kind, date]) => {
  form.orderNo = numbering.numberFor(kind, date)
}, { immediate: true })
const items = ref([emptyManualItem(), emptyManualItem(), emptyManualItem()])
const fees = ref<Array<{ name: string; amount: string | number }>>([])
const title = computed(() => form.kind === 'RETURN' ? '销售退货单' : '销售出库单')
const totals = computed(() => manualTotals(items.value, fees.value))
const filledCount = computed(() => items.value.filter(manualItemFilled).length)
const money = (cents: number) => formatMoney(cents / 100)
const settingsOpen = ref(false), previewOpen = ref(false), resetOpen = ref(false), printOpen = ref(false)
const printing = ref(false)
const toast = useAppToast()
const infoLoading = ref(true), infoSaving = ref(false)
let disposed = false
async function loadPrintInfo() {
  try {
    const saved = await window.desktop?.getPrintOnlyInfo?.()
    if (saved && !disposed) Object.assign(form, saved.info)
  } catch (error) { if (!disposed) toast.error('读取打印信息失败', error) }
  finally { infoLoading.value = false }
}
async function savePrintInfo() {
  if (infoSaving.value) return
  infoSaving.value = true
  try {
    if (!window.desktop?.savePrintOnlyInfo) throw new Error('请在桌面版软件中保存打印信息文件')
    const saved = await window.desktop.savePrintOnlyInfo({ company: form.company, contact: form.contact, companyAddress: form.companyAddress })
    if (disposed) return
    Object.assign(form, saved.info)
    settingsOpen.value = false
    toast.success('打印信息已保存', saved.configPath)
  } catch (error) { if (!disposed) toast.error('保存打印信息失败', error) }
  finally { infoSaving.value = false }
}
const fields = [
  { label: '开单日期', key: 'date', type: 'date' }, { label: '单据编号', key: 'orderNo' },
  { label: '客户名称', key: 'customer' }, { label: '联系电话', key: 'phone', type: 'tel' },
  { label: '收货人', key: 'recipient' }, { label: '送货地址', key: 'address' },
  { label: '经手人', key: 'handler' }, { label: '业务员', key: 'salesperson' },
] as const
const columns: Array<{ key: keyof ManualItem; label: string; numeric?: boolean }> = [
  { key: 'code', label: '商品编号' }, { key: 'spec', label: '规格' }, { key: 'color', label: '色号' },
  { key: 'unit', label: '单位' }, { key: 'qty', label: '数量', numeric: true },
  { key: 'pack', label: '折合' }, { key: 'price', label: '单价 / 元', numeric: true },
]
const rowTable = ref<HTMLElement | null>(null)
async function addItem() {
  items.value.push(emptyManualItem())
  await nextTick()
  rowTable.value?.querySelector<HTMLInputElement>('tbody tr:last-child input')?.focus()
}
function removeItem(i: number) {
  items.value.splice(i, 1)
  if (!items.value.length) items.value.push(emptyManualItem())
}
function newDocument() {
  const { company, contact, companyAddress } = form
  numbering.newDocument()
  Object.assign(form, emptyManualDocument(), { company, contact, companyAddress })
  form.orderNo = numbering.numberFor(form.kind, form.date)
  items.value = [emptyManualItem(), emptyManualItem(), emptyManualItem()]
  fees.value = []
  resetOpen.value = false
}

const dotKind = computed<DotMatrixKind>(() => form.kind === 'RETURN' ? 'return' : 'sales')
const dotLayout = computed(() => {
  const layout = defaultDotMatrixLayout(dotKind.value)
  // Business states and preset notes do not belong on a manually entered document.
  for (const el of layout.elements) {
    if (['pay', 'notes', 'copies', 'slogan', 'sources', 'reason'].includes(el.id)) el.visible = false
  }
  return layout
})
const dotOrder = computed(() => manualPrintData(form, items.value, fees.value))
const companyInfo = computed(() => ({ name: form.company, contact: form.contact, address: form.companyAddress, footerContact: '' }))
const dotSheet = ref<InstanceType<typeof DotMatrixSheet> | null>(null)
// Do not call loadLayout, loadPrintChoice or savePrintChoice: this mode is ephemeral.
const { printPages, exportJpg } = useDotMatrixPrint()
const printChoice = ref<PrintChoice>({ mode: 'dot', printer: '', skipDialog: false })
let printPageStyle: HTMLStyleElement | null = null
function cleanPrintStyle() {
  document.documentElement.classList.remove('is-doc-printing')
  printPageStyle?.remove()
  printPageStyle = null
}
function requestPrint() {
  if (printing.value) return
  const error = validateManualDocument(form, items.value, fees.value)
  if (error) { toast.warn(error); return }
  printOpen.value = true
}
async function runPrint(choice: PrintChoice) {
  if (printing.value || !isPrintOnlyMode.value) return
  const error = validateManualDocument(form, items.value, fees.value)
  if (error) { toast.warn(error); return }
  printing.value = true
  printChoice.value = { ...choice, skipDialog: false }
  const name = `${title.value}${form.orderNo ? `-${form.orderNo}` : ''}`
  try {
    await nextTick()
    if (!isPrintOnlyMode.value) return
    if (choice.mode === 'pdf') {
      printPageStyle = document.createElement('style')
      printPageStyle.textContent = '@page { size: A4 portrait; margin: 10mm; }'
      document.head.appendChild(printPageStyle)
      document.documentElement.classList.add('is-doc-printing')
      if (window.desktop?.savePdf) {
        const saved = await window.desktop.savePdf(name)
        if (saved) toast.success('PDF 已保存', saved)
      } else window.print()
    } else {
      const pages = dotSheet.value?.pageHtmls() ?? []
      if (!pages.length) throw new Error('打印版式尚未准备好')
      if (choice.mode === 'dot') {
        await printPages(pages, dotLayout.value, choice.printer)
        if (canPrintSilently()) toast.success('已送到打印机')
      } else {
        const saved = await exportJpg(pages, dotLayout.value, name)
        if (saved.length) toast.success('JPG 已保存', `共 ${saved.length} 张`)
      }
    }
    printOpen.value = false
  } catch (err) { toast.error('打印失败', err) }
  finally { cleanPrintStyle(); printing.value = false }
}
function handlePrintKey(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
    event.preventDefault()
    if (!event.repeat) requestPrint()
  }
}
onMounted(() => {
  window.addEventListener('keydown', handlePrintKey)
  void loadPrintInfo()
})
onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('keydown', handlePrintKey)
  cleanPrintStyle()
})
</script>

<template>
  <div class="po-root">
    <main class="po-workspace">
      <header class="po-heading">
        <div class="po-title"><h1>{{ title }}</h1><button type="button" class="po-switch" :disabled="printing" @click="form.kind = form.kind === 'OUT' ? 'RETURN' : 'OUT'">{{ form.kind === 'OUT' ? '切换退货单' : '切换出库单' }}</button></div>
        <div class="po-actions"><button :disabled="printing" @click="resetOpen = true">新建单据</button><button :disabled="printing || infoLoading" @click="settingsOpen = true">打印信息</button><button :disabled="printing" @click="previewOpen = true">预览</button><button class="po-primary" :disabled="printing" @click="requestPrint">{{ printing ? '正在打印…' : '打印单据' }}</button></div>
      </header>
      <fieldset :disabled="printing" class="po-editing">
        <section class="po-panel">
          <div class="po-panel-head"><h2>单据信息</h2><small>手工填写</small></div>
          <div class="po-fields"><label v-for="field in fields" :key="field.key">{{ field.label }}<input v-model="form[field.key]" :data-field="field.key" :type="'type' in field ? field.type : 'text'" :readonly="field.key === 'orderNo'" autocomplete="off"></label></div>
        </section>
        <section class="po-panel">
          <div class="po-panel-head"><div class="po-title"><h2>商品明细</h2><small>{{ filledCount }} 项</small></div></div>
          <div class="po-detail">
            <div ref="rowTable" class="po-table-scroll"><table>
              <colgroup><col style="width:36px"><col style="width:13%"><col style="width:13%"><col style="width:8%"><col style="width:6%"><col style="width:8%"><col style="width:9%"><col style="width:9%"><col style="width:11%"><col><col style="width:30px"></colgroup>
              <thead><tr><th class="po-seq">序</th><th v-for="col in columns" :key="col.key" :class="{ 'po-num': col.numeric }">{{ col.label }}</th><th class="po-num">金额 / 元</th><th>备注</th><th></th></tr></thead>
              <tbody><tr v-for="(item, i) in items" :key="i">
                <td class="po-seq">{{ i + 1 }}</td>
                <td v-for="col in columns" :key="col.key"><input v-model="item[col.key]" :data-row="i" :data-key="col.key" :aria-label="`第${i + 1}行${col.label}`" :type="col.numeric ? 'number' : 'text'" :min="col.numeric ? 0 : undefined" :step="col.key === 'price' ? '0.01' : col.key === 'qty' ? '0.0001' : undefined" autocomplete="off"></td>
                <td class="po-num">{{ money(manualLineCents(item)) }}</td><td><input v-model="item.remark" :aria-label="`第${i + 1}行备注`" @keydown.enter.prevent="addItem"></td><td><button class="po-delete" :aria-label="`删除第${i + 1}行`" @click="removeItem(i)">×</button></td>
              </tr></tbody>
            </table></div>
            <div class="po-table-actions"><button @click="addItem">＋ 添加商品行</button><small>备注内按 Enter 添加下一行</small></div>
          </div>
        </section>
        <section class="po-panel">
          <div class="po-panel-head"><h2>费用与备注</h2><small>金额随明细自动计算</small></div>
          <div class="po-bottom"><div><label>单据备注<textarea v-model="form.remark" rows="2"></textarea></label>
            <div class="po-fees"><div v-for="(fee, i) in fees" :key="i" class="po-fee"><input v-model="fee.name" :aria-label="`费用${i + 1}名称`"><input v-model="fee.amount" type="number" step="0.01" :aria-label="`费用${i + 1}金额`"><button class="po-delete" :aria-label="`删除费用${i + 1}`" @click="fees.splice(i, 1)">×</button></div><button class="po-text" @click="fees.push({ name: '', amount: '' })">＋ 添加费用</button></div>
          </div><div class="po-totals"><div><span>商品金额</span><span>¥ {{ money(totals.goods) }}</span></div><div><span>其他费用</span><span>¥ {{ money(totals.fee) }}</span></div><div class="po-grand"><span>{{ form.kind === 'RETURN' ? '退款合计' : '合计金额' }}</span><strong data-total>¥ {{ money(totals.total) }}</strong></div></div></div>
        </section>
      </fieldset>
    </main>
    <Dialog v-model:visible="settingsOpen" modal header="打印信息" :closable="!infoSaving" :close-on-escape="!infoSaving" :style="{ width: '600px', maxWidth: 'calc(100vw - 32px)' }">
      <p class="po-help">打印抬头将保存到软件安装目录，下次自动读取。</p><div class="po-fields po-settings"><label>公司名称 / 打印抬头<input v-model="form.company" :disabled="infoSaving" data-field="company"></label><label>公司联系电话<input v-model="form.contact" :disabled="infoSaving"></label><label>公司地址<input v-model="form.companyAddress" :disabled="infoSaving"></label></div>
      <template #footer><button class="po-dialog-button" :disabled="infoSaving" @click="savePrintInfo">{{ infoSaving ? '正在保存…' : '保存' }}</button></template>
    </Dialog>
    <Dialog v-model:visible="previewOpen" modal header="打印预览" :style="{ width: '960px', maxWidth: 'calc(100vw - 32px)' }">
      <PrintOnlySheet :form="form" :items="items" :fees="fees" />
      <template #footer><button class="po-dialog-button" @click="requestPrint">打印 / 导出</button></template>
    </Dialog>
    <Dialog v-model:visible="resetOpen" modal header="新建单据" :style="{ width: '420px' }">
      <p class="po-help">当前填写内容将被清空，打印抬头保留。</p><template #footer><button class="po-dialog-button" @click="resetOpen = false">取消</button><button class="po-dialog-button" @click="newDocument">确认新建</button></template>
    </Dialog>
    <PrintModeDialog v-model:visible="printOpen" ephemeral :order-no="form.orderNo" :summary="`${title} · ${form.customer || '未填写客户'} · ${filledCount} 行 · ¥${money(totals.total)}`" :page-count="dotSheet?.pageCount ?? 1" :choice="printChoice" :busy="printing" @confirm="runPrint" />
    <div class="po-dot-source" aria-hidden="true"><DotMatrixSheet ref="dotSheet" manual :layout="dotLayout" :kind="dotKind" :order="dotOrder" :company="companyInfo" /></div>
    <Teleport to="body"><div class="doc-print-root"><PrintOnlySheet :form="form" :items="items" :fees="fees" /></div></Teleport>
  </div>
</template>

<style src="../components/print/doc-print.css"></style>
<style scoped>
.po-root {
  height: 100vh;
  overflow: auto;
  background: var(--fui-page-bg);
  color: var(--fui-text-1);
  font-size: var(--fui-fs-md);
  font-variant-numeric: tabular-nums;
}

.po-workspace {
  max-width: 1512px;
  margin: auto;
  padding: 24px 32px;
}

.po-heading,
.po-actions,
.po-title,
.po-panel-head,
.po-table-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.po-heading {
  justify-content: space-between;
  margin-bottom: 20px;
}

.po-heading h1 {
  font-size: var(--fui-fs-display);
  font-weight: 600;
  line-height: 32px;
}

.po-actions {
  gap: 10px;
}

.po-editing {
  border: 0;
  min-width: 0;
  padding: 0;
  margin: 0;
}

.po-root button,
.po-dialog-button {
  font: inherit;
  cursor: pointer;
  min-height: 36px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  padding: 6px 16px;
}

.po-root button:hover:not(:disabled) {
  background: var(--fui-neutral-hover);
}

.po-root button:disabled {
  cursor: wait;
  opacity: 0.65;
}

.po-root button.po-primary {
  background: var(--fui-brand);
  border-color: var(--fui-brand);
  color: var(--fui-on-brand);
}

.po-root button.po-switch {
  min-height: 28px;
  border-radius: var(--fui-radius-full);
  padding: 4px 12px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
}

.po-panel {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  margin-bottom: 16px;
}

.po-panel-head {
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
}

.po-panel h2 {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
}

.po-root small {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.po-fields {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  padding: 16px;
}

.po-root label,
.po-fields label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.po-root input,
.po-root textarea,
.po-fields input {
  font: inherit;
  color: var(--fui-text-1);
  width: 100%;
  min-width: 0;
  min-height: 36px;
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  border-radius: var(--fui-radius-md);
  padding: 6px 10px;
  outline: none;
  font-size: var(--fui-fs-md);
}

.po-root input:focus,
.po-root textarea:focus,
.po-fields input:focus {
  border-color: var(--fui-brand);
}

.po-root textarea {
  resize: vertical;
}

.po-root input[type=number] {
  text-align: right;
}

.po-root input[type=number]::-webkit-inner-spin-button {
  appearance: none;
}

.po-detail {
  padding: 0 16px 16px;
}

.po-table-scroll {
  overflow: auto;
}

.po-root table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.po-root th {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
  text-align: left;
  height: 38px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--fui-stroke-2);
}

.po-root td {
  height: 49px;
  padding: 6px 4px;
  border-bottom: 1px solid var(--fui-stroke-2);
}

.po-root td input {
  border-color: transparent;
  background: transparent;
  padding: 6px;
}

.po-root td input:hover {
  border-color: var(--fui-stroke-1);
}

.po-root td input:focus {
  border-color: var(--fui-brand);
}

.po-root .po-num {
  text-align: right;
}

.po-root .po-seq {
  text-align: center;
  color: var(--fui-text-2);
}

.po-root button.po-delete {
  border-color: transparent;
  min-height: 30px;
  width: 22px;
  padding: 0;
  color: var(--fui-text-2);
}

.po-table-actions {
  justify-content: space-between;
  padding-top: 12px;
}

.po-bottom {
  display: grid;
  grid-template-columns: 1fr 340px;
  gap: 24px;
  padding: 16px;
}

.po-fees {
  margin-top: 16px;
}

.po-fee {
  display: grid;
  grid-template-columns: 1fr 120px 30px;
  gap: 8px;
  margin-bottom: 8px;
}

.po-root button.po-text {
  border-color: transparent;
  background: transparent;
}

.po-totals {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.po-totals > div {
  display: flex;
  justify-content: space-between;
  gap: 16px;
}

.po-totals .po-grand {
  border-top: 1px solid var(--fui-stroke-2);
  padding-top: 16px;
  align-items: baseline;
}

.po-grand strong {
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--fui-brand);
}

.po-settings {
  grid-template-columns: 1fr 1fr;
  padding: 16px 0;
}

.po-settings label:last-child {
  grid-column: 1 / -1;
}

.po-help {
  color: var(--fui-text-2);
  line-height: 1.7;
}

.po-dot-source {
  position: fixed;
  left: -20000px;
  top: 0;
  pointer-events: none;
  visibility: hidden;
}

@media (max-width: 1000px) {
  .po-workspace {
    padding: 20px 16px;
  }

  .po-fields {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .po-table-scroll table {
    min-width: 950px;
  }

  .po-bottom {
    grid-template-columns: 1fr 260px;
  }

  .po-heading {
    flex-wrap: wrap;
    align-items: flex-start;
  }
}

@media (max-width: 600px) {
  .po-workspace {
    padding: 16px 12px;
  }

  .po-actions {
    flex-wrap: wrap;
  }

  .po-fields {
    padding: 12px;
    gap: 12px;
  }

  .po-bottom {
    display: block;
    padding: 12px;
  }

  .po-totals {
    margin-top: 24px;
  }

  .po-settings {
    grid-template-columns: 1fr;
  }
}
</style>
