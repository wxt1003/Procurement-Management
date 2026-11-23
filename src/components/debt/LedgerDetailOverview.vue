<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { customerTypeIcon, ledgerStatusLabel } from '../../domain/ledgerPresentation'

const {
  inlineLedger,
  inlineTx,
  inlineTxLoading,
  inlineTxError,
  inlineTxLoadedLedgerId,
  inlineAccDebt,
  inlineAccPaid,
  inlineAccWriteOff,
  openTxForm,
  onArchiveLedger,
  copyLedgerText,
  isSettledAmount,
} = useLedgerWorkspace()

/**
 * 账本余额归零、流水已加载成功、没有待审核的退货冲减、收款也都记进了每日流水（或已忽略），才能归档；
 * 后端同样会拦。归档不要额外权限
 */
const txReady = computed(() =>
  !inlineTxLoading.value
  && !inlineTxError.value
  && inlineLedger.value != null
  && inlineTxLoadedLedgerId.value === inlineLedger.value.id,
)
const pendingReviewCount = computed(() => inlineTx.value.filter(tx => tx.needsReview).length)
const missingAccountCount = computed(() => inlineTx.value.filter(tx => tx.missingAccountEntry).length)
const settled = computed(() => isSettledAmount(inlineLedger.value?.total ?? 0))
const canArchive = computed(() => txReady.value && settled.value && pendingReviewCount.value === 0 && missingAccountCount.value === 0)
const archiveTitle = computed(() => {
  if (inlineTxLoading.value) return '正在加载账本流水，请稍候'
  if (inlineTxError.value || !txReady.value) return '账本流水未加载成功，刷新后才可归档'
  if (!settled.value) return '账本余额归零后才可归档'
  if (pendingReviewCount.value) return `还有 ${pendingReviewCount.value} 笔待审核的流水，审核完才能归档`
  if (missingAccountCount.value) return `还有 ${missingAccountCount.value} 笔收款在每日流水里没有记录，请先在每日流水补记或忽略`
  return '归档账本：归档后账本只读保存'
})

/**
 * 未结清时不用原生 disabled：Chrome 不给 disabled 元素弹 title，
 * 那样「为什么点不了」的提示就看不到了，所以改成在这里拦下。
 */
function handleArchive() {
  if (!canArchive.value) return
  onArchiveLedger()
}
</script>

<template>
  <section class="ip-overview">
    <div class="profile-summary-card">
      <div class="profile-identity-card">
        <div class="profile-identity-head">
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

        <!-- 累计欠款 − 累计收款 − 累计减免 = 当前欠款，三项始终并成一行三列（2026-10-23 用户定：没减免也显示 ¥0） -->
        <div class="balance-stats-list">
          <div class="balance-stat-item">
            <span class="label"><FluentIcon name="trending-up" :size="12" />累计欠款</span>
            <span class="value num-debt" :title="`¥${inlineAccDebt.toLocaleString()}`">¥{{ inlineAccDebt.toLocaleString() }}</span>
          </div>
          <div class="balance-stat-item">
            <span class="label"><FluentIcon name="trending-down" :size="12" />累计收款</span>
            <span class="value num-clear" :title="`¥${inlineAccPaid.toLocaleString()}`">¥{{ inlineAccPaid.toLocaleString() }}</span>
          </div>
          <div class="balance-stat-item">
            <span class="label"><FluentIcon name="tag" :size="12" />累计减免</span>
            <span class="value" :class="inlineAccWriteOff > 0 ? 'num-write-off' : 'num-zero'" :title="`¥${inlineAccWriteOff.toLocaleString()}`">¥{{ inlineAccWriteOff.toLocaleString() }}</span>
          </div>
        </div>
      </div>
    </div>

    <div class="profile-action-card">
      <div class="profile-action-heading">
        <div class="profile-action-title-group">
          <span class="profile-action-title">快捷记账</span>
          <small class="profile-action-sub">{{ inlineLedger!.status === 'ACTIVE' ? '记录本次往来' : '账本已归档' }}</small>
        </div>
        <button
          v-if="inlineLedger!.status === 'ACTIVE'"
          type="button"
          class="profile-archive-btn"
          :class="{ 'is-locked': !canArchive }"
          :aria-disabled="!canArchive"
          :title="archiveTitle"
          :aria-label="canArchive ? '归档账本' : archiveTitle"
          @click.stop="handleArchive"
        >
          <FluentIcon name="archive" :size="14" />
        </button>
      </div>

      <div class="profile-actions">
        <template v-if="inlineLedger!.status === 'ACTIVE'">
          <Button size="small" label="记欠款" class="btn-debt" @click="openTxForm('DEBT')">
            <FluentIcon name="receipt" :size="14" />
            <span>记欠款</span>
          </Button>
          <Button size="small" label="记收款" class="btn-paid" @click="openTxForm('PAYMENT')">
            <FluentIcon name="money" :size="14" />
            <span>记收款</span>
          </Button>
        </template>
        <div v-else class="profile-archived-banner">
          <FluentIcon name="archive" :size="13" />
          <span>已归档 · 账本不可记账</span>
        </div>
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
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.profile-summary-card,
.profile-action-card {
  min-width: 0;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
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
  background: var(--fui-neutral-bg-1);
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
  justify-content: space-between;
  padding: 10px 16px;
  gap: 6px;
}
.profile-identity-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}

