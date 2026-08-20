<script setup lang="ts">
const props = defineProps<{
  totalReceivable: number
  debtLedgerCount: number
  activeLedgerCount: number
  totalTxCount: number
  creditLedgerCount: number
}>()

function moneyText(value: number) {
  const amount = Number(value || 0)
  return amount < 0 ? `结余 ¥${Math.abs(amount).toLocaleString()}` : `¥${amount.toLocaleString()}`
}
</script>

<template>
  <div class="kpi-row">
    <div class="kpi-item c-danger">
      <div class="kpi-head">
        <span class="kpi-lbl">待收总额</span>
        <i class="ti ti-trending-up"></i>
      </div>
      <span class="kpi-val">{{ moneyText(props.totalReceivable) }}</span>
      <span class="kpi-sub">全部账本当前余额汇总</span>
    </div>
    <div class="kpi-item c-warn">
      <div class="kpi-head">
        <span class="kpi-lbl">有欠款账本</span>
        <i class="ti ti-folder-exclamation"></i>
      </div>
      <span class="kpi-val">{{ props.debtLedgerCount }}</span>
      <span class="kpi-sub">当前需要跟进收款</span>
    </div>
    <div class="kpi-item c-primary">
      <div class="kpi-head">
        <span class="kpi-lbl">活跃账本</span>
        <i class="ti ti-books"></i>
      </div>
      <span class="kpi-val">{{ props.activeLedgerCount }}</span>
      <span class="kpi-sub">当前处于记账状态</span>
    </div>
    <div class="kpi-item">
      <div class="kpi-head">
        <span class="kpi-lbl">流水总数</span>
        <i class="ti ti-arrows-exchange"></i>
      </div>
      <span class="kpi-val">{{ props.totalTxCount }}</span>
      <span class="kpi-sub">已记录欠款与收款</span>
    </div>
    <div class="kpi-item">
      <div class="kpi-head">
        <span class="kpi-lbl">客户结余</span>
        <i class="ti ti-wallet"></i>
      </div>
      <span class="kpi-val">{{ props.creditLedgerCount }}</span>
      <span class="kpi-sub">存在预收或多付款</span>
    </div>
  </div>
</template>

<style scoped>
.kpi-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  align-items: stretch;
}
.kpi-item {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 124px;
  min-height: 124px;
  box-sizing: border-box;
  padding: 12px 14px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card);
  transition: border-color 120ms ease, box-shadow 120ms ease;
  color: var(--fui-text-1, #242424);
  text-align: left;
}
.kpi-item:hover {
  border-color: var(--fui-stroke-1, #D1D1D1);
  box-shadow: var(--fui-shadow-flyout);
}
.kpi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.kpi-lbl {
  min-width: 0;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-head i {
  color: var(--fui-text-3, #616161);
  font-size: 16px;
}
.kpi-val {
  min-width: 0;
  color: var(--fui-text-1, #242424);
  font-family: var(--fui-font-number, monospace);
  font-size: 20px;
  line-height: 24px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-sub {
  color: var(--fui-text-3, #616161);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-item.c-danger .kpi-head i,
.kpi-item.c-danger .kpi-val { color: var(--fui-danger-fg, #BC1010); }
.kpi-item.c-warn .kpi-head i,
.kpi-item.c-warn .kpi-val { color: var(--fui-warning-fg, #835B00); }
.kpi-item.c-primary .kpi-head i,
.kpi-item.c-primary .kpi-val { color: var(--fui-brand, #0F6CBD); }

@media (max-width: 1180px) {
  .kpi-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 820px) {
  .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
