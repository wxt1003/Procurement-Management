<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useToast } from 'primevue/usetoast'
import SearchBox from '../common/SearchBox.vue'
import SegFilter from '../common/SegFilter.vue'
import Pagination from '../layout/Pagination.vue'
import PaymentMethodPill from './PaymentMethodPill.vue'
import {
  DEPOSIT_STATUS_FILTER_OPTIONS,
  depositStatusChangedDate,
  normalizeDepositStatus,
} from '../../domain/accountPresentation'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import { copyTextToClipboard } from '../../utils/clipboard'
import type { DepositRecord, DepositStatus } from '../../types'

const {
  readOnly,
  isPastAccountDateLocked,
  accountSubView,
  depositLoading,
  depositSearch,
  depositStatusFilter,
  deposits,
  activeDeposits,
  depositTotal,
  loadDeposits,
  setDepositStatusFilter,
  editDepositRecord,
  removeDepositRecord,
  updateDepositStatus,
  canEditDepositRecord,
  formatNumber,
  formatMoney,
} = useAccountWorkspace()

const toast = useToast()
const currentPage = ref(1)
const pageSize = ref(24)
const openStatusMenuId = ref<number | null>(null)

const paginatedDeposits = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  return deposits.value.slice(start, start + pageSize.value)
})

watch([depositSearch, depositStatusFilter], () => {
  currentPage.value = 1
})

const hasDepositFilters = computed(() => Boolean(depositStatusFilter.value || depositSearch.value.trim()))

function isPastLinkedDeposit(record: DepositRecord) {
  return record.origin === 'ACCOUNT_ENTRY' && isPastAccountDateLocked(record.date)
}

function canMutateDepositRecord(record: DepositRecord) {
  return canEditDepositRecord(record) && !isPastLinkedDeposit(record)
}

function resetDepositFilters() {
  depositSearch.value = ''
  depositStatusFilter.value = ''
  currentPage.value = 1
  void loadDeposits()
}

function handleDepositSearchChange() {
  currentPage.value = 1
  void loadDeposits()
}

function toggleStatusMenu(id: number) {
  openStatusMenuId.value = openStatusMenuId.value === id ? null : id
}

function closeStatusMenu() {
  openStatusMenuId.value = null
}

onMounted(() => {
  window.addEventListener('click', closeStatusMenu)
})

onBeforeUnmount(() => {
  window.removeEventListener('click', closeStatusMenu)
})

function handleStatusSwitch(record: DepositRecord, status: DepositStatus) {
  closeStatusMenu()
  updateDepositStatus(record, status)
}

async function copyText(text: string | null | undefined, label: string) {
  if (!text) return
  await copyTextToClipboard(text)
  toast.add({
    severity: 'info',
    summary: `已复制${label}`,
    detail: text,
    life: 1800,
  })
}
</script>