.profile-info-wrap { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
.profile-addr {
  overflow: hidden;
  margin: 0;
  font-family: inherit;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 1.3;
  color: var(--fui-text-1);
  word-break: break-all;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-cust {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  width: fit-content;
  margin-top: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fui-text-3);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
}
.profile-cust i { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.profile-cust span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.profile-cust-copy { flex: 0 0 auto; opacity: 0; transition: opacity .15s ease; }
.profile-cust:hover { color: var(--fui-brand); }
.profile-cust:hover .profile-cust-copy { opacity: .65; }

.profile-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: center;
  padding: 4px 6px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}
.profile-status-pill i { font-size: var(--fui-fs-sm); }
.profile-status-pill.active { background: var(--fui-success-bg); color: var(--fui-success-fg); border: 1px solid var(--fui-success-stroke); }
.profile-status-pill.archived { background: var(--fui-neutral-bg-2); color: var(--fui-text-3); border: 1px solid var(--fui-stroke-2); }

.profile-info-list {
  display: grid;
  gap: 2px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--fui-stroke-2);
}
.profile-info-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 22px;
  padding: 2px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  text-align: left;
}
button.profile-info-row {
  cursor: pointer;
  transition: all .15s ease;
}
button.profile-info-row:hover { background: var(--fui-neutral-hover); color: var(--fui-brand); }
.profile-info-row .info-label {
  display: inline-flex;
  flex: 0 0 72px;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
}
.profile-info-row .info-label i { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.profile-info-row .info-value {
  flex: 1 1 0;
  min-width: 0;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.profile-info-row .copy-icon { font-size: var(--fui-fs-sm); opacity: 0; transition: opacity .15s ease; }
.profile-info-row:hover .copy-icon { opacity: .65; }
.profile-info-row.muted .info-value { color: var(--fui-text-3); }

/* Balance Card */
.profile-balance-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 10px 16px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}
.profile-balance-card.debt {
  border-color: var(--fui-danger-stroke);
  background: linear-gradient(145deg, var(--fui-neutral-bg-1) 28%, var(--fui-danger-bg) 100%);
}
.profile-balance-card.credit {
  border-color: var(--fui-brand-border);
  background: linear-gradient(145deg, var(--fui-neutral-bg-1) 28%, var(--fui-brand-subtle) 100%);
}
.profile-balance-card.clear {
  border-color: var(--fui-success-stroke);
  background: linear-gradient(145deg, var(--fui-neutral-bg-1) 28%, var(--fui-success-bg) 100%);
}
.profile-balance-card .balance-label {
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
.profile-balance-card.debt .balance-label { color: var(--fui-danger-fg); }
.profile-balance-card.credit .balance-label { color: var(--fui-brand); }
.profile-balance-card.clear .balance-label { color: var(--fui-success-fg); }

.profile-balance-card .balance-value {
  margin: 4px 0 0;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.profile-balance-card.debt .balance-value { color: var(--fui-danger-fg); }
.profile-balance-card.credit .balance-value { color: var(--fui-brand); }
.profile-balance-card.clear .balance-value { color: var(--fui-success-fg); }

.profile-balance-card .balance-sub {
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
}

.balance-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.balance-records {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
}
.balance-records i { font-size: var(--fui-fs-sm); }
.balance-last-tx { margin-top: 2px; color: var(--fui-text-2); font-size: var(--fui-fs-sm); font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.balance-stats-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--fui-stroke-2);
}
/* 余额卡最窄只有 220px，三列每列不到 60px：去掉小图标，「累计减免」四个字才不折行 */
.balance-stats-list .label :deep(.fui-icon) {
  display: none;
}
.balance-stat-item {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  font-size: var(--fui-fs-sm);
}
.balance-stat-item .label { display: inline-flex; align-items: center; gap: 4px; color: var(--fui-text-2); font-size: var(--fui-fs-sm); }
.balance-stat-item .label i { font-size: var(--fui-fs-sm); }
.balance-stat-item .value { max-width: 100%; overflow: hidden; font-family: var(--fui-font-number); font-size: var(--fui-fs-sm); font-weight: 600; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }

/* Action card */
/*
 * 内边距（10px 16px）和 justify-content 都跟左边的身份卡 / 余额卡保持一致：
 * 标题顶对齐、按钮底对齐，三张卡的上下留白才是同一条线。原来这里是
 * 8px 12px + center，内容被挤在中间，看上去比左边窄一圈又矮一截。
 */
.profile-action-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 10px 16px;
  gap: 6px;
}
.profile-action-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 24px;
}
.profile-action-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.profile-action-title {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 1.2;
}
.profile-action-sub {
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/*
 * 归档入口：原来藏在「更多操作」二级菜单里，现在直接摆成图标按钮。
 * 可归档：品牌色实底描边，是个明确可点的动作。
 * 不可归档：虚线描边 + 去饱和，和下方「已归档」提示条的虚线呼应。
 * 两套造型必须一眼能分辨——归档不可逆，不能让人点了才知道点不动。
 */
.profile-archive-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  flex-shrink: 0;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  cursor: pointer;
  transition: all 0.12s ease;
}
.profile-archive-btn:hover {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle-hover);
  color: var(--fui-brand-pressed);
}
.profile-archive-btn:active {
  transform: scale(0.94);
}
.profile-archive-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}

