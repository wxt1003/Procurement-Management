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
.pv-empty { padding: 40px; text-align: center; color: #94a3b8; font-family: var(--font-sans); font-size: 13px; display: flex; flex-direction: column; align-items: center; gap: 8px; }

.ip-main-ledger {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
}

/* Ledger Header */
.ledger-header {
  display: flex;
  flex: 0 0 auto;
  min-height: 54px;
  justify-content: space-between;
  align-items: center;
  padding: 10px 18px;
  border-bottom: 1px solid #e2e8f0;
  background: #fff;
}
.ledger-header .header-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ledger-header .header-title-wrap > div { min-width: 0; }
.ledger-header h3 {
  margin: 0;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 14px;
  font-weight: 700;
  color: #172033;
}
.ledger-header p { margin: 2px 0 0; color: #94a3b8; font-size: 11px; }
.ledger-header .record-count {
  padding: 2px 7px;
  font-family: var(--font-sans);
  font-size: 11px;
  color: var(--pm-color-primary);
  font-weight: 600;
  background: rgba(37,99,235,.05);
  border-radius: 999px;
  border: 1px solid rgba(37,99,235,.1);
}
.ledger-header .pdf-export-btn {
  height: 29px;
  padding: 0 10px;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
}

/* Transaction body */
.ip-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 16px 16px;
  background: #fbfcfe;
}
.ip-body::-webkit-scrollbar { width: 4px; }
.ip-body::-webkit-scrollbar-thumb { border-radius: 999px; background: #cbd5e1; }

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
  background: #e1e7ef;
}
.ip-month {
  position: relative;
  z-index: 1;
  padding: 12px 0 7px 74px;
  border: 0;
  background: transparent;
  font-family: var(--font-sans);
  font-size: 10.5px;
  font-weight: 600;
  color: #7c8aa0;
  letter-spacing: .06em;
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
  transition: all .2s ease;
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
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 11.5px;
  font-weight: 500;
  color: #64748b;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}
.tx-dot {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  border: 2px solid #fff;
  box-shadow: 0 0 0 2px #cbd5e1;
  background: #94a3b8;
  flex-shrink: 0;
}
.ip-tx.tx-debt .tx-dot { background: #e11d48; box-shadow: 0 0 0 2px #e11d48; }
.ip-tx.tx-paid .tx-dot { background: #047857; box-shadow: 0 0 0 2px #047857; }

.tx-content {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 62px;
  display: flex;
  align-items: center;
  gap: 14px;
  margin: 0;
  padding: 11px 70px 11px 9px;
  border: 0;
  border-bottom: 1px solid #e8edf3;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  transition: background .16s ease, border-color .16s ease;
}
.ip-tx:hover .tx-content {
  margin-left: 0;
  padding-left: 9px;
  border-color: #d9e2ed;
  border-radius: 6px;
  background: linear-gradient(90deg, rgba(240, 245, 251, .8) 0%, rgba(248, 250, 252, .35) 72%, transparent 100%);
  box-shadow: none;
  transform: none;
}

.tx-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; padding-left: 0; padding-top: 1px; }
.tx-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.tx-type {
  display: inline-flex;
  align-items: center;
  order: 0;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  font-family: var(--font-sans);
  font-size: 10.5px;
  font-weight: 700;
  white-space: nowrap;
}
.tx-debt .tx-type { color: #e11d48; background: #fef2f2; border: 1px solid #fecdd3; }
.tx-paid .tx-type { color: #047857; background: #ecfdf5; border: 1px solid #d1fae5; }
.tx-sync-source { padding: 2px 6px; border: 1px solid #bfdbfe; border-radius: 999px; background: #eff6ff; color: #1d4ed8; font-size: 10.5px; font-weight: 750; white-space: nowrap; }
.tx-meta { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 13px; font-weight: 700; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx-sub { min-width: 0; display: flex; }
.tx-remark { font-family: var(--font-sans); font-size: 12px; line-height: 1.4; color: #475569; min-width: 0;
             white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tx-empty { color: #cbd5e1; font-size: 11.5px; }

.tx-money { width: 110px; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex-shrink: 0; }
.tx-amount { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14.5px; line-height: 1.2; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tx-balance { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 11px; color: #64748b; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }

.tx-actions {
  position: absolute;
  top: 50%;
  right: 5px;
  width: 58px;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
  transition: opacity .2s ease;
  flex-shrink: 0;
  transform: translateY(-50%);
}
.ip-tx:hover .tx-actions { opacity: 1; pointer-events: auto; }
.tx-action {
  width: 27px;
  height: 27px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #2563eb;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: none;
  transition: all .2s ease;
}
.tx-action:hover { background: #eff6ff; transform: none; border-color: transparent; box-shadow: none; }
.tx-action.danger:hover { background: #fef2f2; color: #e11d48; border-color: transparent; }
.tx-action i { font-size: 13px; }

.ip-timeline-end {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 14px;
  padding-top: 7px;
  color: #94a3b8;
  font-family: var(--font-sans);
  font-size: 11px;
  font-style: italic;
}
.ip-timeline-end span {
  width: 8px;
  height: 8px;
  margin-left: 52.5px;
  border-radius: 50%;
  border: 1px solid #cbd5e1;
  background: #fff;
  flex-shrink: 0;
}

/* Number utilities */
.num { font-variant-numeric: tabular-nums; font-weight: 700; }
.num-debt { color: #e11d48; }
.num-clear { color: #047857; }

@media (max-width: 820px) {
  .ip-main-ledger { overflow: visible; }
}
</style>
