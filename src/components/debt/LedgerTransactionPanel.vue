<script setup lang="ts">
import Button from 'primevue/button'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { debtTransactionAmountText, debtTransactionAmountClass, debtTransactionMetaText, debtTxTypeLabel } from '../../domain/ledgerPresentation'
import type { DebtTransaction } from '../../types'

const {
  inlineLedger,
  inlineTx,
  inlineTxLoading,
  inlineTxError,
  inlineTxLoadedLedgerId,
  inlineGroupedTx,
  openInline,
  openEditTx,
  onDeleteTx,
  exportCurrentLedgerStatement,
  statementLoading,
  canReviewDebt,
  canEditLedgerTransaction,
  canDeleteLedgerTransaction,
  openReviewDialog,
  focusedTxId,
} = useLedgerWorkspace()

/** 退货冲减对不上退货单、减免超过审核金额会待复核；收款对不上每日流水的在每日流水页提醒 */
function reviewHint(tx: DebtTransaction) {
  const what = tx.type === 'WRITE_OFF' ? '减免超过审核金额' : '销售业务里没有金额一致的退货单'
  return canReviewDebt.value ? `${what}，点击复核` : `${what}，待管理员复核`
}

/** 收款上的 reviewedAt 是在每日流水页「忽略」留下的（或改版前的复核） */
function reviewedLabel(tx: DebtTransaction) {
  return tx.type === 'PAYMENT' ? '已确认' : '已复核'
}

