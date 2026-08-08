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
        <button v-if="props.search" type="button" class="deposit-search-clear" @click="emit('update:search', '')">
          <i class="ti ti-x"></i>
        </button>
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
            <span class="deposit-tag">定金</span>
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
  border: 1px solid #c3c6d8;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 20px 60px rgba(25, 27, 36, 0.18);
}

:global(.deposit-picker-dialog .p-dialog-header) {
  flex: 0 0 auto;
  padding: 20px 24px 16px;
  border-bottom: 1px solid #e0e2ec;
  background: #fff;
}

:global(.deposit-picker-dialog .p-dialog-content) {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  padding: 20px 24px;
  background: #f8fafc;
}

:global(.deposit-picker-dialog .p-dialog-footer) {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 24px;
  border-top: 1px solid #e0e2ec;
  background: #fff;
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
  border-radius: 12px;
  background: #e6f4ea;
  color: #0e8345;
  font-size: 22px;
}

.deposit-picker-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.deposit-picker-title {
  color: #191b24;
  font-size: 17px;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 8px;
}

.deposit-picker-count-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: #e6f4ea;
  color: #0e8345;
}

.deposit-picker-sub {
  color: #737687;
  font-size: 12.5px;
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
  color: #737687;
  font-size: 16px;
  pointer-events: none;
}

.deposit-picker-search :deep(.p-inputtext) {
  width: 100%;
  height: 42px;
  padding-left: 42px;
  padding-right: 36px;
  border: 1px solid #c3c6d8;
  border-radius: 10px;
  background: #fff;
  color: #191b24;
  font-size: 14px;
  font-weight: 500;
  transition: border-color .15s, box-shadow .15s;
}

.deposit-picker-search :deep(.p-inputtext:focus) {
  border-color: #004ccd;
  box-shadow: 0 0 0 3px rgba(0, 76, 205, .1);
}

.deposit-search-clear {
  position: absolute;
  right: 12px;
  z-index: 1;
  background: transparent;
  border: none;
  color: #737687;
  cursor: pointer;
  padding: 4px;
  font-size: 14px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.deposit-search-clear:hover { background: #e0e2ec; color: #191b24; }

.pv-empty {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  min-height: 0;
  gap: 8px;
  padding: 40px;
  border: 1px dashed #c3c6d8;
  border-radius: 12px;
  background: #fff;
  color: #737687;
  font-size: 13.5px;
  text-align: center;
}
.pv-empty i { font-size: 36px; color: #94a3b8; }
.pv-empty p { margin: 0; font-weight: 600; color: #424656; }
.pv-empty small { color: #737687; }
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
.deposit-picker-list::-webkit-scrollbar-thumb { border-radius: 999px; background: #c3c6d8; }
.deposit-picker-list::-webkit-scrollbar-thumb:hover { background: #737687; }

.deposit-picker-row {
  width: 100%;
  display: grid;
  grid-template-columns: 160px minmax(0, 1.4fr) 120px 130px;
  gap: 14px;
  align-items: center;
  padding: 14px 16px;
  border: 1.5px solid #e0e2ec;
  border-radius: 12px;
  background: #fff;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: all .15s ease;
}

.deposit-picker-row:hover {
  border-color: #004ccd;
  background: #fff;
  box-shadow: 0 4px 14px rgba(0, 76, 205, 0.08);
}

.deposit-picker-row.selected {
  border-color: #0e8345;
  background: #f0fdf4;
  box-shadow: 0 4px 14px rgba(14, 131, 69, 0.12);
}

.deposit-picker-order {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.deposit-order-no {
  color: #004ccd;
  font-size: 13.5px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

.deposit-tag {
  display: inline-flex;
  width: fit-content;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  background: #e6f4ea;
  color: #0e8345;
  font-size: 11px;
  font-weight: 700;
}

.deposit-picker-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.deposit-address {
  color: #191b24;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.deposit-contact {
  display: flex;
  align-items: center;
  gap: 4px;
  color: #585f66;
  font-size: 12.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.deposit-contact i { font-size: 14px; color: #737687; }

.deposit-picker-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 14px;
  border-left: 1px solid #e0e2ec;
  min-width: 0;
}

.deposit-method-pill {
  color: #424656;
  font-size: 12px;
  font-weight: 600;
}

.deposit-date {
  color: #737687;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.deposit-picker-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}

.deposit-picker-amount {
  color: #0e8345;
  font-size: 17px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.deposit-select-indicator {
  font-size: 20px;
  color: #c3c6d8;
  display: flex;
  align-items: center;
  transition: color .15s ease;
}

.deposit-picker-row.selected .deposit-select-indicator {
  color: #0e8345;
}

.deposit-ft-left {
  font-size: 13px;
  color: #585f66;
}

.deposit-selected-info {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #0e8345;
  font-weight: 500;
}
.deposit-selected-info i { font-size: 16px; }
.deposit-selected-info strong { color: #191b24; }

.deposit-unselected-info {
  color: #737687;
}

.deposit-ft-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.deposit-btn-cancel {
  background: transparent;
  border: none;
  color: #585f66;
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;
  padding: 10px 20px;
  cursor: pointer;
  border-radius: 8px;
  transition: background .12s, color .12s;
}
.deposit-btn-cancel:hover { background: #f2f3ff; color: #191b24; }

.deposit-btn-apply {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 24px;
  background: #0e8345;
  border: none;
  border-radius: 8px;
  color: #fff;
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 2px 6px rgba(14, 131, 69, 0.22);
  transition: background .15s, opacity .15s;
}

.deposit-btn-apply:hover:not(:disabled) {
  background: #097036;
}

.deposit-btn-apply:disabled {
  background: #c3c6d8;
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
