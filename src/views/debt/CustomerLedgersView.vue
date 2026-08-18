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
    return ledger.address.toLowerCase().includes(query)
      || (ledger.recipient || '').toLowerCase().includes(query)
      || (ledger.recipientPhone || '').includes(query)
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
    await navigator.clipboard.writeText(text)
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
  return value < 0 ? `(¥${Math.abs(value).toLocaleString()})` : `¥${value.toLocaleString()}`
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
  if (type === 'COMPANY') return 'ti ti-building-community'
  if (type === 'RETAIL') return 'ti ti-shopping-cart'
  return 'ti ti-user'
}

watch(customerId, load)
onMounted(load)
</script>

<template>
  <div class="customer-ledgers-page">
    <header class="page-bar">
      <div class="page-heading">
        <button type="button" class="back-button" aria-label="返回客户档案" @click="back">
          <i class="ti ti-arrow-left"></i>
        </button>
        <div class="heading-copy">
          <div class="breadcrumb" aria-label="当前位置">
            <button type="button" @click="back">客户档案</button>
            <i class="ti ti-chevron-right"></i>
            <span>{{ customer?.name || '客户账本' }}</span>
          </div>
          <h1>客户账本</h1>
        </div>
      </div>
      <Button
        icon="ti ti-plus"
        label="新建账本"
        class="primary-action"
        :disabled="!customer"
        @click="openAdd"
      />
    </header>

    <main v-if="customer" class="page-content">
      <section class="customer-overview" aria-label="客户概览">
        <div class="overview-main">
          <div class="customer-identity">
            <div class="customer-avatar" :class="`type-${customer.type.toLowerCase()}`">
              <i :class="typeIcon(customer.type)"></i>
            </div>

            <div class="identity-content">
              <div class="identity-eyebrow">CUSTOMER PROFILE</div>
              <div class="identity-title">
                <h2>{{ customer.name }}</h2>
                <span class="customer-type" :class="`type-${customer.type.toLowerCase()}`">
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
                  class="detail-item detail-button"
                  title="点击复制电话"
                  @click="copyText($event, customer.phone)"
                >
                  <i class="ti ti-phone"></i>
                  <span>{{ customer.phone }}</span>
                  <i class="ti ti-copy copy-icon"></i>
                </button>
                <span v-else class="detail-item muted">
                  <i class="ti ti-phone-off"></i>未填写电话
                </span>
                <span class="detail-item">
                  <i class="ti ti-calendar-event"></i>建档于 {{ customer.createdAt }}
                </span>
                <span v-if="customer.remark" class="detail-item customer-remark" :title="customer.remark">
                  <i class="ti ti-note"></i>{{ customer.remark }}
                </span>
              </div>
            </div>
          </div>

          <aside class="balance-summary" :class="balanceTone">
            <div class="balance-heading">
              <span>{{ balanceLabel }}</span>
              <i :class="balanceTone === 'clear' ? 'ti ti-circle-check' : 'ti ti-wallet'"></i>
            </div>
            <strong>{{ fmtAmount(customer.totalDebt) }}</strong>
            <p>{{ balanceDescription }}</p>
          </aside>
        </div>

        <div class="metric-grid">
          <article class="metric-item">
            <span class="metric-icon primary"><i class="ti ti-books"></i></span>
            <div>
              <span>全部账本</span>
              <strong>{{ ledgers.length }}</strong>
              <small>个送货地址</small>
            </div>
          </article>
          <article class="metric-item">
            <span class="metric-icon success"><i class="ti ti-book-2"></i></span>
            <div>
              <span>记账中</span>
              <strong>{{ activeCount }}</strong>
              <small>{{ archivedCount }} 个已归档</small>
            </div>
          </article>
          <article class="metric-item">
            <span class="metric-icon info"><i class="ti ti-arrows-exchange"></i></span>
            <div>
              <span>累计流水</span>
              <strong>{{ totalTx }}</strong>
              <small>笔账目记录</small>
            </div>
          </article>
          <article class="metric-item">
            <span class="metric-icon warning"><i class="ti ti-clock"></i></span>
            <div>
              <span>最近活动</span>
              <strong class="metric-date">{{ lastActivity }}</strong>
              <small>最后更新日期</small>
            </div>
          </article>
        </div>
      </section>

      <section class="ledger-panel" aria-label="账本列表">
        <div class="panel-toolbar">
          <div class="panel-title">
            <div>
              <h2>送货地址账本</h2>
              <p>一个送货地址对应一本独立账本，双击表格行查看流水</p>
            </div>
            <span>{{ filtered.length }} 本</span>
          </div>

          <div class="panel-tools">
            <SearchBox v-model="search" placeholder="搜索地址、收货人或电话" />
            <div class="status-segment" aria-label="按账本状态筛选">
              <button
                v-for="tab in statusTabs"
                :key="tab.value || 'all'"
                type="button"
                :class="{ active: statusFilter === tab.value }"
                :aria-pressed="statusFilter === tab.value"
                @click="statusFilter = tab.value"
              >
                {{ tab.label }}<span>{{ tab.count }}</span>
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
                <span class="empty-icon"><i :class="search || statusFilter ? 'ti ti-filter-off' : 'ti ti-book-off'"></i></span>
                <strong>{{ search || statusFilter ? '没有符合条件的账本' : '还没有创建账本' }}</strong>
                <p>{{ search || statusFilter ? '换个关键词或清除筛选后再试' : '创建第一本账本，开始记录该地址的往来款项' }}</p>
                <Button
                  v-if="search || statusFilter"
                  icon="ti ti-refresh"
                  label="清除筛选"
                  severity="secondary"
                  outlined
                  size="small"
                  @click="clearFilters"
                />
                <Button v-else icon="ti ti-plus" label="创建首个账本" size="small" @click="openAdd" />
              </div>
            </template>
            <template #loading>
              <div class="empty-state compact">
                <i class="ti ti-loader-2 spin"></i>
                <strong>正在加载账本...</strong>
              </div>
            </template>

            <Column field="address" header="送货地址 / 联系人" style="width: 38%; min-width: 340px">
              <template #body="{ data }">
                <div class="address-cell">
                  <span class="address-pin"><i class="ti ti-map-pin"></i></span>
                  <div class="address-content">
                    <strong :title="data.address">{{ data.address }}</strong>
                    <div class="address-meta">
                      <span><i class="ti ti-user"></i>{{ data.recipient || customer?.name }}</span>
                      <button
                        v-if="data.recipientPhone || customer?.phone"
                        type="button"
                        title="点击复制电话"
                        @click="copyText($event, data.recipientPhone || customer?.phone)"
                      >
                        <i class="ti ti-phone"></i>{{ data.recipientPhone || customer?.phone }}
                        <i class="ti ti-copy copy-icon"></i>
                      </button>
                      <span v-else class="muted"><i class="ti ti-phone-off"></i>暂无电话</span>
                    </div>
                  </div>
                </div>
              </template>
            </Column>

            <Column field="status" header="状态" style="width: 11%; min-width: 105px">
              <template #body="{ data }">
                <span class="ledger-status" :class="{ archived: data.status === 'ARCHIVED' }">
                  <i></i>{{ statusLabel(data.status) }}
                </span>
              </template>
            </Column>

            <Column field="txCount" header="流水记录" style="width: 11%; min-width: 105px">
              <template #body="{ data }">
                <div class="transaction-cell">
                  <strong>{{ data.txCount }}</strong><span>笔</span>
                </div>
              </template>
            </Column>

            <Column field="lastTx" header="最近活动" style="width: 14%; min-width: 130px">
              <template #body="{ data }">
                <div class="activity-cell">
                  <i class="ti ti-clock"></i>{{ data.lastTx || '暂无记录' }}
                </div>
              </template>
            </Column>

            <Column
              field="total"
              header="当前余额"
              style="width: 16%; min-width: 150px"
              header-class="amount-column"
              body-class="amount-column"
            >
              <template #body="{ data }">
                <div class="amount-cell" :class="{ debt: data.total > 0, credit: data.total < 0, zero: data.total === 0 }">
                  <strong>{{ fmtAmount(data.total) }}</strong>
                  <small>{{ amountHint(data.total) }}</small>
                </div>
              </template>
            </Column>

            <Column
              header="操作"
              header-style="width: 10%; min-width: 96px; text-align: right"
              body-style="width: 10%; min-width: 96px; text-align: right"
            >
              <template #body="{ data }">
                <div class="row-actions">
                  <Button
                    icon="ti ti-pencil"
                    severity="secondary"
                    text
                    rounded
                    aria-label="修改送货地址"
                    v-tooltip.top="'修改送货地址'"
                    @click.stop="openEditLedger(data)"
                  />
                  <Button
                    icon="ti ti-arrow-right"
                    severity="secondary"
                    text
                    rounded
                    aria-label="查看账本流水"
                    v-tooltip.top="'查看账本流水'"
                    @click.stop="openLedger(data)"
                  />
                </div>
              </template>
            </Column>
          </DataTable>
        </div>
      </section>
    </main>

    <div v-else class="route-state">
      <span class="route-state-icon"><i :class="loading ? 'ti ti-loader-2 spin' : 'ti ti-user-off'"></i></span>
      <strong>{{ loading ? '正在加载客户资料...' : '未找到该客户' }}</strong>
      <p v-if="!loading">客户可能已被删除，或链接地址不正确。</p>
      <Button v-if="!loading" icon="ti ti-arrow-left" label="返回客户档案" severity="secondary" outlined @click="back" />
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
.customer-ledgers-page {
  --ledger-primary: var(--color-primary, #ff4f00);
  --ledger-primary-soft: var(--color-primary-soft, #fff3ec);
  --ledger-debt: var(--status-danger-solid, #dc2626);
  --ledger-debt-soft: var(--status-danger-bg, #fef2f2);
  --ledger-credit: var(--color-primary, #ff4f00);
  --ledger-credit-soft: var(--color-primary-soft, #fff3ec);
  --ledger-success: var(--status-success-solid, #16a34a);
  --ledger-heading: var(--color-ink, #201515);
  --ledger-body: var(--color-body, #383838);
  --ledger-muted: var(--color-body-mid, #525252);
  --ledger-subtle: var(--color-ink-faint, #64748B);
  --ledger-border: var(--color-mute, #d8d3c5);
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-canvas, #f8f6f0);
  color: var(--ledger-body);
}

.page-bar {
  min-height: 58px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 8px 22px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
  background: #fff;
  flex: 0 0 auto;
}
.page-heading { min-width: 0; display: flex; align-items: center; gap: 11px; }
.back-button {
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  padding: 0;
  border: 1px solid var(--ledger-border);
  border-radius: var(--radius-md, 9px);
  background: #fff;
  color: var(--ledger-muted);
  cursor: pointer;
  transition: all .15s ease;
}
.back-button:hover { border-color: var(--ledger-primary); background: var(--ledger-primary-soft); color: var(--ledger-primary); transform: translateX(-1px); }
.back-button i { font-size: 17px; }
.heading-copy { min-width: 0; }
.breadcrumb { display: flex; align-items: center; gap: 5px; color: var(--ledger-subtle); font-size: 12px; line-height: 1.25; }
.breadcrumb button { padding: 0; border: 0; background: transparent; color: var(--ledger-muted); font: inherit; cursor: pointer; }
.breadcrumb button:hover { color: var(--ledger-primary); }
.breadcrumb i { font-size: 9px; }
.breadcrumb span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.heading-copy h1 { margin: 2px 0 0; color: var(--ledger-heading); font: 700 17px/1.25 inherit; }
.page-bar :deep(.primary-action.p-button) {
  height: 34px;
  flex: 0 0 auto;
  padding: 0 14px;
  border-color: var(--ledger-primary);
  border-radius: var(--radius-md, 8px);
  background: var(--ledger-primary);
  font-size: 13px;
  font-weight: 500;
  box-shadow: 0 4px 10px rgba(255, 79, 0, .2);
}

.page-content {
  min-height: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  padding: 14px 20px 18px;
  overflow: hidden;
}

.customer-overview {
  position: relative;
  flex: 0 0 auto;
  overflow: hidden;
  border: 1px solid var(--ledger-border);
  border-radius: var(--radius-lg, 14px);
  background: #fff;
  box-shadow: var(--shadow-card);
}
.customer-overview::before {
  content: '';
  position: absolute;
  z-index: 1;
  inset: 0 0 auto;
  height: 3px;
  background: linear-gradient(90deg, var(--ledger-primary) 0%, #ff8533 46%, transparent 82%);
}
.overview-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  align-items: stretch;
  min-height: 104px;
}
.customer-identity { min-width: 0; display: flex; align-items: center; gap: 15px; padding: 17px 20px 14px; }
.customer-avatar {
  width: 52px;
  height: 52px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  border: 1px solid;
  border-radius: var(--radius-lg, 14px);
}
.customer-avatar i { font-size: 25px; }
.customer-avatar.type-company { border-color: var(--status-info-border, #bfdbfe); background: var(--status-info-bg, #eff6ff); color: var(--status-info-solid, #2563eb); }
.customer-avatar.type-individual { border-color: var(--status-success-border, #bbf7d0); background: var(--status-success-bg, #f0fdf4); color: var(--ledger-success); }
.customer-avatar.type-retail { border-color: var(--status-warning-border, #f9e2af); background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); }
.identity-content { min-width: 0; flex: 1; }
.identity-eyebrow { color: var(--text-tertiary, #868C98); font-size: 11px; font-weight: 500; letter-spacing: 0; }
.identity-title { min-width: 0; display: flex; align-items: center; gap: 8px; margin-top: 3px; }
.identity-title h2 {
  min-width: 0;
  overflow: hidden;
  margin: 0;
  color: var(--text-primary, #272835);
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.customer-type { flex: 0 0 auto; padding: 3px 8px; border: 1px solid transparent; border-radius: var(--radius-sm, 5px); font-size: 11px; font-weight: 500; line-height: 1; }
.customer-type.type-company { border-color: var(--status-info-border, #bfdbfe); background: var(--status-info-bg, #eff6ff); color: var(--status-info-text, #1e40af); }
.customer-type.type-individual { border-color: var(--status-success-border, #bbf7d0); background: var(--status-success-bg, #f0fdf4); color: var(--ledger-success); }
.customer-type.type-retail { border-color: var(--status-warning-border, #f9e2af); background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); }
.customer-status { display: inline-flex; align-items: center; gap: 5px; flex: 0 0 auto; color: var(--ledger-success); font-size: 11px; font-weight: 500; }
.customer-status i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; box-shadow: 0 0 0 3px rgba(22, 163, 74, .12); }
.customer-status.inactive { color: var(--ledger-subtle); }
.customer-status.inactive i { box-shadow: 0 0 0 3px rgba(184, 180, 168, .18); }
.customer-details { min-width: 0; display: flex; align-items: center; gap: 14px; margin-top: 9px; color: var(--ledger-muted); }
.detail-item {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ledger-muted);
  font-size: 13px;
  line-height: 1.4;
  white-space: nowrap;
}
.detail-item > i:first-child { color: var(--ledger-subtle); font-size: 14px; }
.detail-item.muted { color: var(--ledger-subtle); }
.detail-button { padding: 0; border: 0; background: transparent; font-family: inherit; cursor: pointer; }
.detail-button:hover { color: var(--ledger-primary); }
.copy-icon { color: var(--ledger-subtle); font-size: 12px !important; opacity: 0; transition: opacity .15s ease; }
.detail-button:hover .copy-icon, .address-meta button:hover .copy-icon { opacity: 1; }
.customer-remark { max-width: min(340px, 35vw); overflow: hidden; text-overflow: ellipsis; }

.balance-summary {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  margin: 13px 14px 13px 0;
  padding: 12px 16px;
  border: 1px solid;
  border-radius: var(--radius-lg, 11px);
}
.balance-summary.debt { border-color: var(--status-danger-border, #fecaca); background: linear-gradient(135deg, #fff 0%, var(--status-danger-bg, #fef2f2) 100%); color: var(--ledger-debt); }
.balance-summary.credit { border-color: var(--color-mute, #d8d3c5); background: linear-gradient(135deg, #fff 0%, var(--color-primary-soft, #fff3ec) 100%); color: var(--ledger-credit); }
.balance-summary.clear { border-color: var(--status-success-border, #bbf7d0); background: linear-gradient(135deg, #fff 0%, var(--status-success-bg, #f0fdf4) 100%); color: var(--ledger-success); }
.balance-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--ledger-muted); font-size: 12px; font-weight: 500; }
.balance-heading i { color: currentColor; font-size: 16px; }
.balance-summary > strong { margin-top: 4px; color: currentColor; font: 600 20px/1.2 var(--font-number); font-variant-numeric: tabular-nums; letter-spacing: 0; }
.balance-summary p { margin: 4px 0 0; color: var(--ledger-subtle); font-size: 12px; }

.metric-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-top: 1px solid var(--color-border-subtle, #eae5d9); background: var(--color-canvas-soft, #f4efe9); }
.metric-item { min-width: 0; display: flex; align-items: center; gap: 10px; padding: 10px 16px; border-right: 1px solid var(--color-border-subtle, #eae5d9); }
.metric-item:last-child { border-right: 0; }
.metric-icon { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; border-radius: var(--radius-md, 9px); }
.metric-icon i { font-size: 16px; }
.metric-icon.primary { background: var(--ledger-primary-soft); color: var(--ledger-primary); }
.metric-icon.success { background: var(--status-success-bg, #f0fdf4); color: var(--ledger-success); }
.metric-icon.info { background: var(--color-primary-soft, #fff3ec); color: var(--ledger-primary); }
.metric-icon.warning { background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); }
.metric-item > div { min-width: 0; display: grid; grid-template-columns: auto 1fr; align-items: baseline; column-gap: 7px; }
.metric-item span:not(.metric-icon) { grid-column: 1 / -1; color: var(--ledger-muted); font-size: 12px; font-weight: 500; }
.metric-item strong { overflow: hidden; color: var(--ledger-heading); font: 600 18px/1.25 var(--font-number); font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }
.metric-item strong.metric-date { font-size: 15px; }
.metric-item small { overflow: hidden; color: var(--ledger-subtle); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }

.ledger-panel {
  min-height: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--ledger-border);
  border-radius: var(--radius-lg, 14px);
  background: #fff;
  box-shadow: var(--shadow-card);
}
.panel-toolbar {
  min-height: 65px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 10px 14px 10px 18px;
  flex: 0 0 auto;
}
.panel-title { min-width: 230px; display: flex; align-items: center; gap: 9px; }
.panel-title > div { min-width: 0; }
.panel-title h2 { margin: 0; color: var(--ledger-heading); font: 600 14px/1.35 inherit; }
.panel-title p { margin: 2px 0 0; color: var(--ledger-subtle); font-size: 12px; white-space: nowrap; }
.panel-title > span { flex: 0 0 auto; padding: 2px 8px; border: 1px solid var(--color-border-subtle, #eae5d9); border-radius: var(--radius-pill, 9999px); background: var(--ledger-primary-soft); color: var(--ledger-primary); font-size: 11px; font-weight: 500; }
.panel-tools { min-width: 0; display: flex; flex: 1; align-items: center; justify-content: flex-end; gap: 10px; }
.panel-tools :deep(.pm-search-box) { max-width: 320px; flex: 1 1 230px; }
.panel-tools :deep(.pm-search-box .p-inputtext) { height: 34px; background: #fff; font-size: 12px; }
.status-segment { display: inline-flex; gap: 2px; flex: 0 0 auto; padding: 3px; border: 1px solid var(--ledger-border); border-radius: var(--radius-md, 9px); background: var(--color-canvas-soft, #f4efe9); }
.status-segment button {
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 9px;
  border: 0;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--ledger-muted);
  font: 650 11.5px/1 inherit;
  cursor: pointer;
  transition: all .15s ease;
}
.status-segment button span { min-width: 18px; padding: 2px 5px; border-radius: var(--radius-pill, 9999px); background: #fff; color: var(--ledger-muted); font-size: 9.5px; }
.status-segment button:hover { color: var(--ledger-heading); }
.status-segment button.active { background: var(--ledger-primary); color: #fff; box-shadow: 0 1px 4px rgba(255, 79, 0, .2); }
.status-segment button.active span { background: rgba(255, 255, 255, .25); color: #fff; }

.table-shell { min-height: 0; display: flex; flex: 1; overflow: hidden; border-top: 1px solid var(--color-border-subtle, #eae5d9); }
.ledger-table { min-height: 0; flex: 1; }
.ledger-table :deep(.p-datatable-table-container) { border-radius: 0 0 14px 14px; }
.ledger-table :deep(table) { table-layout: fixed; }
.ledger-table :deep(.p-datatable-thead > tr > th) {
  height: 42px;
  padding: 8px 15px;
  border-width: 0 0 1px;
  border-color: var(--color-border-subtle, #eae5d9);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--ledger-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .04em;
}
.ledger-table :deep(.p-datatable-tbody > tr) { cursor: pointer; transition: background-color .15s ease, box-shadow .15s ease; }
.ledger-table :deep(.p-datatable-tbody > tr > td) { height: 64px; padding: 9px 15px; border-width: 0 0 1px; border-color: var(--color-border-subtle, #eae5d9); color: var(--ledger-body); font-size: 13px; }
.ledger-table :deep(.p-datatable-tbody > tr:hover > td) { background: #faf7f2; }
.ledger-table :deep(.p-datatable-tbody > tr.row-has-debt > td:first-child) { box-shadow: inset 3px 0 0 var(--ledger-debt); }
.ledger-table :deep(.p-datatable-tbody > tr.row-has-credit > td:first-child) { box-shadow: inset 3px 0 0 var(--ledger-credit); }
.ledger-table :deep(.p-datatable-tbody > tr.row-neutral > td:first-child) { box-shadow: inset 3px 0 0 var(--color-mute, #d8d3c5); }
.ledger-table :deep(.p-datatable-tbody > tr.row-archived > td) { background: var(--color-canvas-soft, #f4efe9); }
.ledger-table :deep(.p-datatable-tbody > tr.row-archived .address-cell),
.ledger-table :deep(.p-datatable-tbody > tr.row-archived .transaction-cell),
.ledger-table :deep(.p-datatable-tbody > tr.row-archived .activity-cell) { opacity: .62; }
.ledger-table :deep(.amount-column),
.ledger-table :deep(.amount-column .p-datatable-column-header-content) { justify-content: flex-end; text-align: right; }

.address-cell { min-width: 0; display: flex; align-items: center; gap: 11px; }
.address-pin { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 9px); background: var(--color-canvas-soft, #f4efe9); color: var(--ledger-primary); }
.address-pin i { font-size: 15px; }
.address-content { min-width: 0; flex: 1; }
.address-content > strong { display: block; overflow: hidden; color: var(--ledger-heading); font: 650 13.5px/1.4 inherit; text-overflow: ellipsis; white-space: nowrap; }
.address-meta { min-width: 0; display: flex; align-items: center; gap: 14px; margin-top: 5px; overflow: hidden; }
.address-meta > span,
.address-meta > button { min-width: 0; display: inline-flex; align-items: center; gap: 5px; overflow: hidden; padding: 0; border: 0; background: transparent; color: var(--ledger-muted); font: 500 12px/1.35 inherit; text-overflow: ellipsis; white-space: nowrap; }
.address-meta > button { cursor: pointer; }
.address-meta > button:hover { color: var(--ledger-primary); }
.address-meta > span i, .address-meta > button i:first-child { color: var(--ledger-subtle); font-size: 13px; }
.address-meta .muted { color: var(--ledger-subtle); }
.ledger-status { width: fit-content; display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px; border-radius: var(--radius-pill, 9999px); background: var(--status-success-bg, #f0fdf4); color: var(--ledger-success); font-size: 12px; font-weight: 600; white-space: nowrap; }
.ledger-status i { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.ledger-status.archived { background: var(--color-canvas-soft, #f4efe9); color: var(--ledger-subtle); }
.transaction-cell { display: flex; align-items: baseline; gap: 3px; color: var(--ledger-subtle); }
.transaction-cell strong { color: var(--ledger-body); font: 600 14px/1 var(--font-mono); font-variant-numeric: tabular-nums; }
.transaction-cell span { font-size: 12px; }
.activity-cell { display: flex; align-items: center; gap: 5px; color: var(--ledger-muted); font-size: 12px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
.activity-cell i { color: var(--ledger-subtle); font-size: 13px; }
.amount-cell { display: inline-flex; flex-direction: column; align-items: flex-end; color: var(--ledger-body); white-space: nowrap; }
.amount-cell strong { font: 750 14.5px/1.2 var(--font-mono); font-variant-numeric: tabular-nums; }
.amount-cell small { margin-top: 2px; color: var(--ledger-subtle); font-size: 12px; font-weight: 600; }
.amount-cell.debt { color: var(--ledger-debt); }
.amount-cell.credit { color: var(--ledger-credit); }
.amount-cell.zero { color: var(--ledger-muted); }
.row-actions { display: flex; justify-content: flex-end; gap: 1px; opacity: .35; transition: opacity .15s ease; }
.ledger-table :deep(.p-datatable-tbody > tr:hover .row-actions) { opacity: 1; }
.row-actions :deep(.p-button) { width: 28px; height: 28px; color: var(--ledger-muted); }
.row-actions :deep(.p-button:hover) { background: var(--ledger-primary-soft); color: var(--ledger-primary); }

.empty-state { min-height: 215px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; color: var(--ledger-subtle); text-align: center; }
.empty-state.compact { min-height: 150px; }
.empty-icon { width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 2px; border-radius: var(--radius-lg, 13px); background: var(--color-canvas-soft, #f4efe9); color: var(--ledger-subtle); }
.empty-icon i { font-size: 21px; }
.empty-state > strong { color: var(--ledger-body); font-size: 13px; }
.empty-state > p { margin: 0 0 3px; font-size: 12px; }
.empty-state > .spin { font-size: 22px; }
.empty-state :deep(.p-button) { height: 30px; font-size: 12px; }

.route-state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--ledger-subtle); text-align: center; }
.route-state-icon { width: 52px; height: 52px; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 3px; border: 1px solid var(--ledger-border); border-radius: var(--radius-lg, 15px); background: #fff; box-shadow: var(--shadow-card); }
.route-state-icon i { font-size: 23px; }
.route-state strong { color: var(--ledger-body); font-size: 13px; }
.route-state p { margin: 0 0 5px; font-size: 12px; }
.route-state :deep(.p-button) { height: 32px; font-size: 12px; }
.spin { animation: spin .85s linear infinite; }

@keyframes spin { to { transform: rotate(360deg); } }

@media (max-width: 1120px) {
  .page-content { overflow-y: auto; }
  .overview-main { grid-template-columns: minmax(0, 1fr) 265px; }
  .customer-details { flex-wrap: wrap; row-gap: 6px; }
  .customer-remark { max-width: 46vw; }
  .ledger-panel { min-height: 430px; flex: 0 0 auto; }
  .panel-toolbar { align-items: flex-start; flex-direction: column; gap: 9px; }
  .panel-tools { width: 100%; justify-content: space-between; }
  .panel-tools :deep(.pm-search-box) { max-width: none; }
}

@media (max-width: 820px) {
  .page-bar { padding-inline: 12px; }
  .page-content { padding: 10px 12px 14px; }
  .overview-main { grid-template-columns: minmax(0, 1fr); }
  .balance-summary { margin: 0 14px 13px; }
  .metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .metric-item:nth-child(2) { border-right: 0; }
  .metric-item:nth-child(-n + 2) { border-bottom: 1px solid var(--ledger-border); }
  .panel-tools { align-items: stretch; flex-direction: column; }
  .status-segment { width: fit-content; }
  .customer-remark { max-width: 70vw; }
}

@media (max-width: 560px) {
  .page-bar :deep(.primary-action.p-button .p-button-label) { display: none; }
  .page-bar :deep(.primary-action.p-button) { width: 34px; padding: 0; }
  .customer-identity { align-items: flex-start; padding-inline: 14px; }
  .identity-title { flex-wrap: wrap; }
  .identity-title h2 { flex-basis: 100%; }
  .customer-details { align-items: flex-start; flex-direction: column; }
  .customer-remark { max-width: 100%; }
  .metric-grid { grid-template-columns: minmax(0, 1fr); }
  .metric-item { border-right: 0; border-bottom: 1px solid var(--ledger-border); }
  .metric-item:last-child { border-bottom: 0; }
  .panel-title p { white-space: normal; }
  .status-segment { max-width: 100%; overflow-x: auto; }
}
</style>
