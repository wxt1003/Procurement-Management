<script setup lang="ts">
/**
 * 账本流水待办入口（工具栏角标 + Popover）。
 *
 * **刻意不再做右下角浮层。** 每条待办都带明确动作（去记收款 / 去删除流水），
 * 属于要持久停留、可随时回访的任务，不是 toast —— 原先的自动弹出 + 8 秒自动收起
 * 会盖住右侧流水区，还会在用户刚要点按钮时把目标抽走。
 * 改成工具栏里的常驻角标按钮后：待办有了固定住址，展开时锚定在按钮下方，
 * 不遮挡列表和详情，也不抢焦点。新待办到达只做一次角标动画 + 一条 toast。
 *
 * 逐条处理仍走 `openPaymentReminder`（补录会开流水表单让用户确认金额）；
 * 「全部补录」只覆盖 CREATE_PAYMENT，删除类始终逐条确认。
 *
 * **这里是待办的唯一操作层。** 上方横幅（LedgerReminderBar）只负责报事，多条时
 * 它的按钮把人送到这个 Popover 来 —— 因为只有这里的每一行都写着地址/金额/日期，
 * 动作贴在对应行上，用户始终看得见自己在办谁。
 */
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import Popover from 'primevue/popover'
import { useToast } from 'primevue/usetoast'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { sumMoney } from '../../utils/money'
import type { AccountPaymentReminder, AccountPaymentLedgerMatch, PendingDebtReview } from '../../types'

const {
  actionableReminders: reminders,
  ignoredReminders,
  remindersLoading: loading,
  reminderPanelOpenRequest,
  reminderBusyKey,
  ignoreDialogVisible,
  openPaymentReminder,
  ignorePaymentReminder,
  linkPaymentReminder,
  restorePaymentReminder,
  pendingReviews,
  openReviewDialog,
  openReviewLedger,
  canEditAccount,
} = useLedgerWorkspace()

const toast = useToast()
const popover = ref<InstanceType<typeof Popover> | null>(null)
const triggerEl = ref<HTMLButtonElement | null>(null)
const isPopping = ref(false)
let popTimer: ReturnType<typeof setTimeout> | null = null
let openTimer: ReturnType<typeof setTimeout> | null = null

const createList = computed(() => reminders.value.filter(r => r.action === 'CREATE_PAYMENT'))
const deleteList = computed(() => reminders.value.filter(r => r.action === 'DELETE_PAYMENT'))
/** 待复核（只有复核权限的人拿得到）和流水待办一起计数：都是要有人去处理的账 */
const totalCount = computed(() => reminders.value.length + pendingReviews.value.length)
const hasDelete = computed(() => deleteList.value.length > 0 || pendingReviews.value.length > 0)
const totalAmount = computed(() => sumMoney(reminders.value.map(r => r.amount || 0)))
/** 角标超过 99 就收成 99+，免得把圆形撑成长条 */
const badgeText = computed(() => (totalCount.value > 99 ? '99+' : String(totalCount.value)))
/** 按钮只剩图标+角标，文字说明全靠 tooltip / aria-label 兜住 */
const triggerLabel = computed(() =>
  totalCount.value
    ? `账本流水待办 ${totalCount.value} 笔，点击查看`
    : '账本流水待办：暂无')

