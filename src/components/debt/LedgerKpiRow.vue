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
  gap: 10px;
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
  height: 128px;
  min-height: 128px;
  box-sizing: border-box;
  padding: 12px 14px;
  border: 1px solid var(--border, #E5E7EB);
  border-radius: 6px;
  background: #FFFFFF;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: transform 120ms ease, box-shadow 120ms ease;
  color: var(--text-primary, #111827);
  text-align: left;
}
.kpi-item:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
}
.kpi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.kpi-lbl {
  min-width: 0;
  color: var(--text-secondary, #6B7280);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-head i {
  color: var(--text-muted, #9CA3AF);
  font-size: 16px;
}
.kpi-val {
  min-width: 0;
  color: var(--text-primary, #111827);
  font-family: var(--font-mono, monospace);
  font-size: 20px;
  line-height: 24px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-sub {
  color: var(--text-tertiary, #9CA3AF);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-item.c-danger .kpi-head i { color: #DC2626; }
.kpi-item.c-danger .kpi-val { color: #DC2626; }
.kpi-item.c-warn .kpi-head i { color: #D97706; }
.kpi-item.c-warn .kpi-val { color: #D97706; }
.kpi-item.c-primary .kpi-head i { color: #2563EB; }
.kpi-item.c-primary .kpi-val { color: #2563EB; }

@media (max-width: 1180px) {
  .kpi-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 820px) {
  .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
