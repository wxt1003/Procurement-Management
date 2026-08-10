<script setup lang="ts">
import Button from 'primevue/button'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { customerTypeIcon, ledgerStatusLabel } from '../../domain/ledgerPresentation'

const {
  inlineLedger,
  inlineTx,
  inlineAccDebt,
  inlineAccPaid,
  openTxForm,
  onArchiveLedger,
  copyLedgerText,
  isSettledAmount,
} = useLedgerWorkspace()
</script>

<template>
        <section class="ip-overview">
          <div class="profile-summary-card">
          <div class="profile-identity-card">
            <div class="profile-identity-head">
              <div class="ledger-type-logo profile-logo" :class="`type-${inlineLedger!.type.toLowerCase()}`">
                <i :class="customerTypeIcon(inlineLedger!.type)"></i>
              </div>
              <div class="profile-info-wrap">
                <h2 class="profile-addr" :title="inlineLedger!.address">{{ inlineLedger!.address }}</h2>
                <button type="button" class="profile-cust" aria-label="复制客户姓名" @click="copyLedgerText(inlineLedger!.customer, '客户姓名')">
                  <i :class="customerTypeIcon(inlineLedger!.type)"></i>
                  <span>{{ inlineLedger!.customer }}</span>
                  <i class="ti ti-copy profile-cust-copy"></i>
                </button>
              </div>
              <span class="profile-status-pill" :class="inlineLedger!.status === 'ACTIVE' ? 'active' : 'archived'">
                <i :class="inlineLedger!.status === 'ACTIVE' ? 'ti ti-circle-check-filled' : 'ti ti-archive'"></i>
                {{ ledgerStatusLabel(inlineLedger!.status) }}
              </span>
            </div>

            <div class="profile-info-list">
              <button type="button" class="profile-info-row" aria-label="复制联系电话" :class="{ muted: !inlineLedger!.phone }"
                      @click="copyLedgerText(inlineLedger!.phone, '联系电话')">
                <span class="info-label"><i class="ti ti-phone"></i>联系电话</span>
                <span class="info-value">{{ inlineLedger!.phone || '暂无电话' }}</span>
                <i v-if="inlineLedger!.phone" class="ti ti-copy copy-icon"></i>
              </button>
              <div class="profile-info-row" :class="{ muted: !inlineLedger!.remark }">
                <span class="info-label"><i class="ti ti-notes"></i>账本备注</span>
                <span class="info-value">{{ inlineLedger!.remark || '暂无备注' }}</span>
              </div>
            </div>
          </div>

          <div class="profile-balance-card" :class="{ debt: inlineLedger!.total > 0, credit: inlineLedger!.total < 0, clear: inlineLedger!.total === 0 }">
            <div class="balance-heading">
              <span class="balance-label">{{ inlineLedger!.total < 0 ? '客户结余' : (inlineLedger!.total === 0 ? '账本已结清' : '当前欠款') }}</span>
              <span class="balance-records"><i class="ti ti-history"></i>{{ inlineTx.length }} 条流水</span>
            </div>
            <div class="balance-value num" :class="{ 'num-debt': inlineLedger!.total > 0, 'num-credit': inlineLedger!.total < 0, 'num-clear': inlineLedger!.total === 0 }">
              ¥{{ Math.abs(inlineLedger!.total).toLocaleString() }}
            </div>
            <div class="balance-last-tx">最近流水 {{ inlineLedger!.lastTx || '暂无记录' }}</div>

            <div class="balance-stats-list">
              <div class="balance-stat-item">
                <span class="label"><i class="ti ti-trending-up"></i>累计欠款</span>
                <span class="value num-debt">¥{{ inlineAccDebt.toLocaleString() }}</span>
              </div>
              <div class="balance-stat-item">
                <span class="label"><i class="ti ti-trending-down"></i>累计收款</span>
                <span class="value num-clear">¥{{ inlineAccPaid.toLocaleString() }}</span>
              </div>
            </div>
          </div>
          </div>

          <div class="profile-action-card">
            <div class="profile-action-heading">
              <span>快捷记账</span>
              <small>{{ inlineLedger!.status === 'ACTIVE' ? '记录本次往来' : '账本已归档' }}</small>
            </div>
            <div class="profile-actions">
              <Button v-if="inlineLedger!.status === 'ACTIVE'" icon="ti ti-receipt-2" label="记欠款" class="btn-debt" @click="openTxForm('DEBT')" />
              <Button v-if="inlineLedger!.status === 'ACTIVE'" icon="ti ti-cash" label="记收款" class="btn-paid" @click="openTxForm('PAYMENT')" />
              <span v-if="inlineLedger!.status === 'ACTIVE'" class="archive-action-wrap"
                    v-tooltip.top="isSettledAmount(inlineLedger!.total) ? '归档账本' : '账本余额归零后才可归档'">
                <Button icon="ti ti-archive" label="归档账本" severity="secondary" outlined class="btn-archive"
                        :disabled="!isSettledAmount(inlineLedger!.total)"
                        @click="onArchiveLedger" />
              </span>
              <span v-if="inlineLedger!.status === 'ARCHIVED'" class="profile-archived-note">
                <i class="ti ti-archive"></i>已归档
              </span>
            </div>
          </div>
        </section>
