<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Dialog from 'primevue/dialog'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'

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
} = useAccountWorkspace()

/* ═══════════════════════════════════════════════════════════════════════════
   这个弹窗只做一件事：把当前这笔「欠款入账」资金流水，绑到某个客户地址账本上。
   地址账本里先记了收款、还没进资金流水的，这里**不提示**（2026-10-12 用户定）：
   那笔收款要么保存流水时自动对上，要么在地址账本里挂「!」等有复核权限的人处理。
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

/** 默认视图收起来的已结清地址（搜索时为空，因为搜索本来就是查全部） */
const hiddenLedgers = computed(() =>
  debtLedgers.value.filter(ledger => !filteredDebtLedgers.value.some(item => item.id === ledger.id)))

const settledCount = computed(() => hiddenLedgers.value.length)

/** 列表最终渲染的数据：默认只给还欠着的，开关打开后把已结清的补在后面。
    搜索永远覆盖全部地址，此时不再叠加开关，避免把不匹配的行混进来。 */
const displayLedgers = computed(() => {
  if (debtOrderSearch.value.trim()) return filteredDebtLedgers.value
  return showSettled.value
    ? [...filteredDebtLedgers.value, ...hiddenLedgers.value]
    : filteredDebtLedgers.value
})

const canToggleSettled = computed(() =>
  !debtOrderLoading.value && !debtOrderSearch.value.trim() && (settledCount.value > 0 || showSettled.value))

/** 当前流水行的元信息与金额拆分展示 */
const targetRowMeta = computed(() => {
  const row = debtOrderTargetRow.value
  if (!row) return null
  const parts: string[] = []
  if (row.date) parts.push(row.date)
  if (row.paymentMethod) parts.push(row.paymentMethod)
  const amount = Math.abs(Number(row.amount || 0))
  return {
    meta: parts.join(' · '),
    amountText: amount !== 0 ? `¥${formatMoneyVal(amount)}` : '',
  }
})

watch(debtOrderDialogVisible, async (visible) => {
  if (!visible) return
  showSettled.value = false
  await nextTick()
  document.querySelector<HTMLInputElement>('#dbp-search-input')?.focus()
}, { immediate: true })