<template>
  <div v-show="accountSubView === 'deposits'" class="account-subview">
    <section class="adp-filter-card" role="search" aria-label="定金筛选">
      <div class="adp-filter-left">
        <SegFilter
          class="deposit-status-filter"
          :model-value="depositStatusFilter"
          :options="DEPOSIT_STATUS_FILTER_OPTIONS"
          label="定金状态过滤"
          @update:model-value="value => setDepositStatusFilter(value as DepositStatus | '')"
        />
        <span class="adp-div" aria-hidden="true" />
        <span class="deposit-toolbar-total">
          <span>共 <strong class="tnum">{{ formatNumber(activeDeposits.length) }}</strong> 单（待抵扣）</span>
          <span class="deposit-toolbar-sep" aria-hidden="true">·</span>
          <span>合计 <strong class="tnum">￥{{ formatMoney(depositTotal) }}</strong></span>
        </span>
        <button
          v-if="hasDepositFilters"
          type="button"
          class="adp-clear"
          title="重置定金筛选条件"
          @click="resetDepositFilters"
        >
          清除筛选
        </button>
      </div>

      <div class="adp-filter-right">
        <SearchBox
          v-model="depositSearch"
          placeholder="搜索订单号 / 地址 / 联系人 / 电话"
          :debounce="300"
          @search="handleDepositSearchChange"
        />
      </div>
    </section>

    <section class="table-card deposit-page-card adp-data-card">

      <!-- 左右双引擎分栏双列卡片流 -->
      <div class="deposit-list-wrap">
        <!-- Loading State -->
        <div v-if="depositLoading" class="deposit-loading-state">
          <FluentIcon name="sync" :size="24" class="deposit-loading-spin" />
          <span>正在加载定金记录...</span>
        </div>

        <!-- Empty State -->
        <div v-else-if="deposits.length === 0" class="empty-state deposit-empty-state">
          <FluentIcon name="money" :size="36" class="empty-state-icon" />
          <p>暂无定金记录</p>
        </div>

      <!-- Split Engine Visual Cards -->
      <div v-else class="deposit-structured-list" role="list">
        <article
          v-for="data in paginatedDeposits"
          :key="data.id"
          class="deposit-card-item"
          :class="[
            `status-${normalizeDepositStatus(data.status).toLowerCase()}`,
            { 'has-open-menu': openStatusMenuId === data.id }
          ]"
          role="listitem"
          @dblclick="canMutateDepositRecord(data) && editDepositRecord(data)"
        >
          <!-- 卡片右上角幽灵操作按钮 (编辑 / 删除) -->
          <div v-if="!readOnly" class="deposit-card-top-actions">
            <button
              type="button"
              class="deposit-ghost-btn"
              aria-label="编辑定金"
              :disabled="!canMutateDepositRecord(data)"
              :title="isPastLinkedDeposit(data) ? '往日流水生成的定金当前为只读，仅支持查看' : '编辑定金'"
              :aria-description="isPastLinkedDeposit(data) ? '往日流水生成的定金当前为只读，仅支持查看' : undefined"
              @click.stop="editDepositRecord(data)"
            >
              <FluentIcon name="edit" :size="13" />
            </button>
            <button
              type="button"
              class="deposit-ghost-btn is-delete"
              aria-label="删除定金"
              :disabled="!canMutateDepositRecord(data)"
              :title="isPastLinkedDeposit(data) ? '往日流水生成的定金当前为只读，暂不可删除' : '删除定金'"
              :aria-description="isPastLinkedDeposit(data) ? '往日流水生成的定金当前为只读，暂不可删除' : undefined"
              @click.stop="removeDepositRecord(data)"
            >
              <FluentIcon name="delete" :size="13" />
            </button>
          </div>

          <!-- 核心分栏主体：【左侧 业务履约区】 + 【右侧 财务核算柱】 -->
          <div class="deposit-card-main">
            <!-- 左侧：业务信息流 (地址 -> 联系人+电话 -> 备注) -->
            <div class="deposit-main-business">
              <!-- 1. 送货地址行 (单号前缀 + 地址) -->
              <div class="deposit-biz-row deposit-address-row">
                <span v-if="data.orderNo" class="deposit-order-tag" title="订单编号">
                  #{{ data.orderNo }}
                </span>

                <div
                  v-if="data.address"
                  class="deposit-hero-address"
                  :title="`点击复制地址: ${data.address}`"
                  role="button"
                  tabindex="0"
                  @click.stop="copyText(data.address, '送货地址')"
                >
                  <FluentIcon name="location" :size="13" class="deposit-hero-icon" />
                  <span class="deposit-hero-text">{{ data.address }}</span>
                  <FluentIcon name="copy" :size="10" class="deposit-copy-hint" />
                </div>
                <div v-else class="deposit-hero-address deposit-empty-hero">
                  <FluentIcon name="location" :size="13" class="deposit-hero-icon" />
                  <span class="deposit-hero-text">未填送货地址</span>
                </div>
              </div>

              <!-- 2. 客户联络行 (对接人 + 电话) -->
              <div class="deposit-biz-row deposit-contact-row">
                <span class="deposit-contact-tag" :title="data.contact ? `联系人: ${data.contact}` : '未填联系人'">
                  <FluentIcon name="person" :size="12" class="deposit-contact-icon" />
                  <span class="deposit-contact-name">{{ data.contact || '未填联系人' }}</span>
                </span>

                <span class="deposit-line-divider">·</span>

                <span
                  v-if="data.contactPhone"
                  class="deposit-contact-phone"
                  :title="`点击复制电话: ${data.contactPhone}`"
                  role="button"
                  tabindex="0"
                  @click.stop="copyText(data.contactPhone, '联系电话')"
                >
                  <FluentIcon name="phone" :size="12" class="deposit-phone-icon" />
                  <span>{{ data.contactPhone }}</span>
                  <FluentIcon name="copy" :size="10" class="deposit-copy-hint" />
                </span>
                <span v-else class="deposit-contact-phone deposit-empty-text">
                  <FluentIcon name="phone" :size="12" class="deposit-phone-icon" />
                  <span>无电话</span>
                </span>
              </div>

              <!-- 3. 业务备注 / 变更说明行 -->
              <div class="deposit-biz-row deposit-remark-row">
                <div
                  v-if="data.statusChangeReason"
                  class="deposit-remark-content deposit-reason-text"
                  :title="`状态说明: ${data.statusChangeReason}`"
                >
                  <FluentIcon name="info" :size="12" class="deposit-body-icon" />
                  <span class="deposit-line-text">{{ data.statusChangeReason }}</span>
                </div>
                <div
                  v-else-if="data.remark"
                  class="deposit-remark-content"
                  :title="`备注: ${data.remark}`"
                >
                  <FluentIcon name="chat" :size="12" class="deposit-body-icon" />
                  <span class="deposit-line-text">{{ data.remark }}</span>
                </div>
                <div
                  v-else
                  class="deposit-remark-content deposit-empty-text"
                >
                  <FluentIcon name="chat" :size="12" class="deposit-body-icon" />
                  <span class="deposit-line-text">无特别备注</span>
                </div>
              </div>
            </div>

            <!-- 右侧：资金核算柱 (金额 + 付款方式) -->
            <div class="deposit-main-finance">
              <span
                class="deposit-card-amount"
                :class="{ 'is-refunded': normalizeDepositStatus(data.status) === 'REFUNDED' }"
              >
                ￥{{ formatMoney(data.depositAmount) }}
              </span>

              <PaymentMethodPill :method="data.paymentMethod" class="deposit-payment-subtle" />
              <small v-if="data.status === 'PARTIALLY_DEDUCTED'">已抵 ¥{{ formatMoney(data.deductedAmount ?? 0) }} · 剩余 ¥{{ formatMoney(data.remainingAmount ?? 0) }}</small>
            </div>
          </div>

          <!-- 底部通栏：登记日期 · 状态变更时间 ────── 状态 SplitButton -->
          <div class="deposit-card-footer">
            <div class="deposit-footer-meta">
              <span class="deposit-meta-item" title="定金登记日期">
                <FluentIcon name="calendar" :size="12" />
                <span>登记于 {{ data.date }}</span>
              </span>

              <span v-if="depositStatusChangedDate(data)" class="deposit-meta-time">
                · 变更于 {{ depositStatusChangedDate(data) }}
              </span>
            </div>

            <div class="deposit-footer-actions">
              <!-- 定金状态 Split Button (仅待抵扣状态可切换，其他状态置灰只读) -->
              <div
                v-if="normalizeDepositStatus(data.status) === 'PENDING_DEDUCTION' && !readOnly"
                class="deposit-split-btn-wrap"
                @click.stop
              >
                <div class="deposit-split-btn" :class="{ 'is-open': openStatusMenuId === data.id }">
                  <button
                    type="button"
                    class="deposit-split-main"
                    title="当前状态：待抵扣（点击切换状态）"
                    @click.stop="toggleStatusMenu(data.id)"
                  >
                    <span class="deposit-status-dot status-dot--pending"></span>
                    <span>待抵扣</span>
                  </button>
                  <button
                    type="button"
                    class="deposit-split-trigger"
                    title="切换定金状态"
                    :aria-expanded="openStatusMenuId === data.id"
                    @click.stop="toggleStatusMenu(data.id)"
                  >
                    <FluentIcon name="chevron-down" :size="10" />
                  </button>
                </div>

                <!-- 状态下拉切换菜单 -->
                <div v-if="openStatusMenuId === data.id" class="deposit-status-menu" role="menu">
                  <div class="deposit-menu-header">切换定金状态：</div>
                  <button type="button" class="deposit-menu-item is-current" disabled>
                    <span class="deposit-status-dot status-dot--pending"></span>
                    <span>待抵扣（当前）</span>
                    <FluentIcon name="checkmark" :size="12" class="deposit-menu-check" />
                  </button>
                  <button
                    type="button"
                    class="deposit-menu-item"
                    @click.stop="handleStatusSwitch(data, 'DEDUCTED')"
                  >
                    <span class="deposit-status-dot status-dot--deducted"></span>
                    <span>转为 已抵扣</span>
                  </button>
                  <button
                    type="button"
                    class="deposit-menu-item"
                    @click.stop="handleStatusSwitch(data, 'REFUNDED')"
                  >
                    <span class="deposit-status-dot status-dot--refunded"></span>
                    <span>转为 已退款</span>
                  </button>
                </div>
              </div>

              <!-- 只读账号：待抵扣也只显示静态状态 -->
              <div
                v-else-if="normalizeDepositStatus(data.status) === 'PENDING_DEDUCTION'"
                class="deposit-status-badge"
                title="待抵扣（没有编辑权限，不能切换状态）"
              >
                <span class="deposit-status-dot status-dot--pending"></span>
                <span>待抵扣</span>
              </div>

              <div v-else-if="data.status === 'PARTIALLY_DEDUCTED'" class="deposit-status-badge" title="请在欠款账本继续抵扣或修改抵扣明细">
                <span class="deposit-status-dot status-dot--pending"></span>
                <span>部分抵扣</span>
              </div>
              <!-- 已抵扣 静态Badge (不可修改) -->
              <div
                v-else-if="normalizeDepositStatus(data.status) === 'DEDUCTED'"
                class="deposit-status-badge status-badge--deducted"
                title="已抵扣（此状态不可修改）"
              >
                <span class="deposit-status-dot status-dot--deducted"></span>
                <span>已抵扣</span>
              </div>

              <!-- 已退款 静态Badge (不可修改) -->
              <div
                v-else
                class="deposit-status-badge status-badge--refunded"
                title="已退款（此状态不可修改）"
              >
                <span class="deposit-status-dot status-dot--refunded"></span>
                <span>已退款</span>
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>

    <!-- 底部标准分页 -->
    <Pagination
      v-if="deposits.length > 0"
      :total="deposits.length"
      :page="currentPage"
      :page-size="pageSize"
      @change="currentPage = $event"
      @update:page-size="pageSize = $event; currentPage = 1"
    />
    </section>
  </div>
