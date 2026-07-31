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
    :style="{ width: '760px', maxWidth: 'calc(100vw - 32px)', height: 'min(640px, calc(100vh - 32px))' }"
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
          <div class="deposit-picker-order">
            <strong>{{ row.orderNo }}</strong>
          </div>
          <div class="deposit-picker-main">
            <strong>{{ row.address || '未填写地址' }}</strong>
            <span>{{ row.contact || '未填写联系人' }}<template v-if="row.contactPhone"> · {{ row.contactPhone }}</template></span>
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
:global(.deposit-picker-dialog.p-dialog) { display: flex; max-height: calc(100vh - 32px); flex-direction: column; overflow: hidden; border: 1px solid #dbe5f1; border-radius: 16px; background: #fff; box-shadow: 0 24px 68px rgba(15, 23, 42, .22); }
:global(.deposit-picker-dialog .p-dialog-header) { flex: 0 0 auto; padding: 18px 20px 16px; border-bottom: 1px solid #e5edf7; background: linear-gradient(135deg, #f9fbff 0%, #fff 58%, #f7fbff 100%); }
:global(.deposit-picker-dialog .p-dialog-content) { display: flex; flex: 1 1 auto; min-height: 0; overflow: hidden; padding: 16px 20px; background: #fbfcff; }
:global(.deposit-picker-dialog .p-dialog-footer) { flex: 0 0 auto; display: flex; justify-content: flex-end; gap: 8px; padding: 13px 20px; border-top: 1px solid #e5edf7; background: #fff; }
.deposit-picker-header { display: flex; align-items: center; gap: 12px; }
.deposit-picker-icon { width: 42px; height: 42px; display: grid; place-items: center; flex: 0 0 auto; border: 1px solid #cdddf5; border-radius: 13px; background: linear-gradient(145deg, #eaf2ff, #f5f8ff); color: #2860ad; font-size: 21px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .9); }
.deposit-picker-title { color: #132744; font-size: 16px; font-weight: 850; letter-spacing: .01em; }
.deposit-picker-sub { margin-top: 4px; color: #8190a3; font-size: 12px; }
.deposit-picker-body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 14px; min-height: 0; width: 100%; }
.deposit-picker-search { position: relative; display: flex; align-items: center; flex: 0 0 auto; }
.deposit-picker-search i { position: absolute; left: 13px; z-index: 1; color: #7890ae; font-size: 15px; pointer-events: none; }
.deposit-picker-search :deep(.p-inputtext) { width: 100%; height: 40px; padding-left: 39px; border: 1px solid #d8e3ef; border-radius: 10px; background: #fff; color: #263b58; box-shadow: 0 1px 2px rgba(15, 23, 42, .03); }
.deposit-picker-search :deep(.p-inputtext:focus) { border-color: #7da7df; box-shadow: 0 0 0 3px rgba(70, 122, 190, .12); }
.pv-empty { display: flex; flex: 1 1 auto; align-items: center; justify-content: center; flex-direction: column; min-height: 0; gap: 9px; padding: 40px; border: 1px dashed #d5e0ed; border-radius: 12px; background: #fff; color: #8a99ab; font-family: var(--font-sans); font-size: 13px; text-align: center; }
.pv-empty i { font-size: 34px; color: #b3c2d3; }
.pv-empty p { margin: 0; }
.deposit-picker-list { display: flex; flex: 1 1 auto; flex-direction: column; gap: 9px; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 2px 6px 2px 2px; }
.deposit-picker-list::-webkit-scrollbar { width: 6px; }
.deposit-picker-list::-webkit-scrollbar-thumb { border-radius: 999px; background: #c4d2e2; }
.deposit-picker-list::-webkit-scrollbar-thumb:hover { background: #9fb5cb; }
.deposit-picker-list::-webkit-scrollbar-track { background: transparent; }
.deposit-picker-row { width: 100%; display: grid; grid-template-columns: minmax(128px, .72fr) minmax(0, 1.45fr) 110px 130px; gap: 14px; align-items: center; padding: 13px 14px; border: 1px solid #dfe7f1; border-radius: 12px; background: #fff; color: inherit; font-family: inherit; text-align: left; cursor: pointer; box-shadow: 0 1px 2px rgba(15, 23, 42, .025); transition: transform .14s ease, border-color .14s ease, background .14s ease, box-shadow .14s ease; }
.deposit-picker-row:hover { transform: translateY(-1px); border-color: #aac8eb; background: #fafdff; box-shadow: 0 7px 17px rgba(33, 79, 137, .09); }
.deposit-picker-row.selected { border-color: #6d9ed7; background: linear-gradient(90deg, #f1f7ff, #fff); box-shadow: 0 0 0 3px rgba(83, 137, 207, .13); }
.deposit-picker-order,.deposit-picker-main,.deposit-picker-meta { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.deposit-picker-order strong { overflow: hidden; color: #45658d; font-size: 13px; font-weight: 800; letter-spacing: .02em; text-overflow: ellipsis; white-space: nowrap; }
.deposit-picker-main strong { overflow: hidden; color: #162e4d; font-size: 13px; font-weight: 850; text-overflow: ellipsis; white-space: nowrap; }
.deposit-picker-main span,.deposit-picker-meta span { min-width: 0; overflow: hidden; color: #78899d; font-size: 12px; font-style: normal; text-overflow: ellipsis; white-space: nowrap; }
.deposit-picker-meta { padding-left: 13px; border-left: 1px solid #e6edf5; }
.deposit-picker-amount { color: #087a58; font-size: 16px; font-weight: 850; font-variant-numeric: tabular-nums; letter-spacing: .01em; text-align: right; white-space: nowrap; }
@media (max-width: 680px) {
  :global(.deposit-picker-dialog .p-dialog-header),:global(.deposit-picker-dialog .p-dialog-content),:global(.deposit-picker-dialog .p-dialog-footer) { padding-left: 14px; padding-right: 14px; }
  .deposit-picker-row { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; }
  .deposit-picker-order { grid-column: 1; }
  .deposit-picker-main { grid-column: 1; }
  .deposit-picker-meta { display: none; }
  .deposit-picker-amount { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
}
</style>
