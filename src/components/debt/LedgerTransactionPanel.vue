<script setup lang="ts">
import Button from 'primevue/button'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { debtTransactionAmountText, debtTransactionAmountClass, debtTransactionMetaText } from '../../domain/ledgerPresentation'

const {
  inlineLedger,
  inlineTx,
  inlineGroupedTx,
  openEditTx,
  onDeleteTx,
  exportCurrentLedgerStatement,
} = useLedgerWorkspace()
</script>

<template>
        <!-- Right Sub-column: Ledger Transaction History -->
        <div class="ip-main-ledger">
          <div class="ledger-header">
            <div class="header-title-wrap">
              <div>
                <h3>账目流水</h3>
                <p>按时间查看该地址的欠款与收款记录</p>
              </div>
              <span class="record-count">{{ inlineTx.length }} 条记录</span>
            </div>
            <div class="header-actions">
              <Button icon="ti ti-file-type-pdf" label="打印对账单" severity="secondary" outlined class="pdf-export-btn" @click="exportCurrentLedgerStatement()" />
            </div>
          </div>

      <div class="ip-body">

        <div class="ip-timeline">
          <template v-for="g in inlineGroupedTx" :key="g.month">
            <div class="ip-month">{{ g.month }}</div>
            <div v-for="tx in g.items" :key="tx.id"
                 class="ip-tx" :class="tx.type === 'DEBT' ? 'tx-debt' : 'tx-paid'">
              <div class="tx-time">
                <span class="tx-date">{{ tx.date.slice(5) }}</span>
                <span class="tx-dot"></span>
              </div>
              <div class="tx-content">
                <div class="tx-main">
                  <div class="tx-line">
                    <span class="tx-meta">{{ debtTransactionMetaText(tx) }}</span>
                    <span class="tx-type">{{ tx.type === 'DEBT' ? '欠款' : '收款' }}</span>
                    <span v-if="tx.sourceType === 'ACCOUNT_ENTRY'" class="tx-sync-source">资金流水同步</span>
                    <span v-else-if="tx.sourceType === 'ACCOUNT_PAYMENT_REMINDER'" class="tx-sync-source">流水记录同步</span>
                  </div>
                  <div class="tx-sub">
                    <span v-if="tx.remark" class="tx-remark" :title="tx.remark">{{ tx.remark }}</span>
                    <span v-else class="tx-remark tx-empty">无备注</span>
                  </div>
                </div>
                <div class="tx-money">
                  <span class="tx-amount num" :class="debtTransactionAmountClass(tx)">{{ debtTransactionAmountText(tx) }}</span>
                  <span class="tx-balance">{{ tx.balance < 0 ? '结余 ¥' + Math.abs(tx.balance).toLocaleString() : '余额 ¥' + tx.balance.toLocaleString() }}</span>
                </div>
                <div v-if="inlineLedger!.status === 'ACTIVE' && tx.sourceType !== 'ACCOUNT_ENTRY'" class="tx-actions">
                  <button type="button" class="tx-action" title="编辑" aria-label="编辑流水" @click="openEditTx(tx)"><i class="ti ti-pencil"></i></button>
                  <button type="button" class="tx-action danger" title="删除" aria-label="删除流水" @click="onDeleteTx(tx)"><i class="ti ti-trash"></i></button>
                </div>
              </div>
            </div>
          </template>
          <div v-if="inlineTx.length" class="ip-timeline-end">
            <span></span>账本创建于 {{ inlineLedger!.createdAt }}
          </div>
          <div v-else class="pv-empty">暂无流水</div>
        </div>
      </div>
        </div>
</template>

