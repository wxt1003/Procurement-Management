<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Dialog from 'primevue/dialog'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import type { Ledger } from '../../types'
import type { IconName } from '../common/icons'

const {
  debtOrderDialogVisible,
  debtOrderLoading,
  debtOrderSearch,
  debtLedgers,
  debtLedgerSelectedId,
  debtOrderTargetRow,
  filteredDebtLedgers,
  selectedDebtLedger,
  loadDebtLedgers,
  selectDebtLedger,
  applyDebtOrderSelection,
  handleDebtOrderDialogHide,
  ledgerUnlinkedPayment,
  ledgerGrossTotal,
} = useAccountWorkspace()

/* ═══════════════════════════════════════════════════════════════════════════
   这个弹窗只做一件事：把当前这笔「欠款入账」资金流水，绑到某个客户地址账本上。
   难得的不是「选地址」，而是**冲抵**：地址账本里可能已经先记了一笔收款
   （账本已记、但还没进资金流水），于是 ledger.total 已经是冲抵后的数，
   用户在这里只看到 ¥0 会不知道这笔钱去哪了。
   所以每一行都要回答三件事：这是哪个地址 / 原来欠多少 / 账本里那笔未入流水的
   收款，是不是就是**我正在录的这笔**（金额对得上就叫「与本笔一致」）。
   ═══════════════════════════════════════════════════════════════════════════ */

const showSettled = ref(false)
const listRef = ref<HTMLElement | null>(null)

