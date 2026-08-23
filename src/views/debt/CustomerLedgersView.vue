<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import { createLedger, getCustomers, getLedgersByCustomer, updateLedger } from '../../services/debtService'
import LedgerFormModal from '../../components/debt/LedgerFormModal.vue'
import SearchBox from '../../components/common/SearchBox.vue'
import { errMsg } from '../../utils/errors'
import { copyTextToClipboard } from '../../utils/clipboard'
import type { CreateLedgerDto, Customer, CustomerType, Ledger, LedgerStatus } from '../../types'

const router = useRouter()
const route = useRoute()
const toast = useToast()

const customer = ref<Customer | null>(null)
const ledgers = ref<Ledger[]>([])
const loading = ref(false)
const search = ref('')
const statusFilter = ref<LedgerStatus | ''>('')

const customerId = computed(() => Number(route.params.id))

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase()
  return ledgers.value.filter((ledger) => {
    if (statusFilter.value && ledger.status !== statusFilter.value) return false
    if (!query) return true
    return (
      ledger.address.toLowerCase().includes(query)
      || (ledger.recipient || '').toLowerCase().includes(query)
      || (ledger.recipientPhone || '').includes(query)
    )
  })
})

const activeCount = computed(() => ledgers.value.filter(ledger => ledger.status === 'ACTIVE').length)
const archivedCount = computed(() => ledgers.value.filter(ledger => ledger.status === 'ARCHIVED').length)
const totalTx = computed(() => ledgers.value.reduce((sum, ledger) => sum + ledger.txCount, 0))
const lastActivity = computed(() => {
  const dates = ledgers.value.map(ledger => ledger.lastTx).filter(Boolean).sort()
  return dates.length ? dates[dates.length - 1] : '暂无记录'
})

const statusTabs = computed<Array<{ label: string; value: LedgerStatus | ''; count: number }>>(() => [
  { label: '全部', value: '', count: ledgers.value.length },
  { label: '记账中', value: 'ACTIVE', count: activeCount.value },
  { label: '已归档', value: 'ARCHIVED', count: archivedCount.value },
])

const balanceTone = computed(() => {
  if (!customer.value || customer.value.totalDebt === 0) return 'clear'
  return customer.value.totalDebt > 0 ? 'debt' : 'credit'
})

const balanceLabel = computed(() => {
  if (!customer.value || customer.value.totalDebt === 0) return '账款已结清'
  return customer.value.totalDebt > 0 ? '当前待收款' : '客户可用结余'
})

const balanceDescription = computed(() => {
  if (!customer.value || customer.value.totalDebt === 0) return '当前没有未结清账款'
  return customer.value.totalDebt > 0 ? '该客户尚未结清的账款总额' : '可用于抵扣后续账款'
})

async function load() {
  loading.value = true
  try {
    const [allCustomers, customerLedgers] = await Promise.all([
      getCustomers({ includeInactive: true }),
      getLedgersByCustomer(customerId.value),
    ])
    customer.value = allCustomers.find(item => item.id === customerId.value) ?? null
    ledgers.value = customerLedgers
  } finally {
    loading.value = false
  }
}

function back() {
  router.push('/debt/customer')
}

function openLedger(ledger: Ledger) {
  router.push(`/debt/ledger?focus=${ledger.id}`)
}

function onRowDoubleClick(event: DataTableRowClickEvent) {
  openLedger(event.data as Ledger)
}

function clearFilters() {
  search.value = ''
  statusFilter.value = ''
}

async function copyText(event: MouseEvent, value?: string | null) {
  event.stopPropagation()
  const text = String(value ?? '').trim()
  if (!text) return
  try {
    await copyTextToClipboard(text)
    toast.add({ severity: 'success', summary: '已复制电话', detail: text, life: 1600 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2400 })
  }
}

function rowClass(ledger: Ledger) {
  return {
    'row-has-debt': ledger.total > 0,
    'row-has-credit': ledger.total < 0,
    'row-neutral': ledger.status === 'ARCHIVED' || ledger.total === 0,
    'row-archived': ledger.status === 'ARCHIVED',
  }
}

const modalVisible = ref(false)
const editingLedger = ref<Ledger | null>(null)

function openAdd() {
  editingLedger.value = null
  modalVisible.value = true
}

function openEditLedger(ledger: Ledger) {
  editingLedger.value = ledger
  modalVisible.value = true
}

