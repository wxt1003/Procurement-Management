<script setup lang="ts">
/**
 * 每日流水工具栏的通知图标 + Popover：逐条处理「账本有收款、流水里没有」的提醒。
 *
 * 常驻不隐藏，没有提醒时退成安静的灰态 —— 位置固定，横幅点「查看」时也从这里弹开。
 * 每行写清地址、金额、日期、收款方式，动作贴在对应行上：去补记 / 忽略；
 * 已忽略的收在最底下，可以恢复。
 */
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import Popover from 'primevue/popover'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import type { DebtReceiptAccountMatch, MissingAccountEntry } from '../../types'

const {
  readOnly,
  isPastAccountDateLocked,
  missingEntries,
  ignoredMissingEntries,
  missingEntriesLoading,
  missingEntriesTotal,
  missingEntryBusyId,
  missingPanelOpenRequest,
  recordMissingEntry,
  ignoreMissingEntry,
  restoreMissingEntry,
} = useAccountWorkspace()

const popover = ref<InstanceType<typeof Popover> | null>(null)
const triggerEl = ref<HTMLButtonElement | null>(null)
let openTimer: ReturnType<typeof setTimeout> | null = null

const count = computed(() => missingEntries.value.length)
const badgeText = computed(() => (count.value > 99 ? '99+' : String(count.value)))
const triggerLabel = computed(() =>
  count.value ? `${count.value} 笔账本收款待核对，点击查看` : '收款核对：暂无')

function formatMoney(value: number) {
  return value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

function toggle(event: Event) {
  popover.value?.toggle(event)
}

/**
 * 横幅点「查看」时从这里弹开，锚点用自己的按钮。
 * 延到下一个宏任务再 show：否则同一次点击冒泡到 document，会被 Popover 当成外部点击立刻关掉。
 */
watch(missingPanelOpenRequest, () => {
  const anchor = triggerEl.value
  if (!anchor) return
  if (openTimer) clearTimeout(openTimer)
  openTimer = setTimeout(() => {
    popover.value?.show({ currentTarget: anchor } as unknown as Event, anchor)
  }, 0)
})

function closePopover() {
  if (openTimer) {
    clearTimeout(openTimer)
    openTimer = null
  }
  popover.value?.hide()
}

/** 去补记会切日期、加行，先收起浮层 */
function handleRecord(item: MissingAccountEntry, match?: DebtReceiptAccountMatch) {
  closePopover()
  void recordMissingEntry(item, match)
}

/** 跳转地址账本前先收起浮层：AccountView 受 KeepAlive 缓存，Teleport 出去的 Popover 不会随切页卸载 */
function handleOpenLedger(navigate: (e?: MouseEvent) => Promise<unknown>, event: MouseEvent) {
  closePopover()
  void navigate(event)
}

onDeactivated(closePopover)
onBeforeUnmount(closePopover)
</script>

<template>
  <div class="ame-slot">
    <button
      ref="triggerEl"
      type="button"
      class="ame-trigger"
      :class="{ 'is-idle': !count }"
      :aria-label="triggerLabel"
      v-tooltip.top="triggerLabel"
      aria-haspopup="dialog"
      @click="toggle"
    >
      <FluentIcon name="alert" :filled="count > 0" :size="20" />
      <span v-if="count" class="ame-badge">{{ badgeText }}</span>
    </button>

    <Popover ref="popover">
      <div class="ame-body">
        <header class="ame-head">
          <h3 class="ame-title">流水缺失提醒</h3>
          <p class="ame-sub">
            地址账本记了收款，每日流水里没有对应的欠款入账（同地址、同金额、前后 7 天内）
          </p>
          <p v-if="count" class="ame-sub ame-sub--num">{{ count }} 笔 · 合计 ¥{{ formatMoney(missingEntriesTotal) }}</p>
        </header>

        <div class="ame-list">
          <div v-if="missingEntriesLoading && !count" class="ame-hint">
            <FluentIcon name="sync" :size="16" class="spin" />
            <span>正在读取…</span>
          </div>
          <div v-else-if="!count" class="ame-hint">
            <FluentIcon name="checkmark-circle" :filled="true" :size="16" />
            <span>账本收款都已记进每日流水</span>
          </div>

          <article v-for="item in missingEntries" :key="item.transactionId" class="ame-row">
            <div class="ame-row-top">
              <span class="ame-addr" :title="item.ledgerAddress">{{ item.ledgerAddress }}</span>
              <span class="ame-amt">¥{{ formatMoney(item.amount) }}</span>
            </div>
            <p v-if="item.remark" class="ame-remark" :title="item.remark">{{ item.remark }}</p>
            <details v-if="item.accountMatches?.length">
              <summary>关联已有每日流水（{{ item.accountMatches.length }}）</summary>
              <div v-for="match in item.accountMatches" :key="match.syncKey" class="ame-row-bottom">
                <span class="ame-meta">{{ match.date }} · ¥{{ formatMoney(match.amount) }} · {{ match.method || '方式未填' }}</span>
                <button v-if="!readOnly" type="button" class="ame-act is-ghost" :disabled="Boolean(missingEntryBusyId)"
                        @click="handleRecord(item, match)">关联这笔</button>
              </div>
            </details>
            <div class="ame-row-bottom">
              <span class="ame-meta">
                {{ item.customer }} · {{ item.date }}<template v-if="item.method"> · {{ item.method }}</template><template v-if="item.ledgerStatus === 'ARCHIVED'"> · 已归档</template>
              </span>
              <template v-if="!readOnly">
                <button
                  v-if="!item.requiresReconciliation"
                  type="button"
                  class="ame-act is-ghost"
                  :disabled="Boolean(missingEntryBusyId)"
                  title="这笔不用记进每日流水，不再提醒"
                  @click="ignoreMissingEntry(item)"
                >忽略</button>
                <button
                  type="button"
                  class="ame-act"
                  :disabled="Boolean(missingEntryBusyId) || (!item.account && isPastAccountDateLocked(item.date))"
                  :title="!item.account && isPastAccountDateLocked(item.date) ? '往日流水当前为只读，暂不可补记' : undefined"
                  :aria-description="!item.account && isPastAccountDateLocked(item.date) ? '往日流水当前为只读，暂不可补记' : undefined"
                  @click="handleRecord(item)"
                >{{ item.account ? '去核对' : '去补记' }}</button>
                <RouterLink
                  v-if="item.account"
                  v-slot="{ href, navigate }"
                  custom
                  :to="{ path: '/debt/ledger', query: { focus: item.ledgerId, tx: item.transactionId } }"
                >
                  <a :href="href" class="ame-act is-ghost" @click="handleOpenLedger(navigate, $event)">查看账本</a>
                </RouterLink>
              </template>
            </div>
          </article>

          <details v-if="ignoredMissingEntries.length" class="ame-ignored">
            <summary class="ame-ignored-head">已忽略 {{ ignoredMissingEntries.length }} 笔</summary>
            <article v-for="item in ignoredMissingEntries" :key="`ignored:${item.transactionId}`" class="ame-row is-ignored">
              <div class="ame-row-top">
                <span class="ame-addr" :title="item.ledgerAddress">{{ item.ledgerAddress }}</span>
                <span class="ame-amt">¥{{ formatMoney(item.amount) }}</span>
              </div>
              <div class="ame-row-bottom">
                <span class="ame-meta" :title="item.ignoreNote || undefined">
                  {{ item.date }} · {{ item.ignoredBy || '—' }} 于 {{ (item.ignoredAt || '').slice(0, 16) }} 忽略
                </span>
                <button
                  v-if="!readOnly"
                  type="button"
                  class="ame-act is-ghost"
                  :disabled="Boolean(missingEntryBusyId)"
                  @click="restoreMissingEntry(item)"
                >恢复</button>
              </div>
            </article>
          </details>
        </div>
      </div>
    </Popover>
  </div>
</template>

<style scoped>
.ame-slot { display: inline-flex; flex-shrink: 0; }

.ame-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-warning-fg);
  cursor: pointer;
}