<style scoped>
.pv-empty { padding: 40px; text-align: center; color: var(--text-tertiary, #868C98); font-family: var(--font-ui); font-size: 13px; display: flex; flex-direction: column; align-items: center; gap: 8px; }

.ip-main-ledger {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--fui-neutral-bg-1, #FFFFFF);
}

/* Ledger Header */
.ledger-header {
  display: flex;
  flex: 0 0 auto;
  min-height: 54px;
  justify-content: space-between;
  align-items: center;
  padding: 10px 18px;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  background: var(--fui-neutral-bg-1, #FFFFFF);
}
.ledger-header .header-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ledger-header .header-title-wrap > div { min-width: 0; }
.ledger-header h3 {
  margin: 0;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary, #272835);
}
.ledger-header p { margin: 2px 0 0; color: var(--text-secondary, #525866); font-size: 12px; }
.ledger-header .record-count {
  padding: 2px 7px;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--fui-brand, #0F6CBD);
  font-weight: 500;
  background: var(--fui-brand-subtle, #EBF3FC);
  border-radius: var(--fui-radius-full, 9999px);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
}
.ledger-header .pdf-export-btn {
  height: 29px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
}
.ledger-header :deep(.pdf-export-btn.p-button) {
  border-color: var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
  box-shadow: none;
}
.ledger-header :deep(.pdf-export-btn.p-button:hover) {
  border-color: var(--fui-text-3, #616161);
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
  color: var(--fui-text-1, #242424);
}

/* Transaction body */
.ip-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 16px 16px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
}
.ip-body::-webkit-scrollbar { width: 4px; }
.ip-body::-webkit-scrollbar-thumb { border-radius: 999px; background: var(--color-mute, #d8d3c5); }

/* Transaction timeline */
.ip-timeline {
  position: relative;
  padding: 0 2px 8px;
}
.ip-timeline::before {
  content: '';
  position: absolute;
  left: 56px;
  top: 36px;
  bottom: 16px;
  width: 1px;
  background: var(--color-border-subtle, #eae5d9);
}
.ip-month {
  position: relative;
  z-index: 1;
  padding: 12px 0 7px 74px;
  border: 0;
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary, #525866);
  letter-spacing: 0;
}
.ip-tx {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-height: 62px;
  padding: 0;
  border-bottom: 0;
}
.ip-tx:hover { background: transparent; }
.ip-tx::before { display: none; }
.ip-tx::after { display: none; }

.tx-time {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 7.5px;
  width: 61.5px;
  padding-top: 15px;
  flex-shrink: 0;
  z-index: 0;
}
.tx-date {
  position: static;
  display: block;
  width: 44px;
  margin-bottom: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 400;
  color: var(--color-body-mid, #525252);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}
.tx-dot {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  border: 2px solid var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: 0 0 0 2px var(--color-mute, #d8d3c5);
  background: var(--color-body-mid, #525252);
  flex-shrink: 0;
}
.ip-tx.tx-debt .tx-dot { background: var(--status-danger-solid, #dc2626); box-shadow: 0 0 0 2px var(--status-danger-solid, #dc2626); }
.ip-tx.tx-paid .tx-dot { background: var(--status-success-solid, #16a34a); box-shadow: 0 0 0 2px var(--status-success-solid, #16a34a); }

.tx-content {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 62px;
  display: flex;
  align-items: center;
  gap: 14px;
  margin: 0;
  padding: 11px 12px 11px 9px;
  border: 0;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
  background: transparent;
  z-index: 0;
  transform: scale(1);
  transition: transform .1s cubic-bezier(0.9, 0.1, 1, 0.2);
}
/* ═══ Card surface pseudo-element — never touches layout ═══ */
.tx-content::before {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card);
  border: 1px solid var(--color-border-subtle, #eae5d9);
  opacity: 0;
  z-index: -1;
  pointer-events: none;
  transition: opacity .1s cubic-bezier(0.9, 0.1, 1, 0.2);
}
.ip-tx:hover .tx-content {
  transform: scale(1.015);
  transition: transform .12s cubic-bezier(0.1, 0.9, 0.2, 1);
}
.ip-tx:hover .tx-content::before {
  opacity: 1;
  transition: opacity .12s cubic-bezier(0.1, 0.9, 0.2, 1);
}

.tx-side {
  width: 62px;
  min-width: 62px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding-top: 1px;
}

.tx-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; padding-left: 0; padding-top: 1px; }
.tx-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.tx-type {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--radius-pill, 9999px);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
.tx-debt .tx-type { color: var(--status-danger-solid, #dc2626); background: var(--status-danger-bg, #fef2f2); border: 1px solid var(--status-danger-border, #fecaca); }
.tx-paid .tx-type { color: var(--status-success-solid, #16a34a); background: var(--status-success-bg, #f0fdf4); border: 1px solid var(--status-success-border, #bbf7d0); }
.tx-sync-source { padding: 2px 6px; border: 1px solid var(--status-info-border, #bfdbfe); border-radius: var(--radius-pill, 9999px); background: var(--status-info-bg, #eff6ff); color: var(--status-info-text, #1e40af); font-size: 11px; font-weight: 500; white-space: nowrap; }
.tx-meta { font-family: inherit; font-size: 13px; font-weight: 600; color: var(--text-primary, #272835); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx-sub { min-width: 0; display: flex; }
.tx-remark { font-family: inherit; font-size: 12px; line-height: 1.4; color: var(--text-secondary, #525866); min-width: 0;
             white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx-empty { color: var(--text-tertiary, #868C98); font-size: 12px; }

.tx-money { width: 110px; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex-shrink: 0; }
.tx-amount { font-family: var(--font-mono); font-size: 15px; line-height: 1.2; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tx-balance { font-family: var(--font-mono); font-size: 12px; color: var(--color-body-mid, #525252); font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }

.tx-actions {
  width: 58px;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  flex-shrink: 0;
  opacity: 0;
  pointer-events: none;
  transition: opacity .12s cubic-bezier(0.9, 0.1, 1, 0.2);
}
.ip-tx:hover .tx-actions {
  opacity: 1;
  pointer-events: auto;
  transition: opacity .15s cubic-bezier(0.1, 0.9, 0.2, 1);
}
.tx-action {
  width: 27px;
  height: 27px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  color: var(--fui-brand, #0F6CBD);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: none;
  transition:
    background .1s cubic-bezier(0.9, 0.1, 1, 0.2),
    color .1s cubic-bezier(0.9, 0.1, 1, 0.2),
    border-color .1s cubic-bezier(0.9, 0.1, 1, 0.2);
}
.tx-action:hover { background: var(--fui-brand-subtle, #EBF3FC); border-color: var(--fui-brand-border, #B4D6FA); box-shadow: none; }
.tx-action.danger:hover { background: var(--status-danger-bg, #fef2f2); color: var(--status-danger-solid, #dc2626); border-color: transparent; }
.tx-action i { font-size: 13px; }

.ip-timeline-end {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 14px;
  padding-top: 7px;
  color: var(--color-body-mid, #525252);
  font-family: inherit;
  font-size: 12px;
  font-style: italic;
}
.ip-timeline-end span {
  width: 8px;
  height: 8px;
  margin-left: 52.5px;
  border-radius: 50%;
  border: 1px solid var(--color-mute, #d8d3c5);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  flex-shrink: 0;
}

/* Number utilities */
.num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-weight: 600; }
.num-debt { color: var(--status-danger-solid, #dc2626); }
.num-clear { color: var(--status-success-solid, #16a34a); }

@media (max-width: 820px) {
  .ip-main-ledger { overflow: visible; }
}
</style>