function formatMoney(value: number) {
  return value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

function toggle(event: Event) {
  popover.value?.toggle(event)
}

/**
 * 横幅点「查看 N 笔待办」时从这里弹开。
 *
 * Popover 要靠一个真实元素定位和做外部点击判定，横幅拿不到这个按钮，
 * 所以由本组件监听信号、用自己的 trigger 当锚点 —— 弹出位置和用户直接点角标时完全一致。
 *
 * **必须延到下一个宏任务再 show。** Popover 的外部点击监听以 `eventTarget`
 * （这里是工具栏按钮）判定「自己人」，横幅按钮不在其内；而 watcher 是在微任务里 flush 的，
 * 正好卡在这次 click 冒泡到 document 之前 —— 浮层刚打开就被同一次点击当成外部点击关掉，
 * 表现为「闪一下」。setTimeout 让 show 发生在这轮事件派发彻底结束之后。
 */
watch(reminderPanelOpenRequest, () => {
  const anchor = triggerEl.value
  if (!anchor) return
  if (openTimer) clearTimeout(openTimer)
  openTimer = setTimeout(() => {
    popover.value?.show({ currentTarget: anchor } as unknown as Event, anchor)
  }, 0)
})

/** 逐条处理都会拉起表单或确认框，先收起浮层免得叠在一起 */
function handleSelect(reminder: AccountPaymentReminder) {
  popover.value?.hide()
  openPaymentReminder(reminder)
}

function handleLink(reminder: AccountPaymentReminder, match: AccountPaymentLedgerMatch) {
  popover.value?.hide()
  linkPaymentReminder(reminder, match)
}

function handleIgnore(reminder: AccountPaymentReminder) {
  void ignorePaymentReminder(reminder)
}

function handleRestore(reminder: AccountPaymentReminder) {
  void restorePaymentReminder(reminder)
}

function handleReview(item: PendingDebtReview) {
  popover.value?.hide()
  openReviewDialog(item)
}

function handleViewLedger(item: PendingDebtReview) {
  popover.value?.hide()
  void openReviewLedger(item)
}

/** 确认框一开就让位，否则浮层会僵在遮罩底下，看着像没关掉的残影 */
watch(ignoreDialogVisible, visible => {
  if (visible) popover.value?.hide()
})

/**
 * 待办到达时报一声。
 *
 * 最常见的路径是「在资金流水里录完欠款 → 切到账本页」，待办是跟着**首次加载**
 * 一起到的 —— 原来的浮层就是靠首载自动展开报的信，所以首载有待办必须照样提示，
 * 只是文案不同：首载说「有 N 笔待处理」，会话中途冒出来的说「新增 M 笔」。
 *
 * 挂在 loading 落定而不是列表长度上：长度不变的刷新不会误报，
 * 首载拿到 0 笔时也能正确记下基线（长度 watch 在 0 → 0 时根本不触发）。
 */
let lastSeen = -1
watch(loading, isLoading => {
  if (isLoading) return
  const count = reminders.value.length
  const isFirstLoad = lastSeen < 0
  const added = isFirstLoad ? count : count - lastSeen
  lastSeen = count
  if (added <= 0) return

  isPopping.value = true
  if (popTimer) clearTimeout(popTimer)
  popTimer = setTimeout(() => { isPopping.value = false }, 900)
  toast.add({
    severity: 'info',
    summary: isFirstLoad ? `有 ${count} 笔流水待办待处理` : `新增 ${added} 笔流水待办`,
    detail: '在工具栏「流水待办」中处理',
    life: 3000,
  })
})

onBeforeUnmount(() => {
  if (popTimer) clearTimeout(popTimer)
  if (openTimer) clearTimeout(openTimer)
})
</script>

<template>
  <!--
    常驻不隐藏：这个按钮是待办的「固定住址」，一有一没会把旁边的建档按钮挤来挤去。
    没待办时退成安静的灰态，点开是空状态，位置永远不动。
  -->
  <div class="lrt-slot">
    <button
      ref="triggerEl"
      type="button"
      class="lrt-trigger"
      :class="{ 'is-idle': !totalCount, 'is-danger': hasDelete, 'is-popping': isPopping }"
      :aria-label="triggerLabel"
      v-tooltip.top="triggerLabel"
      aria-haspopup="dialog"
      @click="toggle"
    >
      <FluentIcon :name="hasDelete ? 'warning' : 'warning'" :size="20" />
      <span v-if="totalCount" class="lrt-badge">{{ badgeText }}</span>
    </button>

    <Popover ref="popover" class="lrt-popover">
      <div class="lrt-body">
        <header class="lrt-head">
          <div class="lrt-head-text">
            <h3 class="lrt-title">账本流水待办</h3>
            <p class="lrt-sub">
              {{ reminders.length }} 笔 · 合计 ¥{{ formatMoney(totalAmount) }}<template v-if="pendingReviews.length"> · 待复核 {{ pendingReviews.length }} 笔</template>
            </p>
          </div>
        </header>

        <div class="lrt-list">
          <div v-if="loading && !totalCount" class="lrt-hint">
            <FluentIcon name="sync" :size="16" class="lrt-spin" />
            <span>正在读取待办流水…</span>
          </div>
          <div v-else-if="!totalCount" class="lrt-hint">
            <FluentIcon name="checkmark-circle" :filled="true" :size="18" />
            <span>暂无待处理流水</span>
          </div>

          <template v-else>
            <!-- 最要紧的放最上面：退货冲减对不上退货单、减免超过审核金额的（收款对不上每日流水的在每日流水页提醒） -->
            <section v-if="pendingReviews.length" class="lrt-group">
              <h4 class="lrt-group-head">
                <span class="lrt-tag lrt-tag--danger">待复核</span>
                <span class="lrt-group-count">{{ pendingReviews.length }} 笔</span>
                <span class="lrt-group-note">退货冲减对不上退货单 / 减免超过审核金额</span>
              </h4>
              <article v-for="item in pendingReviews" :key="`review:${item.transactionId}`" class="lrt-row is-delete">
                <div class="lrt-row-top">
                  <span class="lrt-addr" :title="item.ledgerAddress">{{ item.ledgerAddress }}</span>
                  <span class="lrt-amt is-delete">¥{{ formatMoney(Math.abs(item.amount)) }}</span>
                </div>
                <div class="lrt-row-bottom">
                  <span class="lrt-meta">
                    {{ item.customer }} · {{ item.date }} · {{ item.type === 'DEBT' ? '退货冲减' : item.type === 'WRITE_OFF' ? `减免 · ${item.writeOffReason}` : (item.method || '收款') }}<template v-if="item.ledgerStatus === 'ARCHIVED'"> · 已归档</template>
                  </span>
                  <button type="button" class="lrt-act is-ghost" @click="handleViewLedger(item)">查看</button>
                  <button type="button" class="lrt-act is-delete" @click="handleReview(item)">复核</button>
                </div>
              </article>
            </section>

            <section v-if="createList.length" class="lrt-group">
              <h4 class="lrt-group-head">
                <span class="lrt-tag lrt-tag--brand">待核对每日流水</span>
                <span class="lrt-group-count">{{ createList.length }} 笔</span>
              </h4>
              <article v-for="reminder in createList" :key="`create:${reminder.syncKey}`" class="lrt-row">
                <div class="lrt-row-top">
                  <span class="lrt-addr" :title="reminder.ledgerAddress">{{ reminder.ledgerAddress }}</span>
                  <span class="lrt-amt">¥{{ formatMoney(reminder.amount) }}</span>
                </div>
                <details v-if="reminder.ledgerMatches?.length" class="lrt-matches">
                  <summary class="lrt-matches-head">
                    <FluentIcon name="chevron-right" :size="12" class="lrt-matches-arrow" />
                    <span>关联已有收款（{{ reminder.ledgerMatches.length }}）</span>
                  </summary>
                  <div class="lrt-matches-list">
                    <div v-for="match in reminder.ledgerMatches" :key="match.transactionId" class="lrt-match">
                      <span
                        :title="`${match.ledgerAddress} · ${match.date} · ¥${formatMoney(match.amount)}${match.paymentMethod ? ` · ${match.paymentMethod}` : ''} · #${match.transactionId}${match.remark ? ` · ${match.remark}` : ''}`"
                      >{{ match.ledgerAddress }} · {{ match.date }} · ¥{{ formatMoney(match.amount) }}<template v-if="match.paymentMethod"> · {{ match.paymentMethod }}</template> · #{{ match.transactionId }}
                        <template v-if="match.remark"> · {{ match.remark }}</template></span>
                      <button v-if="canEditAccount" type="button" class="lrt-act is-ghost" :disabled="Boolean(reminderBusyKey)"
                              @click="handleLink(reminder, match)">{{ match.previousLink ? '核对这笔' : '关联这笔' }}</button>
                    </div>
                  </div>
                </details>
                <div class="lrt-row-bottom">
                  <span class="lrt-meta">
                    {{ reminder.customer }} · {{ reminder.date }}<template v-if="reminder.paymentMethod"> · {{ reminder.paymentMethod }}</template><template v-if="reminder.ledgerStatus === 'ARCHIVED'"> · 已归档</template>
                  </span>
                  <button
                    v-if="canEditAccount && !reminder.ledgerMatches?.some(match => match.previousLink)"
                    type="button"
                    class="lrt-act is-ghost"
                    :disabled="Boolean(reminderBusyKey)"
                    title="隐藏这条待办提醒"
                    @click="handleIgnore(reminder)"
                  >忽略</button>
                  <button v-if="canEditAccount && !reminder.ledgerMatches?.some(match => match.previousLink)"
                          type="button" class="lrt-act" @click="handleSelect(reminder)">去记收款</button>
                </div>
              </article>
            </section>

            <section v-if="deleteList.length" class="lrt-group">
              <h4 class="lrt-group-head">
                <span class="lrt-tag lrt-tag--danger">待撤销收款</span>
                <span class="lrt-group-count">{{ deleteList.length }} 笔</span>
                <span class="lrt-group-note">资金流水已删除或变更</span>
              </h4>
              <article
                v-for="reminder in deleteList"
                :key="`delete:${reminder.transactionId}`"
                class="lrt-row is-delete"
              >
                <div class="lrt-row-top">
                  <span class="lrt-addr" :title="reminder.ledgerAddress">{{ reminder.ledgerAddress }}</span>
                  <span class="lrt-amt is-delete">¥{{ formatMoney(reminder.amount) }}</span>
                </div>
                <div class="lrt-row-bottom">
                  <span class="lrt-meta">
                    {{ reminder.customer }} · {{ reminder.date }}<template v-if="reminder.paymentMethod"> · {{ reminder.paymentMethod }}</template>
                  </span>
                  <button v-if="canEditAccount" type="button" class="lrt-act is-delete" @click="handleSelect(reminder)">去撤销</button>
                </div>
              </article>
            </section>
          </template>

          <!--
            已忽略的收起在最底下：它们不该再占注意力，但也不能就此失踪 ——
            「这笔记过了」是一句人做的担保，人会记错也会点错，得留条回头路。
          -->
          <details v-if="ignoredReminders.length" class="lrt-ignored">
            <summary class="lrt-ignored-head">
              已忽略 {{ ignoredReminders.length }} 笔
            </summary>
            <article
              v-for="reminder in ignoredReminders"
              :key="`ignored:${reminder.syncKey}`"
              class="lrt-row is-ignored"
            >
              <div class="lrt-row-top">
                <span class="lrt-addr" :title="reminder.ledgerAddress">{{ reminder.ledgerAddress }}</span>
                <span class="lrt-amt">¥{{ formatMoney(reminder.amount) }}</span>
              </div>
              <div class="lrt-row-bottom">
                <span class="lrt-meta">{{ reminder.customer }} · {{ reminder.date }}</span>
                <button
                  v-if="canEditAccount"
                  type="button"
                  class="lrt-act is-ghost"
                  :disabled="Boolean(reminderBusyKey)"
                  @click="handleRestore(reminder)"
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
/* ═══════════════════════════════════════════════════════════════
   Fluent 2 — 工具栏待办角标按钮
   ═══════════════════════════════════════════════════════════════ */
.lrt-slot { display: inline-flex; }

.lrt-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  /* 有待办 = 警示黄，和下面的横幅同一套语义色；品牌蓝留给「这是个可点的主操作」，
     一个状态只用一种编码，扫视时不会把两处当成两件事 */
  color: var(--fui-warning-fg, #835B00);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

/* 无底色无边框，hover 只加一层中性底当可点性提示，不改状态色 */
.lrt-trigger:hover {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
}

.lrt-trigger:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD);
  outline-offset: 2px;
}