async function onSave(data: CreateLedgerDto & { remark?: string }) {
  try {
    if (editingLedger.value) {
      const updated = await updateLedger(editingLedger.value.id, data)
      toast.add({ severity: 'success', summary: '送货地址已更新', detail: updated.address, life: 2000 })
      modalVisible.value = false
      editingLedger.value = null
      await load()
      return
    }

    const created = await createLedger(data)
    toast.add({ severity: 'success', summary: '已创建账本', detail: created.address, life: 2000 })
    modalVisible.value = false
    editingLedger.value = null
    await load()
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
  }
}

function statusLabel(status: LedgerStatus) {
  return status === 'ACTIVE' ? '记账中' : '已归档'
}

function fmtAmount(value: number) {
  const num = Number(value || 0)
  const formatted = Math.abs(num).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return num < 0 ? `(¥${formatted})` : `¥${formatted}`
}

function amountHint(value: number) {
  if (value > 0) return '待收'
  if (value < 0) return '结余'
  return '已结清'
}

function typeLabel() {
  if (customer.value?.type === 'COMPANY') return '公司客户'
  if (customer.value?.type === 'RETAIL') return '零售客户'
  return '个人客户'
}

function typeIcon(type: CustomerType) {
  if (type === 'COMPANY') return 'building'
  if (type === 'RETAIL') return 'cart'
  return 'person'
}

watch(customerId, load)
onMounted(load)
</script>

