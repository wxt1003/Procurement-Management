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
            <FluentIcon :name="customerTypeIcon(inlineLedger!.type)" :size="16" />
          </div>
          <div class="profile-info-wrap">
            <h2 class="profile-addr" :title="inlineLedger!.address">{{ inlineLedger!.address }}</h2>
            <button type="button" class="profile-cust" aria-label="复制客户姓名" @click="copyLedgerText(inlineLedger!.customer, '客户姓名')">
              <FluentIcon :name="customerTypeIcon(inlineLedger!.type)" :size="12" />
              <span>{{ inlineLedger!.customer }}</span>
              <FluentIcon name="copy" :size="10" class="profile-cust-copy" />
            </button>
          </div>
          <span class="profile-status-pill" :class="inlineLedger!.status === 'ACTIVE' ? 'active' : 'archived'">
            <FluentIcon :name="inlineLedger!.status === 'ACTIVE' ? 'checkmark-circle' : 'archive'" :filled="inlineLedger!.status === 'ACTIVE'" :size="12" />
            {{ ledgerStatusLabel(inlineLedger!.status) }}
          </span>
        </div>

        <div class="profile-info-list">
          <button type="button" class="profile-info-row" aria-label="复制联系电话" :class="{ muted: !inlineLedger!.phone }"
                  @click="copyLedgerText(inlineLedger!.phone, '联系电话')">
            <span class="info-label"><FluentIcon name="phone" :size="12" />联系电话</span>
            <span class="info-value">{{ inlineLedger!.phone || '暂无电话' }}</span>
            <FluentIcon v-if="inlineLedger!.phone" name="copy" :size="10" class="copy-icon" />
          </button>
          <div class="profile-info-row" :class="{ muted: !inlineLedger!.remark }">
            <span class="info-label"><FluentIcon name="note" :size="12" />账本备注</span>
            <span class="info-value">{{ inlineLedger!.remark || '暂无备注' }}</span>
          </div>
        </div>
      </div>

      <div class="profile-balance-card" :class="{ debt: inlineLedger!.total > 0, credit: inlineLedger!.total < 0, clear: inlineLedger!.total === 0 }">
        <div class="balance-heading">
          <span class="balance-label">{{ inlineLedger!.total < 0 ? '客户结余' : (inlineLedger!.total === 0 ? '账本已结清' : '当前欠款') }}</span>
          <span class="balance-records"><FluentIcon name="history" :size="12" />{{ inlineTx.length }} 条流水</span>
        </div>
        <div class="balance-value num" :class="{ 'num-debt': inlineLedger!.total > 0, 'num-credit': inlineLedger!.total < 0, 'num-clear': inlineLedger!.total === 0 }">
          ¥{{ Math.abs(inlineLedger!.total).toLocaleString() }}
        </div>
        <div class="balance-last-tx">最近流水 {{ inlineLedger!.lastTx || '暂无记录' }}</div>

        <div class="balance-stats-list">
          <div class="balance-stat-item">
            <span class="label"><FluentIcon name="trending-up" :size="12" />累计欠款</span>
            <span class="value num-debt">¥{{ inlineAccDebt.toLocaleString() }}</span>
          </div>
          <div class="balance-stat-item">
            <span class="label"><FluentIcon name="trending-down" :size="12" />累计收款</span>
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
        <Button v-if="inlineLedger!.status === 'ACTIVE'" label="记欠款" class="btn-debt" @click="openTxForm('DEBT')">
          <FluentIcon name="receipt" :size="14" />
          <span>记欠款</span>
        </Button>
        <Button v-if="inlineLedger!.status === 'ACTIVE'" label="记收款" class="btn-paid" @click="openTxForm('PAYMENT')">
          <FluentIcon name="cash" :size="14" />
          <span>记收款</span>
        </Button>
        <span v-if="inlineLedger!.status === 'ACTIVE'" class="archive-action-wrap"
              v-tooltip.top="isSettledAmount(inlineLedger!.total) ? '归档账本' : '账本余额归零后才可归档'">
          <Button label="归档账本" severity="secondary" outlined class="btn-archive"
                  :disabled="!isSettledAmount(inlineLedger!.total)"
                  @click="onArchiveLedger">
            <FluentIcon name="archive" :size="14" />
            <span>归档账本</span>
          </Button>
        </span>
        <span v-if="inlineLedger!.status === 'ARCHIVED'" class="profile-archived-note">
          <FluentIcon name="archive" :size="12" />已归档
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
  grid-template-columns: minmax(0, 1fr) 200px;
  gap: 12px;
  flex: 0 0 auto;
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  background: var(--fui-neutral-bg-2, #FAFAFA);
}

