<script setup lang="ts">
/**
 * 选择待抵扣定金（共用）：欠款台账登记收款时「填入收款」，销售出库单「定金抵扣」时「抵扣到本单」。
 * 只管展示和选中，载入、搜索过滤、匹配排序都由调用方做好传进来（见 domain/depositMatch.ts）。
 */
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import type { DepositRecord } from '../../types'

const props = withDefaults(defineProps<{
  visible: boolean
  loading: boolean
  search: string
  rows: DepositRecord[]
  selected: DepositRecord | null
  /** 标题下的说明 */
  subtitle?: string
  /** 确认按钮文字 */
  applyLabel?: string
  /** 返回非空字符串 = 这一行不能选，字符串就是原因（比如定金超过本单金额） */
  disabledReason?: (row: DepositRecord) => string
  /** 返回 true 的行标「匹配」 */
  isMatched?: (row: DepositRecord) => boolean
  /** 账本分次抵扣时显示可用余额，销售单仍显示整笔金额 */
  showBalance?: boolean
}>(), {
  subtitle: '优先显示与当前账本匹配的定金记录，双击或选中后点击“填入收款”',
  applyLabel: '填入收款',
  disabledReason: undefined,
  isMatched: undefined,
  showBalance: false,
})

const emit = defineEmits<{
  close: []
  apply: [row?: DepositRecord]
  'update:search': [value: string]
  'update:selected': [value: DepositRecord | null]
}>()

function amountText(value: unknown) {
  return Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

const reasonOf = (row: DepositRecord) => props.disabledReason?.(row) ?? ''
const usableCount = () => props.rows.filter(row => !reasonOf(row)).length

function choose(row: DepositRecord) {
  if (!reasonOf(row)) emit('update:selected', row)
}

function applyRow(row: DepositRecord) {
  if (!reasonOf(row)) emit('apply', row)
}

function onRowKeydown(e: KeyboardEvent, row: DepositRecord) {
  if (reasonOf(row)) return
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    emit('update:selected', row)
    if (e.key === 'Enter') {
      emit('apply', row)
    }
  }
}
</script>