<template>
  <div class="customer-ledgers-page" role="main" aria-label="客户账本详情工作台">
    <!-- ── 1. Page Header (Fluent 2 Command Top Bar) ── -->
    <header class="page-bar">
      <div class="page-heading">
        <button
          type="button"
          class="back-button"
          aria-label="返回客户档案"
          title="返回客户档案列表"
          @click="back"
        >
          <FluentIcon name="chevron-left" :size="16" aria-hidden="true" />
        </button>
        <div class="heading-copy">
          <nav class="breadcrumb" aria-label="当前位置">
            <button type="button" @click="back">客户档案</button>
            <FluentIcon name="chevron-right" :size="12" aria-hidden="true" />
            <span>{{ customer?.name || '客户账本' }}</span>
          </nav>
          <h1>客户账本管理</h1>
        </div>
      </div>

      <div class="page-actions">
        <Button
          class="fui-btn-primary"
          :disabled="!customer"
          @click="openAdd"
        >
          <FluentIcon name="add" :size="14" />
          <span>新建账本</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. Main Content ── -->
    <main v-if="customer" class="page-content">
      <!-- 客户概览卡片 (Surface Overview Card) -->
      <section class="customer-overview" aria-label="客户概览">
        <div class="overview-main">
          <!-- 客户身份主体 -->
          <div class="customer-identity">
            <div class="customer-avatar" :class="`type-${customer.type.toLowerCase()}`">
              <FluentIcon :name="typeIcon(customer.type)" :size="22" aria-hidden="true" />
            </div>

            <div class="identity-content">
              <div class="identity-eyebrow">CUSTOMER PROFILE</div>
              <div class="identity-title">
                <h2>{{ customer.name }}</h2>
                <span class="type-pill" :class="`type-${customer.type.toLowerCase()}`">
                  {{ typeLabel() }}
                </span>
                <span class="customer-status" :class="{ inactive: customer.status === 'INACTIVE' }">
                  <i></i>{{ customer.status === 'INACTIVE' ? '已停用' : '合作中' }}
                </span>
              </div>

              <div class="customer-details">
                <button
                  v-if="customer.phone"
                  type="button"
                  class="detail-item detail-button tnum"
                  title="点击复制电话"
                  @click="copyText($event, customer.phone)"
                >
                  <FluentIcon name="phone" :size="14" aria-hidden="true" />
                  <span>{{ customer.phone }}</span>
                  <FluentIcon name="copy" :size="12" class="copy-icon" aria-hidden="true" />
                </button>
                <span v-else class="detail-item muted">
                  <FluentIcon name="phone" :size="14" aria-hidden="true" />未填写电话
                </span>

                <span class="detail-item tnum">
                  <FluentIcon name="calendar" :size="14" aria-hidden="true" />建档于 {{ customer.createdAt }}
                </span>

                <span v-if="customer.remark" class="detail-item customer-remark" :title="customer.remark">
                  <FluentIcon name="note" :size="14" aria-hidden="true" />{{ customer.remark }}
                </span>
              </div>
            </div>
          </div>

          <!-- 余额汇总看板 -->
          <aside class="balance-summary" :class="balanceTone">
            <div class="balance-heading">
              <span>{{ balanceLabel }}</span>
              <FluentIcon :name="balanceTone === 'clear' ? 'circle-check' : 'wallet'" :size="16" aria-hidden="true" />
            </div>
            <strong class="tnum">{{ fmtAmount(customer.totalDebt) }}</strong>
            <p>{{ balanceDescription }}</p>
          </aside>
        </div>

        <!-- 4 栏 KPI 指标行 -->
        <div class="metric-grid" role="region" aria-label="账本数据指标">
          <article class="metric-item">
            <span class="metric-icon primary"><FluentIcon name="book" :size="18" aria-hidden="true" /></span>
            <div class="metric-text-wrap">
              <span class="metric-label">全部账本</span>
              <strong class="metric-val tnum">{{ ledgers.length }}</strong>
              <small class="metric-sub">个送货地址</small>
            </div>
          </article>

          <article class="metric-item">
            <span class="metric-icon success"><FluentIcon name="book-2" :size="18" aria-hidden="true" /></span>
            <div class="metric-text-wrap">
              <span class="metric-label">记账中</span>
              <strong class="metric-val tnum">{{ activeCount }}</strong>
              <small class="metric-sub">{{ archivedCount }} 个已归档</small>
            </div>
          </article>

          <article class="metric-item">
            <span class="metric-icon info"><FluentIcon name="sync" :size="18" aria-hidden="true" /></span>
            <div class="metric-text-wrap">
              <span class="metric-label">累计流水</span>
              <strong class="metric-val tnum">{{ totalTx }}</strong>
              <small class="metric-sub">笔账目记录</small>
            </div>
          </article>

          <article class="metric-item">
            <span class="metric-icon warning"><FluentIcon name="clock" :size="18" aria-hidden="true" /></span>
            <div class="metric-text-wrap">
              <span class="metric-label">最近活动</span>
              <strong class="metric-val metric-date tnum">{{ lastActivity }}</strong>
              <small class="metric-sub">最后更新日期</small>
            </div>
          </article>
        </div>
      </section>

      <!-- 账本列表面板 (DataGrid Panel) -->
      <section class="ledger-panel" aria-label="账本列表">
        <div class="panel-toolbar">
          <div class="panel-title">
            <div class="panel-title-text">
              <h2>送货地址账本</h2>
              <p>一个送货地址对应一本独立账本，双击表格行直接进入流水详情</p>
            </div>
          </div>

          <div class="panel-tools">
            <SearchBox v-model="search" placeholder="搜索地址、收货人或电话..." />

            <div class="status-segment" role="group" aria-label="按账本状态筛选">
              <button
                v-for="tab in statusTabs"
                :key="tab.value || 'all'"
                type="button"
                :class="{ active: statusFilter === tab.value }"
                :aria-pressed="statusFilter === tab.value"
                @click="statusFilter = tab.value"
              >
                <span>{{ tab.label }}</span>
                <span class="segment-badge tnum">{{ tab.count }}</span>
              </button>
            </div>
          </div>
        </div>

        <div class="table-shell">
          <DataTable
            :value="filtered"
            :loading="loading"
            data-key="id"
            scrollable
            scroll-height="flex"
            :row-hover="true"
            :row-class="rowClass"
            class="ledger-table"
            @row-dblclick="onRowDoubleClick"
          >
            <template #empty>
              <div class="empty-state">
                <span class="empty-icon">
                  <FluentIcon :name="search || statusFilter ? 'filter-off' : 'book'" :size="36" aria-hidden="true" />
                </span>
                <strong>{{ search || statusFilter ? '没有符合条件的账本' : '还没有创建送货账本' }}</strong>
                <p>{{ search || statusFilter ? '换个关键词或清除筛选后再试' : '创建第一本账本，开始记录该地址的往来款项' }}</p>
                <Button
                  v-if="search || statusFilter"
                  label="清除筛选"
                  severity="secondary"
                  class="fui-btn-secondary"
                  @click="clearFilters"
                >
                  <FluentIcon name="refresh" :size="14" />
                  <span>清除筛选</span>
                </Button>
                <Button
                  v-else
                  label="创建首个账本"
                  class="fui-btn-primary"
                  @click="openAdd"
                >
                  <FluentIcon name="add" :size="14" />
                  <span>创建首个账本</span>
                </Button>
              </div>
            </template>

            <template #loading>
              <div class="empty-state compact">
                <FluentIcon name="sync" :size="24" class="spin" aria-hidden="true" />
                <strong>正在加载账本数据...</strong>
              </div>
            </template>

            <!-- 送货地址 / 联系人 -->
            <Column field="address" header="送货地址 / 联系人" style="width: 38%; min-width: 340px">
              <template #body="{ data }">
                <div class="address-cell">
                  <span class="address-pin"><FluentIcon name="location" :size="14" aria-hidden="true" /></span>
                  <div class="address-content">
                    <strong :title="data.address">{{ data.address }}</strong>
                    <div class="address-meta">
                      <span><FluentIcon name="person" :size="12" aria-hidden="true" />{{ data.recipient || customer?.name }}</span>
                      <button
                        v-if="data.recipientPhone || customer?.phone"
                        type="button"
                        class="address-phone-btn tnum"
                        title="点击复制电话"
                        @click="copyText($event, data.recipientPhone || customer?.phone)"
                      >
                        <FluentIcon name="phone" :size="12" aria-hidden="true" />
                        <span>{{ data.recipientPhone || customer?.phone }}</span>
                        <FluentIcon name="copy" :size="12" class="copy-icon" aria-hidden="true" />
                      </button>
                      <span v-else class="muted"><FluentIcon name="phone" :size="12" aria-hidden="true" />暂无电话</span>
                    </div>
                  </div>
                </div>
              </template>
            </Column>

            <!-- 状态 -->
            <Column field="status" header="状态" style="width: 11%; min-width: 105px">
              <template #body="{ data }">
                <span
                  class="fui-status-pill"
                  :class="data.status === 'ACTIVE' ? 'fui-status-pill--success' : 'fui-status-pill--neutral'"
                >
                  <i></i>{{ statusLabel(data.status) }}
                </span>
              </template>
            </Column>

            <!-- 流水记录 -->
            <Column field="txCount" header="流水记录" style="width: 11%; min-width: 105px">
              <template #body="{ data }">
                <div class="transaction-cell">
                  <strong class="tnum">{{ data.txCount }}</strong><span>笔</span>
                </div>
              </template>
            </Column>

            <!-- 最近活动 -->
            <Column field="lastTx" header="最近活动" style="width: 14%; min-width: 130px">
              <template #body="{ data }">
                <div class="activity-cell tnum">
                  <FluentIcon name="clock" :size="12" aria-hidden="true" />
                  <span>{{ data.lastTx || '暂无记录' }}</span>
                </div>
              </template>
            </Column>

            <!-- 当前余额 -->
            <Column
              field="total"
              header="当前余额"
              style="width: 16%; min-width: 150px"
              header-class="amount-column"
              body-class="amount-column"
            >
              <template #body="{ data }">
                <div
                  class="amount-cell"
                  :class="{ debt: data.total > 0, credit: data.total < 0, zero: data.total === 0 }"
                >
                  <strong class="tnum">{{ fmtAmount(data.total) }}</strong>
                  <small>{{ amountHint(data.total) }}</small>
                </div>
              </template>
            </Column>

            <!-- 操作 -->
            <Column
              header="操作"
              header-style="width: 10%; min-width: 96px; text-align: right"
              body-style="width: 10%; min-width: 96px; text-align: right"
            >
              <template #body="{ data }">
                <div class="row-actions">
                  <Button
                    severity="secondary"
                    text
                    rounded
                    class="row-action-btn"
                    aria-label="修改送货地址"
                    title="修改送货地址"
                    @click.stop="openEditLedger(data)"
                  >
                    <FluentIcon name="edit" :size="14" />
                  </Button>
                  <Button
                    severity="secondary"
                    text
                    rounded
                    class="row-action-btn"
                    aria-label="查看账本流水"
                    title="查看账本流水"
                    @click.stop="openLedger(data)"
                  >
                    <FluentIcon name="chevron-right" :size="14" />
                  </Button>
                </div>
              </template>
            </Column>
          </DataTable>
        </div>
      </section>
    </main>

    <!-- 异常状态（未找到客户） -->
    <div v-else class="route-state">
      <span class="route-state-icon">
        <FluentIcon :name="loading ? 'sync' : 'person'" :size="32" :class="{ spin: loading }" aria-hidden="true" />
      </span>
      <strong>{{ loading ? '正在加载客户资料...' : '未找到该客户' }}</strong>
      <p v-if="!loading">客户可能已被删除，或链接地址不正确。</p>
      <Button
        v-if="!loading"
        label="返回客户档案"
        class="fui-btn-secondary"
        @click="back"
      >
        <FluentIcon name="chevron-left" :size="14" />
        <span>返回客户档案</span>
      </Button>
    </div>
  </div>

  <LedgerFormModal
    :visible="modalVisible"
    :locked-customer="customer"
    :editing-ledger="editingLedger"
    @save="onSave"
    @close="modalVisible = false; editingLedger = null"
  />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 DESIGN TOKENS & SYSTEM SPECIFICATION
   Workspace: Customer Ledgers Management