.profile-archive-btn.is-locked {
  border-style: dashed;
  border-color: var(--fui-stroke-2);
  background: transparent;
  color: var(--fui-text-disabled);
  cursor: not-allowed;
}
/* 锁住时 hover 只微提一点亮度，表明「我知道你想点」，但不假装可用 */
.profile-archive-btn.is-locked:hover {
  border-color: var(--fui-stroke-1);
  background: transparent;
  color: var(--fui-text-3);
}

/* 分隔线与左边 .profile-info-list / .balance-stats-list 同一规格，
   三列的内部节奏统一成「标题块 → 细线 → 内容」 */
.profile-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 0;
  padding-top: 6px;
  border-top: 1px solid var(--fui-stroke-2);
}
.profile-actions :deep(.p-button) {
  width: 100%;
  height: 29px;
  justify-content: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}
.profile-actions :deep(.p-button-icon) { font-size: var(--fui-fs-sm); }
/* 悬停加深：选择器比 PrimeVue 的 .p-button:not(:disabled):hover 更具体，不需要 !important */
.profile-actions :deep(.p-button.btn-debt) {
  border-color: var(--fui-danger-fg);
  background: var(--fui-danger-fg);
  color: var(--fui-on-brand);
  box-shadow: none;
}
.profile-actions :deep(.p-button.btn-debt:not(:disabled):hover) {
  border-color: color-mix(in srgb, var(--fui-danger-fg) 86%, var(--fui-text-1));
  background: color-mix(in srgb, var(--fui-danger-fg) 86%, var(--fui-text-1));
  color: var(--fui-on-brand);
}
.profile-actions :deep(.p-button.btn-paid) {
  border-color: var(--fui-success-fg);
  background: var(--fui-success-fg);
  color: var(--fui-on-brand);
  box-shadow: none;
}
.profile-actions :deep(.p-button.btn-paid:not(:disabled):hover) {
  border-color: color-mix(in srgb, var(--fui-success-fg) 86%, var(--fui-text-1));
  background: color-mix(in srgb, var(--fui-success-fg) 86%, var(--fui-text-1));
  color: var(--fui-on-brand);
}
.profile-archived-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 64px;
  border: 1px dashed var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  background: var(--fui-neutral-bg-2);
}

/* Number utilities */
.num { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-weight: 600; }
.num-debt { color: var(--fui-danger-fg); }
.num-clear { color: var(--fui-success-fg); }
.num-credit { color: var(--fui-brand); }
/* 减免不是钱：和流水弹窗里的「减免」同一个琥珀色，跟收款的绿区分开 */
.num-write-off { color: var(--fui-warning-fg); }
/* 没有减免：¥0 用灰色，不抢前两项的眼 */
.num-zero { color: var(--fui-text-3); }

@media (max-width: 1420px) {
  .ip-overview { grid-template-columns: minmax(260px, 1.2fr) minmax(210px, .8fr); }
  .profile-summary-card { grid-column: 1 / -1; }
  .profile-action-card { grid-column: 1 / -1; flex-direction: row; align-items: center; gap: 16px; padding: 10px 16px; }
  .profile-action-heading { min-width: 140px; }
  /* 横排时那条分隔线没有意义，撤掉 */
  .profile-actions { flex: 1; display: flex; flex-direction: row; margin-top: 0; padding-top: 0; border-top: 0; }
  .profile-actions :deep(.p-button) { flex: 1; }
}

@media (max-width: 820px) {
  .ip-overview { grid-template-columns: minmax(0, 1fr); }
  .profile-summary-card { grid-column: 1; grid-template-columns: minmax(0, 1fr); }
  .profile-summary-card .profile-balance-card { border-width: 1px 0 0; }
  .profile-action-card { grid-column: 1; flex-direction: column; align-items: stretch; }
  .profile-action-heading { min-width: 0; }
  .profile-actions { flex-direction: column; padding-top: 6px; border-top: 1px solid var(--fui-stroke-2); }
}
</style>
