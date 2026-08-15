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
      <span class="kpi-lbl">待收总额 (Total Receivable)</span>
      <span class="kpi-val">{{ moneyText(props.totalReceivable) }}</span>
      <span class="kpi-sub">全部账本当前余额汇总</span>
      <i class="ti ti-trending-up"></i>
    </div>
    <div class="kpi-item c-warn">
      <span class="kpi-lbl">有欠款账本 (Debt Ledgers)</span>
      <span class="kpi-val">{{ props.debtLedgerCount }}</span>
      <span class="kpi-sub">当前需要跟进收款</span>
      <i class="ti ti-folder-exclamation"></i>
    </div>
    <div class="kpi-item c-primary">
      <span class="kpi-lbl">活跃账本 (Active Ledgers)</span>
      <span class="kpi-val">{{ props.activeLedgerCount }}</span>
      <span class="kpi-sub">当前处于记账状态</span>
      <i class="ti ti-books"></i>
    </div>
    <div class="kpi-item">
      <span class="kpi-lbl">流水总数 (Transactions)</span>
      <span class="kpi-val">{{ props.totalTxCount }}</span>
      <span class="kpi-sub">已记录欠款与收款</span>
      <i class="ti ti-arrows-exchange"></i>
    </div>
    <div class="kpi-item">
      <span class="kpi-lbl">客户结余 (Credit Ledgers)</span>
      <span class="kpi-val">{{ props.creditLedgerCount }}</span>
      <span class="kpi-sub">存在预收或多付款</span>
      <i class="ti ti-wallet"></i>
    </div>
  </div>
</template>

<style scoped>
.kpi-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 16px;
  padding: 0;
  border: 0;
  background: transparent;
}
.kpi-item {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-top-width: 2px;
  border-radius: var(--radius-lg, 12px);
  background: #fff;
  box-shadow: var(--shadow-card);
  transition: all .2s ease;
  color: var(--color-body, #605d52);
  font-family: inherit;
  text-align: left;
}
.kpi-item:hover { transform: translateY(-1px); box-shadow: var(--shadow-modal, 0 8px 18px rgba(32, 21, 21, .08)); }
.kpi-item i { align-self: flex-end; margin-top: -28px; color: var(--color-ink-faint, #b8b4a8); font-size: 24px; opacity: .6; }
.kpi-lbl {
  min-width: 0;
  color: var(--color-body-mid, #939084);
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: .05em;
  text-transform: uppercase;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-val {
  min-width: 0;
  color: var(--color-ink, #201515);
  font-family: var(--font-mono);
  font-size: 28px;
  line-height: 1.15;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-sub {
  color: var(--color-body-mid, #939084);
  font-family: inherit;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-item.c-danger { border-color: var(--status-danger-border, #fecaca); }
.kpi-item.c-danger i { color: var(--ledger-debt); opacity: .4; }
.kpi-item.c-danger .kpi-val { color: var(--ledger-debt); font-size: 28px; }
.kpi-item.c-warn { border-color: var(--status-warning-border, #f9e2af); }
.kpi-item.c-warn i { color: var(--status-warning-text, #b06000); opacity: .4; }
.kpi-item.c-warn .kpi-val { color: var(--color-ink, #201515); }
.kpi-item.c-primary { border-color: var(--color-primary, #ff4f00); }
.kpi-item.c-primary i { color: var(--ledger-primary); opacity: .4; }
.kpi-item.c-primary .kpi-val { color: var(--ledger-primary); }
.kpi-item:nth-child(4) { border-color: var(--color-border-subtle, #eae5d9); }
.kpi-item:nth-child(5) { border-color: var(--color-mute, #d8d3c5); }

@media (max-width: 1180px) {
  .kpi-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 820px) {
  .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