═══════════════════════════════════════════════════ */

.customer-ledgers-page {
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
  --fui-neutral-hover: rgba(0, 0, 0, 0.035);
  --fui-neutral-pressed: rgba(0, 0, 0, 0.06);
  --fui-neutral-selected: #EBF3FC;

  /* Text & Foreground */
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  /* Strokes & Borders */
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
  --fui-stroke-subtle: #F0F0F0;
  --fui-stroke-focus-1: #000000;
  --fui-stroke-focus-2: #FFFFFF;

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

  /* Feather-light clean elevation */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.06), 0 16px 32px rgba(0, 0, 0, 0.08);

  /* Corner Radii */
  --fui-radius-none: 0px;
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-xl: 12px;
  --fui-radius-full: 9999px;

  /* Fonts */
  --fui-font-base: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif);
  --fui-font-number: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--fui-neutral-bg-3);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  -webkit-font-smoothing: antialiased;
}

/* ── Dark Theme Overrides ── */
:global(.dark) .customer-ledgers-page,
:global([data-theme="dark"]) .customer-ledgers-page {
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

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

/* ═══════════════════════════════════════════════════
   1. PAGE COMMAND TOP BAR
═══════════════════════════════════════════════════ */
.page-bar {
  min-height: 54px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 20px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-1);
  flex: 0 0 auto;
}

