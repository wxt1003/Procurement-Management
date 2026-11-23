<script setup lang="ts">
/**
 * 账本流水待办横幅（工具栏下方、横跨整个工作台）——**只负责报事**。
 *
 * 原先挂在详情区顶部、只报「当前打开账本」的待办：不选账本就看不见，切走一个地址
 * 提示就消失。提到工具栏下方后它是全量常驻的，位置固定，不跟着选中项跳。
 *
 * 动作分工：横幅只有一个按钮位，面对多条待办时它说不出自己在办**谁** ——
 * 点下去右侧会突然跳到一个用户没选过的地址，表单里是一笔他没看过的金额。
 * 所以多条时横幅不执行，只把人送到工具栏 Popover（那里每行都写着地址、金额、日期，
 * 动作贴在对应行上）。
 *
 * 唯一例外是**只剩一条**：目标唯一、无歧义，还要绕一层 Popover 纯属摩擦，
 * 于是横幅直接给终态动作，并把地址写进文案里。
 */
import { computed } from 'vue'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'
import { sumMoney } from '../../utils/money'

const {
  actionableReminders: reminders,
  openPaymentReminder,
  openReminderPanel,
  canEditAccount,
} = useLedgerWorkspace()

const pendingCreates = computed(() => reminders.value.filter(r => r.action === 'CREATE_PAYMENT'))
const pendingDeletes = computed(() => reminders.value.filter(r => r.action === 'DELETE_PAYMENT'))
const pendingTotal = computed(() => sumMoney(reminders.value.map(r => r.amount || 0)))

/** 只剩一条时才拿得到目标，也只有这时横幅才允许直接执行 */
const single = computed(() => (reminders.value.length === 1 ? reminders.value[0] : null))

const summary = computed(() => {
  const one = single.value
  if (one) {
    const what = one.action === 'CREATE_PAYMENT' ? '资金流水收款未登记' : '账本收款失去资金来源'
    return `${one.ledgerAddress} 有 1 笔${what} · ¥${one.amount.toLocaleString()}`
  }
  const parts: string[] = []
  if (pendingCreates.value.length) parts.push(`${pendingCreates.value.length} 笔资金流水收款未登记`)
  if (pendingDeletes.value.length) parts.push(`${pendingDeletes.value.length} 笔账本收款失去资金来源`)
  return `${parts.join('，')} · 共 ¥${pendingTotal.value.toLocaleString()}`
})
</script>

<template>
  <div
    v-if="reminders.length"
    class="ledger-reminder-bar"
    :class="{ 'has-delete': pendingDeletes.length > 0 }"
    role="status"
  >
    <FluentIcon name="warning" :size="15" />
    <span class="lrb-text">{{ summary }}</span>

    <!-- 实心 = 执行（就地办完这一条） -->
    <button
      v-if="single && canEditAccount && !single.ledgerMatches?.length"
      type="button"
      class="lrb-act"
      :class="{ 'is-delete': single.action === 'DELETE_PAYMENT' }"
      @click="openPaymentReminder(single)"
    >{{ single.action === 'DELETE_PAYMENT' ? '处理撤销' : '去登记' }}</button>

    <!-- 描边 = 导航（送到工具栏 Popover 逐条办）；描边跟着横幅色调走，黄/红两态都不违和 -->
    <button
      v-else
      type="button"
      class="lrb-nav"
      @click="openReminderPanel"
    >查看 {{ reminders.length }} 笔待办</button>
  </div>
</template>

<style scoped>
/* ── 账本流水待办：整幅提示条 ──
   占布局流、把下面的列表往下推，而不是浮在上面挡住内容。
   用警示黄而不是信息蓝：蓝色和页面里大量的品牌蓝控件糊在一起，扫视时会被当成装饰。 */
.ledger-reminder-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding: 8px 12px;
  border: 1px solid var(--fui-warning-stroke, #FFE17B);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-warning-bg, #FFF4CE);
  color: var(--fui-warning-fg, #835B00);
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-sm);
}

/* 有「已删除的资金流水」要清理时升级成红色：这类是数据对不上，比漏登记更急 */
.ledger-reminder-bar.has-delete {
  border-color: var(--fui-danger-stroke, #F8B6BC);
  background: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
}

.ledger-reminder-bar i { flex-shrink: 0; }

.lrb-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.lrb-act {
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

.lrb-act:hover {
  border-color: var(--fui-brand-hover, #115EA3);
  background: var(--fui-brand-hover, #115EA3);
}

.lrb-act.is-delete {
  border-color: var(--fui-danger-fg, #BC1010);
  background: var(--fui-danger-fg, #BC1010);
}

.lrb-act.is-delete:hover {
  border-color: color-mix(in srgb, var(--fui-danger-fg) 86%, var(--fui-text-1));
  background: color-mix(in srgb, var(--fui-danger-fg) 86%, var(--fui-text-1));
}

.lrb-act:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD);
  outline-offset: 2px;
}

/* 导航按钮用 currentColor 描边：横幅黄态它是琥珀色、红态它是红色，
   不会出现「黄底上一枚品牌蓝按钮」这种和语义打架的配色 */
.lrb-nav {
  flex-shrink: 0;
  height: 24px;
  padding: 0 10px;
  border: 1px solid currentColor;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.lrb-nav:hover { background: var(--fui-neutral-pressed); }

.lrb-nav:focus-visible {
  outline: 1px solid currentColor;
  outline-offset: 2px;
}
</style>