.profile-summary-card,
.profile-action-card {
  min-width: 0;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card);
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
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: none;
}
.profile-summary-card .profile-balance-card {
  min-width: 0;
  border-width: 0 0 0 1px;
  border-style: solid;
  border-radius: 0;
  box-shadow: none;
}

.profile-identity-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 9px 14px;
  gap: 6px;
}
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
.ledger-type-logo.type-company { color: var(--status-info-solid, #2563eb); background: var(--status-info-bg, #eff6ff); border-color: var(--status-info-border, #bfdbfe); }
.ledger-type-logo.type-individual { color: var(--status-success-solid, #16a34a); background: var(--status-success-bg, #f0fdf4); border-color: var(--status-success-border, #bbf7d0); }
.ledger-type-logo.type-retail { color: var(--status-warning-text, #b06000); background: var(--status-warning-bg, #fef8eb); border-color: var(--status-warning-border, #f9e2af); }
.ledger-type-logo.profile-logo {
  width: 42px;
  height: 42px;
  border-radius: var(--radius-md, 11px);
  box-shadow: none;
}
.ledger-type-logo.profile-logo i { font-size: 21px; }

.profile-info-wrap { display: flex; flex-direction: column; min-width: 0; gap: 1px; }
.profile-addr {
  overflow: hidden;
  margin: 0;
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--color-ink, #201515);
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
  color: var(--color-body-mid, #525252);
  font: 600 11.5px inherit;
  cursor: pointer;
}
.profile-cust i { font-size: 12px; color: var(--color-body-mid, #525252); }
.profile-cust span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.profile-cust-copy { flex: 0 0 auto; opacity: 0; transition: opacity .15s ease; }
.profile-cust:hover { color: var(--fui-brand, #0F6CBD); }
.profile-cust:hover .profile-cust-copy { opacity: .65; }

.profile-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: center;
  padding: 3px 6px;
  border-radius: var(--radius-pill, 9999px);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}
.profile-status-pill i { font-size: 12px; }
.profile-status-pill.active { background: var(--status-success-bg, #f0fdf4); color: var(--status-success-solid, #16a34a); border: 1px solid var(--status-success-border, #bbf7d0); }
.profile-status-pill.archived { background: var(--color-canvas-soft, #f4efe9); color: var(--color-body-mid, #525252); border: 1px solid var(--color-border-subtle, #eae5d9); }

.profile-info-list {
  display: grid;
  gap: 2px;
  margin-top: 0;
}
.profile-info-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 22px;
  padding: 1px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-primary, #272835);
  font: 500 12px inherit;
  text-align: left;
}
button.profile-info-row {
  cursor: pointer;
  transition: all .15s ease;
}
button.profile-info-row:hover { background: var(--fui-neutral-hover, rgba(0, 0, 0, .04)); color: var(--fui-brand, #0F6CBD); }
.profile-info-row .info-label {
  display: inline-flex;
  flex: 0 0 72px;
  align-items: center;
  gap: 5px;
  color: var(--text-secondary, #525866);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}
.profile-info-row .info-label i { font-size: 12px; color: var(--text-tertiary, #868C98); }
.profile-info-row .info-value {
  flex: 1 1 0;
  min-width: 0;
  color: var(--text-primary, #272835);
  font-size: 13px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.profile-info-row .copy-icon { font-size: 12px; opacity: 0; transition: opacity .15s ease; }
.profile-info-row:hover .copy-icon { opacity: .65; }
.profile-info-row.muted .info-value { color: var(--text-tertiary, #868C98); }

/* Balance Card */
.profile-balance-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 9px 14px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card);
}
.profile-balance-card.debt {
  border-color: var(--status-danger-border, #fecaca);
  background: linear-gradient(145deg, var(--fui-neutral-bg-1, #FFFFFF) 28%, var(--fui-danger-bg, #FDF3F4) 100%);
}
.profile-balance-card.credit {
  border-color: var(--fui-brand-border, #B4D6FA);
  background: linear-gradient(145deg, var(--fui-neutral-bg-1, #FFFFFF) 28%, var(--fui-brand-subtle, #EBF3FC) 100%);
}
.profile-balance-card.clear {
  border-color: var(--status-success-border, #bbf7d0);
  background: linear-gradient(145deg, var(--fui-neutral-bg-1, #FFFFFF) 28%, var(--fui-success-bg, #DFF6DD) 100%);
}
.profile-balance-card .balance-label {
  font-family: inherit;
  font-size: 12px;
  color: var(--text-secondary, #525866);
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
.profile-balance-card.debt .balance-label { color: var(--status-danger-solid, #dc2626); }
.profile-balance-card.credit .balance-label { color: var(--fui-brand, #0F6CBD); }
.profile-balance-card.clear .balance-label { color: var(--status-success-solid, #16a34a); }

.profile-balance-card .balance-value {
  margin: 3px 0 1px;
  color: var(--text-primary, #272835);
  font-family: var(--font-number);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.profile-balance-card.debt .balance-value { color: var(--status-danger-solid, #dc2626); }
.profile-balance-card.credit .balance-value { color: var(--fui-brand, #0F6CBD); }
.profile-balance-card.clear .balance-value { color: var(--status-success-solid, #16a34a); }

.profile-balance-card .balance-sub {
  color: var(--text-secondary, #525866);
  font-size: 11px;
}

.balance-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.balance-records {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  white-space: nowrap;
}
.balance-records i { font-size: 12px; }
.balance-last-tx { margin-top: 2px; color: var(--text-secondary, #525866); font-size: 11.5px; font-family: var(--font-number); font-variant-numeric: tabular-nums; }
.balance-stats-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  margin-top: 6px;
  padding-top: 5px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
}
.balance-stat-item {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  font-size: 12px;
}
.balance-stat-item .label { display: inline-flex; align-items: center; gap: 3px; color: var(--text-secondary, #525866); font-size: 11.5px; }
.balance-stat-item .label i { font-size: 12px; }
.balance-stat-item .value { max-width: 100%; overflow: hidden; font-family: var(--font-number); font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }

/* Action card */
.profile-action-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 8px 12px;
  gap: 6px;
}
.profile-action-heading { display: flex; flex-direction: column; gap: 2px; }
.profile-action-heading span { color: var(--text-primary, #272835); font-size: 12px; font-weight: 600; }
.profile-action-heading small { color: var(--text-secondary, #525866); font-size: 11.5px; }
/* Buttons packed 2-up so the action card doesn't outgrow the info/amount cards */
.profile-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-top: 0;
  padding-top: 0;
}
.profile-actions .btn-debt,
.profile-actions .btn-paid { grid-column: span 1; }
.profile-actions .archive-action-wrap { grid-column: 1 / -1; display: flex; }
.profile-archived-note { grid-column: 1 / -1; }
.profile-actions :deep(.p-button) {
  width: 100%;
  height: 30px;
  justify-content: center;
  padding: 0 8px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
}
.profile-actions :deep(.p-button-icon) { font-size: 12px; }
.profile-actions :deep(.p-button.btn-debt) {
  border-color: var(--status-danger-solid, #dc2626) !important;
  background: var(--status-danger-solid, #dc2626) !important;
  color: #fff !important;
  box-shadow: none !important;
}
.profile-actions :deep(.p-button.btn-debt:hover) {
  border-color: #A20D1A !important;
  background: #A20D1A !important;
  color: #fff !important;
}
.profile-actions :deep(.p-button.btn-paid) {
  border-color: var(--status-success-solid, #16a34a) !important;
  background: var(--status-success-solid, #16a34a) !important;
  color: #fff !important;
  box-shadow: none !important;
}
.profile-actions :deep(.p-button.btn-paid:hover) {
  border-color: #0B5A0B !important;
  background: #0B5A0B !important;
  color: #fff !important;
}
.profile-actions :deep(.p-button.btn-archive:not(:disabled)) {
  border-color: var(--fui-stroke-1, #D1D1D1) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  color: var(--fui-text-2, #424242) !important;
  box-shadow: none !important;
}
.profile-actions :deep(.p-button.btn-archive:not(:disabled):hover) {
  border-color: var(--fui-text-3, #616161) !important;
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04)) !important;
}
.profile-archived-note {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 7px);
  color: var(--color-body-mid, #525252);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  background: var(--color-canvas-soft, #f4efe9);
}

/* Number utilities */
.num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-weight: 600; }
.num-debt { color: var(--status-danger-solid, #dc2626); }
.num-clear { color: var(--status-success-solid, #16a34a); }
.num-credit { color: var(--fui-brand, #0F6CBD); }

@media (max-width: 1420px) {
  .ip-overview { grid-template-columns: minmax(260px, 1.2fr) minmax(210px, .8fr); }
  .profile-summary-card { grid-column: 1 / -1; }
  .profile-action-card { grid-column: 1 / -1; flex-direction: row; align-items: center; gap: 14px; padding: 9px 12px; }
  .profile-action-heading { min-width: 110px; }
  .profile-actions { flex: 1; display: flex; flex-direction: row; margin-top: 0; padding-top: 0; }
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