.page-heading {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.back-button {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  padding: 0;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.back-button:hover {
  border-color: var(--fui-text-3);
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.back-button i {
  font-size: 16px;
}

.heading-copy {
  min-width: 0;
}

.breadcrumb {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--fui-text-3);
  font-size: 12px;
  line-height: 1.3;
}

.breadcrumb button {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  cursor: pointer;
  transition: color 0.12s ease;
}

.breadcrumb button:hover {
  color: var(--fui-brand-foreground);
}

.breadcrumb i {
  font-size: 9px;
  color: var(--fui-stroke-1);
}

.breadcrumb span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--fui-text-1);
}

.heading-copy h1 {
  margin: 1px 0 0;
  color: var(--fui-text-1);
  font-size: 17px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.2px;
}

/* ═══════════════════════════════════════════════════
   2. MAIN CONTENT & OVERVIEW CARD
═══════════════════════════════════════════════════ */
.page-content {
  min-height: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  padding: 14px 20px 16px;
  overflow: hidden;
}

.customer-overview {
  flex: 0 0 auto;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.overview-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  align-items: stretch;
  min-height: 96px;
}

.customer-identity {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 18px;
}

.customer-avatar {
  width: 46px;
  height: 46px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  border: 1px solid;
  border-radius: var(--fui-radius-md);
}

.customer-avatar i {
  font-size: 22px;
}

.customer-avatar.type-company {
  border-color: var(--fui-status-info-stroke);
  background-color: var(--fui-status-info-bg);
  color: var(--fui-status-info-fg);
}

.customer-avatar.type-individual {
  border-color: var(--fui-status-success-stroke);
  background-color: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
}

.customer-avatar.type-retail {
  border-color: var(--fui-status-warning-stroke);
  background-color: var(--fui-status-warning-bg);
  color: var(--fui-status-warning-fg);
}

.identity-content {
  min-width: 0;
  flex: 1;
}

