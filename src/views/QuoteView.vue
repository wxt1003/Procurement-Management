<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Menu from 'primevue/menu'
import Select from 'primevue/select'
import SplitButton from 'primevue/splitbutton'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Pagination from '../components/layout/Pagination.vue'
import QuotePrintSheet from '../components/quote/QuotePrintSheet.vue'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { deleteQuote, getQuote, getQuotes, getQuoteStats, updateQuoteStatus } from '../services/quoteService'
import { defaultQuoteCompanyInfo, getQuoteCompanyInfo, setQuoteCompanyInfo } from '../services/settingsService'
import type { Quote, QuoteStats, QuoteStatus } from '../types'
import type { IconName, IconMenuItem } from '../components/common/icons'

const router = useRouter(); const toast = useToast(); const confirm = useConfirm()
const rows = ref<Quote[]>([]); const total = ref(0); const page = ref(1); const pageSize = ref(25); const loading = ref(false)
const hasLoaded = ref(false)
const search = ref(''); const status = ref<QuoteStatus | ''>(''); const period = ref('30'); const printQuote = ref<Quote | null>(null)
const stats = ref<QuoteStats>({ total: 0, monthNew: 0, draft: 0, sent: 0, confirmed: 0, voided: 0 })
const companyInfo = ref({ ...defaultQuoteCompanyInfo }); const savingCompanyInfo = ref(false)
const companyInfoDialogVisible = ref(false); const companyInfoDraft = ref({ ...defaultQuoteCompanyInfo })
const updatingStatusId = ref<number | null>(null)
const actionMenu = ref()
const actionQuote = ref<Quote | null>(null)
const statusOptions = [{label:'全部状态',value:''},{label:'草稿',value:'DRAFT'},{label:'已发送',value:'SENT'},{label:'已确认',value:'CONFIRMED'},{label:'已作废',value:'VOID'}]
const quoteStatusOptions: Array<{ label: string; value: QuoteStatus }> = [{label:'草稿',value:'DRAFT'},{label:'已发送',value:'SENT'},{label:'已确认',value:'CONFIRMED'},{label:'已作废',value:'VOID'}]
const periodOptions = [{label:'近 30 天',value:'30'},{label:'本月',value:'month'},{label:'全部时间',value:'all'}]
function today() { return new Date().toISOString().slice(0, 10) }
function dateFilters() { if (period.value === 'all') return {}; const now = new Date(); if (period.value === 'month') return { dateFrom: new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0,10), dateTo: today() }; return { dateFrom: new Date(Date.now() - 29 * 86400000).toISOString().slice(0,10), dateTo: today() } }
async function load(silent = false) { const showLoading = !silent || !hasLoaded.value; if (showLoading) loading.value = true; try { const result = await getQuotes({ search: search.value, status: status.value, page: page.value, pageSize: pageSize.value, ...dateFilters() }); rows.value = result.rows; total.value = result.total; hasLoaded.value = true } catch (error) { toast.add({ severity:'error', summary:'加载报价单失败', detail:error instanceof Error ? error.message : String(error), life:3000 }) } finally { if (showLoading) loading.value = false } }
const statusTooltip = computed(() => {
  const rows = [
    { label: '草稿', count: stats.value.draft },
    { label: '已发送', count: stats.value.sent },
    { label: '已确认', count: stats.value.confirmed },
    { label: '已作废', count: stats.value.voided },
  ]
    .map(item => `<div class="stat-tt-row"><span class="stat-tt-label">${item.label}</span><span class="stat-tt-count">${item.count}</span></div>`)
    .join('')
  return {
    value: `<div class="stat-tt-card"><div class="stat-tt-title">各状态报价单数量</div>${rows}</div>`,
    escape: false,
    class: 'stat-detail-tooltip',
    showDelay: 120,
  }
})
async function loadStats() { try { stats.value = await getQuoteStats() } catch { /* 统计失败不阻塞列表 */ } }
function applyFilters() { page.value = 1; load() }
/** 时间默认是「近 30 天」，不是「全部」，所以它偏离默认值也算一个生效中的筛选 */
const hasFilters = computed(() => Boolean(search.value.trim()) || status.value !== '' || period.value !== '30')
function resetFilters() { search.value = ''; status.value = ''; period.value = '30'; applyFilters() }
function onPageSizeChange(size:number) { pageSize.value = size; page.value = 1; load() }
watch(search, (_, __, onCleanup) => {
  const timer = window.setTimeout(() => applyFilters(), 300)
  onCleanup(() => window.clearTimeout(timer))
})
function money(value:number) { return '¥ ' + Number(value || 0).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}) }
async function print(quote:Quote) { printQuote.value = await getQuote(quote.id); await nextTick(); const oldTitle = document.title; document.title = '报价单-' + quote.quoteNo; window.print(); setTimeout(() => { document.title = oldTitle; printQuote.value = null }, 600) }
async function remove(quote:Quote) { await deleteQuote(quote.id); toast.add({severity:'success',summary:'报价单已删除',detail:quote.quoteNo,life:1800}); await Promise.all([load(), loadStats()]) }
function confirmRemove(quote: Quote) { confirm.require({ message: `确认删除报价单「${quote.quoteNo}」？删除后不可恢复。`, header: '删除报价单', rejectLabel: '取消', acceptLabel: '删除', acceptClass: 'p-button-danger', accept: () => remove(quote) }) }
async function changeStatus(quote: Quote, nextStatus: QuoteStatus) { if (nextStatus === quote.status) return; updatingStatusId.value = quote.id; try { const saved = await updateQuoteStatus(quote.id, nextStatus); quote.status = saved.status; quote.updatedAt = saved.updatedAt; void loadStats(); toast.add({severity:'success',summary:'报价单状态已更新',detail:saved.quoteNo + ' · ' + quoteStatusOptions.find(option => option.value === saved.status)?.label,life:1800}) } catch (error) { toast.add({severity:'error',summary:'状态更新失败',detail:error instanceof Error ? error.message : String(error),life:3000}); await load() } finally { updatingStatusId.value = null } }
function statusLabel(value: QuoteStatus) { return quoteStatusOptions.find(option => option.value === value)?.label || value }
function statusTone(value: QuoteStatus) { return value.toLowerCase() }
/** SplitButton 主按钮的默认动作：把报价单推进到下一个状态；已确认 / 已作废没有下一步 */
const NEXT_STATUS: Partial<Record<QuoteStatus, QuoteStatus>> = { DRAFT: 'SENT', SENT: 'CONFIRMED' }
function nextStatusOf(value: QuoteStatus) { return NEXT_STATUS[value] }
function statusMenuItems(quote: Quote) {
  return quoteStatusOptions.map(option => ({
    label: option.label,
    value: option.value,
    disabled: option.value === quote.status || updatingStatusId.value === quote.id,
    command: () => changeStatus(quote, option.value),
  }))
}
async function loadCompanyInfo() { companyInfo.value = await getQuoteCompanyInfo() }
function openCompanyInfoDialog() { companyInfoDraft.value = { ...companyInfo.value }; companyInfoDialogVisible.value = true }
async function saveCompanyInfo() { savingCompanyInfo.value = true; try { companyInfo.value = await setQuoteCompanyInfo(companyInfoDraft.value); companyInfoDialogVisible.value = false; toast.add({severity:'success',summary:'公司信息已保存',life:1800}) } catch (error) { toast.add({severity:'error',summary:'保存失败',detail:error instanceof Error ? error.message : String(error),life:3000}) } finally { savingCompanyInfo.value = false } }
function openActionMenu(event: Event, quote: Quote) { actionQuote.value = quote; actionMenu.value?.toggle(event) }
const moreActionItems: IconMenuItem[] = [{ label:'删除报价单', icon:'delete', command: () => { if (actionQuote.value) confirmRemove(actionQuote.value) } }]
onMounted(() => { void Promise.all([load(), loadCompanyInfo(), loadStats()]) })
useDataSyncRefresh(['quotes'], async () => { await Promise.all([load(true), loadCompanyInfo(), loadStats()]) })
</script>

