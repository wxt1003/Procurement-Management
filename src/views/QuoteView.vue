<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Menu from 'primevue/menu'
import Select from 'primevue/select'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Pagination from '../components/layout/Pagination.vue'
import QuotePrintSheet from '../components/quote/QuotePrintSheet.vue'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { deleteQuote, getQuote, getQuotes, updateQuoteStatus } from '../services/quoteService'
import { defaultQuoteCompanyInfo, getQuoteCompanyInfo, setQuoteCompanyInfo } from '../services/settingsService'
import type { Quote, QuoteStatus } from '../types'

const router = useRouter(); const toast = useToast(); const confirm = useConfirm()
const rows = ref<Quote[]>([]); const total = ref(0); const page = ref(1); const pageSize = ref(25); const loading = ref(false)
const hasLoaded = ref(false)
const search = ref(''); const status = ref<QuoteStatus | ''>(''); const period = ref('30'); const printQuote = ref<Quote | null>(null)
const companyInfo = ref({ ...defaultQuoteCompanyInfo }); const savingCompanyInfo = ref(false)
const companyInfoDialogVisible = ref(false); const companyInfoDraft = ref({ ...defaultQuoteCompanyInfo })
const updatingStatusId = ref<number | null>(null)
const statusEditingId = ref<number | null>(null)
const actionMenu = ref()
const actionQuote = ref<Quote | null>(null)
const statusOptions = [{label:'全部状态',value:''},{label:'草稿',value:'DRAFT'},{label:'已发送',value:'SENT'},{label:'已确认',value:'CONFIRMED'},{label:'已作废',value:'VOID'}]
const quoteStatusOptions: Array<{ label: string; value: QuoteStatus }> = [{label:'草稿',value:'DRAFT'},{label:'已发送',value:'SENT'},{label:'已确认',value:'CONFIRMED'},{label:'已作废',value:'VOID'}]
const periodOptions = [{label:'近 30 天',value:'30'},{label:'本月',value:'month'},{label:'全部时间',value:'all'}]
function today() { return new Date().toISOString().slice(0, 10) }
function dateFilters() { if (period.value === 'all') return {}; const now = new Date(); if (period.value === 'month') return { dateFrom: new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0,10), dateTo: today() }; return { dateFrom: new Date(Date.now() - 29 * 86400000).toISOString().slice(0,10), dateTo: today() } }
async function load(silent = false) { const showLoading = !silent || !hasLoaded.value; if (showLoading) loading.value = true; try { const result = await getQuotes({ search: search.value, status: status.value, page: page.value, pageSize: pageSize.value, ...dateFilters() }); rows.value = result.rows; total.value = result.total; hasLoaded.value = true } catch (error) { toast.add({ severity:'error', summary:'加载报价单失败', detail:error instanceof Error ? error.message : String(error), life:3000 }) } finally { if (showLoading) loading.value = false } }
function applyFilters() { page.value = 1; load() }
function onPageSizeChange(size:number) { pageSize.value = size; page.value = 1; load() }
watch(search, (_, __, onCleanup) => {
  const timer = window.setTimeout(() => applyFilters(), 300)
  onCleanup(() => window.clearTimeout(timer))
})
function money(value:number) { return '¥ ' + Number(value || 0).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}) }
async function print(quote:Quote) { printQuote.value = await getQuote(quote.id); await nextTick(); const oldTitle = document.title; document.title = '报价单-' + quote.quoteNo; window.print(); setTimeout(() => { document.title = oldTitle; printQuote.value = null }, 600) }
async function remove(quote:Quote) { await deleteQuote(quote.id); toast.add({severity:'success',summary:'报价单已删除',detail:quote.quoteNo,life:1800}); await load() }
function confirmRemove(quote: Quote) { confirm.require({ message: `确认删除报价单「${quote.quoteNo}」？删除后不可恢复。`, header: '删除报价单', icon: 'pi pi-exclamation-triangle', rejectLabel: '取消', acceptLabel: '删除', acceptClass: 'p-button-danger', accept: () => remove(quote) }) }
async function changeStatus(quote: Quote, nextStatus: QuoteStatus) { if (nextStatus === quote.status) return; updatingStatusId.value = quote.id; try { const saved = await updateQuoteStatus(quote.id, nextStatus); quote.status = saved.status; quote.updatedAt = saved.updatedAt; toast.add({severity:'success',summary:'报价单状态已更新',detail:saved.quoteNo + ' · ' + quoteStatusOptions.find(option => option.value === saved.status)?.label,life:1800}) } catch (error) { toast.add({severity:'error',summary:'状态更新失败',detail:error instanceof Error ? error.message : String(error),life:3000}); await load() } finally { updatingStatusId.value = null } }
function statusLabel(value: QuoteStatus) { return quoteStatusOptions.find(option => option.value === value)?.label || value }
function statusTone(value: QuoteStatus) { return value.toLowerCase() }
async function loadCompanyInfo() { companyInfo.value = await getQuoteCompanyInfo() }
function openCompanyInfoDialog() { companyInfoDraft.value = { ...companyInfo.value }; companyInfoDialogVisible.value = true }
async function saveCompanyInfo() { savingCompanyInfo.value = true; try { companyInfo.value = await setQuoteCompanyInfo(companyInfoDraft.value); companyInfoDialogVisible.value = false; toast.add({severity:'success',summary:'公司信息已保存',life:1800}) } catch (error) { toast.add({severity:'error',summary:'保存失败',detail:error instanceof Error ? error.message : String(error),life:3000}) } finally { savingCompanyInfo.value = false } }
function openActionMenu(event: Event, quote: Quote) { actionQuote.value = quote; actionMenu.value?.toggle(event) }
const moreActionItems = [{ label:'删除报价单', icon:'ti ti-trash', command: () => { if (actionQuote.value) confirmRemove(actionQuote.value) } }]
onMounted(() => { void Promise.all([load(), loadCompanyInfo()]) })
useDataSyncRefresh(['quotes'], async () => { await Promise.all([load(true), loadCompanyInfo()]) })
</script>