<template>
  <Dialog
    :visible="props.visible"
    @update:visible="v => { if (!v) emit('close') }"
    modal
    class="deposit-picker-dialog"
    :style="{ width: '760px', maxWidth: 'calc(100vw - 32px)', height: 'min(620px, calc(100vh - 32px))' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { class: 'dp-hd' },
      content: { class: 'dp-ct' },
      footer: { class: 'dp-ft' },
    }"
  >
    <template #header>
      <div class="deposit-picker-header">
        <div class="deposit-picker-icon">
          <FluentIcon name="money" :size="18" aria-hidden="true" />
        </div>
        <div class="deposit-picker-title-group">
          <div class="deposit-picker-title">
            <span>选择待抵扣定金</span>
            <span v-if="usableCount()" class="deposit-picker-count-badge">{{ usableCount() }} 笔可用</span>
          </div>
          <div class="deposit-picker-sub">{{ props.subtitle }}</div>
        </div>
      </div>
    </template>

    <div class="deposit-picker-body">
      <!-- Search Toolbar -->
      <div class="deposit-picker-search" :class="{ 'has-value': Boolean(props.search) }">
        <FluentIcon name="search" :size="14" class="deposit-picker-search-icon" aria-hidden="true" />
        <InputText
          :model-value="props.search"
          placeholder="搜索销售单号、客户地址、联系人、电话、支付方式..."
          class="deposit-search-input"
          @update:model-value="emit('update:search', String($event ?? ''))"
        />
        <button
          v-if="Boolean(props.search)"
          type="button"
          class="deposit-search-clear"
          title="清空搜索"
          aria-label="清空搜索"
          @click="emit('update:search', '')"
        >
          <FluentIcon name="dismiss" :size="12" />
        </button>
      </div>

      <!-- Loading State -->
      <div v-if="props.loading" class="pv-empty">
        <FluentIcon name="sync" :size="24" class="spin" aria-hidden="true" />
        <p>正在查询待抵扣定金...</p>
      </div>

      <!-- Empty State -->
      <div v-else-if="props.rows.length === 0" class="pv-empty">
        <FluentIcon name="money" :size="32" aria-hidden="true" />
        <p>{{ props.search.trim() ? '未找到匹配的待抵扣定金记录' : '暂无待抵扣定金' }}</p>
        <small v-if="props.search.trim()">请尝试更换搜索关键字</small>
      </div>

      <!-- Record List -->
      <div v-else class="deposit-picker-list" role="listbox" aria-label="待抵扣定金列表">
        <article
          v-for="row in props.rows"
          :key="row.id"
          role="option"
          tabindex="0"
          :aria-selected="props.selected?.id === row.id"
          :aria-disabled="Boolean(reasonOf(row))"
          :title="reasonOf(row) || undefined"
          class="deposit-picker-row"
          :class="{ selected: props.selected?.id === row.id, disabled: Boolean(reasonOf(row)) }"
          @click="choose(row)"
          @dblclick="applyRow(row)"
          @keydown="onRowKeydown($event, row)"
        >
          <div class="deposit-picker-order">
            <span class="deposit-order-no">{{ row.orderNo || '无订单号' }}</span>
            <span class="deposit-tags">
              <span class="deposit-tag">订单号</span>
              <span v-if="props.isMatched?.(row)" class="deposit-tag is-match">匹配</span>
            </span>
            <span v-if="reasonOf(row)" class="deposit-disabled-reason">{{ reasonOf(row) }}</span>
          </div>

          <div class="deposit-picker-main">
            <div class="deposit-address">{{ row.address || '未填写地址' }}</div>
            <div class="deposit-contact">
              <FluentIcon name="person" :size="12" aria-hidden="true" />
              <span>{{ row.contact || '未知联系人' }}</span>
              <span v-if="row.contactPhone" class="deposit-phone">· {{ row.contactPhone }}</span>
            </div>
          </div>

          <div class="deposit-picker-meta">
            <span class="deposit-method-pill">{{ row.paymentMethod || '未填写方式' }}</span>
            <span class="deposit-date">{{ row.date }}</span>
          </div>

          <div class="deposit-picker-right">
            <div class="deposit-picker-money">
              <div class="deposit-picker-amount">{{ props.showBalance ? '可用 ' : '' }}¥{{ amountText(props.showBalance ? row.remainingAmount ?? row.depositAmount : row.depositAmount) }}</div>
              <small v-if="props.showBalance"><span>原额 ¥{{ amountText(row.depositAmount) }}</span><span>已抵 ¥{{ amountText(row.deductedAmount) }}</span></small>
            </div>
            <div class="deposit-select-indicator" aria-hidden="true">
              <FluentIcon :name="props.selected?.id === row.id ? 'checkmark-circle' : 'circle'" :filled="props.selected?.id === row.id" :size="16" />
            </div>
          </div>
        </article>
      </div>
    </div>

    <template #footer>
      <div class="deposit-ft-left">
        <span v-if="props.selected" class="deposit-selected-info">
          <FluentIcon name="checkmark-circle" :filled="true" :size="14" aria-hidden="true" />
          已选单号: <strong>{{ props.selected.orderNo || '定金记录' }}</strong> ({{ props.showBalance ? '可用 ' : '' }}¥{{ amountText(props.showBalance ? props.selected.remainingAmount ?? props.selected.depositAmount : props.selected.depositAmount) }})
        </span>
        <span v-else class="deposit-unselected-info">请从列表选择要抵扣的定金</span>
      </div>

      <div class="deposit-ft-actions">
        <button type="button" class="deposit-btn-cancel" @click="emit('close')">取消</button>
        <button
          type="button"
          class="deposit-btn-apply"
          :disabled="!props.selected"
          @click="emit('apply')"
        >
          <FluentIcon name="checkmark" :size="14" aria-hidden="true" />
          <span>{{ props.applyLabel }}</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 DEPOSIT PICKER DIALOG SPECIFICATION STYLES
