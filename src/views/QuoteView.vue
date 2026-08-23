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
const moreActionItems = [{ label:'删除报价单', icon:'delete', command: () => { if (actionQuote.value) confirmRemove(actionQuote.value) } }]
onMounted(() => { void Promise.all([load(), loadCompanyInfo()]) })
useDataSyncRefresh(['quotes'], async () => { await Promise.all([load(true), loadCompanyInfo()]) })
</script>

<template>
  <main class="quote-workspace" role="main" aria-label="客户报价管理工作台">
    <header class="page-heading">
      <div>
        <h1>客户报价</h1>
        <p>集中管理对客户发出的报价单，确认后可生成标准 A4 PDF。</p>
      </div>
      <div class="page-actions">
        <Button
          severity="secondary"
          class="fui-btn-secondary"
          @click="openCompanyInfoDialog"
        >
          <FluentIcon name="settings" :size="14" />
          <span>公司信息</span>
        </Button>
        <Button
          class="fui-btn-primary"
          @click="router.push('/quote/new')"
        >
          <FluentIcon name="add" :size="14" />
          <span>新建报价单</span>
        </Button>
      </div>
    </header>

    <section class="toolbar-card" role="search" aria-label="报价单筛选工具栏">
      <div class="search-wrap">
        <FluentIcon name="search" :size="14" class="search-icon" />
        <InputText
          id="quote-search-input"
          v-model="search"
          placeholder="搜索单号、地址、客户或电话…"
          aria-label="搜索单号、地址、客户或电话"
          class="fui-search-input"
        />
      </div>
      <Select
        inputId="quote-status-filter"
        v-model="status"
        :options="statusOptions"
        placeholder="全部状态"
        option-label="label"
        option-value="value"
        class="filter-select"
        overlay-class="quote-filter-overlay"
        aria-label="按状态筛选"
        @change="applyFilters"
      />
      <Select
        inputId="quote-period-filter"
        v-model="period"
        :options="periodOptions"
        option-label="label"
        option-value="value"
        class="filter-select"
        overlay-class="quote-filter-overlay"
        aria-label="按时间筛选"
        @change="applyFilters"
      />
      <span class="toolbar-spacer"></span>
      <span class="toolbar-note">报价明细和客户信息会按保存时快照保留</span>
    </section>

    <section class="list-card" role="region" aria-label="报价单数据列表">
      <DataTable
        :value="rows"
        :loading="loading"
        data-key="id"
        scrollable
        scroll-height="flex"
        :row-hover="true"
        class="quote-table"
      >
        <template #empty>
          <div class="empty-state">
            <FluentIcon name="receipt" :size="32" />
            <strong>{{ search || status ? '没有匹配的报价单' : '暂无报价单' }}</strong>
            <span>{{ search || status ? '请调整筛选条件后再试' : '新建第一张报价单，开始向客户报价。' }}</span>
            <Button
              v-if="!search && !status"
              size="small"
              class="fui-btn-primary empty-btn"
              @click="router.push('/quote/new')"
            >
              <FluentIcon name="add" :size="14" />
              <span>新建报价单</span>
            </Button>
          </div>
        </template>
        <template #loading>
          <div class="empty-state">
            <FluentIcon name="sync" :size="24" class="empty-spinner spin" />
            <span>正在加载报价单…</span>
          </div>
        </template>

        <Column header="报价单编号" style="width:18%;min-width:180px">
          <template #body="{ data }">
            <div class="quote-no">{{ data.quoteNo }}</div>
            <span class="subtext">创建于 {{ data.createdAt || data.quoteDate }}</span>
          </template>
        </Column>

        <Column header="报价对象" style="width:19%;min-width:210px">
          <template #body="{ data }">
            <strong class="customer-name">{{ data.address || '未填写地址' }}</strong>
            <span class="subtext">{{ data.customerName || '未填写客户' }} · {{ data.contactPhone || '未填写电话' }}</span>
          </template>
        </Column>

        <Column header="报价金额" style="width:16%;min-width:170px">
          <template #body="{ data }">
            <strong class="money">{{ money(data.totalAmount) }}</strong>
            <span class="subtext">{{ data.itemCount || 0 }} 项商品<template v-if="data.freightAmount || data.otherAmount"> · 含附加费</template></span>
          </template>
        </Column>

        <Column field="validUntil" header="有效期至" style="width:12%;min-width:125px" />

        <Column header="状态" style="width:13%;min-width:132px">
          <template #body="{ data }">
            <button
              v-if="statusEditingId !== data.id"
              type="button"
              class="status-trigger"
              :disabled="updatingStatusId === data.id"
              :aria-label="'修改报价单 ' + data.quoteNo + ' 的状态'"
              @click="statusEditingId = data.id"
            >
              <span class="status-pill" :class="statusTone(data.status)">{{ statusLabel(data.status) }}</span>
            </button>
            <Select
              v-else
              :model-value="data.status"
              :options="quoteStatusOptions"
              option-label="label"
              option-value="value"
              class="status-select"
              :disabled="updatingStatusId === data.id"
              @hide="statusEditingId = null"
              @update:model-value="(next: QuoteStatus) => changeStatus(data, next)"
            >
              <template #value="{ value }">
                <span v-if="value" class="status-pill" :class="statusTone(value)">{{ statusLabel(value) }}</span>
              </template>
              <template #option="{ option }">
                <span class="status-pill" :class="statusTone(option.value)">{{ option.label }}</span>
              </template>
            </Select>
          </template>
        </Column>

        <Column header="制单信息" style="width:13%;min-width:130px">
          <template #body="{ data }">
            <span>{{ data.preparedBy || '—' }}</span>
            <span class="subtext">{{ data.updatedAt || data.quoteDate }}</span>
          </template>
        </Column>

        <Column header="操作" style="width:178px;min-width:178px">
          <template #body="{ data }">
            <div class="actions">
              <Button
                text
                size="small"
                class="action-edit"
                @click="router.push('/quote/' + data.id + '/edit')"
              >
                <FluentIcon :name="data.status === 'VOID' ? 'eye' : 'edit'" :size="14" />
                <span>{{ data.status === 'VOID' ? '查看' : '编辑' }}</span>
              </Button>
              <Button
                text
                rounded
                size="small"
                aria-label="预览并打印报价单"
                title="预览并打印"
                class="action-icon action-preview"
                @click="print(data)"
              >
                <FluentIcon name="print" :size="14" />
              </Button>
              <Button
                v-if="data.status !== 'VOID'"
                text
                rounded
                size="small"
                aria-label="更多操作"
                title="更多操作"
                class="action-icon action-more"
                @click="openActionMenu($event, data)"
              >
                <FluentIcon name="more-horizontal" :size="14" />
              </Button>
            </div>
          </template>
        </Column>
      </DataTable>
      <Pagination
        :total="total"
        :page="page"
        :page-size="pageSize"
        @change="(next: number) => { page = next; load() }"
        @update:page-size="onPageSizeChange"
      />
    </section>
  </main>

  <Menu ref="actionMenu" :model="moreActionItems" popup>
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="item.icon" :size="14" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>

  <Dialog
    v-model:visible="companyInfoDialogVisible"
    modal
    header="公司信息设置"
    :draggable="false"
    style="width: min(540px, calc(100vw - 32px))"
    class="company-info-dialog f-dialog"
  >
    <p class="company-settings-tip">以下信息将显示在报价单预览和生成的 PDF 文件中。</p>
    <div class="company-settings-fields">
      <div class="f-field">
        <label for="company-info-name">公司名称</label>
        <InputText id="company-info-name" v-model="companyInfoDraft.name" placeholder="请输入公司全称" class="f-input" />
      </div>
      <div class="f-field">
        <label for="company-info-contact">服务信息 / 电话</label>
        <InputText id="company-info-contact" v-model="companyInfoDraft.contact" placeholder="例如：联系电话/售后热线" class="f-input" />
      </div>
      <div class="f-field f-field--full">
        <label for="company-info-address">公司地址</label>
        <InputText id="company-info-address" v-model="companyInfoDraft.address" placeholder="请输入公司详细经营地址" class="f-input" />
      </div>
      <div class="f-field f-field--full">
        <label for="company-info-footer">PDF 底部联系信息</label>
        <InputText id="company-info-footer" v-model="companyInfoDraft.footerContact" placeholder="例如：开户行 / 账号 / 电子邮箱等" class="f-input" />
      </div>
    </div>
    <template #footer>
      <div class="f-dialog-actions">
        <Button
          label="取消"
          severity="secondary"
          text
          :disabled="savingCompanyInfo"
          class="fui-dialog-btn-secondary"
          @click="companyInfoDialogVisible = false"
        />
        <Button
          :loading="savingCompanyInfo"
          class="fui-dialog-btn-primary"
          @click="saveCompanyInfo"
        >
          <FluentIcon :name="savingCompanyInfo ? 'sync' : 'save'" :size="14" :class="{ spin: savingCompanyInfo }" />
          <span>保存设置</span>
        </Button>
      </div>
    </template>
  </Dialog>

  <QuotePrintSheet v-if="printQuote" :quote="printQuote" :company-info="companyInfo" />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 DESIGN SYSTEM TOKENS (LIGHT & DARK)