.identity-eyebrow {
  color: var(--fui-text-3);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.5px;
}

.identity-title {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.identity-title h2 {
  min-width: 0;
  overflow: hidden;
  margin: 0;
  color: var(--fui-text-1);
  font-size: 16px;
  line-height: 22px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.type-pill {
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
}

.type-pill.type-company {
  color: var(--fui-status-info-fg);
  background-color: var(--fui-status-info-bg);
  border: 1px solid var(--fui-status-info-stroke);
}

.type-pill.type-individual {
  color: var(--fui-status-success-fg);
  background-color: var(--fui-status-success-bg);
  border: 1px solid var(--fui-status-success-stroke);
}

.type-pill.type-retail {
  color: var(--fui-status-warning-fg);
  background-color: var(--fui-status-warning-bg);
  border: 1px solid var(--fui-status-warning-stroke);
}

.customer-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  color: var(--fui-status-success-fg);
  font-size: 11px;
  font-weight: 500;
}

.customer-status i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.customer-status.inactive {
  color: var(--fui-text-disabled);
}

.customer-details {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 6px;
  color: var(--fui-text-2);
}

.detail-item {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-2);
  font-size: 12px;
  line-height: 1.35;
  white-space: nowrap;
}

.detail-item > i:first-child {
  color: var(--fui-text-3);
  font-size: 13px;
}

.detail-item.muted {
  color: var(--fui-text-disabled);
}

.detail-button {
  padding: 1px 4px;
  border: 0;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.detail-button:hover {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
}

.copy-icon {
  color: var(--fui-text-3);
  font-size: 12px !important;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.detail-button:hover .copy-icon,
.address-phone-btn:hover .copy-icon {
  opacity: 1;
}

.customer-remark {
  max-width: min(320px, 35vw);
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── Balance Summary Box ── */
.balance-summary {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  margin: 10px 12px 10px 0;
  padding: 10px 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-2);
}

.balance-summary.debt {
  border-color: var(--fui-status-danger-stroke);
  background-color: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
}

.balance-summary.credit {
  border-color: var(--fui-brand-border);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
}

.balance-summary.clear {
  border-color: var(--fui-status-success-stroke);
  background-color: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
}

.balance-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
}

.balance-summary.debt .balance-heading,
.balance-summary.credit .balance-heading,
.balance-summary.clear .balance-heading {
  color: currentColor;
}

.balance-heading i {
  color: currentColor;
  font-size: 15px;
}

.balance-summary > strong {
  margin-top: 3px;
  color: currentColor;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.2;
}

.balance-summary p {
  margin: 3px 0 0;
  color: var(--fui-text-3);
  font-size: 11px;
}

/* ── KPI Metric Grid ── */
.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-top: 1px solid var(--fui-stroke-subtle);
  background-color: var(--fui-neutral-bg-2);
}

.metric-item {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 16px;
  border-right: 1px solid var(--fui-stroke-subtle);
}

.metric-item:last-child {
  border-right: 0;
}

.metric-icon {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  border-radius: var(--fui-radius-md);
}

.metric-icon i {
  font-size: 16px;
}

.metric-icon.primary {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
}

.metric-icon.success {
  background-color: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
}

.metric-icon.info {
  background-color: var(--fui-status-info-bg);
  color: var(--fui-status-info-fg);
}

.metric-icon.warning {
  background-color: var(--fui-status-warning-bg);
  color: var(--fui-status-warning-fg);
}