function clearSearch() {
  debtOrderSearch.value = ''
  void nextTick().then(() => document.querySelector<HTMLInputElement>('#dbp-search-input')?.focus())
}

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
    :style="{ width: '720px', maxWidth: 'calc(100vw - 24px)' }"
    @hide="handleDebtOrderDialogHide"
  >
    <!-- ── 头部：简洁标题与副标题 ── -->
    <template #header>
      <div class="dbp-header-text">
        <h2 class="dbp-title">关联欠款地址</h2>
        <p class="dbp-sub">为这笔资金流水选择对应的客户欠款地址</p>
      </div>
    </template>

    <!-- ── 待关联流水上下文条 ── -->
    <div v-if="targetRowMeta && (targetRowMeta.meta || targetRowMeta.amountText)" class="dbp-flow-bar">
      <div class="dbp-flow-left">
        <FluentIcon name="link" :size="13" class="dbp-flow-icon" />
        <span class="dbp-flow-label">待关联流水</span>
        <template v-if="targetRowMeta.meta">
          <i class="dbp-dot" aria-hidden="true">·</i>
          <span class="dbp-flow-meta dbp-tnum">{{ targetRowMeta.meta }}</span>
        </template>
      </div>
      <div v-if="targetRowMeta.amountText" class="dbp-flow-right">
        <span class="dbp-flow-amount-label">流水金额</span>
        <strong class="dbp-flow-amount dbp-tnum">{{ targetRowMeta.amountText }}</strong>
      </div>
    </div>

    <div class="dbp-body">
      <!-- ── 工具条：搜索优先 ── -->
      <div class="dbp-toolbar">
        <div class="dbp-search">
          <FluentIcon name="search" :size="14" class="dbp-search-icon" />
          <InputText
            id="dbp-search-input"
            v-model="debtOrderSearch"
            class="dbp-search-input"
            placeholder="搜索地址、客户名称或联系电话"
            autocomplete="off"
          />
          <button
            v-if="Boolean(debtOrderSearch)"
            type="button"
            class="dbp-search-clear"
            title="清空搜索"
            aria-label="清空搜索"
            @click.stop="clearSearch"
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
          <FluentIcon name="sync" :size="14" :class="{ 'dbp-spin': debtOrderLoading }" />
        </button>
      </div>

      <!-- ── 计数 + 已结清开关 ── -->
      <div class="dbp-listhead">
        <span class="dbp-count">
          匹配 <strong class="dbp-tnum">{{ displayLedgers.length }}</strong> / <span class="dbp-tnum">{{ debtLedgers.length }}</span> 个地址
        </span>
        <button
          v-if="canToggleSettled"
          type="button"
          class="dbp-filter-chip"
          :class="{ 'is-on': showSettled }"
          @click="showSettled = !showSettled"
        >
          <FluentIcon :name="showSettled ? 'eye-off' : 'eye'" :size="12" />
          <span>{{ showSettled ? '隐藏已结清地址' : `显示已结清地址 · ${settledCount}` }}</span>
        </button>
      </div>

      <!-- ── 统一细边框账本容器 ── -->
      <div class="dbp-sheet-wrap">
        <div
          ref="listRef"
          class="dbp-sheet"
          role="radiogroup"
          aria-label="欠款地址列表"
          @keydown.down.prevent="moveSelection(1)"
          @keydown.up.prevent="moveSelection(-1)"
        >
          <!-- 加载态：骨架行与实际行高一致 -->
          <template v-if="debtOrderLoading && !displayLedgers.length">
            <div v-for="n in 5" :key="`skeleton-${n}`" class="dbp-skeleton" aria-hidden="true">
              <span class="dbp-skeleton-radio"></span>
              <span class="dbp-skeleton-lines">
                <span class="dbp-skeleton-bar" style="width: 44%" />
                <span class="dbp-skeleton-bar dbp-skeleton-bar--sub" style="width: 28%" />
              </span>
              <span class="dbp-skeleton-bar dbp-skeleton-bar--amount" style="width: 80px" />
            </div>
          </template>

          <!-- 空态：区分「没搜到」和「确实没有欠款地址」 -->
          <div v-else-if="!displayLedgers.length" class="dbp-empty">
            <span class="dbp-empty-disc" aria-hidden="true">
              <FluentIcon :name="debtOrderSearch ? 'filter-dismiss' : 'receipt'" :size="18" />
            </span>
            <p class="dbp-empty-title">
              {{ debtOrderSearch ? `没有找到与「${debtOrderSearch}」匹配的地址` : '暂无欠款地址' }}
            </p>
            <p class="dbp-empty-desc">
              {{ debtOrderSearch ? '换个地址名、客户名或手机号再试' : '当前没有需要关联的欠款' }}
            </p>
            <button
              v-if="debtOrderSearch"
              type="button"
              class="dbp-empty-reset"
              @click="clearSearch"
            >
              清空搜索词
            </button>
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
                <FluentIcon name="checkmark" :size="10" />
              </span>

              <span class="dbp-row-main">
                <span class="dbp-row-title">
                  <strong class="dbp-address">{{ ledger.address }}</strong>
                </span>
                <span class="dbp-row-meta">
                  <span>{{ ledger.customer || '未登记客户' }}</span>
                  <template v-if="ledger.phone">
                    <i class="dbp-dot" aria-hidden="true">·</i>
                    <span class="dbp-tnum">{{ ledger.phone }}</span>
                  </template>
                  <i class="dbp-dot" aria-hidden="true">·</i>
                  <span class="dbp-tnum">{{ ledger.txCount }} 条流水</span>
                </span>
              </span>

              <span class="dbp-row-amount">
                <strong class="dbp-amount dbp-tnum" :class="amountTone(ledger.total)">
                  ¥{{ formatMoneyVal(Math.abs(ledger.total)) }}
                </strong>
                <span class="dbp-amount-label" :class="amountTone(ledger.total)">{{ balanceLabel(ledger.total) }}</span>
              </span>
            </button>
          </template>
        </div>
      </div>
    </div>

    <!-- ── 底部：结论与操作 ── -->
    <template #footer>
      <div class="dbp-footer">
        <div class="dbp-footer-info">
          <template v-if="selectedDebtLedger">
            <FluentIcon name="checkmark-circle" :size="14" class="dbp-footer-ok" />
            <strong class="dbp-footer-address" :title="selectedDebtLedger.address">{{ selectedDebtLedger.address }}</strong>
            <span class="dbp-footer-weak">{{ selectedDebtLedger.customer || '未登记客户' }}</span>
            <span class="dbp-footer-sep" aria-hidden="true" />
            <span class="dbp-footer-amount">
              <span>{{ balanceLabel(selectedDebtLedger.total) }}</span>
              <strong class="dbp-tnum" :class="amountTone(selectedDebtLedger.total)">
                ¥{{ formatMoneyVal(Math.abs(selectedDebtLedger.total)) }}
              </strong>
            </span>
          </template>
          <template v-else>
            <FluentIcon name="info" :size="14" class="dbp-footer-hint-icon" />
            <span class="dbp-footer-hint-text">请选择一个欠款地址；点击已选地址可取消选择</span>
          </template>
        </div>

        <div class="dbp-footer-actions">
          <Button size="small" label="取消" severity="secondary" outlined @click="debtOrderDialogVisible = false" />
          <Button
            size="small"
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
   关联欠款地址 — 统一细边框账本列表、克制色阶、对齐流水工作台弹窗规范
   ═══════════════════════════════════════════════════════════════════════════ */