═══════════════════════════════════════════════════ */

:global(.deposit-picker-dialog.p-dialog) {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-dialog, 0 0 8px rgba(0, 0, 0, 0.12), 0 16px 32px rgba(0, 0, 0, 0.16));
  font-family: var(--fui-font-base, "Segoe UI", -apple-system, BlinkMacSystemFont, "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif);
}

:global(.deposit-picker-dialog .p-dialog-header),
:global(.dp-hd) {
  flex: 0 0 auto;
  padding: 16px 24px 12px;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

:global(.deposit-picker-dialog .p-dialog-content),
:global(.dp-ct) {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  padding: 16px 24px;
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
}

:global(.deposit-picker-dialog .p-dialog-footer),
:global(.dp-ft) {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 24px;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

/* ── Header ── */
.deposit-picker-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.deposit-picker-icon {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-size: var(--fui-fs-xl);
}

.deposit-picker-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.deposit-picker-title {
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 22px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.deposit-picker-count-badge {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--fui-radius-full, 9999px);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
  line-height: 1;
}

.deposit-picker-sub {
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  line-height: 16px;
}

/* ── Body ── */
.deposit-picker-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  width: 100%;
}

/* ── Search Toolbar ── */
.deposit-picker-search {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  width: 100%;
}

.deposit-picker-search .deposit-picker-search-icon,
.deposit-picker-search i {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-md);
  pointer-events: none;
}

.deposit-search-input {
  width: 100%;
  height: 34px;
  padding-left: 32px;
  padding-right: 32px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-base);
  font-weight: 400;
  box-shadow: none;
  transition: border-color 0.12s ease;
}