/* 无待办：退成安静的中性图标，不跟旁边的主操作抢注意力，但位置守住不动 */
.lrt-trigger.is-idle {
  color: var(--fui-text-3, #616161);
}

.lrt-trigger.is-idle:hover {
  color: var(--fui-text-1, #242424);
}

.lrt-trigger.is-danger {
  background: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
}

.lrt-trigger.is-danger:hover {
  background: color-mix(in srgb, var(--fui-danger-bg) 85%, var(--fui-danger-stroke));
}

/*
  角标浮在图标右上角（不再和图标并排占一行宽度）。
  2px 描边用画布底色，让圆形从按钮边框上「浮」起来，不会和边框糊成一团。
*/
.lrt-badge {
  position: absolute;
  top: -5px;
  right: -5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  box-sizing: border-box;
  border: 2px solid var(--fui-page-bg);
  border-radius: 9999px;
  background: var(--fui-warning-fg, #835B00);
  color: var(--fui-on-brand);
  font-family: var(--fui-font-number, inherit);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
  pointer-events: none;
}

.lrt-trigger.is-danger .lrt-badge { background: var(--fui-danger-fg, #BC1010); }

/* 新待办到来时角标弹一下就停 —— 不做无限脉冲，那是干扰不是提示 */
.lrt-trigger.is-popping .lrt-badge { animation: lrt-pop 900ms cubic-bezier(0.33, 0, 0.67, 1); }

@keyframes lrt-pop {
  0%, 100% { transform: scale(1); }
  20% { transform: scale(1.35); }
  40% { transform: scale(0.95); }
  60% { transform: scale(1.18); }
}

.lrt-spin { animation: lrt-spin-anim 1s linear infinite; }

@keyframes lrt-spin-anim {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* ═══════════════════════════════════════════════════════════════
   Popover 内容
   ═══════════════════════════════════════════════════════════════ */
.lrt-body {
  width: min(400px, calc(100vw - 32px));
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-family: var(--fui-font-base);
}

.lrt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
}

.lrt-head-text { min-width: 0; }

.lrt-title {
  margin: 0;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 1.3;
}

.lrt-sub {
  margin: 2px 0 0;
  font-family: var(--fui-font-number, inherit);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  line-height: 1.3;
}

.lrt-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 340px;
  overflow-y: auto;
}

.lrt-list::-webkit-scrollbar { width: 4px; }
.lrt-list::-webkit-scrollbar-thumb { border-radius: 999px; background: var(--fui-stroke-1, #D1D1D1); }

.lrt-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px 12px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-base);
}

.lrt-group { display: flex; flex-direction: column; gap: 6px; }

/* 分组头承担类型说明，卡片里就不必逐条重复同一句话了 */
.lrt-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: var(--fui-fs-xs);
  font-weight: 400;
}

.lrt-tag {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm, 2px);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
}

.lrt-tag--brand {
  border: 1px solid var(--fui-brand-border, #B4D6FA);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
}

.lrt-tag--danger {
  border: 1px solid var(--fui-danger-stroke, #F8B6BC);
  background: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
}

.lrt-group-count {
  font-family: var(--fui-font-number, inherit);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: var(--fui-text-2, #424242);
}

.lrt-group-note {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fui-text-3, #616161);
}

/* 每条压到两行：地址+金额 / 客户·日期·方式+动作 */
.lrt-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-left: 3px solid var(--fui-brand, #0F6CBD);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.lrt-row.is-delete { border-left-color: var(--fui-danger-fg, #BC1010); }
.lrt-row:hover { background: var(--fui-neutral-hover, rgba(0, 0, 0, .04)); }

.lrt-row-top,
.lrt-row-bottom {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.lrt-addr {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.lrt-amt {
  flex-shrink: 0;
  font-family: var(--fui-font-number, inherit);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.lrt-amt.is-delete { color: var(--fui-danger-fg, #BC1010); }

.lrt-meta {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
}

.lrt-act {
  flex-shrink: 0;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--fui-brand, #0F6CBD);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.lrt-act:hover {
  background: var(--fui-brand-hover, #115EA3);
  border-color: var(--fui-brand-hover, #115EA3);
}

/* 「忽略」是副动作，也是有代价的动作：留成描边的中性按钮，
   别和旁边那个「去记收款」抢，更别让它看着比正解还顺手 */
.lrt-act.is-ghost {
  border-color: var(--fui-stroke-1, #D1D1D1);
  background: transparent;
  color: var(--fui-text-2, #424242);
}

.lrt-act.is-ghost:hover:not(:disabled) {
  border-color: var(--fui-text-3, #616161);
  background: var(--fui-neutral-hover, rgba(0, 0, 0, .04));
}

.lrt-act:disabled { opacity: 0.55; cursor: default; }

/* 账本里疑似已有的那笔 —— 证据行，压在地址和动作之间 */
.lrt-matches {
  margin: 2px 0;
}

.lrt-matches-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  margin-left: -6px;
  border-radius: var(--fui-radius-md);
  list-style: none;
  cursor: pointer;
  user-select: none;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-brand);
  transition: background-color 0.12s ease, color 0.12s ease, transform 0.1s ease;
}

.lrt-matches-head::-webkit-details-marker {
  display: none;
}

.lrt-matches-head:hover {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand-hover);
}

.lrt-matches-head:active {
  background: var(--fui-brand-subtle-hover);
  transform: scale(0.98);
}

.lrt-matches-head:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.lrt-matches-arrow {
  flex-shrink: 0;
  transition: transform 0.16s ease;
}

.lrt-matches[open] .lrt-matches-arrow {
  transform: rotate(90deg);
}

.lrt-matches-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
  padding: 6px 8px;
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.lrt-match {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  line-height: 1.4;
}

.lrt-match span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ── 已忽略分组 ── */
.lrt-ignored {
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lrt-ignored-head {
  cursor: pointer;
  list-style: none;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3, #616161);
}

.lrt-ignored-head::-webkit-details-marker { display: none; }

.lrt-ignored-head::before {
  content: '▸';
  display: inline-block;
  margin-right: 4px;
  transition: transform 0.12s ease;
}

.lrt-ignored[open] .lrt-ignored-head::before { transform: rotate(90deg); }

.lrt-ignored-note {
  margin-left: 6px;
  font-weight: 400;
}

.lrt-row.is-ignored {
  border-left-color: var(--fui-stroke-1, #D1D1D1);
  opacity: 0.75;
}

.lrt-act.is-delete {
  border-color: var(--fui-danger-fg, #BC1010);
  background: var(--fui-danger-fg, #BC1010);
}

.lrt-act.is-delete:hover {
  border-color: color-mix(in srgb, var(--fui-danger-fg) 88%, var(--fui-text-1));
  background: color-mix(in srgb, var(--fui-danger-fg) 88%, var(--fui-text-1));
}

.lrt-act:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD);
  outline-offset: 2px;
}

/* ── 深色主题：行底色和分隔线由 token 自带深色值 ── */
/* 角标描边跟着深色画布走，否则白圈会在按钮上留一道亮边 */
.dark .lrt-badge { border-color: var(--fui-page-bg); }

@media (prefers-reduced-motion: reduce) {
  .lrt-trigger.is-popping .lrt-badge,
  .lrt-spin {
    animation: none;
  }
  .lrt-matches-head,
  .lrt-matches-arrow {
    transition: none;
  }
}
</style>