/** 金额统一两位小数 + 千分位；金额本身不带符号，正负由文案与颜色承担 */
function formatMoneyVal(val: number | null | undefined): string {
  return Number(val || 0).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** 这个地址有没有「账本已记、未入流水」的收款 */
function isOffset(ledger: Ledger): boolean {
  return Boolean(ledgerUnlinkedPayment(ledger))
}

/** 金额语义色：正数=还欠（红），负数=多收结余（绿），零=平 */
function amountTone(val: number): string {
  const amount = Number(val || 0)
  if (amount > 0) return 'is-debt'
  if (amount < 0) return 'is-credit'
  return 'is-zero'
}

/** 常规地址的金额口径标签 */
function balanceLabel(val: number): string {
  const amount = Number(val || 0)
  if (amount === 0) return '已结清'
  if (amount < 0) return '账面结余'
  return '当前欠款'
}

/** 冲抵状态胶囊：主数字是「原始欠款」时，得说清冲抵后是什么状态 */
function offsetStatus(ledger: Ledger): { label: string, tone: string } {
  const current = Number(ledger.total || 0)
  if (current === 0) return { label: '已结清', tone: 'is-success' }
  if (current > 0) return { label: '部分冲抵', tone: 'is-warning' }
  return { label: '账面结余', tone: 'is-info' }
}

/** 当前待关联流水行的金额（用来判断账本那笔收款是不是就是本笔） */
const flowAmount = computed(() => Math.abs(Number(debtOrderTargetRow.value?.amount || 0)))

/**
 * 账本已记但未入流水的那笔收款：金额 + 最近日期 + 冲抵后的当前账面。
 * 这一行是整行的「为什么」——把两个数的来路一次讲清。
 */
function offsetNote(ledger: Ledger): string {
  const pending = ledgerUnlinkedPayment(ledger)
  if (!pending) return ''
  const head = pending.count > 1
    ? `地址账本有 ${pending.count} 笔付款记录，共 ¥${formatMoneyVal(pending.amount)}未记入流水`
    : `地址账本有 ¥${formatMoneyVal(pending.amount)}付款记录未记入流水`
  return `${head}（记录日期:${pending.latestDate}）`
}

/** 与本笔流水的金额是否对得上——这是把「困惑的对账」变成「安心的确认」的关键 */
function matchChip(ledger: Ledger): { tone: string, text: string } | null {
  const pending = ledgerUnlinkedPayment(ledger)
  const flow = flowAmount.value
  if (!pending || flow <= 0) return null
  const same = Math.round(pending.amount * 100) === Math.round(flow * 100)
  return same
    ? { tone: 'is-success', text: '与本笔金额一致' }
    : { tone: 'is-warning', text: `与本笔 ¥${formatMoneyVal(flow)} 不一致` }
}

function noteTone(ledger: Ledger): string {
  return matchChip(ledger)?.tone ?? 'is-info'
}

function noteIcon(ledger: Ledger): IconName {
  const tone = matchChip(ledger)?.tone
  if (tone === 'is-success') return 'checkmark-circle'
  if (tone === 'is-warning') return 'warning'
  return 'info'
}

/** 默认视图收起来的已结清地址（搜索时为空，因为搜索本来就是查全部） */
const hiddenLedgers = computed(() =>
  debtLedgers.value.filter(ledger => !filteredDebtLedgers.value.some(item => item.id === ledger.id)))

const settledCount = computed(() => hiddenLedgers.value.length)

/** 列表最终渲染的数据：默认只给欠款/待入流水的，开关打开后把已结清的补在后面。
    搜索永远覆盖全部地址，此时不再叠加开关，避免把不匹配的行混进来。 */
const displayLedgers = computed(() => {
  if (debtOrderSearch.value.trim()) return filteredDebtLedgers.value
  return showSettled.value
    ? [...filteredDebtLedgers.value, ...hiddenLedgers.value]
    : filteredDebtLedgers.value
})

const canToggleSettled = computed(() =>
  !debtOrderSearch.value.trim() && (settledCount.value > 0 || showSettled.value))

/** 当前流水行的摘要（日期 · 方式 · 金额），作为整个弹窗的「锚点」只出现一次 */
const targetRowSummary = computed(() => {
  const row = debtOrderTargetRow.value
  if (!row) return ''
  const parts: string[] = []
  if (row.date) parts.push(row.date)
  if (row.paymentMethod) parts.push(row.paymentMethod)
  if (Number(row.amount || 0) !== 0) parts.push(`¥${formatMoneyVal(Math.abs(Number(row.amount)))}`)
  return parts.join(' · ')
})

/** ↑↓ 在列表里移动选择，并把焦点带过去——选择列表的基本盘 */
async function moveSelection(delta: number) {
  const list = displayLedgers.value
  if (!list.length) return
  const current = list.findIndex(ledger => ledger.id === debtLedgerSelectedId.value)
  const nextIndex = current < 0
    ? (delta > 0 ? 0 : list.length - 1)
    : Math.min(list.length - 1, Math.max(0, current + delta))
  debtLedgerSelectedId.value = list[nextIndex].id
  await nextTick()
  const rows = listRef.value?.querySelectorAll<HTMLElement>('.dbp-row')
  rows?.[nextIndex]?.focus()
  rows?.[nextIndex]?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <Dialog
    v-model:visible="debtOrderDialogVisible"
    modal
    :draggable="false"
    class="fui-dp-dialog"
    :style="{ width: '720px', maxWidth: 'calc(100vw - 32px)' }"
    @hide="handleDebtOrderDialogHide"
  >
    <!-- ── 头部：标题 + 本笔流水锚点 ── -->
    <template #header>
      <div class="dbp-header">
        <div class="dbp-header-text">
          <h2 class="dbp-title">关联欠款地址</h2>
          <p class="dbp-sub">为这笔资金流水选择对应的客户欠款地址</p>
        </div>
        <span v-if="targetRowSummary" class="dbp-flow-chip" :title="`待登记流水：${targetRowSummary}`">
          <FluentIcon name="link" :size="12" />
          <span>{{ targetRowSummary }}</span>
        </span>
      </div>
    </template>

    <div class="dbp-body">
      <!-- ── 工具条：搜索优先 ── -->
      <div class="dbp-toolbar">
        <div class="dbp-search">
          <FluentIcon name="search" :size="14" class="dbp-search-icon" />
          <InputText
            v-model="debtOrderSearch"
            class="dbp-search-input"
            placeholder="搜索 地址 / 客户 / 电话"
            autocomplete="off"
          />
          <button
            v-if="Boolean(debtOrderSearch)"
            type="button"
            class="dbp-search-clear"
            title="清空搜索"
            aria-label="清空搜索"
            @click.stop="debtOrderSearch = ''"
          >
            <FluentIcon name="dismiss" :size="12" />
          </button>
        </div>
        <button
          type="button"
          class="dbp-icon-btn"
          title="重新加载欠款地址"
          aria-label="重新加载欠款地址"
          :disabled="debtOrderLoading"
          @click="loadDebtLedgers(true)"
        >
          <FluentIcon name="sync" :size="15" :class="{ 'dbp-spin': debtOrderLoading }" />
        </button>
      </div>

      <!-- ── 计数 + 已结清开关 ── -->
      <div class="dbp-listhead">
        <span class="dbp-count">
          匹配 <strong>{{ displayLedgers.length }}</strong> / {{ debtLedgers.length }} 个地址
        </span>
        <button
          v-if="canToggleSettled"
          type="button"
          class="dbp-filter-chip"
          :class="{ 'is-on': showSettled }"
          @click="showSettled = !showSettled"
        >
          <FluentIcon :name="showSettled ? 'eye-off' : 'eye'" :size="12" />
          <span>{{ showSettled ? '隐藏已结清地址' : `显示已结清地址 ${settledCount}` }}</span>
        </button>
      </div>

      <!-- ── 列表 ── -->
      <div
        ref="listRef"
        class="dbp-list"
        role="radiogroup"
        aria-label="欠款地址列表"
        @keydown.down.prevent="moveSelection(1)"
        @keydown.up.prevent="moveSelection(-1)"
      >
        <!-- 加载态：骨架行比居中转圈更稳，也不会跳 -->
        <template v-if="debtOrderLoading && !displayLedgers.length">
          <div v-for="n in 4" :key="`skeleton-${n}`" class="dbp-skeleton" aria-hidden="true">
            <span class="dbp-skeleton-radio"></span>
            <span class="dbp-skeleton-lines">
              <span class="dbp-skeleton-bar" style="width: 44%" />
              <span class="dbp-skeleton-bar dbp-skeleton-bar--sub" style="width: 28%" />
            </span>
            <span class="dbp-skeleton-bar dbp-skeleton-bar--amount" style="width: 82px" />
          </div>
        </template>

        <!-- 空态：区分「没搜到」和「确实没有欠款地址」 -->
        <div v-else-if="!displayLedgers.length" class="dbp-empty">
          <FluentIcon :name="debtOrderSearch ? 'filter-dismiss' : 'receipt'" :size="26" class="dbp-empty-icon" />
          <p class="dbp-empty-title">
            {{ debtOrderSearch ? `没有找到与「${debtOrderSearch}」匹配的地址` : '暂无欠款地址' }}
          </p>
          <p class="dbp-empty-desc">
            {{ debtOrderSearch ? '换个地址名、客户名或手机号再试' : '当前没有需要关联的欠款，或待入流水的收款' }}
          </p>
        </div>

        <!-- 行 -->
        <template v-else>
          <button
            v-for="ledger in displayLedgers"
            :key="ledger.id"
            type="button"
            class="dbp-row"
            :class="{ 'is-selected': debtLedgerSelectedId === ledger.id }"
            role="radio"
            :aria-checked="debtLedgerSelectedId === ledger.id"
            @click="selectDebtLedger(ledger)"
          >
            <span class="dbp-radio" aria-hidden="true">
              <FluentIcon name="checkmark" :size="11" />
            </span>

            <span class="dbp-row-main">
              <span class="dbp-row-title">
                <strong class="dbp-address">{{ ledger.address }}</strong>
                <span v-if="isOffset(ledger)" class="dbp-pill" :class="offsetStatus(ledger).tone">
                  {{ offsetStatus(ledger).label }}
                </span>
              </span>
              <span class="dbp-row-meta">
                <span>{{ ledger.customer || '未登记客户' }}</span>
                <template v-if="ledger.phone">
                  <i class="dbp-dot">·</i>
                  <span>{{ ledger.phone }}</span>
                </template>
                <i class="dbp-dot">·</i>
                <span>{{ ledger.txCount }} 条流水</span>
              </span>
            </span>

            <span class="dbp-row-amount">
              <strong class="dbp-amount" :class="amountTone(ledgerGrossTotal(ledger))">
                ¥{{ formatMoneyVal(ledgerGrossTotal(ledger)) }}
              </strong>
              <span class="dbp-amount-label">
                {{ isOffset(ledger) ? '原始欠款' : balanceLabel(ledger.total) }}
              </span>
            </span>

            <!-- 冲抵说明：独占一行，讲清「已记多少 / 现在账面多少 / 是否就是本笔」 -->
            <span v-if="isOffset(ledger)" class="dbp-note" :class="noteTone(ledger)">
              <FluentIcon :name="noteIcon(ledger)" :size="12" class="dbp-note-icon" />
              <span class="dbp-note-text">{{ offsetNote(ledger) }}</span>
              <span v-if="matchChip(ledger)" class="dbp-note-chip" :class="matchChip(ledger)!.tone">
                {{ matchChip(ledger)!.text }}
              </span>
            </span>
          </button>
        </template>
      </div>
    </div>

    <!-- ── 底部：结论只播报一次 ── -->
    <template #footer>
      <div class="dbp-footer">
        <div class="dbp-footer-info">
          <template v-if="selectedDebtLedger">
            <FluentIcon name="checkmark-circle" :size="14" class="dbp-footer-ok" />
            <strong class="dbp-footer-address">{{ selectedDebtLedger.address }}</strong>
            <span class="dbp-footer-weak">{{ selectedDebtLedger.customer || '未登记客户' }}</span>
            <i class="dbp-dot">·</i>
            <span class="dbp-footer-amount">
              {{ isOffset(selectedDebtLedger) ? '原始欠款' : '欠款金额' }}
              <strong :class="amountTone(ledgerGrossTotal(selectedDebtLedger))">
                ¥{{ formatMoneyVal(ledgerGrossTotal(selectedDebtLedger)) }}
              </strong>
            </span>
            <template v-if="isOffset(selectedDebtLedger)">
              <i class="dbp-dot">·</i>
              <span class="dbp-footer-amount">
                当前账面
                <strong :class="amountTone(selectedDebtLedger.total)">
                  ¥{{ formatMoneyVal(Math.abs(selectedDebtLedger.total)) }}
                </strong>
              </span>
            </template>
          </template>
          <template v-else>
            <FluentIcon name="info" :size="14" class="dbp-footer-hint-icon" />
            <span>请选择一个欠款地址；点击已选中的地址可取消选择</span>
          </template>
        </div>

        <div class="dbp-footer-actions">
          <Button label="取消" severity="secondary" outlined @click="debtOrderDialogVisible = false" />
          <Button
            :disabled="!debtOrderTargetRow || !selectedDebtLedger"
            @click="applyDebtOrderSelection"
          >
            <FluentIcon name="checkmark" :size="14" />
            <span>确认关联</span>
          </Button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   关联欠款地址 — 单栏、搜索优先、行内自带对账结论
   颜色/圆角/描边全部走 --fui-* token（Aura + Fluent 兼容层），
   不再出现任何硬编码品牌色。
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── 头部 ── */
.dbp-header {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.dbp-header-text {
  flex: 1;
  min-width: 0;
}

.dbp-title {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 650;
  line-height: 21px;
  color: var(--fui-text-1, #334155);
}

.dbp-sub {
  margin: 1px 0 0;
  font-size: var(--fui-fs-sm);
  line-height: 17px;
  color: var(--fui-text-3, #64748b);
}

.dbp-flow-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  max-width: 320px;
  padding: 3px 9px;
  border: 1px solid var(--fui-brand-border, #b4d6fa);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle, #ebf3fc);
  color: var(--fui-brand, #0f6cbd);
  font-size: var(--fui-fs-sm);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dbp-flow-chip > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ── 主体 ──
   高度固定：不随地址卡片数量忽高忽低。列表区域内滚，
   卡片少时下方留白，卡片多时滚动——框子始终一样高。 */
.dbp-body {
  display: flex;
  flex-direction: column;
  height: min(465px, calc(100vh - 180px));
}

.dbp-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 18px 10px;
}

.dbp-search {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1, #cbd5e1);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #ffffff);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.dbp-search:focus-within {
  border-color: var(--fui-brand, #0f6cbd);
  box-shadow: 0 0 0 1px var(--fui-brand, #0f6cbd);
}

.dbp-search-icon {
  flex-shrink: 0;
  color: var(--fui-text-3, #64748b);
}

.dbp-search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0 !important;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: var(--fui-text-1, #334155);
  font-size: var(--fui-fs-sm);
}

.dbp-search-input:focus {
  box-shadow: none;
}

.dbp-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: var(--fui-radius-full, 9999px);
  background: transparent;
  color: var(--fui-text-3, #64748b);
  cursor: pointer;
  transition: background 100ms ease, color 100ms ease;
}

.dbp-search-clear:hover {
  background: var(--fui-neutral-bg-3, #f1f5f9);
  color: var(--fui-text-1, #334155);
}

.dbp-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid var(--fui-stroke-1, #cbd5e1);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #ffffff);
  color: var(--fui-text-2, #475569);
  cursor: pointer;
  transition: background 100ms ease, border-color 100ms ease, color 100ms ease;
}

.dbp-icon-btn:hover:not(:disabled) {
  border-color: var(--fui-brand, #0f6cbd);
  background: var(--fui-brand-subtle, #ebf3fc);
  color: var(--fui-brand, #0f6cbd);
}

.dbp-icon-btn:disabled {
  cursor: default;
  opacity: 0.6;
}

.dbp-listhead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 18px 8px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #64748b);
}

.dbp-count strong {
  color: var(--fui-text-1, #334155);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.dbp-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border: 1px solid var(--fui-stroke-2, #e2e8f0);
  border-radius: var(--fui-radius-full, 9999px);
  background: var(--fui-neutral-bg-1, #ffffff);
  color: var(--fui-text-3, #64748b);
  font-size: var(--fui-fs-sm);
  cursor: pointer;
  transition: all 100ms ease;
}

.dbp-filter-chip:hover {
  border-color: var(--fui-stroke-1, #cbd5e1);
  color: var(--fui-text-1, #334155);
}

.dbp-filter-chip.is-on {
  border-color: var(--fui-brand-border, #b4d6fa);
  background: var(--fui-brand-subtle, #ebf3fc);
  color: var(--fui-brand, #0f6cbd);
}

/* ── 列表 ── */
.dbp-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 0 18px 16px;
}

.dbp-row {
  position: relative;
  display: grid;
  flex-shrink: 0;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: start;
  gap: 7px 12px;
  width: 100%;
  padding: 10px 13px;
  border: 1px solid var(--fui-stroke-2, #e2e8f0);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-1, #ffffff);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 120ms ease, background 120ms ease, box-shadow 120ms ease;
}

.dbp-row:hover {
  border-color: var(--fui-brand, #0f6cbd);
  background: var(--fui-neutral-bg-2, #f8fafc);
}

.dbp-row:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #0f6cbd);
  outline-offset: 1px;
}

.dbp-row.is-selected {
  border-color: var(--fui-brand, #0f6cbd);
  border-left-width: 4px;
  padding-left: 10px;
  background: var(--fui-brand-subtle, #ebf3fc);
}

.dbp-radio {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  border: 1.5px solid var(--fui-stroke-1, #cbd5e1);
  border-radius: var(--fui-radius-full, 9999px);
  background: var(--fui-neutral-bg-1, #ffffff);
  color: transparent;
  transition: all 120ms ease;
}

.dbp-row:hover .dbp-radio {
  border-color: var(--fui-brand, #0f6cbd);
}

.dbp-row.is-selected .dbp-radio {
  border-color: var(--fui-brand, #0f6cbd);
  background: var(--fui-brand, #0f6cbd);
  color: var(--fui-on-brand, #ffffff);
}

.dbp-row-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.dbp-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dbp-address {
  font-size: var(--fui-fs-base);
  font-weight: 650;
  line-height: 19px;
  color: var(--fui-text-1, #334155);
  word-break: break-word;
}

.dbp-row-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  font-size: var(--fui-fs-sm);
  line-height: 17px;
  color: var(--fui-text-3, #64748b);
}

.dbp-dot {
  font-style: normal;
  color: var(--fui-stroke-1, #cbd5e1);
}

.dbp-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md, 4px);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 15px;
  white-space: nowrap;
}

.dbp-pill.is-success {
  border-color: var(--fui-success-stroke, #bbf7d0);
  background: var(--fui-success-bg, #f0fdf4);
  color: var(--fui-success-fg, #16a34a);
}

.dbp-pill.is-warning {
  border-color: var(--fui-warning-stroke, #fef08a);
  background: var(--fui-warning-bg, #fefce8);
  color: var(--fui-warning-fg, #ca8a04);
}

.dbp-pill.is-info {
  border-color: var(--fui-info-stroke, #bfdbfe);
  background: var(--fui-info-bg, #eff6ff);
  color: var(--fui-info-fg, #0f6cbd);
}

/* 金额列：主数字 + 口径标签，一律右对齐 */
.dbp-row-amount {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  flex-shrink: 0;
  min-width: 104px;
}

.dbp-amount {
  font-family: var(--fui-font-number, var(--fui-font-number));
  font-size: var(--fui-fs-md);
  font-weight: 700;
  line-height: 19px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--fui-text-1, #334155);
}

.dbp-amount.is-debt {
  color: var(--fui-danger-fg, #dc2626);
}

.dbp-amount.is-credit {
  color: var(--fui-success-fg, #16a34a);
}

.dbp-amount.is-zero {
  color: var(--fui-text-2, #475569);
}

.dbp-amount-label {
  font-size: var(--fui-fs-xs);
  line-height: 15px;
  color: var(--fui-text-3, #64748b);
  white-space: nowrap;
}

/* ── 冲抵说明条 ── */
.dbp-note {
  grid-column: 2 / -1;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 0;
  padding: 6px 10px;
  border-radius: var(--fui-radius-md, 4px);
  font-size: var(--fui-fs-sm);
  line-height: 16px;
}

.dbp-note.is-info {
  background: var(--fui-info-bg, #eff6ff);
  color: var(--fui-text-2, #475569);
}

.dbp-note.is-success {
  background: var(--fui-success-bg, #f0fdf4);
  color: var(--fui-text-2, #475569);
}

.dbp-note.is-warning {
  background: var(--fui-warning-bg, #fefce8);
  color: var(--fui-text-2, #475569);
}

.dbp-note-icon {
  flex-shrink: 0;
}

.dbp-note.is-info .dbp-note-icon {
  color: var(--fui-info-fg, #0f6cbd);
}

.dbp-note.is-success .dbp-note-icon {
  color: var(--fui-success-fg, #16a34a);
}

.dbp-note.is-warning .dbp-note-icon {
  color: var(--fui-warning-fg, #ca8a04);
}

.dbp-note-text {
  font-variant-numeric: tabular-nums;
}

.dbp-note-chip {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: var(--fui-radius-md, 4px);
  font-weight: 650;
  white-space: nowrap;
}

.dbp-note-chip.is-success {
  background: var(--fui-success-bg, #f0fdf4);
  color: var(--fui-success-fg, #16a34a);
}

.dbp-note-chip.is-warning {
  background: var(--fui-warning-bg, #fefce8);
  color: var(--fui-warning-fg, #ca8a04);
}

/* ── 骨架 / 空态 ── */
.dbp-skeleton {
  display: grid;
  flex-shrink: 0;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 10px 13px;
  border: 1px solid var(--fui-stroke-2, #e2e8f0);
  border-radius: var(--fui-radius-lg, 8px);
}

.dbp-skeleton-radio {
  width: 18px;
  height: 18px;
  border-radius: var(--fui-radius-full, 9999px);
  background: var(--fui-neutral-bg-3, #f1f5f9);
}

.dbp-skeleton-lines {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dbp-skeleton-bar {
  display: block;
  height: 10px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-3, #f1f5f9);
}

.dbp-skeleton-bar--sub {
  height: 8px;
}

.dbp-skeleton-bar--amount {
  height: 14px;
}

.dbp-skeleton-radio,
.dbp-skeleton-bar {
  animation: dbp-pulse 1.4s ease-in-out infinite;
}

@keyframes dbp-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.dbp-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 24px 20px;
  color: var(--fui-text-3, #64748b);
  text-align: center;
}

.dbp-empty .dbp-empty-icon {
  color: var(--fui-text-disabled, #94a3b8);
}

.dbp-empty-title {
  margin: 4px 0 0;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-2, #475569);
}

.dbp-empty-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  line-height: 17px;
}

/* ── 底部 ── */
.dbp-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
}

.dbp-footer-info {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2, #475569);
}

.dbp-footer-ok {
  flex-shrink: 0;
  color: var(--fui-success-fg, #16a34a);
}

.dbp-footer-hint-icon {
  flex-shrink: 0;
  color: var(--fui-text-disabled, #94a3b8);
}

.dbp-footer-address {
  flex: 0 1 auto;
  min-width: 0;
  font-weight: 650;
  color: var(--fui-text-1, #334155);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dbp-footer-weak {
  color: var(--fui-text-3, #64748b);
  white-space: nowrap;
}

.dbp-footer-amount {
  white-space: nowrap;
  color: var(--fui-text-3, #64748b);
}

.dbp-footer-amount strong {
  font-family: var(--fui-font-number, var(--fui-font-number));
  font-variant-numeric: tabular-nums;
  font-weight: 650;
  color: var(--fui-text-1, #334155);
}

.dbp-footer-amount strong.is-debt {
  color: var(--fui-danger-fg, #dc2626);
}

.dbp-footer-amount strong.is-credit {
  color: var(--fui-success-fg, #16a34a);
}

.dbp-footer-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

/* ── 动效 ── */
.dbp-spin {
  animation: dbp-spin 1s linear infinite;
}

@keyframes dbp-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .dbp-skeleton-radio,
  .dbp-skeleton-bar,
  .dbp-spin {
    animation: none;
  }
}
</style>