.dbp-tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.dbp-dot {
  font-style: normal;
  color: var(--fui-stroke-1);
}

/* ── 头部 ── */
.dbp-header-text {
  flex: 1;
  min-width: 0;
}

.dbp-title {
  margin: 0 0 2px;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 22px;
  letter-spacing: -0.01em;
  color: var(--fui-text-1);
}

.dbp-sub {
  margin: 0;
  font-size: var(--fui-fs-sm);
  line-height: 18px;
  color: var(--fui-text-3);
}

/* ── 待关联流水上下文条 ── */
.dbp-flow-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  min-height: 36px;
  padding: 6px 20px;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.dbp-flow-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.dbp-flow-icon {
  color: var(--fui-brand);
  flex: none;
}

.dbp-flow-label {
  font-weight: 500;
  color: var(--fui-text-2);
}

.dbp-flow-meta {
  color: var(--fui-text-3);
}

.dbp-flow-right {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  flex: none;
}

.dbp-flow-amount-label {
  color: var(--fui-text-3);
}

.dbp-flow-amount {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
}

/* ── 主体：固定高度，不随列表行数忽高忽低 ── */
.dbp-body {
  display: flex;
  flex-direction: column;
  height: min(500px, calc(100dvh - 220px));
  min-height: 0;
}

.dbp-toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 16px 20px 10px;
}

.dbp-search {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.dbp-search:hover {
  border-color: var(--fui-text-3);
}

.dbp-search:focus-within {
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 1px var(--fui-brand);
}

.dbp-search-icon {
  flex-shrink: 0;
  color: var(--fui-text-3);
}

.dbp-search-input.p-inputtext {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
}

.dbp-search-input.p-inputtext:focus-visible {
  outline: 0;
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
  border-radius: var(--fui-radius-full);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background-color 100ms ease, color 100ms ease;
}

.dbp-search-clear:hover {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.dbp-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  cursor: pointer;
  transition: background-color 100ms ease, border-color 100ms ease, color 100ms ease;
}

.dbp-icon-btn:hover:not(:disabled) {
  border-color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-1);
}

.dbp-icon-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.dbp-icon-btn:disabled {
  cursor: default;
  opacity: 0.5;
}

.dbp-listhead {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 24px;
  padding: 0 20px 10px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.dbp-count strong {
  color: var(--fui-text-1);
  font-weight: 600;
}

.dbp-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 100ms ease, border-color 100ms ease, color 100ms ease;
}

.dbp-filter-chip:hover {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.dbp-filter-chip.is-on {
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.dbp-filter-chip:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

/* ── 统一细边框账本容器 ── */
.dbp-sheet-wrap {
  flex: 1;
  min-height: 0;
  padding: 0 20px 16px;
  display: flex;
  flex-direction: column;
}

.dbp-sheet {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
}

.dbp-row {
  position: relative;
  display: grid;
  flex: none;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 12px;
  width: 100%;
  padding: 12px 16px;
  border: 0;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-1);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.dbp-row::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3px;
  background: transparent;
  pointer-events: none;
  transition: background-color 120ms ease;
}

.dbp-row:hover {
  background: var(--fui-neutral-bg-2);
}

.dbp-row:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.dbp-row.is-selected {
  background: var(--fui-brand-subtle);
}

/* 左侧选中语义条改用独立伪元素绘制：App.vue 全局指针守卫会在鼠标点击后用
   box-shadow: none !important 清除获焦元素自身阴影，直接写在 .dbp-row 上的 inset shadow 会失效 */
.dbp-row.is-selected::before {
  background: var(--fui-brand);
}

.dbp-radio {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 1.5px solid var(--fui-stroke-1);
  border-radius: 50%;
  background: var(--fui-neutral-bg-1);
  color: transparent;
  transition: border-color 120ms ease, background-color 120ms ease, color 120ms ease;
}

.dbp-row:hover .dbp-radio {
  border-color: var(--fui-brand);
}

.dbp-row.is-selected .dbp-radio {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}

.dbp-row-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dbp-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dbp-address {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  line-height: 20px;
  color: var(--fui-text-1);
  overflow-wrap: anywhere;
}

.dbp-row-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: var(--fui-fs-sm);
  line-height: 18px;
  color: var(--fui-text-3);
}