.ame-trigger:hover { background: var(--fui-neutral-hover); }

.ame-trigger:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.ame-trigger.is-idle { color: var(--fui-text-3); }
.ame-trigger.is-idle:hover { color: var(--fui-text-1); }

/*
  角标压在图标右上角，描边用页面底色让它从按钮上「浮」起来。
  不能伸出按钮外：外层余额条是 overflow: hidden（收款方式多了要裁），伸出去的部分会被切掉
*/
.ame-badge {
  position: absolute;
  top: 0;
  right: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  box-sizing: border-box;
  border: 2px solid var(--fui-page-bg);
  border-radius: var(--fui-radius-full);
  background: var(--fui-warning-fg);
  color: var(--fui-on-brand);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
  pointer-events: none;
}

/* 在 Popover 自带内边距外再留一圈，列表卡片的边框不贴着弹窗边缘 */
.ame-body {
  width: min(400px, calc(100vw - 32px));
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 6px;
  font-family: var(--fui-font-base);
}

.ame-head {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--fui-stroke-2);
}

.ame-title {
  margin: 0;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.ame-sub {
  margin: 2px 0 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

.ame-sub--num {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.ame-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
}

.ame-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px 12px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.ame-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--fui-stroke-2);
  border-left: 2px solid var(--fui-warning-fg);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
}

.ame-row:hover { background: var(--fui-neutral-hover); }
.ame-row.is-ignored { border-left-color: var(--fui-stroke-1); }

.ame-row-top,
.ame-row-bottom {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.ame-addr {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.ame-amt {
  flex-shrink: 0;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.ame-remark {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
}

.ame-meta {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

.ame-act {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--fui-brand);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 1;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}

.ame-act:hover:not(:disabled) {
  border-color: var(--fui-brand-hover);
  background: var(--fui-brand-hover);
}

.ame-act.is-ghost {
  border-color: var(--fui-stroke-1);
  background: transparent;
  color: var(--fui-text-2);
}

.ame-act.is-ghost:hover:not(:disabled) {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-hover);
}

.ame-act:disabled {
  cursor: default;
  opacity: 0.6;
}

.ame-act:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.ame-ignored {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ame-ignored-head {
  padding: 4px 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  cursor: pointer;
}

.ame-ignored[open] .ame-ignored-head { margin-bottom: 6px; }
.ame-ignored .ame-row + .ame-row { margin-top: 6px; }
</style>
