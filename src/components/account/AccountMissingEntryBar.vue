<script setup lang="ts">
/**
 * 每日流水页横幅：地址账本记了收款、每日流水里找不到对应的欠款入账。**只负责报事。**
 *
 * 和地址账本页的 LedgerReminderBar 同一套分工：多条时横幅说不清自己在办谁，
 * 只把人送到工具栏通知（那里每行都写着地址、金额、日期）；只剩一条时目标唯一，直接给动作。
 */
import { computed } from 'vue'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'

const {
  readOnly,
  isPastAccountDateLocked,
  missingEntries,
  missingEntriesTotal,
  missingEntryBusyId,
  recordMissingEntry,
  ignoreMissingEntry,
  openMissingPanel,
} = useAccountWorkspace()

const single = computed(() => (missingEntries.value.length === 1 ? missingEntries.value[0] : null))

const summary = computed(() => {
  const one = single.value
  if (one) {
    return `${one.ledgerAddress} ${one.date} 收款 ¥${one.amount.toLocaleString()} 待核对`
  }
  return `地址账本有 ${missingEntries.value.length} 笔收款待核对 · 共 ¥${missingEntriesTotal.value.toLocaleString()}`
})
</script>

<template>
  <div v-if="missingEntries.length" class="account-missing-bar" role="status">
    <FluentIcon name="alert" :size="16" />
    <span class="amb-text" :title="summary">{{ summary }}</span>

    <template v-if="single && !readOnly && !single.accountMatches?.length">
      <button
        v-if="!single.requiresReconciliation"
        type="button"
        class="amb-nav"
        :disabled="Boolean(missingEntryBusyId)"
        title="这笔不用记进每日流水，不再提醒（可在通知里恢复）"
        @click="ignoreMissingEntry(single)"
      >忽略</button>
      <button
        type="button"
        class="amb-act"
        :disabled="Boolean(missingEntryBusyId) || (!single.account && isPastAccountDateLocked(single.date))"
        :title="!single.account && isPastAccountDateLocked(single.date) ? '往日流水当前为只读，暂不可补记' : undefined"
        :aria-description="!single.account && isPastAccountDateLocked(single.date) ? '往日流水当前为只读，暂不可补记' : undefined"
        @click="recordMissingEntry(single)"
      >{{ single.account ? '去核对' : '去补记' }}</button>
    </template>
    <button v-else type="button" class="amb-nav" @click="openMissingPanel">
      查看 {{ missingEntries.length }} 笔
    </button>
  </div>
</template>

<style scoped>
/* 占布局流、把列表往下推；警示黄和地址账本页的待办横幅同一语义 */
.account-missing-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  /* 上下留白一致：上方贴着日期栏的分隔线，不能是 0 */
  margin: 10px 12px;
  padding: 8px 12px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-sm);
}

.account-missing-bar > i { flex-shrink: 0; }

.amb-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.amb-act,
.amb-nav {
  flex-shrink: 0;
  height: 24px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

/* 实心 = 执行 */
.amb-act {
  border: 1px solid var(--fui-brand);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}

.amb-act:hover:not(:disabled) {
  border-color: var(--fui-brand-hover);
  background: var(--fui-brand-hover);
}

/* 描边 = 次要 / 导航，跟着横幅的琥珀色走 */
.amb-nav {
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
}

.amb-nav:hover:not(:disabled) { background: var(--fui-neutral-hover); }

.amb-act:disabled,
.amb-nav:disabled {
  cursor: default;
  opacity: 0.6;
}

.amb-act:focus-visible,
.amb-nav:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}
</style>
