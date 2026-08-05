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
  border: 1px solid rgba(148,163,184,.35);
  border-top-width: 2px;
  border-radius: 12px;
  background: rgba(255,255,255,.7);
  backdrop-filter: blur(8px);
  box-shadow: 0 1px 3px rgba(15, 23, 42, .04);
  transition: box-shadow .2s ease, transform .2s ease;
  color: #64748b;
  font-family: var(--font-sans);
  text-align: left;
}
.kpi-item:hover { transform: translateY(-1px); box-shadow: 0 8px 18px rgba(15, 23, 42, .08); }
.kpi-item i { align-self: flex-end; margin-top: -28px; color: #cbd5e1; font-size: 24px; opacity: .6; }
.kpi-lbl {
  min-width: 0;
  color: #64748b;
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: .05em;
  text-transform: uppercase;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-val {
  min-width: 0;
  color: #1e293b;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 28px;
  line-height: 1.15;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-sub {
  color: #94a3b8;
  font-family: var(--font-sans);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-item.c-danger { border-color: rgba(225,29,72,.5); }
.kpi-item.c-danger i { color: var(--ledger-debt); opacity: .4; }
.kpi-item.c-danger .kpi-val { color: var(--ledger-debt); font-size: 28px; }
.kpi-item.c-warn { border-color: rgba(245,158,11,.55); }
.kpi-item.c-warn i { color: #f59e0b; opacity: .4; }
.kpi-item.c-warn .kpi-val { color: #1e293b; }
.kpi-item.c-primary { border-color: rgba(37,99,235,.5); }
.kpi-item.c-primary i { color: var(--ledger-primary); opacity: .4; }
.kpi-item.c-primary .kpi-val { color: var(--ledger-primary); }
.kpi-item:nth-child(4) { border-color: rgba(100,116,139,.42); }
.kpi-item:nth-child(5) { border-color: rgba(59,130,246,.45); }

@media (max-width: 1180px) {
  .kpi-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 820px) {
  .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