</template>

<style scoped>
.adp-filter-card {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.adp-filter-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.adp-filter-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  max-width: 100%;
  margin-left: auto;
}

.adp-div {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background-color: var(--fui-stroke-2);
  flex-shrink: 0;
}

.adp-clear {
  height: 28px;
  padding: 0 6px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.adp-clear:hover {
  background-color: var(--fui-brand-subtle);
}

.adp-filter-card :deep(.seg) {
  height: 30px;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-segmented-bg, var(--fui-neutral-bg-3));
  gap: 2px;
}

.adp-filter-card :deep(.seg button) {
  height: 24px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
}

.adp-filter-card :deep(.seg button:hover) {
  color: var(--fui-text-1);
}

.adp-filter-card :deep(.seg button.is-on) {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  font-weight: 600;
  box-shadow: var(--fui-shadow-subtle);
}

.adp-filter-card :deep(.pm-search-box) {
  flex: none;
  width: 240px;
  max-width: 100%;
  transition: width 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.adp-filter-card :deep(.pm-search-box:focus-within) {
  width: 340px;
}

.adp-filter-card :deep(.pm-search-box .p-inputtext) {
  height: 30px;
  font-size: var(--fui-fs-sm);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.adp-filter-card :deep(.pm-search-box .p-inputtext:focus) {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fui-brand) 16%, transparent);
}

.adp-data-card {
  flex: 1 1 auto;
  min-height: 420px;
}

@media (max-width: 980px) {
  .adp-filter-right {
    width: 100%;
    margin-left: 0;
  }

  .adp-filter-card :deep(.pm-search-box),
  .adp-filter-card :deep(.pm-search-box:focus-within) {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .adp-filter-card :deep(.pm-search-box),
  .adp-filter-card :deep(.pm-search-box .p-inputtext) {
    transition: none;
  }
}
</style>
