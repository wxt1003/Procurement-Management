<script setup lang="ts">
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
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
  return Number(value || 0).toLocaleString()
}
</script>

<template>
  <Dialog
    :visible="props.visible"
    @update:visible="v => { if (!v) emit('close') }"
    modal
    class="deposit-picker-dialog"
    :style="{ width: '760px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
  >
    <template #header>
      <div class="deposit-picker-header">
        <div class="deposit-picker-icon"><i class="ti ti-coins"></i></div>
        <div>
          <div class="deposit-picker-title">选择待抵扣定金</div>
          <div class="deposit-picker-sub">优先显示与当前账本地址、联系人匹配的定金</div>
        </div>
      </div>
    </template>

    <div class="deposit-picker-body">
      <div class="deposit-picker-search">
        <i class="ti ti-search"></i>
        <InputText :model-value="props.search" placeholder="搜索订单号、地址、联系人、电话、方式..." @update:model-value="emit('update:search', String($event ?? ''))" />
      </div>
      <div v-if="props.loading" class="pv-empty">
        <i class="ti ti-loader-2 spin"></i>
        <p>正在加载定金列表</p>
      </div>
      <div v-else-if="props.rows.length === 0" class="pv-empty">
        <i class="ti ti-coins"></i>
        <p>{{ props.search.trim() ? '没有匹配的待抵扣定金' : '暂无待抵扣定金' }}</p>
      </div>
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
          <div class="deposit-picker-main">
            <strong>{{ row.orderNo }}</strong>
            <span>{{ row.address || '未填写地址' }}</span>
            <em>{{ row.contact || '未填写联系人' }} {{ row.contactPhone || '' }}</em>
          </div>
          <div class="deposit-picker-meta">
            <span>{{ row.paymentMethod || '未填写方式' }}</span>
            <span>{{ row.date }}</span>
          </div>
          <div class="deposit-picker-amount">¥{{ amountText(row.depositAmount) }}</div>
        </button>
      </div>
    </div>

    <template #footer>
      <Button label="取消" severity="secondary" text @click="emit('close')" />
      <Button label="填入收款" icon="ti ti-check" :disabled="!props.selected" @click="emit('apply')" />
    </template>
  </Dialog>
</template>

<style scoped>
.deposit-picker-header { display: flex; align-items: center; gap: 12px; }
.deposit-picker-icon { width: 38px; height: 38px; display: grid; place-items: center; border-radius: 12px; background: #eef2ff; color: #4f46e5; font-size: 20px; }
.deposit-picker-title { color: #0f172a; font-size: 15px; font-weight: 850; }
.deposit-picker-sub { margin-top: 3px; color: #94a3b8; font-size: 12px; }
.deposit-picker-body { display: flex; flex-direction: column; gap: 12px; padding: 4px 0; }
.deposit-picker-search { position: relative; display: flex; align-items: center; }
.deposit-picker-search i { position: absolute; left: 10px; color: #94a3b8; z-index: 1; }
.deposit-picker-search :deep(.p-inputtext) { width: 100%; padding-left: 32px; }
.pv-empty { padding: 40px; text-align: center; color: #94a3b8; font-family: var(--font-sans); font-size: 13px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.pv-empty i { font-size: 32px; color: #cbd5e1; }
.pv-empty p { margin: 0; }
.deposit-picker-list { display: flex; flex-direction: column; gap: 8px; }
.deposit-picker-row {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 130px 130px;
  gap: 14px;
  align-items: center;
  padding: 12px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.deposit-picker-row:hover,
.deposit-picker-row.selected { border-color: #93c5fd; background: #f8faff; box-shadow: 0 0 0 2px rgba(59, 130, 246, .08); }
.deposit-picker-main,
.deposit-picker-meta { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.deposit-picker-main strong { color: #0f172a; font-size: 13px; font-weight: 800; }
.deposit-picker-main span,
.deposit-picker-main em,
.deposit-picker-meta span { min-width: 0; color: #64748b; font-size: 12px; font-style: normal; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.deposit-picker-amount { color: #047857; font-size: 16px; font-weight: 850; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
</style>