/* 金额列：主数字 + 口径标签，右对齐 */
.dbp-row-amount {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  flex-shrink: 0;
  min-width: 96px;
}

.dbp-amount {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
  color: var(--fui-text-1);
}

.dbp-amount.is-debt {
  color: var(--fui-danger-fg);
}

.dbp-amount.is-credit {
  color: var(--fui-success-fg);
}

.dbp-amount.is-zero {
  color: var(--fui-text-3);
}

.dbp-amount-label {
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.dbp-amount-label.is-credit {
  color: var(--fui-success-fg);
}

/* ── 骨架 / 空态 ── */
.dbp-skeleton {
  display: grid;
  flex: none;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

.dbp-skeleton-radio {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--fui-neutral-bg-3);
}

.dbp-skeleton-lines {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dbp-skeleton-bar {
  display: block;
  height: 12px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-3);
}

.dbp-skeleton-bar--sub {
  height: 10px;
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
  50% { opacity: 0.45; }
}

.dbp-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 32px 20px;
  color: var(--fui-text-3);
  text-align: center;
}

.dbp-empty-disc {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  display: inline-grid;
  place-items: center;
  margin-bottom: 4px;
}

.dbp-empty-title {
  margin: 0;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-2);
}

.dbp-empty-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  line-height: 18px;
}

.dbp-empty-reset {
  margin-top: 6px;
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 100ms ease, border-color 100ms ease, color 100ms ease;
}

.dbp-empty-reset:hover {
  background: var(--fui-neutral-bg-2);
  border-color: var(--fui-text-3);
  color: var(--fui-text-1);
}

/* ── 底部 ── */
.dbp-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.dbp-footer-info {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.dbp-footer-ok {
  flex-shrink: 0;
  color: var(--fui-success-fg);
}

.dbp-footer-hint-icon {
  flex-shrink: 0;
  color: var(--fui-text-disabled);
}

.dbp-footer-hint-text {
  color: var(--fui-text-3);
}

.dbp-footer-address {
  flex: 0 1 auto;
  min-width: 0;
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dbp-footer-weak {
  flex-shrink: 0;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.dbp-footer-sep {
  width: 1px;
  height: 12px;
  background: var(--fui-stroke-2);
  flex-shrink: 0;
}

.dbp-footer-amount {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  flex-shrink: 0;
  white-space: nowrap;
  color: var(--fui-text-3);
}

.dbp-footer-amount strong {
  font-weight: 600;
  color: var(--fui-text-1);
}

.dbp-footer-amount strong.is-debt {
  color: var(--fui-danger-fg);
}

.dbp-footer-amount strong.is-credit {
  color: var(--fui-success-fg);
}

.dbp-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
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

@media (max-width: 600px) {
  .dbp-flow-bar {
    padding: 8px 16px;
    gap: 4px 12px;
  }

  .dbp-body {
    height: min(440px, calc(100dvh - 240px));
  }

  .dbp-toolbar {
    padding: 12px 16px 8px;
  }

  .dbp-search {
    height: 40px;
  }

  .dbp-icon-btn {
    width: 40px;
    height: 40px;
  }

  .dbp-listhead {
    padding: 0 16px 8px;
  }

  .dbp-sheet-wrap {
    padding: 0 16px 12px;
  }

  .dbp-row {
    padding: 12px;
    gap: 8px 10px;
  }

  .dbp-footer {
    flex-wrap: wrap;
    gap: 10px;
  }

  .dbp-footer-info {
    flex-basis: 100%;
    flex-wrap: wrap;
  }

  .dbp-footer-sep {
    display: none;
  }

  .dbp-footer-actions {
    width: 100%;
    justify-content: flex-end;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dbp-skeleton-radio,
  .dbp-skeleton-bar,
  .dbp-spin {
    animation: none;
  }
}
</style>