═══════════════════════════════════════════════════ */
.quote-workspace {
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-subtle-hover: #CFE4FA;
  --fui-brand-border: #B4D6FA;
  --fui-brand-foreground: #0F6CBD;
  --fui-on-brand: #FFFFFF;

  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, 0.035);
  --fui-neutral-pressed: rgba(0, 0, 0, 0.06);
  --fui-neutral-selected: #EBF3FC;

  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
  --fui-stroke-subtle: #F0F0F0;
  --fui-stroke-focus-1: #000000;
  --fui-stroke-focus-2: #FFFFFF;
  --fui-dialog-overlay: rgba(0, 0, 0, 0.32);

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

  /* Clean feather-light elevation (参照 LogView.vue) */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.06), 0 16px 32px rgba(0, 0, 0, 0.08);

  /* Fonts */
  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 16px 24px 20px;
  background: var(--fui-neutral-bg-3);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  -webkit-font-smoothing: antialiased;
}

:global(.dark) .quote-workspace,
:global([data-theme="dark"]) .quote-workspace {
  --fui-brand: #479EF5;
  --fui-brand-hover: #62ABF5;
  --fui-brand-pressed: #2886DE;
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
  --fui-neutral-hover: rgba(255, 255, 255, 0.05);
  --fui-neutral-pressed: rgba(255, 255, 255, 0.08);
  --fui-neutral-selected: #0E2942;

  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;

  --fui-stroke-1: #525252;
  --fui-stroke-2: #383838;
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

  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.36), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.28), 0 16px 32px rgba(0, 0, 0, 0.36);
}

