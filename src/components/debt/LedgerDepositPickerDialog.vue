<script setup lang="ts">
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import type { DepositRecord } from '../../types'

const props = defineProps<{
  visible: boolean
  loading: boolean
  search: string
  rows: DepositRecord[]
  selected: DepositRecord | null
}>()

const emit = defineEmits<{
  close: []
  apply: [row?: DepositRecord]
  'update:search': [value: string]
  'update:selected': [value: DepositRecord | null]
}>()

function amountText(value: unknown) {
  return Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}
</script>

<template>
  <Dialog
    :visible="props.visible"
    @update:visible="v => { if (!v) emit('close') }"
    modal
    class="deposit-picker-dialog"
    :style="{ width: '780px', maxWidth: 'calc(100vw - 32px)', height: 'min(640px, calc(100vh - 32px))' }"
    :draggable="false"
    :dismissable-mask="true"
  >
    <template #header>
      <div class="deposit-picker-header">
        <div class="deposit-picker-icon">
          <i class="ti ti-coins"></i>
        </div>
        <div class="deposit-picker-title-group">
          <div class="deposit-picker-title">
            <span>选择待抵扣定金</span>
            <span v-if="props.rows.length" class="deposit-picker-count-badge">{{ props.rows.length }} 笔可用</span>
          </div>
          <div class="deposit-picker-sub">优先显示与当前账本匹配的定金记录，双击或选中后点击“填入收款”</div>
        </div>
      </div>
    </template>

    <div class="deposit-picker-body">
      <!-- Search Toolbar -->
      <div class="deposit-picker-search">
        <i class="ti ti-search"></i>
        <InputText
          :model-value="props.search"
          placeholder="搜索销售单号、客户地址、联系人、电话、支付方式..."
          @update:model-value="emit('update:search', String($event ?? ''))"
        />
      </div>

      <!-- Loading State -->
      <div v-if="props.loading" class="pv-empty">
        <i class="ti ti-loader-2 spin"></i>
        <p>正在查询待抵扣定金...</p>
      </div>

      <!-- Empty State -->
      <div v-else-if="props.rows.length === 0" class="pv-empty">
        <i class="ti ti-coins-off"></i>
        <p>{{ props.search.trim() ? '未找到匹配的待抵扣定金记录' : '暂无待抵扣定金' }}</p>
        <small v-if="props.search.trim()">请尝试更换搜索关键字</small>
      </div>

      <!-- Record List -->
      <div v-else class="deposit-picker-list">
        <button
          v-for="row in props.rows"
          :key="row.id"
          type="button"
          class="deposit-picker-row"
          :class="{ selected: props.selected?.id === row.id }"
          @click="emit('update:selected', row)"
          @dblclick="emit('apply', row)"
        >
          <div class="deposit-picker-order">
            <span class="deposit-order-no">{{ row.orderNo || '无订单号' }}</span>
            <span class="deposit-tag">订单号</span>
          </div>

          <div class="deposit-picker-main">
            <div class="deposit-address">{{ row.address || '未填写地址' }}</div>
            <div class="deposit-contact">
              <i class="ti ti-user"></i>
              <span>{{ row.contact || '未知联系人' }}</span>
              <span v-if="row.contactPhone" class="deposit-phone">· {{ row.contactPhone }}</span>
            </div>
          </div>

          <div class="deposit-picker-meta">
            <span class="deposit-method-pill">{{ row.paymentMethod || '未填写方式' }}</span>
            <span class="deposit-date">{{ row.date }}</span>
          </div>

          <div class="deposit-picker-right">
            <div class="deposit-picker-amount">¥{{ amountText(row.depositAmount) }}</div>
            <div class="deposit-select-indicator">
              <i :class="props.selected?.id === row.id ? 'ti ti-circle-check-filled' : 'ti ti-circle'"></i>
            </div>
          </div>
        </button>
      </div>
    </div>

    <template #footer>
      <div class="deposit-ft-left">
        <span v-if="props.selected" class="deposit-selected-info">
          <i class="ti ti-check-circle"></i>
          已选单号: <strong>{{ props.selected.orderNo || '定金记录' }}</strong> (¥{{ amountText(props.selected.depositAmount) }})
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
          <i class="ti ti-check"></i>
          <span>填入收款</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
:global(.deposit-picker-dialog.p-dialog) {
  display: flex;
  max-height: calc(100vh - 32px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 16px);
  background: #fff;
  box-shadow: var(--shadow-modal, 0 20px 60px rgba(32, 21, 21, 0.18));
}

:global(.deposit-picker-dialog .p-dialog-header) {
  flex: 0 0 auto;
  padding: 20px 24px 16px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
  background: #fff;
}