<template>
  <main class="quote-workspace" role="main" aria-label="客户报价管理工作台">
    <header class="page-bar">
      <div class="page-heading">
        <h1>客户报价</h1>
        <p class="heading-desc">集中管理对客户发出的报价单，确认后可生成标准 A4 PDF。</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip is-hoverable" v-tooltip.bottom="statusTooltip">
          <span class="stat-label">报价单</span>
          <span class="stat-value tnum">{{ stats.total }}</span>
          <span class="stat-label">张</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip" title="本月创建的报价单">
          <span class="stat-label">本月新增</span>
          <span class="stat-value tnum">{{ stats.monthNew }}</span>
        </div>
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
      <button
        v-if="hasFilters"
        type="button"
        class="clear-filter-btn"
        title="重置所有筛选条件"
        @click="resetFilters"
      >
        <FluentIcon name="filter-dismiss" :size="13" />
        <span>重置筛选</span>
      </button>
      <span class="toolbar-spacer"></span>
      <span class="toolbar-note"></span>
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
            <SplitButton
              text
              size="small"
              class="status-split"
              :model="statusMenuItems(data)"
              :disabled="updatingStatusId === data.id"
              :button-props="{
                disabled: !nextStatusOf(data.status) || updatingStatusId === data.id,
                'aria-label': nextStatusOf(data.status)
                  ? '将报价单 ' + data.quoteNo + ' 标记为' + statusLabel(nextStatusOf(data.status)!)
                  : '报价单 ' + data.quoteNo + ' 的状态',
                title: nextStatusOf(data.status)
                  ? '点击标记为「' + statusLabel(nextStatusOf(data.status)!) + '」'
                  : '当前状态无后续流转，可从右侧菜单改为其他状态',
              }"
              :menu-button-props="{ 'aria-label': '修改报价单 ' + data.quoteNo + ' 的状态', title: '切换状态' }"
              @click="nextStatusOf(data.status) && changeStatus(data, nextStatusOf(data.status)!)"
            >
              <span class="status-pill" :class="statusTone(data.status)">{{ statusLabel(data.status) }}</span>
              <template #item="{ item, props }">
                <a v-bind="props.action" class="status-menu-item">
                  <span class="status-pill" :class="statusTone(item.value)">{{ item.label }}</span>
                  <FluentIcon v-if="item.value === data.status" name="checkmark" :size="13" class="status-menu-check" />
                </a>
              </template>
            </SplitButton>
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
        <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="14" class="p-menu-item-icon" />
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



  --fui-dialog-overlay: rgba(0, 0, 0, 0.32);





  /* Radii */
  --fui-radius-none: 0px;

  /* Clean feather-light elevation (参照 LogView.vue) */
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.06), 0 16px 32px rgba(0, 0, 0, 0.08);

  /* Fonts */

  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  /* 画布左右留白 20px：全局惯例，决定了卡片左边缘与首列文字的起点
     （20px 画布 + 1px 描边 + 12px 单元格内边距 = 33px） */
  padding: 0 20px 20px;
  background: var(--bg-app, #F8F8F8);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  -webkit-font-smoothing: antialiased;
}