function reviewedHint(tx: DebtTransaction) {
  const action = tx.type === 'PAYMENT' ? '确认这笔不用记进每日流水' : '复核'
  return `${tx.reviewedBy || '管理员'} 于 ${tx.reviewedAt} ${action}${tx.reviewNote ? `：${tx.reviewNote}` : ''}`
}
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
        <Button size="small"
          label="打印对账单"
          severity="secondary"
          outlined
          class="pdf-export-btn"
          :disabled="statementLoading || inlineTxLoading || Boolean(inlineTxError) || inlineTxLoadedLedgerId !== inlineLedger?.id"
          @click="exportCurrentLedgerStatement()"
        >
          <!-- 打印前要先取出货明细（老系统单据要查老库），转圈表示在取 -->
          <FluentIcon :name="statementLoading ? 'sync' : 'document-pdf'" :size="14" :class="{ spin: statementLoading }" />
          <span>打印对账单</span>
        </Button>
      </div>
    </div>

    <div class="ip-body">
      <div class="ip-timeline">
        <div v-if="inlineTxError" class="pv-empty">
          <FluentIcon name="warning" :size="24" />
          <p>流水加载失败：{{ inlineTxError }}</p>
          <Button size="small" outlined @click="inlineLedger && openInline(inlineLedger)">
            <FluentIcon name="sync" :size="14" />
            <span>重新加载</span>
          </Button>
        </div>
        <div v-else-if="inlineTxLoading && !inlineTx.length" class="pv-empty">正在加载流水记录…</div>
        <template v-else>
          <template v-for="g in inlineGroupedTx" :key="g.month">
            <div class="ip-month">{{ g.month }}</div>
            <div
              v-for="tx in g.items"
              :key="tx.id"
              :id="`debt-tx-${tx.id}`"
              class="ip-tx"
              :class="[tx.type === 'DEBT' ? 'tx-debt' : 'tx-paid', { 'tx-focused': focusedTxId === tx.id }]"
            >
              <div class="tx-time">
                <span class="tx-date">{{ tx.date.slice(5) }}</span>
                <span class="tx-dot"></span>
              </div>
              <div class="tx-content">
                <div class="tx-main">
                  <div class="tx-line">
                    <span class="tx-meta">{{ debtTransactionMetaText(tx) }}</span>
                    <span class="tx-type" :class="{ 'tx-type--writeoff': tx.type === 'WRITE_OFF' }">{{ debtTxTypeLabel(tx) }}</span>
                    <span v-if="tx.requiresReceiptReconciliation" class="ledger-sync-badge">收款待核对</span>
                    <span v-if="tx.sourceType === 'ACCOUNT_ENTRY'" class="ledger-sync-badge">资金流水同步</span>
                    <span v-else-if="tx.sourceType === 'ACCOUNT_PAYMENT_REMINDER'" class="ledger-sync-badge">流水记录同步</span>
                    <RouterLink v-else-if="tx.sourceType === 'LINKED_DEBT_RECEIPT' && tx.sourceKey"
                                class="ledger-sync-badge"
                                :to="{ path: '/account', query: { date: tx.date, receipt: tx.sourceKey } }">查看关联流水</RouterLink>
                    <!-- 退货冲减对不上退货单：所有人都看得见，只有复核权限的人点得动 -->
                    <button
                      v-if="tx.needsReview && canReviewDebt"
                      type="button"
                      class="tx-review-mark"
                      :aria-label="reviewHint(tx)"
                      v-tooltip.top="reviewHint(tx)"
                      @click="openReviewDialog(tx)"
                    >!</button>
                    <span
                      v-else-if="tx.needsReview"
                      class="tx-review-mark"
                      role="img"
                      :aria-label="reviewHint(tx)"
                      v-tooltip.top="reviewHint(tx)"
                    >!</span>
                    <span v-else-if="tx.reviewedAt" class="tx-reviewed" v-tooltip.top="reviewedHint(tx)">{{ reviewedLabel(tx) }}</span>
                  </div>
                  <div class="tx-sub">
                    <span v-if="tx.remark" class="tx-remark" :title="tx.remark">{{ tx.remark }}</span>
                    <span v-else class="tx-remark tx-empty">无备注</span>
                  </div>
                </div>
                <div class="tx-right">
                  <div class="tx-money">
                    <span class="tx-amount num" :class="debtTransactionAmountClass(tx)">{{ debtTransactionAmountText(tx) }}</span>
                    <span class="tx-balance">{{ tx.balance < 0 ? '结余 ¥' + Math.abs(tx.balance).toLocaleString() : '余额 ¥' + tx.balance.toLocaleString() }}</span>
                  </div>
                  <div v-if="canEditLedgerTransaction(tx) || canDeleteLedgerTransaction(tx)" class="tx-actions">
                    <button v-if="canEditLedgerTransaction(tx)" type="button" class="tx-action" title="编辑" aria-label="编辑流水" @click="openEditTx(tx)">
                      <FluentIcon name="edit" :size="14" aria-hidden="true" />
                    </button>
                    <button v-if="canDeleteLedgerTransaction(tx)" type="button" class="tx-action danger" title="删除" aria-label="删除流水" @click="onDeleteTx(tx)">
                      <FluentIcon name="delete" :size="14" aria-hidden="true" />
                    </button>
                  </div>
                  <div v-else-if="inlineLedger!.status === 'ACTIVE'" class="tx-actions tx-actions-placeholder" aria-hidden="true"></div>
                </div>
              </div>
            </div>
          </template>
          <div v-if="inlineTx.length" class="ip-timeline-end">
            <span></span>账本创建于 {{ inlineLedger!.createdAt }}
          </div>
          <div v-else class="pv-empty">暂无流水记录</div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 待复核标记：和记收款弹窗里「付款方式不一致」同一个圈「!」 */
.tx-review-mark {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-warning-fg);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-warning-fg);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  line-height: 1;
  cursor: help;
}

button.tx-review-mark { cursor: pointer; }

button.tx-review-mark:hover { background: var(--fui-warning-bg); }

.tx-reviewed {
  flex: 0 0 auto;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  cursor: help;
}