:global(.deposit-picker-dialog .p-dialog-content) {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  padding: 20px 24px;
  background: var(--color-canvas, #f8f6f0);
}

:global(.deposit-picker-dialog .p-dialog-footer) {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 24px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
  background: var(--color-canvas-soft, #f4efe9);
}

.deposit-picker-header {
  display: flex;
  align-items: center;
  gap: 14px;
}

.deposit-picker-icon {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  border-radius: var(--radius-lg, 12px);
  background: var(--status-success-bg, #f0fdf4);
  color: var(--status-success-solid, #16a34a);
  font-size: 22px;
}

.deposit-picker-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.deposit-picker-title {
  color: var(--color-ink, #201515);
  font-size: 17px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
}

.deposit-picker-count-badge {
  font-size: 12px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--radius-pill, 9999px);
  background: var(--status-success-bg, #f0fdf4);
  color: var(--status-success-solid, #16a34a);
}

.deposit-picker-sub {
  color: var(--color-body-mid, #525252);
  font-size: 13px;
}

.deposit-picker-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  width: 100%;
}

.deposit-picker-search {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 0 auto;
}

.deposit-picker-search i {
  position: absolute;
  left: 14px;
  z-index: 1;
  color: var(--color-body-mid, #525252);
  font-size: 16px;
  pointer-events: none;
}

.deposit-picker-search :deep(.p-inputtext) {
  width: 100%;
  height: 42px;
  padding-left: 42px;
  padding-right: 14px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 10px);
  background: #fff;
  color: var(--color-ink, #201515);
  font-size: 14px;
  font-weight: 400;
  transition: all .15s;
}

.deposit-picker-search :deep(.p-inputtext:focus) {
  border-color: var(--color-primary, #ff4f00);
  box-shadow: 0 0 0 3px var(--color-primary-glow, rgba(255, 79, 0, .12));
}

.pv-empty {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  min-height: 0;
  gap: 8px;
  padding: 40px;
  border: 1px dashed var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  background: #fff;
  color: var(--color-body-mid, #525252);
  font-size: 14px;
  text-align: center;
}
.pv-empty i { font-size: 36px; color: var(--color-ink-faint, #64748B); }
.pv-empty p { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-primary, #272835); }
.pv-empty small { color: var(--text-secondary, #525866); font-size: 12px; }
.spin { animation: spin 1s linear infinite; }
@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

.deposit-picker-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}
.deposit-picker-list::-webkit-scrollbar { width: 5px; }
.deposit-picker-list::-webkit-scrollbar-thumb { border-radius: 999px; background: var(--color-mute, #d8d3c5); }
.deposit-picker-list::-webkit-scrollbar-thumb:hover { background: var(--color-body-mid, #525252); }

.deposit-picker-row {
  width: 100%;
  display: grid;
  grid-template-columns: 135px minmax(0, 1fr) 105px 120px;
  gap: 12px;
  align-items: center;
  padding: 14px 16px;
  border: 1.5px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  background: #fff;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: all .15s ease;
}

.deposit-picker-row:hover {
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary-soft, #fff3ec);
  box-shadow: var(--shadow-card);
}

.deposit-picker-row.selected {
  border-color: var(--status-success-solid, #16a34a);
  background: var(--status-success-bg, #f0fdf4);
  box-shadow: 0 4px 14px rgba(22, 163, 74, 0.15);
}

.deposit-picker-order {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.deposit-order-no {
  color: var(--color-primary, #ff4f00);
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.deposit-tag {
  display: inline-flex;
  width: fit-content;
  align-items: center;
  padding: 1px 6px;
  border-radius: var(--radius-sm, 4px);
  background: var(--status-success-bg, #f0fdf4);
  color: var(--status-success-solid, #16a34a);
  font-size: 11px;
  font-weight: 500;
}

.deposit-picker-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.deposit-address {
  color: var(--text-primary, #272835);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.deposit-contact {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-secondary, #525866);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.deposit-contact i { font-size: 14px; color: var(--text-secondary, #525866); }

.deposit-picker-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 14px;
  border-left: 1px solid var(--color-border-subtle, #eae5d9);
  min-width: 0;
}

.deposit-method-pill {
  color: var(--text-secondary, #525866);
  font-size: 12px;
  font-weight: 500;
}

.deposit-date {
  color: var(--text-secondary, #525866);
  font-size: 12px;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}

.deposit-picker-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}

.deposit-picker-amount {
  color: var(--status-success-solid, #16a34a);
  font-size: 15px;
  font-weight: 600;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}

.deposit-select-indicator {
  font-size: 20px;
  color: var(--color-mute, #d8d3c5);
  display: flex;
  align-items: center;
  transition: color .15s ease;
}

.deposit-picker-row.selected .deposit-select-indicator {
  color: var(--status-success-solid, #16a34a);
}

.deposit-ft-left {
  font-size: 13px;
  color: var(--text-primary, #272835);
}

.deposit-selected-info {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--status-success-solid, #16a34a);
  font-weight: 600;
}
.deposit-selected-info i { font-size: 16px; }
.deposit-selected-info strong { color: var(--text-primary, #272835); }

.deposit-unselected-info {
  color: var(--text-secondary, #525866);
}

.deposit-ft-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.deposit-btn-cancel {
  background: transparent;
  border: none;
  color: var(--text-primary, #272835);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  padding: 8px 16px;
  cursor: pointer;
  border-radius: var(--radius-md, 8px);
  transition: all .12s;
}
.deposit-btn-cancel:hover { background: #fff; color: var(--text-primary, #272835); }

.deposit-btn-apply {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 20px;
  background: var(--status-success-solid, #16a34a);
  border: none;
  border-radius: var(--radius-md, 8px);
  color: #fff;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 2px 6px rgba(22, 163, 74, 0.22);
  transition: all .15s;
}

.deposit-btn-apply:hover:not(:disabled) {
  background: #15803d;
}

.deposit-btn-apply:disabled {
  background: var(--color-mute, #d8d3c5);
  box-shadow: none;
  cursor: not-allowed;
  opacity: .7;
}

@media (max-width: 680px) {
  .deposit-picker-row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px 12px;
  }
  .deposit-picker-meta { display: none; }
}
</style>