.dark .quote-workspace {
  --fui-dialog-overlay: rgba(0, 0, 0, 0.54);
}

.quote-workspace :deep(.p-component) {
  font-family: var(--fui-font-base);
}

/* ── 顶部通栏标题栏与极简统计条 (对齐其余工作台页面) ── */
/* 通栏：抵消 workspace 的左右内边距，横贯整个右侧内容区，不做成卡片 */
.page-bar {
  min-height: 52px;
  margin: 0 -20px 12px;
  padding: 0 20px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-heading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.page-heading h1 {
  margin: 0;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  line-height: 1.2;
  white-space: nowrap;
}

.stat-chips {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 16px;
  padding-left: 20px;
  margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  overflow: hidden;
  min-width: 0;
}

.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

/* 可悬浮查看明细的统计项 */
.stat-chip.is-hoverable {
  cursor: default;
  border-bottom: 1px dashed var(--fui-stroke-1);
  padding-bottom: 1px;
}

.stat-chip.is-hoverable:hover .stat-value,
.stat-chip.is-hoverable:hover .stat-label {
  color: var(--fui-brand);
}

.stat-label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 700;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.stat-divider {
  width: 1px;
  height: 14px;
  background: var(--fui-stroke-1);
  flex-shrink: 0;
}

.tnum {
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ── Primary & Secondary Buttons ── */
/* ═══════════════════════════════════════════════════
   TOOLBAR（不做成卡片，控件直接落在画布上，2026-09-08 全局统一）
═══════════════════════════════════════════════════ */
.toolbar-card {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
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
  font-size: var(--fui-fs-md);
  pointer-events: none;
}

/* 搜索输入框铺满 300px 容器，并给左侧图标留出内边距（观感由全局 Aura token 接管） */
.search-wrap :deep(.fui-search-input) {
  width: 100%;
  padding-left: 34px;
}

.filter-select {
  width: 130px;
  height: 32px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: none;
  outline: none;
  transition: border-color 0.12s ease;
}

.filter-select:hover {
  border-color: var(--fui-text-3) !important;
}

/* 与 CustomerView 的「清除筛选」同一种无边框品牌色文字按钮，hover 才上底色。
   紧跟在筛选下拉后面，由后面的 spacer 负责撑开右侧空白 */
.clear-filter-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  border: none;
  background: transparent;
  padding: 4px 8px;
  border-radius: var(--fui-radius-md);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
  cursor: pointer;
  white-space: nowrap;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.clear-filter-btn:hover {
  background-color: var(--fui-brand-subtle);
}

.toolbar-spacer {
  flex: 1;
}

.toolbar-note {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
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

.quote-no {
  color: var(--fui-brand-foreground);
  font-family: var(--fui-font-number);
  font-weight: 600;
  font-size: var(--fui-fs-base);
  font-variant-numeric: tabular-nums;
}

.customer-name {
  display: block;
  color: var(--fui-text-1);
  font-weight: 600;
  font-size: var(--fui-fs-base);
}

.subtext {
  display: block;
  margin-top: 2px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  line-height: 14px;
}

.money {
  display: block;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-weight: 600;
  font-size: var(--fui-fs-base);
  font-variant-numeric: tabular-nums;
}

/* ── Status Pills (Fluent 2 Semantic) ── */
.status-pill {
  display: inline-flex;
  white-space: nowrap;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  height: 22px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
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

/* ── 状态 SplitButton：主按钮推进到下一状态，右侧菜单可直接指定状态 ── */
.status-split {
  --p-splitbutton-border-radius: var(--fui-radius-full);
}

.status-split :deep(.p-splitbutton-button) {
  height: 26px;
  padding: 0 4px 0 2px;
  color: inherit;
}

.status-split :deep(.p-splitbutton-dropdown) {
  width: 22px;
  height: 26px;
  padding: 0;
  color: var(--fui-text-3);
}

.status-split :deep(.p-splitbutton-button:disabled) {
  opacity: 1;
  cursor: default;
}

.status-split :deep(.p-splitbutton-button:disabled) .status-pill {
  opacity: 0.9;
}

.status-menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
}

.status-menu-check {
  color: var(--fui-brand);
  flex-shrink: 0;
}

/* ── Actions Column ── */
.actions {
  display: flex;
  justify-content: flex-start;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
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
  font-size: var(--fui-fs-sm);
}

.empty-state i {
  font-size: var(--fui-icon-xl);
  color: var(--fui-text-disabled);
}

.empty-state strong {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-md);
  font-weight: 600;
}

.empty-btn {
  margin-top: 4px;
}

.empty-spinner {
  font-size: var(--fui-fs-display);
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
.company-settings-tip {
  margin: 0 0 14px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 16px;
}

.f-dialog-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
  width: 100%;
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
    /* 顶部不留白：标题栏要贴住内容区上沿，否则通栏上方会露出一条画布灰 */
    padding: 0 12px 12px;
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
  .page-bar {
    margin: 0 -12px 12px;
    padding: 8px 12px;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .heading-desc {
    white-space: normal;
  }
  .stat-chips {
    display: none;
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