.deposit-search-clear {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: var(--fui-radius-circular, 9999px);
  background: transparent;
  color: var(--fui-text-3, #707070);
  cursor: pointer;
  transition: all 0.12s ease;
}

.deposit-search-clear:hover {
  background: var(--fui-neutral-bg-5, #E1DFDD);
  color: var(--fui-text-1, #242424);
}

/* 多套一层父级压过 PrimeVue InputText 自带的悬停 / 聚焦样式，不用 !important */
.deposit-picker-search .deposit-search-input:hover {
  border-color: var(--fui-text-3, #616161);
}

.deposit-picker-search .deposit-search-input:focus,
.deposit-picker-search .deposit-search-input:focus-visible {
  border-color: var(--fui-brand, #0F6CBD);
  box-shadow: 0 0 0 1px var(--fui-brand, #0F6CBD);
  outline: none;
}

/* ── Empty & Loading States ── */
.pv-empty {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  min-height: 0;
  gap: 8px;
  padding: 32px;
  border: 1px dashed var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-base);
  text-align: center;
}

.pv-empty i {
  font-size: var(--fui-icon-lg);
  color: var(--fui-text-3, #616161);
}

.pv-empty p {
  margin: 0;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.pv-empty small {
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* ── Record List & Cards ── */
.deposit-picker-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

.deposit-picker-list::-webkit-scrollbar {
  width: 4px;
}

.deposit-picker-list::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background-color: var(--fui-stroke-1, #D1D1D1);
}

.deposit-picker-row {
  width: 100%;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 140px minmax(0, 1fr) 110px 130px;
  gap: 12px;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  box-shadow: none;
  transition: background-color 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
}

.deposit-picker-row:hover {
  border-color: var(--fui-stroke-1, #D1D1D1);
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.035));
  box-shadow: var(--fui-shadow-card, 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14));
}

.deposit-picker-row.selected {
  border-color: var(--fui-brand, #0F6CBD);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  box-shadow: var(--fui-shadow-card, 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14));
}

.deposit-picker-row:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD);
  outline-offset: 2px;
}

.deposit-picker-order {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.deposit-order-no {
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  transition: color 0.12s ease;
}

.deposit-picker-row.selected .deposit-order-no {
  color: var(--fui-brand, #0F6CBD);
}

.deposit-tag {
  display: inline-flex;
  width: fit-content;
  align-items: center;
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm, 2px);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1.2;
  transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

.deposit-tags { display: inline-flex; gap: 4px; }

.deposit-tag.is-match {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
  border-color: var(--fui-success-stroke);
}

/* 不能选的行（比如定金超过本单金额）：整行变淡，原因写在单号下面 */
.deposit-picker-row.disabled { cursor: not-allowed; }
.deposit-picker-row.disabled:hover { border-color: var(--fui-stroke-2); background-color: var(--fui-neutral-bg-1); box-shadow: none; }
.deposit-picker-row.disabled .deposit-order-no,
.deposit-picker-row.disabled .deposit-address,
.deposit-picker-row.disabled .deposit-picker-amount { color: var(--fui-text-disabled); }
.deposit-disabled-reason { color: var(--fui-warning-fg); font-size: var(--fui-fs-xs); }

.deposit-picker-row.selected .deposit-tag {
  background-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand);
  border-color: var(--fui-brand, #0F6CBD);
}

.deposit-picker-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.deposit-address {
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.3;
}

.deposit-contact {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.deposit-contact i {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3, #616161);
}

.deposit-picker-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 12px;
  border-left: 1px solid var(--fui-stroke-2, #E0E0E0);
  min-width: 0;
}

.deposit-method-pill {
  color: var(--fui-text-2, #424242);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.deposit-date {
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.deposit-picker-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.deposit-picker-money { min-width: 0; text-align: right; }
.deposit-picker-money small { color: var(--fui-text-3); font-size: var(--fui-fs-xs); }
.deposit-picker-money small span { display: block; white-space: nowrap; }

.deposit-picker-amount {
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.deposit-picker-row.selected .deposit-picker-amount {
  color: var(--fui-brand, #0F6CBD);
}

.deposit-select-indicator {
  font-size: var(--fui-fs-xl);
  color: var(--fui-stroke-1, #D1D1D1);
  display: flex;
  align-items: center;
  transition: color 0.12s ease;
}

.deposit-picker-row.selected .deposit-select-indicator {
  color: var(--fui-brand, #0F6CBD);
}

/* ── Footer ── */
.deposit-ft-left {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2, #424242);
}

.deposit-selected-info {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-brand, #0F6CBD);
  font-weight: 500;
}

.deposit-selected-info i {
  font-size: var(--fui-fs-lg);
}

.deposit-selected-info strong {
  color: var(--fui-text-1, #242424);
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
}

.deposit-unselected-info {
  color: var(--fui-text-3, #616161);
}

.deposit-ft-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.deposit-btn-cancel {
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-1, #242424);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  height: 32px;
  padding: 0 16px;
  cursor: pointer;
  border-radius: var(--fui-radius-md, 4px);
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.deposit-btn-cancel:hover {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

.deposit-btn-apply {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 16px;
  background-color: var(--fui-brand, #0F6CBD);
  border: 1px solid var(--fui-brand, #0F6CBD);
  border-radius: var(--fui-radius-md, 4px);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
  box-shadow: none;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.deposit-btn-apply:hover:not(:disabled) {
  background-color: var(--fui-brand-hover, #115EA3);
  border-color: var(--fui-brand-hover, #115EA3);
}

.deposit-btn-apply:active:not(:disabled) {
  background-color: var(--fui-brand-pressed, #0C3B5E);
  border-color: var(--fui-brand-pressed, #0C3B5E);
}

.deposit-btn-apply:disabled {
  background-color: var(--fui-stroke-2, #E0E0E0);
  border-color: var(--fui-stroke-2, #E0E0E0);
  color: var(--fui-text-disabled, #A6A6A6);
  cursor: not-allowed;
}

.deposit-btn-apply i {
  font-size: var(--fui-fs-md);
}

@media (max-width: 680px) {
  .deposit-picker-row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px 12px;
  }
  .deposit-picker-meta {
    display: none;
  }
  :global(.deposit-picker-dialog .p-dialog-footer) {
    flex-direction: column;
    gap: 10px;
    align-items: stretch;
  }
  .deposit-ft-actions {
    justify-content: flex-end;
  }
}
</style>