.metric-text-wrap {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.metric-label {
  color: var(--fui-text-3);
  font-size: 11px;
  font-weight: 500;
}

.metric-val {
  overflow: hidden;
  color: var(--fui-text-1);
  font-size: 16px;
  font-weight: 600;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metric-val.metric-date {
  font-size: 13px;
}

.metric-sub {
  overflow: hidden;
  color: var(--fui-text-3);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ═══════════════════════════════════════════════════
   3. LEDGER PANEL & DATA TABLE
═══════════════════════════════════════════════════ */
.ledger-panel {
  min-height: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.panel-toolbar {
  min-height: 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 16px;
  flex: 0 0 auto;
}

.panel-title {
  min-width: 220px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.panel-title-text h2 {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
}

.panel-title-text p {
  margin: 1px 0 0;
  color: var(--fui-text-3);
  font-size: 12px;
  white-space: nowrap;
}

.panel-tools {
  min-width: 0;
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.panel-tools :deep(.pm-search-box) {
  max-width: 300px;
  flex: 1 1 200px;
}

.panel-tools :deep(.pm-search-box .p-inputtext) {
  height: 32px;
  background-color: var(--fui-neutral-bg-1) !important;
  font-size: 13px;
}

/* ── Status Segment Filter ── */
.status-segment {
  display: inline-flex;
  gap: 2px;
  flex: 0 0 auto;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-4);
}

.status-segment button {
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 0;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease, box-shadow 0.12s ease;
  user-select: none;
}

.status-segment button .segment-badge {
  min-width: 16px;
  padding: 1px 4px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-3);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
}

.status-segment button:hover {
  color: var(--fui-text-1);
  background-color: var(--fui-neutral-hover);
}

.status-segment button.active {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
}

.status-segment button.active .segment-badge {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.status-segment button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}

/* ── Table Shell ── */
.table-shell {
  min-height: 0;
  display: flex;
  flex: 1;
  overflow: hidden;
  border-top: 1px solid var(--fui-stroke-2);
}

.ledger-table {
  min-height: 0;
  flex: 1;
}

.ledger-table :deep(table) {
  table-layout: fixed;
}

.ledger-table :deep(.p-datatable-thead > tr > th) {
  height: 34px;
  padding: 6px 14px;
  border-width: 0 0 1px;
  border-color: var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
}

.ledger-table :deep(.p-datatable-tbody > tr) {
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.ledger-table :deep(.p-datatable-tbody > tr > td) {
  height: 58px;
  padding: 8px 14px;
  border-width: 0 0 1px;
  border-color: var(--fui-stroke-subtle);
  color: var(--fui-text-1);
  font-size: 13px;
}

.ledger-table :deep(.p-datatable-tbody > tr:hover > td) {
  background-color: var(--fui-neutral-hover);
}

.ledger-table :deep(.p-datatable-tbody > tr.row-has-debt > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-status-danger-fg);
}

.ledger-table :deep(.p-datatable-tbody > tr.row-has-credit > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-brand);
}

.ledger-table :deep(.p-datatable-tbody > tr.row-archived > td) {
  background-color: var(--fui-neutral-bg-2);
}

.ledger-table :deep(.p-datatable-tbody > tr.row-archived .address-cell),
.ledger-table :deep(.p-datatable-tbody > tr.row-archived .transaction-cell),
.ledger-table :deep(.p-datatable-tbody > tr.row-archived .activity-cell) {
  opacity: 0.65;
}

.ledger-table :deep(.amount-column),
.ledger-table :deep(.amount-column .p-datatable-column-header-content) {
  justify-content: flex-end;
  text-align: right;
}

/* ── Table Cells ── */
.address-cell {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.address-pin {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
}

.address-pin i {
  font-size: 15px;
}

.address-content {
  min-width: 0;
  flex: 1;
}

.address-content > strong {
  display: block;
  overflow: hidden;
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.address-meta {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 4px;
  overflow: hidden;
}

.address-meta > span,
.address-phone-btn {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fui-text-2);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.address-phone-btn {
  cursor: pointer;
  transition: color 0.12s ease;
}

.address-phone-btn:hover {
  color: var(--fui-brand-foreground);
}

.address-meta > span i,
.address-phone-btn i:first-child {
  color: var(--fui-text-3);
  font-size: 12px;
}

.address-meta .muted {
  color: var(--fui-text-disabled);
}

/* ── Status Pills ── */
.fui-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.fui-status-pill i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.fui-status-pill--success {
  background-color: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
  border: 1px solid var(--fui-status-success-stroke);
}

.fui-status-pill--neutral {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-2);
}

.transaction-cell {
  display: flex;
  align-items: baseline;
  gap: 3px;
  color: var(--fui-text-3);
}

.transaction-cell strong {
  color: var(--fui-text-1);
  font-size: 14px;
  font-weight: 600;
}

.transaction-cell span {
  font-size: 12px;
}

.activity-cell {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--fui-text-2);
  font-size: 12px;
  white-space: nowrap;
}

.activity-cell i {
  color: var(--fui-text-3);
  font-size: 13px;
}

.amount-cell {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-end;
  white-space: nowrap;
}

.amount-cell strong {
  font-size: 14px;
  font-weight: 700;
  line-height: 1.2;
}

.amount-cell small {
  margin-top: 2px;
  color: var(--fui-text-3);
  font-size: 11px;
  font-weight: 600;
}

.amount-cell.debt {
  color: var(--fui-status-danger-fg);
}

.amount-cell.credit {
  color: var(--fui-brand);
}

.amount-cell.zero {
  color: var(--fui-text-3);
}

.row-actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
}

:deep(.row-action-btn.p-button) {
  width: 28px !important;
  height: 28px !important;
  color: var(--fui-text-3) !important;
  border-radius: var(--fui-radius-md) !important;
}

:deep(.row-action-btn.p-button:hover) {
  color: var(--fui-brand) !important;
  background-color: var(--fui-brand-subtle) !important;
}

/* ── Buttons (Fluent 2) ── */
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
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:deep(.fui-btn-primary.p-button:hover:not(:disabled)) {
  background: var(--fui-brand-hover) !important;
  border-color: var(--fui-brand-hover) !important;
}

:deep(.fui-btn-secondary.p-button) {
  height: 32px;
  padding: 0 12px;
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
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:deep(.fui-btn-secondary.p-button:hover:not(:disabled)) {
  background: var(--fui-neutral-hover) !important;
  border-color: var(--fui-text-3) !important;
}

:deep(.p-button:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2) !important;
}

/* ── Empty & Route States ── */
.empty-state {
  min-height: 200px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--fui-text-3);
  text-align: center;
}

.empty-state.compact {
  min-height: 140px;
}

.empty-icon {
  width: 42px;
  height: 42px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 2px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
}

.empty-icon i {
  font-size: 20px;
}

.empty-state > strong {
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
}

.empty-state > p {
  margin: 0 0 4px;
  font-size: 12px;
}

.route-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
  text-align: center;
}