.quote-workspace :deep(.p-component) {
  font-family: var(--fui-font-base);
}

.page-heading {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
  gap: 16px;
}

.page-heading h1 {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 20px;
  font-weight: 600;
  line-height: 26px;
}

.page-heading p {
  margin: 2px 0 0;
  color: var(--fui-text-3);
  font-size: 12px;
  line-height: 16px;
}

.page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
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

/* ═══════════════════════════════════════════════════
   TOOLBAR FILTER CARD
═══════════════════════════════════════════════════ */
.toolbar-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  margin-bottom: 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.search-wrap {
  position: relative;
  width: 300px;
}

.search-wrap .search-icon {
  position: absolute;
  z-index: 1;
  top: 50%;
  transform: translateY(-50%);
  left: 10px;
  color: var(--fui-text-3);
  font-size: 14px;
  pointer-events: none;
}

:deep(.fui-search-input.p-inputtext) {
  width: 100%;
  height: 32px;
  padding: 0 10px 0 32px;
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

:deep(.fui-search-input.p-inputtext:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.fui-search-input.p-inputtext:focus) {
  border-color: var(--fui-brand) !important;
}

:deep(.fui-search-input.p-inputtext::placeholder) {
  color: var(--fui-text-3) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

.filter-select {
  width: 130px;
  height: 32px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
}

.filter-select:hover {
  border-color: var(--fui-text-3) !important;
}

.filter-select:focus-within,
.filter-select.p-focus {
  border-color: var(--fui-brand) !important;
}

.filter-select :deep(.p-select-label) {
  height: 100%;
  display: flex;
  align-items: center;
  padding: 0 0 0 9px;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

.filter-select :deep(.p-select-dropdown) {
  width: 26px;
  color: var(--fui-text-3) !important;
}

.toolbar-spacer {
  flex: 1;
}

.toolbar-note {
  color: var(--fui-text-3);
  font-size: 12px;
  line-height: 16px;
}

/* ═══════════════════════════════════════════════════
   DATATABLE CARD & STYLES
═══════════════════════════════════════════════════ */
.list-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.quote-table {
  flex: 1;
  min-height: 0;
}

.quote-table :deep(.p-datatable-thead > tr > th) {
  padding: 8px 14px !important;
  height: 32px !important;
  border-bottom: 1px solid var(--fui-stroke-2) !important;
  background: var(--fui-neutral-bg-4) !important;
  color: var(--fui-text-2) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  line-height: 16px !important;
  letter-spacing: 0;
}

.quote-table :deep(.p-datatable-tbody > tr > td) {
  padding: 8px 14px !important;
  height: 38px !important;
  border-bottom: 1px solid var(--fui-stroke-subtle) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  background: var(--fui-neutral-bg-1) !important;
  transition: background-color 0.1s ease;
}

.quote-table :deep(.p-datatable-tbody > tr:hover > td) {
  background: var(--fui-neutral-hover) !important;
}

.quote-no {
  color: var(--fui-brand-foreground);
  font-family: var(--fui-font-number);
  font-weight: 600;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.customer-name {
  display: block;
  color: var(--fui-text-1);
  font-weight: 600;
  font-size: 13px;
}

.subtext {
  display: block;
  margin-top: 2px;
  color: var(--fui-text-3);
  font-size: 12px;
  line-height: 14px;
}

.money {
  display: block;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-weight: 600;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

/* ── Status Pills (Fluent 2 Semantic) ── */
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

.status-pill.expired {
  background: var(--fui-neutral-bg-5);
  color: var(--fui-text-disabled);
  border-color: var(--fui-stroke-2);
}

.status-pill.void {
  background: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
  border-color: var(--fui-status-danger-stroke);
}

.status-trigger {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 2px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-full);
  background: transparent;
  cursor: pointer;
  outline: none;
  transition: all 0.12s ease;
}

.status-trigger:hover {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-hover);
}

.status-trigger:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #000000);
  outline-offset: 1px;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

.status-trigger:disabled {
  cursor: wait;
  opacity: 0.55;
}

.status-select {
  width: 116px;
  height: 28px;
  border-radius: var(--fui-radius-md) !important;
  border: 1px solid var(--fui-stroke-1) !important;
  background: var(--fui-neutral-bg-1) !important;
}

.status-select :deep(.p-select-label) {
  display: flex;
  align-items: center;
  padding: 0 4px;
}

.status-select :deep(.p-select-dropdown) {
  width: 24px;
  color: var(--fui-text-3);
}

/* ── Actions Column ── */
.actions {
  display: flex;
  justify-content: flex-start;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

:deep(.actions .action-edit.p-button) {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--fui-brand-border) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-brand-subtle) !important;
  color: var(--fui-brand-foreground) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  box-shadow: none !important;
  transition: all 0.12s ease;
}

:deep(.actions .action-edit.p-button:hover) {
  background: var(--fui-brand-subtle-hover) !important;
  border-color: var(--fui-brand) !important;
}

:deep(.actions .action-icon.p-button) {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent !important;
  border-radius: var(--fui-radius-md) !important;
  background: transparent !important;
  color: var(--fui-text-3) !important;
  box-shadow: none !important;
  transition: all 0.12s ease;
}

:deep(.actions .action-icon.p-button:hover) {
  background: var(--fui-neutral-hover) !important;
  color: var(--fui-text-1) !important;
}

:deep(.actions .p-button:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1, #000000);
  outline-offset: 1px;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

/* ── Empty & Loading States ── */
.empty-state {
  min-height: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: 12px;
}

.empty-state i {
  font-size: 36px;
  color: var(--fui-text-disabled);
}

.empty-state strong {
  color: var(--fui-text-1);
  font-size: 14px;
  font-weight: 600;
}

.empty-btn {
  margin-top: 4px;
}

.empty-spinner {
  font-size: 24px;
  color: var(--fui-brand);
  animation: f-spin 0.8s linear infinite;
}

@keyframes f-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* ═══════════════════════════════════════════════════
   COMPANY SETTINGS DIALOG
═══════════════════════════════════════════════════ */
:global(.company-info-dialog.p-dialog) {
  overflow: hidden;
  border: 1px solid #E5E5E5 !important;
  border-radius: var(--fui-radius-lg) !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06), 0 0 2px rgba(0, 0, 0, 0.04) !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.dark .company-info-dialog.p-dialog),
:global([data-theme="dark"] .company-info-dialog.p-dialog) {
  border-color: #383838 !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28), 0 0 2px rgba(0, 0, 0, 0.24) !important;
}

:global(.company-info-dialog .p-dialog-header) {
  padding: 14px 20px 12px !important;
  border-bottom: 1px solid var(--fui-stroke-2) !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.company-info-dialog .p-dialog-title) {
  color: var(--fui-text-1) !important;
  font-size: 15px !important;
  font-weight: 600 !important;
  line-height: 22px !important;
}

:global(.company-info-dialog .p-dialog-content) {
  padding: 16px 20px 18px !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.company-info-dialog .p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1) !important;
  border-top: 1px solid var(--fui-stroke-2) !important;
}

.company-settings-tip {
  margin: 0 0 14px;
  color: var(--fui-text-3);
  font-size: 12px;
  line-height: 1.6;
}

.company-settings-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.f-field--full {
  grid-column: 1 / -1;
}

.f-field label {
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}

:deep(.f-input.p-inputtext) {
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

:deep(.f-input.p-inputtext:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.f-input.p-inputtext:focus) {
  border-color: var(--fui-brand) !important;
}

:deep(.f-input.p-inputtext::placeholder) {
  color: var(--fui-text-3) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

.f-dialog-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
  width: 100%;
}

:deep(.fui-dialog-btn-primary.p-button) {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand) !important;
  border: 1px solid var(--fui-brand) !important;
  color: var(--fui-on-brand) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  box-shadow: none !important;
}

:deep(.fui-dialog-btn-primary.p-button:hover:not(:disabled)) {
  background: var(--fui-brand-hover) !important;
}

:deep(.fui-dialog-btn-secondary.p-button) {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1) !important;
  border: 1px solid var(--fui-stroke-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  box-shadow: none !important;
}

:deep(.fui-dialog-btn-secondary.p-button:hover:not(:disabled)) {
  background: var(--fui-neutral-hover) !important;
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

@media (max-width: 900px) {
  .quote-workspace {
    padding: 12px;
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
    flex-direction: column;
    gap: 8px;
  }
  .page-actions {
    width: 100%;
    justify-content: flex-start;
  }
  .company-settings-fields {
    grid-template-columns: 1fr;
  }
  .company-settings-fields .f-field--full {
    grid-column: 1 !important;
  }
}
</style>