.pv-empty {
  padding: 48px;
  text-align: center;
  color: var(--fui-text-3, #616161);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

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
  min-height: 52px;
  justify-content: space-between;
  align-items: center;
  padding: 8px 20px;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  background: var(--fui-neutral-bg-1, #FFFFFF);
}

.ledger-header .header-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ledger-header .header-title-wrap > div {
  min-width: 0;
}

.ledger-header h3 {
  margin: 0;
  font-family: inherit;
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 20px;
}

.ledger-header p {
  margin: 2px 0 0;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  line-height: 16px;
}

.ledger-header .record-count {
  padding: 2px 8px;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-xs);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
  background: var(--fui-brand-subtle, #EBF3FC);
  border-radius: var(--fui-radius-full, 9999px);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
}

.ledger-header .pdf-export-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.ledger-header :deep(.pdf-export-btn.p-button) {
  border-color: var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
  box-shadow: none;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.ledger-header :deep(.pdf-export-btn.p-button:hover) {
  border-color: var(--fui-text-3, #616161);
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  color: var(--fui-text-1, #242424);
}

/* Transaction body */
.ip-body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 16px 16px;
  background: var(--fui-neutral-bg-1);
}

.ip-body::-webkit-scrollbar {
  width: 4px;
}

.ip-body::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: var(--fui-stroke-1, #D1D1D1);
}

/* Transaction timeline */
.ip-timeline {
  /*
   * 时间轴几何集中在这里：轴线位置由「列宽 − 半个圆点」算出来，
   * 行内圆点、末尾空心圆点、轴线三者共用同一个中心，改列宽或圆点直径
   * 不会再各自跑偏（全局 box-sizing 是 border-box，圆点宽度含 2px 描边）。
   */
  --tl-pad-l: 2px;
  --tl-col: 56px;
  --tl-dot: 9px;
  --tl-x: calc(var(--tl-pad-l) + var(--tl-col) - var(--tl-dot) / 2);

  position: relative;
  padding: 4px 2px 12px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}

.ip-timeline::before {
  content: '';
  position: absolute;
  /* 减 0.5px 让这条 1px 的线正好压在圆点中心上，且落在整像素边界 */
  left: calc(var(--tl-x) - 0.5px);
  top: 36px;
  bottom: 16px;
  width: 1px;
  background: var(--fui-stroke-2, #E0E0E0);
}

.ip-month {
  position: relative;
  z-index: 1;
  /* 与 .ip-tx 第二列对齐：日期列宽 + 列间距 */
  padding: 10px 0 4px calc(var(--tl-col) + 8px);
  border: 0;
  background: transparent;
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2, #424242);
  letter-spacing: 0;
}

.ip-tx {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  min-height: 52px;
  padding: 0;
  border-bottom: 0;
  transition: background-color 0.12s ease;
}

.tx-time {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  width: 56px;
  min-width: 56px;
  z-index: 0;
}

.tx-date {
  display: block;
  width: 40px;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  color: var(--fui-text-3, #616161);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.tx-dot {
  width: var(--tl-dot);
  height: var(--tl-dot);
  border-radius: 999px;
  border: 2px solid var(--fui-neutral-bg-1, #FFFFFF);
  background: var(--fui-text-3, #616161);
  flex-shrink: 0;
  transition: box-shadow 0.14s ease;
}

.ip-tx.tx-debt .tx-dot {
  background: var(--fui-danger-fg, #BC1010);
  box-shadow: 0 0 0 1px var(--fui-danger-stroke, #F8B6BC);
}

.ip-tx.tx-paid .tx-dot {
  background: var(--fui-success-fg, #0E700E);
  box-shadow: 0 0 0 1px var(--fui-success-stroke, #B1E5AF);
}

/*
 * 行 hover：淡底 + 左侧语义色细条 + 轴线圆点亮一圈。
 * 原来是「1px 透明边框变实线 + 投影浮起成卡片」，边框一出现整行就跳一下，
 * 而且每行都带下划线，hover 的方框和下划线叠在一起很脏。现在不动任何边框，
 * 只换底色并让左侧细条长出来，所以不会有位移。
 */
.tx-content {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  align-items: center;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  min-height: 50px;
  margin: 0;
  padding: 8px 12px;
  border: 0;
  border-bottom: 1px solid var(--fui-stroke-subtle, #F0F0F0);
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  overflow: hidden;
  transition: background-color 0.14s ease;
}

/* 左侧细条：欠款红、收款绿，平时收起来只在 hover 时纵向展开 */
.tx-content::before {
  content: '';
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 7px;
  width: 2px;
  border-radius: 999px;
  background: var(--fui-stroke-1, #D1D1D1);
  opacity: 0;
  transform: scaleY(0.35);
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.ip-tx.tx-debt .tx-content::before { background: var(--fui-danger-fg, #BC1010); }
.ip-tx.tx-paid .tx-content::before { background: var(--fui-success-fg, #0E700E); }

.ip-tx:hover .tx-content {
  background: var(--fui-neutral-hover);
}

.tx-focused .tx-content {
  animation: tx-focus-blink 1s ease-in-out 3;
}

@keyframes tx-focus-blink {
  0%, 100% {
    box-shadow: inset 0 0 0 1px transparent;
    background: transparent;
  }
  45%, 55% {
    box-shadow: inset 0 0 0 1px var(--fui-brand);
    background: var(--fui-brand-subtle);
  }
}

@media (prefers-reduced-motion: reduce) {
  .tx-focused .tx-content {
    animation: none;
    box-shadow: inset 0 0 0 1px var(--fui-brand);
    background: var(--fui-brand-subtle);
  }
}

.ip-tx:hover .tx-content::before {
  opacity: 1;
  transform: scaleY(1);
}

/* 圆点跟着亮一圈，把这一行和左边的时间轴连起来 */
.ip-tx.tx-debt:hover .tx-dot {
  box-shadow: 0 0 0 1px var(--fui-danger-stroke, #F8B6BC), 0 0 0 4px var(--fui-danger-bg, #FDF3F4);
}

.ip-tx.tx-paid:hover .tx-dot {
  box-shadow: 0 0 0 1px var(--fui-success-stroke, #B1E5AF), 0 0 0 4px var(--fui-success-bg, #DFF6DD);
}

.tx-main {
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow: hidden;
}

.tx-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
  row-gap: 4px;
}

.tx-meta {
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
  min-width: 0;
  flex: 0 1 auto;
}

.tx-type {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 18px;
  padding: 0 6px;
  border-radius: var(--fui-radius-full, 9999px);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
}

.tx-debt .tx-type {
  color: var(--fui-danger-fg, #BC1010);
  background: var(--fui-danger-bg, #FDF3F4);
  border: 1px solid var(--fui-danger-stroke, #F8B6BC);
}

.tx-paid .tx-type {
  color: var(--fui-success-fg, #0E700E);
  background: var(--fui-success-bg, #DFF6DD);
  border: 1px solid var(--fui-success-stroke, #B1E5AF);
}

/* 减免不是钱：琥珀色，和收款的绿区分开 */
.tx-paid .tx-type.tx-type--writeoff {
  color: var(--fui-warning-fg);
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
}

.tx-sub {
  min-width: 0;
  max-width: 100%;
  display: flex;
  overflow: hidden;
}

.tx-remark {
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  line-height: 1.4;
  color: var(--fui-text-3, #616161);
  min-width: 0;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tx-empty {
  color: var(--fui-text-disabled, #A6A6A6);
  font-size: var(--fui-fs-sm);
}

.tx-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
  flex-shrink: 0;
  justify-self: end;
}

.tx-money {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 2px;
  text-align: right;
  white-space: nowrap;
  flex-shrink: 0;
}

.tx-amount {
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-size: var(--fui-fs-md);
  line-height: 1.2;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.tx-balance {
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  text-align: right;
}

.tx-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  width: 54px;
  min-width: 54px;
  flex-shrink: 0;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
}

.tx-actions.tx-actions-placeholder {
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
}

.ip-tx:hover .tx-actions:not(.tx-actions-placeholder) {
  opacity: 1;
  pointer-events: auto;
}

.tx-action {
  width: 26px;
  height: 26px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  color: var(--fui-brand, #0F6CBD);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: none;
  transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

.tx-action:hover {
  background: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand-border, #B4D6FA);
}

.tx-action.danger {
  color: var(--fui-text-3, #616161);
}

.tx-action.danger:hover {
  background: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
  border-color: var(--fui-danger-stroke, #F8B6BC);
}

.tx-action i {
  font-size: var(--fui-fs-base);
}

.ip-timeline-end {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  padding-top: 10px;
  color: var(--fui-text-3, #616161);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
}

.ip-timeline-end span {
  width: var(--tl-dot);
  height: var(--tl-dot);
  /* 从内容起点量到轴线中心，再退半个圆点 */
  margin-left: calc(var(--tl-x) - var(--tl-pad-l) - var(--tl-dot) / 2);
  border-radius: 50%;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  flex-shrink: 0;
}

/* Number utilities */
.num {
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.num-debt {
  color: var(--fui-danger-fg, #BC1010);
}

.num-clear {
  color: var(--fui-success-fg, #0E700E);
}

@media (max-width: 820px) {
  .ip-main-ledger {
    overflow: visible;
  }
}
</style>