.route-state-icon {
  width: 48px;
  height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.route-state-icon i {
  font-size: 22px;
}

.route-state strong {
  color: var(--fui-text-1);
  font-size: 14px;
  font-weight: 600;
}

.route-state p {
  margin: 0 0 6px;
  font-size: 12px;
}

.spin {
  animation: spin 0.85s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

/* ═══════════════════════════════════════════════════
   4. RESPONSIVE BREAKPOINTS & REDUCED MOTION
═══════════════════════════════════════════════════ */
@media (max-width: 1120px) {
  .page-content { overflow-y: auto; }
  .overview-main { grid-template-columns: minmax(0, 1fr) 260px; }
  .customer-details { flex-wrap: wrap; row-gap: 6px; }
  .customer-remark { max-width: 46vw; }
  .ledger-panel { min-height: 420px; flex: 0 0 auto; }
  .panel-toolbar { align-items: flex-start; flex-direction: column; gap: 8px; }
  .panel-tools { width: 100%; justify-content: space-between; }
  .panel-tools :deep(.pm-search-box) { max-width: none; }
}

@media (max-width: 820px) {
  .page-bar { padding-inline: 12px; }
  .page-content { padding: 10px 12px 14px; }
  .overview-main { grid-template-columns: minmax(0, 1fr); }
  .balance-summary { margin: 0 12px 12px; }
  .metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .metric-item:nth-child(2) { border-right: 0; }
  .metric-item:nth-child(-n + 2) { border-bottom: 1px solid var(--fui-stroke-subtle); }
  .panel-tools { align-items: stretch; flex-direction: column; }
  .status-segment { width: fit-content; }
  .customer-remark { max-width: 70vw; }
}

@media (max-width: 560px) {
  .customer-identity { align-items: flex-start; padding-inline: 12px; }
  .identity-title { flex-wrap: wrap; }
  .identity-title h2 { flex-basis: 100%; }
  .customer-details { align-items: flex-start; flex-direction: column; }
  .customer-remark { max-width: 100%; }
  .metric-grid { grid-template-columns: minmax(0, 1fr); }
  .metric-item { border-right: 0; border-bottom: 1px solid var(--fui-stroke-subtle); }
  .metric-item:last-child { border-bottom: 0; }
  .panel-title-text p { white-space: normal; }
  .status-segment { max-width: 100%; overflow-x: auto; }
}

@media (prefers-reduced-motion: reduce) {
  .back-button,
  .status-segment button,
  .address-phone-btn,
  .spin,
  :deep(.p-button) {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
</style>
