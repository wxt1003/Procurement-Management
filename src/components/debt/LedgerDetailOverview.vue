<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import type { MenuItem } from 'primevue/menuitem'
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

/** 快捷记账卡片二级操作菜单 */
const actionMenu = ref()

function toggleActionMenu(event: MouseEvent) {
  actionMenu.value?.toggle(event)
}

/** 账本余额归零后方可归档 */
const canArchive = computed(() => isSettledAmount(inlineLedger.value?.total ?? 0))

const ledgerActionItems = computed<MenuItem[]>(() => {
  if (!inlineLedger.value || inlineLedger.value.status !== 'ACTIVE') return []
  return [
    {
      label: '归档账本',
      icon: 'archive',
      disabled: !canArchive.value,
      command: () => {
        if (canArchive.value) {
          onArchiveLedger()
        }
      },
    },
  ]
})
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
        <div class="profile-action-title-group">
          <span class="profile-action-title">快捷记账</span>
          <small class="profile-action-sub">{{ inlineLedger!.status === 'ACTIVE' ? '记录本次往来' : '账本已归档' }}</small>
        </div>
        <button
          v-if="inlineLedger!.status === 'ACTIVE'"
          type="button"
          class="profile-action-more-btn"
          title="更多操作"
          aria-label="更多操作"
          aria-haspopup="true"
          @click.stop="toggleActionMenu"
        >
          <FluentIcon name="more-horizontal" :size="14" />
        </button>
      </div>

      <div class="profile-actions">
        <template v-if="inlineLedger!.status === 'ACTIVE'">
          <Button label="记欠款" class="btn-debt" @click="openTxForm('DEBT')">
            <FluentIcon name="receipt" :size="14" />
            <span>记欠款</span>
          </Button>
          <Button label="记收款" class="btn-paid" @click="openTxForm('PAYMENT')">
            <FluentIcon name="cash" :size="14" />
            <span>记收款</span>
          </Button>
        </template>
        <div v-else class="profile-archived-banner">
          <FluentIcon name="archive" :size="13" />
          <span>已归档 · 账本不可记账</span>
        </div>
      </div>
    </div>

    <!-- 快捷记账卡片二级操作菜单 -->
    <Menu ref="actionMenu" :model="ledgerActionItems" popup class="profile-more-menu">
      <template #item="{ item, props }">
        <a
          v-bind="props.action"
          class="p-menu-item-link"
          :class="{ 'is-disabled': item.disabled }"
          :title="item.disabled ? '账本余额归零后才可归档' : '归档后账本将只读保存'"
        >
          <FluentIcon v-if="item.icon" :name="item.icon" :size="14" class="p-menu-item-icon" />
          <span class="p-menu-item-label">{{ item.label }}</span>
          <span v-if="item.disabled" class="menu-item-hint">未结清</span>
        </a>
      </template>
    </Menu>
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
  justify-content: space-between;
  padding: 9px 14px;
  gap: 6px;
}
.profile-identity-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 11px;
}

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
  margin-top: 6px;
  padding-top: 5px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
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
/*
 * 内边距（9px 14px）和 justify-content 都跟左边的身份卡 / 余额卡保持一致：
 * 标题顶对齐、按钮底对齐，三张卡的上下留白才是同一条线。原来这里是
 * 8px 12px + center，内容被挤在中间，看上去比左边窄一圈又矮一截。
 */
.profile-action-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 9px 14px;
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
  gap: 1px;
  min-width: 0;
}
.profile-action-title {
  color: var(--text-primary, #272835);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.2;
}
.profile-action-sub {
  color: var(--text-secondary, #525866);
  font-size: 11px;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.profile-action-more-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--fui-radius-sm, 4px);
  background: transparent;
  color: var(--fui-text-3, #616161);
  cursor: pointer;
  padding: 0;
  flex-shrink: 0;
  transition: all 0.12s ease;
}
.profile-action-more-btn:hover {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.05));
  color: var(--fui-text-1, #242424);
}

/* 分隔线与左边 .profile-info-list / .balance-stats-list 同一规格，
   三列的内部节奏统一成「标题块 → 细线 → 内容」 */
.profile-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 0;
  padding-top: 5px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
}
.profile-actions :deep(.p-button) {
  width: 100%;
  height: 29px;
  justify-content: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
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
.profile-archived-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 64px;
  border: 1px dashed var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  color: var(--fui-text-3, #616161);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  background: var(--fui-neutral-bg-2, #FAFAFA);
}

/* 更多操作二级菜单 */
.profile-more-menu {
  min-width: 148px;
}
.profile-more-menu :deep(.p-menu-item-link) {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  font-size: 12.5px;
  color: var(--fui-text-1, #242424);
  text-decoration: none;
}
.profile-more-menu :deep(.p-menu-item-link.is-disabled) {
  opacity: 0.5;
  cursor: not-allowed;
}
.profile-more-menu :deep(.menu-item-hint) {
  margin-left: auto;
  font-size: 11px;
  font-weight: 500;
  color: var(--fui-text-3, #707070);
  padding: 1px 6px;
  border-radius: 9999px;
  background: var(--fui-neutral-bg-3, #F0F0F0);
}

/* Number utilities */
.num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-weight: 600; }
.num-debt { color: var(--status-danger-solid, #dc2626); }
.num-clear { color: var(--status-success-solid, #16a34a); }
.num-credit { color: var(--fui-brand, #0F6CBD); }

@media (max-width: 1420px) {
  .ip-overview { grid-template-columns: minmax(260px, 1.2fr) minmax(210px, .8fr); }
  .profile-summary-card { grid-column: 1 / -1; }
  .profile-action-card { grid-column: 1 / -1; flex-direction: row; align-items: center; gap: 14px; padding: 9px 14px; }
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
  .profile-actions { flex-direction: column; padding-top: 5px; border-top: 1px solid var(--color-border-subtle, #eae5d9); }
}
</style>