</template>

<style scoped>
.ip-overview {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 164px;
  gap: 12px;
  flex: 0 0 auto;
  padding: 8px 16px;
  border-bottom: 1px solid #e2e8f0;
  background: linear-gradient(180deg, #fff 0%, #f8fafc 100%);
}

.profile-summary-card,
.profile-action-card {
  min-width: 0;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
}
.profile-summary-card {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(220px, .8fr);
  overflow: hidden;
}
.profile-summary-card .profile-identity-card {
  min-width: 0;
  border: 0;
  border-radius: 0;
  background: #fff;
  box-shadow: none;
}
.profile-summary-card .profile-balance-card {
  min-width: 0;
  border-width: 0 0 0 1px;
  border-style: solid;
  border-radius: 0;
  box-shadow: none;
}

.profile-identity-card { padding: 8px 14px; }
.profile-identity-head {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto;
  align-items: center;
  gap: 11px;
}

.ledger-type-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid;
}
.ledger-type-logo i { font-size: 18px; }
.ledger-type-logo.type-company { color: #2563eb; background: #eff6ff; border-color: #bfdbfe; }
.ledger-type-logo.type-individual { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
.ledger-type-logo.type-retail { color: #b45309; background: #fffbeb; border-color: #fde68a; }
.ledger-type-logo.profile-logo {
  width: 42px;
  height: 42px;
  border-radius: 11px;
  box-shadow: none;
}
.ledger-type-logo.profile-logo i { font-size: 21px; }

.profile-info-wrap { display: flex; flex-direction: column; min-width: 0; gap: 1px; }
.profile-addr {
  overflow: hidden;
  margin: 1px 0 0;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.3;
  color: #172033;
  word-break: break-all;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-cust {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  width: fit-content;
  margin-top: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #64748b;
  font: 600 11.5px var(--font-sans);
  cursor: pointer;
}
.profile-cust i { font-size: 12px; color: #94a3b8; }
.profile-cust span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.profile-cust-copy { flex: 0 0 auto; opacity: 0; transition: opacity .15s ease; }
.profile-cust:hover { color: var(--pm-color-primary); }
.profile-cust:hover .profile-cust-copy { opacity: .65; }

.profile-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: flex-start;
  margin-top: 2px;
  padding: 4px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
}
.profile-status-pill i { font-size: 10px; }
.profile-status-pill.active { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
.profile-status-pill.archived { background: #f1f5f9; color: #64748b; border: 1px solid #e2e8f0; }

.profile-info-list {
  display: grid;
  gap: 3px;
  margin-top: 34px;
}
.profile-info-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 28px;
  padding: 4px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: #475569;
  font: 500 11.5px var(--font-sans);
  text-align: left;
}
button.profile-info-row {
  cursor: pointer;
  transition: border-color .15s ease, background .15s ease, color .15s ease;
}
button.profile-info-row:hover { background: transparent; color: var(--pm-color-primary); }
.profile-info-row .info-label {
  display: inline-flex;
  flex: 0 0 72px;
  align-items: center;
  gap: 5px;
  color: #7c8aa0;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.profile-info-row .info-label i { font-size: 12px; color: #94a3b8; }
.profile-info-row .info-value {
  flex: 1 1 0;
  min-width: 0;
  color: #475569;
  font-size: 11.5px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.profile-info-row .copy-icon { font-size: 10px; opacity: 0; transition: opacity .15s ease; }
.profile-info-row:hover .copy-icon { opacity: .65; }
.profile-info-row.muted .info-value { color: #a8b3c2; }

/* Balance Card */
.profile-balance-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 9px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.profile-balance-card.debt {
  border-color: #f7d4dc;
  background: linear-gradient(145deg, #fff 28%, #fff5f7 100%);
}
.profile-balance-card.credit {
  border-color: #d8e5f7;
  background: linear-gradient(145deg, #fff 28%, #f3f7fd 100%);
}
.profile-balance-card.clear {
  border-color: #cfe9de;
  background: linear-gradient(145deg, #fff 28%, #f1faf6 100%);
}
.profile-balance-card .balance-label {
  font-family: var(--font-sans);
  font-size: 10px;
  color: #64748b;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
.profile-balance-card.debt .balance-label { color: #e11d48; }
.profile-balance-card.credit .balance-label { color: var(--pm-color-primary); }
.profile-balance-card.clear .balance-label { color: #047857; }
.profile-balance-card .balance-value {
  margin-top: 5px;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 27px;
  line-height: 1.1;
  font-weight: 700;
  letter-spacing: -.025em;
}

.balance-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.balance-records {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #94a3b8;
  font-size: 11px;
  white-space: nowrap;
}
.balance-records i { font-size: 11px; }
.balance-last-tx { margin-top: 4px; color: #94a3b8; font-size: 11px; }
.balance-stats-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid rgba(226, 232, 240, 0.8);
}
.balance-stat-item {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  font-size: 11px;
}
.balance-stat-item .label { display: inline-flex; align-items: center; gap: 3px; color: #94a3b8; font-size: 11px; }
.balance-stat-item .label i { font-size: 10px; }
.balance-stat-item .value { max-width: 100%; overflow: hidden; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 12px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }

/* Action card */
.profile-action-card {
  display: flex;
  flex-direction: column;
  padding: 9px 12px;
}
.profile-action-heading { display: flex; flex-direction: column; gap: 2px; }
.profile-action-heading span { color: #334155; font-size: 11px; font-weight: 750; }
.profile-action-heading small { color: #94a3b8; font-size: 11px; }
.profile-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: auto;
  padding-top: 9px;
}
.profile-actions :deep(.p-button) {
  width: 100%;
  height: 30px;
  justify-content: center;
  border-radius: 7px;
  font-family: var(--font-sans);
  font-size: 10.5px;
  font-weight: 600;
}
.profile-actions :deep(.p-button-icon) { font-size: 12px; }
.profile-actions :deep(.p-button.btn-debt) {
  border-color: #d92d20 !important;
  background: #d92d20 !important;
  color: #fff !important;
  box-shadow: 0 2px 6px rgba(217, 45, 32, 0.22) !important;
}
.profile-actions :deep(.p-button.btn-debt:hover) {
  border-color: #b42318 !important;
  background: #b42318 !important;
  color: #fff !important;
}
.profile-actions :deep(.p-button.btn-paid) {
  border-color: #0e8345 !important;
  background: #0e8345 !important;
  color: #fff !important;
  box-shadow: 0 2px 6px rgba(14, 131, 69, 0.22) !important;
}
.profile-actions :deep(.p-button.btn-paid:hover) {
  border-color: #097036 !important;
  background: #097036 !important;
  color: #fff !important;
}
.profile-actions :deep(.p-button.btn-archive:not(:disabled)) {
  border-color: #d97706 !important;
  background: #d97706 !important;
  color: #fff !important;
  box-shadow: 0 2px 5px rgba(217, 119, 6, 0.2) !important;
}
.profile-actions :deep(.p-button.btn-archive:not(:disabled):hover) {
  border-color: #b45309 !important;
  background: #b45309 !important;
}
.profile-archived-note {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  color: #94a3b8;
  font-family: var(--font-sans);
  font-size: 10.5px;
  font-weight: 600;
  background: #f8fafc;
}

/* Number utilities */
.num { font-variant-numeric: tabular-nums; font-weight: 700; }
.num-debt { color: #e11d48; }
.num-clear { color: #047857; }
.num-credit { color: #2563eb; }

@media (max-width: 1420px) {
  .ip-overview { grid-template-columns: minmax(260px, 1.2fr) minmax(210px, .8fr); }
  .profile-summary-card { grid-column: 1 / -1; }
  .profile-action-card { grid-column: 1 / -1; flex-direction: row; align-items: center; gap: 14px; padding: 9px 12px; }
  .profile-action-heading { min-width: 110px; }
  .profile-actions { flex: 1; flex-direction: row; margin-top: 0; padding-top: 0; }
  .profile-actions :deep(.p-button),
  .profile-actions .archive-action-wrap { flex: 1; }
  .profile-actions .archive-action-wrap :deep(.p-button) { width: 100%; }
}

@media (max-width: 820px) {
  .ip-overview { grid-template-columns: minmax(0, 1fr); }
  .profile-summary-card { grid-column: 1; grid-template-columns: minmax(0, 1fr); }
  .profile-summary-card .profile-balance-card { border-width: 1px 0 0; }
  .profile-action-card { grid-column: 1; flex-direction: column; align-items: stretch; }
  .profile-action-heading { min-width: 0; }
  .profile-actions { flex-direction: column; }
}
</style>