<template>
  <div class="quote-workspace">
    <header class="page-heading"><div><h1>客户报价</h1><p>集中管理对客户发出的报价单，确认后可生成标准 A4 PDF。</p></div><div class="page-actions"><Button label="公司信息" icon="ti ti-settings" severity="secondary" outlined @click="openCompanyInfoDialog" /><Button label="新建报价单" icon="ti ti-plus" @click="router.push('/quote/new')" /></div></header>
    <section class="toolbar-card"><div class="search-wrap"><i class="ti ti-search"></i><InputText v-model="search" placeholder="搜索单号、地址、客户或电话…" /></div><Select v-model="status" :options="statusOptions" placeholder="全部状态" option-label="label" option-value="value" class="filter-select" overlay-class="quote-filter-overlay" @change="applyFilters" /><Select v-model="period" :options="periodOptions" option-label="label" option-value="value" class="filter-select" overlay-class="quote-filter-overlay" @change="applyFilters" /><span class="toolbar-spacer"></span><span class="toolbar-note">报价明细和客户信息会按保存时快照保留</span></section>
    <section class="list-card"><DataTable :value="rows" :loading="loading" data-key="id" scrollable scroll-height="flex" :row-hover="true" class="quote-table"><template #empty><div class="empty-state"><i class="ti ti-file-invoice"></i><strong>{{ search || status ? '没有匹配的报价单' : '暂无报价单' }}</strong><span>{{ search || status ? '请调整筛选条件后再试' : '新建第一张报价单，开始向客户报价。' }}</span><Button v-if="!search && !status" size="small" label="新建报价单" icon="ti ti-plus" @click="router.push('/quote/new')" /></div></template><template #loading><div class="empty-state">正在加载报价单…</div></template>
      <Column header="报价单编号" style="width:18%;min-width:180px"><template #body="{data}"><div class="quote-no">{{ data.quoteNo }}</div><span class="subtext">创建于 {{ data.createdAt || data.quoteDate }}</span></template></Column>
      <Column header="报价对象" style="width:19%;min-width:210px"><template #body="{data}"><strong class="customer-name">{{ data.address || '未填写地址' }}</strong><span class="subtext">{{ data.customerName || '未填写客户' }} · {{ data.contactPhone || '未填写电话' }}</span></template></Column>
      <Column header="报价金额" style="width:16%;min-width:170px"><template #body="{data}"><strong class="money">{{ money(data.totalAmount) }}</strong><span class="subtext">{{ data.itemCount || 0 }} 项商品<template v-if="data.freightAmount || data.otherAmount"> · 含附加费</template></span></template></Column>
      <Column field="validUntil" header="有效期至" style="width:12%;min-width:125px" />
      <Column header="状态" style="width:13%;min-width:132px"><template #body="{data}"><button v-if="statusEditingId !== data.id" type="button" class="status-trigger" :disabled="updatingStatusId === data.id" @click="statusEditingId = data.id"><span class="status-pill" :class="statusTone(data.status)">{{ statusLabel(data.status) }}</span></button><Select v-else :model-value="data.status" :options="quoteStatusOptions" option-label="label" option-value="value" class="status-select" :disabled="updatingStatusId === data.id" @hide="statusEditingId = null" @update:model-value="(next: QuoteStatus) => changeStatus(data,next)"><template #value="{ value }"><span v-if="value" class="status-pill" :class="statusTone(value)">{{ statusLabel(value) }}</span></template><template #option="{ option }"><span class="status-pill" :class="statusTone(option.value)">{{ option.label }}</span></template></Select></template></Column>
      <Column header="制单信息" style="width:13%;min-width:130px"><template #body="{data}"><span>{{ data.preparedBy || '—' }}</span><span class="subtext">{{ data.updatedAt || data.quoteDate }}</span></template></Column>
      <Column header="操作" style="width:178px;min-width:178px"><template #body="{data}"><div class="actions"><Button text size="small" :label="data.status === 'VOID' ? '查看' : '编辑'" :icon="data.status === 'VOID' ? 'ti ti-eye' : 'ti ti-pencil'" class="action-edit" @click="router.push('/quote/'+data.id+'/edit')" /><Button text rounded size="small" icon="ti ti-printer" aria-label="预览并打印报价单" title="预览并打印" class="action-icon action-preview" @click="print(data)" /><Button v-if="data.status !== 'VOID'" text rounded size="small" icon="ti ti-dots" aria-label="更多操作" title="更多操作" class="action-icon action-more" @click="openActionMenu($event,data)" /></div></template></Column>
    </DataTable><Pagination :total="total" :page="page" :page-size="pageSize" @change="(next:number) => { page = next; load() }" @update:page-size="onPageSizeChange" /></section>
  </div>
  <Menu ref="actionMenu" :model="moreActionItems" popup />
  <Dialog v-model:visible="companyInfoDialogVisible" modal header="公司信息设置" :draggable="false" style="width:min(600px,calc(100vw - 32px))" class="company-info-dialog">
    <p class="company-settings-tip">以下信息将显示在报价单预览和生成的 PDF 文件中。</p>
    <div class="company-settings-fields"><label>公司名称<InputText v-model="companyInfoDraft.name" /></label><label>服务信息 / 电话<InputText v-model="companyInfoDraft.contact" /></label><label>公司地址<InputText v-model="companyInfoDraft.address" /></label><label>PDF 底部联系信息<InputText v-model="companyInfoDraft.footerContact" /></label></div>
    <template #footer><Button label="取消" severity="secondary" text :disabled="savingCompanyInfo" @click="companyInfoDialogVisible = false" /><Button label="保存设置" icon="ti ti-device-floppy" :loading="savingCompanyInfo" @click="saveCompanyInfo" /></template>
  </Dialog>
  <QuotePrintSheet v-if="printQuote" :quote="printQuote" :company-info="companyInfo" />
