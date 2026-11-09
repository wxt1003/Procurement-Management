<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useToast } from 'primevue/usetoast'
import SearchBox from '../common/SearchBox.vue'
import Pagination from '../layout/Pagination.vue'
import PaymentMethodPill from './PaymentMethodPill.vue'
import AccountSubnav from './AccountSubnav.vue'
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
  accountSubView,
  depositLoading,
  depositSearch,
  depositStatusFilter,
  deposits,
  activeDeposits,
  depositTotal,
  loadDeposits,
  setDepositStatusFilter,
  newDepositRecord,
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
  <section v-show="accountSubView === 'deposits'" class="table-card deposit-page-card">
    <!-- Tab 条兼作卡片顶盖，只切换下方的操作栏与列表 -->
    <AccountSubnav v-model="accountSubView" />

    <div class="deposit-actionbar">
      <div class="deposit-toolbar-actions">
        <SearchBox
          v-model="depositSearch"
          placeholder="搜索订单号 / 地址 / 联系人 / 电话"
          :debounce="300"
          @search="handleDepositSearchChange"
        />
        <div class="deposit-status-filter" aria-label="定金状态过滤">
          <button
            v-for="option in DEPOSIT_STATUS_FILTER_OPTIONS"
            :key="option.value || 'ALL'"
            type="button"
            :class="{ active: depositStatusFilter === option.value }"
            @click="setDepositStatusFilter(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
        <button v-if="!readOnly" type="button" class="action-btn action-btn--primary deposit-add-btn" @click="newDepositRecord">
          <FluentIcon name="add" :size="14" />
          <span>新增定金</span>
        </button>
        <span class="deposit-toolbar-total">
          共 {{ formatNumber(activeDeposits.length) }} 单（待抵扣） · 合计：￥{{ formatMoney(depositTotal) }}
        </span>
      </div>
    </div>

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
        <span v-if="!readOnly">点击右上角「新增定金」开始记录</span>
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
          @dblclick="canEditDepositRecord(data) && editDepositRecord(data)"
        >
          <!-- 卡片右上角幽灵操作按钮 (编辑 / 删除) -->
          <div v-if="!readOnly" class="deposit-card-top-actions">
            <button
              type="button"
              class="deposit-ghost-btn"
              aria-label="编辑定金"
              :disabled="!canEditDepositRecord(data)"
              title="编辑定金"
              @click.stop="editDepositRecord(data)"
            >
              <FluentIcon name="edit" :size="13" />
            </button>
            <button
              type="button"
              class="deposit-ghost-btn is-delete"
              aria-label="删除定金"
              :disabled="!canEditDepositRecord(data)"
              title="删除定金"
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
</template>