</template>

<style scoped>
.quote-workspace {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 22px 28px 24px;
  background: var(--color-canvas, #f8f6f0);
  font-family: var(--font-sans);
}
.quote-workspace :deep(.p-component) {
  font-family: var(--font-sans);
}
.page-heading {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 18px;
  order: 0;
}
.page-heading h1 {
  margin: 0;
  color: var(--color-ink, #201515);
  font-size: 21px;
  font-weight: 600;
}
.page-heading p {
  margin: 6px 0 0;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
}
.page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.toolbar-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  margin-bottom: 14px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  background: #fff;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
  order: 1;
}
.search-wrap {
  position: relative;
  width: 290px;
}
.search-wrap i {
  position: absolute;
  z-index: 1;
  top: 9px;
  left: 10px;
  color: var(--color-body-mid, #525252);
}
.search-wrap :deep(.p-inputtext) {
  width: 100%;
  padding-left: 30px;
  border-color: var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 6px);
}
.filter-select {
  width: 140px;
  flex: 0 0 140px;
  border-color: var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 6px);
}
.filter-select :deep(.p-select-label),
.filter-select :deep(.p-select-dropdown) {
  color: var(--color-body, #383838);
}
.toolbar-spacer {
  flex: 1;
}
.toolbar-note {
  color: var(--color-body-mid, #525252);
  font-size: 12px;
}
.list-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  background: #fff;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
  order: 2;
}
.quote-table {
  flex: 1;
  min-height: 0;
}
.quote-table :deep(.p-datatable-thead > tr > th) {
  padding: 12px 16px;
  border-bottom: 1px solid var(--color-mute, #d8d3c5);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: .06em;
}
.quote-table :deep(.p-datatable-tbody > tr > td) {
  padding: 13px 16px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
  color: var(--color-body, #383838);
  font-size: 13px;
}
.quote-no {
  color: var(--color-ink, #201515);
  font-family: var(--font-mono);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.customer-name {
  display: block;
  color: var(--color-ink, #201515);
  font-weight: 600;
}
.subtext {
  display: block;
  margin-top: 2px;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
}
.money {
  display: block;
  color: var(--color-ink, #201515);
  font-family: var(--font-mono);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: var(--radius-pill, 9999px);
  font-size: 12px;
  font-weight: 700;
  border: 1px solid transparent;
}
.status-pill::before {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  content: '';
}
.status-pill.draft {
  color: var(--color-body, #383838);
  background: var(--color-canvas-soft, #f4efe9);
  border-color: var(--color-mute, #d8d3c5);
}
.status-pill.sent {
  color: var(--status-info-text);
  background: var(--status-info-bg);
  border-color: var(--status-info-border);
}
.status-pill.confirmed {
  color: var(--status-success-text);
  background: var(--status-success-bg);
  border-color: var(--status-success-border);
}
.status-pill.expired {
  color: var(--status-warning-text);
  background: var(--status-warning-bg);
  border-color: var(--status-warning-border);
}
.status-pill.void {
  color: var(--status-danger-text);
  background: var(--status-danger-bg);
  border-color: var(--status-danger-border);
}
.actions {
  display: flex;
  justify-content: flex-start;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.actions :deep(.p-button) {
  transition: all .16s ease;
}
.actions .action-edit {
  flex: 0 0 auto;
  min-width: 58px;
  height: 30px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: var(--radius-md, 6px);
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
  font-size: 12px;
  font-weight: 700;
}
.actions .action-edit :deep(.p-button-label) {
  white-space: nowrap;
}
.actions .action-edit :deep(.p-button-icon) {
  font-size: 13px;
}
.actions .action-edit:hover {
  background: #ffe3d3;
  color: var(--color-primary-hover, #e04500);
  transform: translateY(-1px);
}
.actions .action-icon {
  flex: 0 0 30px;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-md, 6px);
  color: var(--color-body-mid, #525252);
}
.actions .action-preview:hover {
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
}
.actions .action-more:hover {
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-ink, #201515);
}
.actions .action-icon :deep(.p-button-icon) {
  font-size: 15px;
}
.status-select {
  width: 116px;
}
.status-select :deep(.p-select-label) {
  display: flex;
  align-items: center;
  padding: 3px 6px;
}
.status-select :deep(.p-select-dropdown) {
  width: 28px;
  color: var(--color-body-mid, #525252);
}
.status-select :deep(.p-select-option) {
  padding: 5px 7px;
}
.status-trigger {
  display: inline-flex;
  align-items: center;
  height: 29px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-pill, 9999px);
  background: transparent;
  cursor: pointer;
  transition: all .16s ease;
}
/* No filter/transform: both promote the trigger to a compositing layer and
   blur the pill text on hover. Border tint gives the same affordance. */
.status-trigger:hover {
  border-color: var(--color-mute, #d8d3c5);
  background: var(--color-canvas-soft, #f4efe9);
}
.status-trigger:focus-visible {
  outline: 2px solid var(--color-primary, #ff4f00);
  outline-offset: 1px;
}
.status-trigger:disabled {
  cursor: wait;
  opacity: .55;
}
.empty-state {
  min-height: 310px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
}
.empty-state i {
  font-size: 34px;
  color: var(--color-ink-faint, #64748B);
}
.empty-state strong {
  color: var(--color-ink, #201515);
  font-size: 14px;
}
.company-settings-tip {
  margin: 0 0 16px;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  line-height: 1.6;
}
.company-settings-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px 12px;
}
.company-settings-fields label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--color-body, #383838);
  font-size: 12px;
  font-weight: 600;
}
.company-settings-fields label:nth-child(3),
.company-settings-fields label:nth-child(4) {
  grid-column: 1 / -1;
}
.company-settings-fields :deep(.p-inputtext) {
  width: 100%;
  height: 36px;
}
:global(.company-info-dialog .p-dialog-header) {
  padding: 18px 20px 14px;
  background: var(--color-canvas-soft, #f4efe9);
  border-bottom: 1px solid var(--color-mute, #d8d3c5);
}
:global(.company-info-dialog .p-dialog-title) {
  color: var(--color-ink, #201515);
  font-size: 16px;
  font-weight: 600;
}
:global(.company-info-dialog .p-dialog-content) {
  padding: 18px 20px 20px;
  background: var(--color-canvas, #f8f6f0);
}
:global(.company-info-dialog .p-dialog-footer) {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px;
  background: #fff;
  border-top: 1px solid var(--color-mute, #d8d3c5);
}
@media (max-width: 900px) {
  .quote-workspace {
    padding: 14px;
  }
  .toolbar-card {
    flex-wrap: wrap;
  }
  .toolbar-note {
    display: none;
  }
  .search-wrap {
    width: 100%;
  }
  .page-heading {
    gap: 12px;
  }
  .page-actions {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .company-settings-fields {
    grid-template-columns: 1fr;
  }
  .company-settings-fields label {
    grid-column: 1 !important;
  }
}
</style>
