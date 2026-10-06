<script setup lang="ts">
/* ─── 客户详情抽屉（重设计 1B 方案） ──────────────────────────────────────
   1B 把客户详情从常驻三栏挪进右侧抽屉：主表格拿回整页宽度，详情按需浮出。
   抽屉内仍是两段式 —— 上段送货地址账本（点击可把下段流水聚焦到单个送货点），
   下段往来交易流水明细。

   外壳沿用项目既有的 .fui-drawer-* 约定（见 PurchaseDetailDrawer），
   配色全部走 fluent-tokens.css 的 --fui-* 语义层，亮/暗自适应。 */

import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { useToast } from 'primevue/usetoast'
import { copyTextToClipboard } from '../../utils/clipboard'
import { errMsg } from '../../utils/errors'
import { moneyToCents } from '../../utils/money'
import { agingChip, daysSince } from '../../utils/debtAging'
import type { Customer, Ledger, DebtTransaction, CustomerType } from '../../types'

const props = defineProps<{
  customer: Customer | null
  loading?: boolean
  refreshing?: boolean
  ledgers: Ledger[]
  transactions: DebtTransaction[]
}>()

const emit = defineEmits<{
  close: []
  refresh: []
  openLedger: [ledger: Ledger]
  addLedger: [customer: Customer]
}>()

const toast = useToast()

const visible = computed(() => props.customer !== null)

/* 关闭时 customer 立刻变 null，若模板直接绑定它就会「内容先消失、空面板再滑出」。
   用快照撑住这 220ms 收起动画；开启时立即跟上。 */
const shown = ref<Customer | null>(null)
let clearTimer: ReturnType<typeof setTimeout> | undefined

watch(
  () => props.customer,
  (next) => {
    if (clearTimer) {
      clearTimeout(clearTimer)
      clearTimer = undefined
    }
    if (next) {
      shown.value = next
      return
    }
    clearTimer = setTimeout(() => {
      shown.value = null
      clearTimer = undefined
    }, 220)
  },
  { immediate: true },
)

// ── 格式化辅助 ─────────────────────────────────────────────────────────────
function fmtMoney(amount: number | string | undefined | null): string {
  const num = Number(amount || 0)
  return Math.abs(num).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function money(amount: number): string {
  return `¥${fmtMoney(amount)}`
}

function typeLabel(type?: CustomerType): string {
  if (type === 'COMPANY') return '公司'
  if (type === 'RETAIL') return '零售'
  return '个人'
}

function typeClass(type?: CustomerType): string {
  if (type === 'COMPANY') return 'type-company'
  if (type === 'RETAIL') return 'type-retail'
  return 'type-individual'
}

type BalanceKind = 'debt' | 'settled' | 'credit'

function balanceKind(value: number): BalanceKind {
  const cents = moneyToCents(value)
  if (cents === 0) return 'settled'
  return cents > 0 ? 'debt' : 'credit'
}

function balanceClass(value: number) {
  const kind = balanceKind(value)
  return {
    'amt-debt': kind === 'debt',
    'amt-settled': kind === 'settled',
    'amt-credit': kind === 'credit',
  }
}

function shortDate(date: string) {
  if (!date) return ''
  const parts = date.split('-')
  return parts.length === 3 ? `${parts[1]}-${parts[2]}` : date
}

// ── 客户级汇总 ─────────────────────────────────────────────────────────────
const customerChip = computed(() =>
  shown.value ? agingChip(shown.value.totalDebt, daysSince(shown.value.debtSince)) : null,
)

const sumLabel = computed(() => {
  if (!shown.value) return ''
  const kind = balanceKind(shown.value.totalDebt)
  if (kind === 'debt') return '汇总欠款'
  if (kind === 'credit') return '客户结余'
  return '往来已结清'
})

const ledgerTotal = computed(() => props.ledgers.reduce((sum, l) => sum + Number(l.total || 0), 0))

async function copyPhone(phone?: string) {
  const text = (phone || '').trim()
  if (!text) return
  try {
    await copyTextToClipboard(text)
    toast.add({ severity: 'success', summary: '已复制电话', detail: text, life: 1600 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2400 })
  }
}

// ── 送货地址账本聚焦与流水联动 ──────────────────────────────────────────────
const activeLedgerId = ref<number | null>(null)
const addressQuery = ref('')

// 切换客户时清空聚焦与地址检索，避免上一位客户的聚焦态渗进新客户
watch(
  () => props.customer?.id,
  () => {
    activeLedgerId.value = null
    addressQuery.value = ''
  },
)

// 账本列表刷新后聚焦的账本可能已不存在 —— 回落到「全部」而不是留下一片空流水
watch(
  () => props.ledgers,
  (list) => {
    if (activeLedgerId.value !== null && !list.some((l) => l.id === activeLedgerId.value)) {
      activeLedgerId.value = null
    }
  },
)

function toggleLedger(ledgerId: number) {
  activeLedgerId.value = activeLedgerId.value === ledgerId ? null : ledgerId
}

function clearFocus() {
  activeLedgerId.value = null
}

const activeLedger = computed<Ledger | null>(
  () => props.ledgers.find((l) => l.id === activeLedgerId.value) ?? null,
)

/* 送货地址行：按欠款金额降序；账本多于一个时另置顶一条「全部送货地址」汇总行，
   它同时充当「取消聚焦」的落点。 */
const addressRows = computed(() => {
  const q = addressQuery.value.trim()
  return props.ledgers
    .filter((l) => !q || l.address.includes(q) || (l.recipient || '').includes(q))
    .slice()
    .sort((a, b) => Number(b.total || 0) - Number(a.total || 0))
    .map((l) => ({
      ledger: l,
      address: l.address,
      meta: l.lastTx ? `最近送货 ${l.lastTx} · ${l.txCount} 笔流水` : `暂无往来 · ${l.txCount} 笔流水`,
      chip: agingChip(Number(l.total || 0), daysSince(l.lastTx)),
      amount: Number(l.total || 0),
      focused: activeLedgerId.value === l.id,
    }))
})

// 地址多到一屏放不下时才给检索框，少量地址上加输入框纯属噪音
const showAddressSearch = computed(() => props.ledgers.length >= 6)
// 超过 4 个地址就限高滚动，防止地址区把下方流水挤出视野
const addressListCapped = computed(() => props.ledgers.length > 4)

// ── 流水明细 ───────────────────────────────────────────────────────────────
const displayTransactions = computed(() => {
  if (activeLedgerId.value === null) return props.transactions
  return props.transactions.filter((tx) => tx.ledgerId === activeLedgerId.value)
})

const scopeText = computed(() =>
  activeLedger.value ? `仅「${activeLedger.value.address}」的流水` : '全部送货项目合并',
)

function ledgerAddress(ledgerId: number): string {
  return props.ledgers.find((l) => l.id === ledgerId)?.address ?? ''
}

function txDescription(tx: DebtTransaction): string {
  if (tx.remark) return tx.remark
  if (tx.orderNo) return `订单 ${tx.orderNo}`
  if (tx.type === 'DEBT') return '商品销售出库单 (赊销)'
  return tx.method ? `${tx.method}结款` : '往来还款'
}

function jumpToLedger(tx: DebtTransaction) {
  const ledger = props.ledgers.find((l) => l.id === tx.ledgerId)
  if (ledger) emit('openLedger', ledger)
}

// ── 打印对账单 ─────────────────────────────────────────────────────────────
const printModalVisible = ref(false)

function openPrintDialog() {
  if (props.customer) printModalVisible.value = true
}

function triggerBrowserPrint() {
  window.print()
}

// ── 键盘：Esc 关闭抽屉（打印弹窗开着时让位给弹窗自己的 Esc） ────────────────
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && visible.value && !printModalVisible.value) {
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  if (clearTimer) clearTimeout(clearTimer)
})
</script>

<template>
  <Teleport to="body">
    <div
      class="fui-drawer-overlay"
      :class="{ 'is-active': visible }"
      :aria-hidden="!visible"
      @click="emit('close')"
    >
      <aside
        class="fui-drawer-panel"
        role="dialog"
        aria-modal="true"
        :aria-label="shown ? `${shown.name} 的往来档案` : '客户往来档案'"
        tabindex="-1"
        @click.stop
      >
        <template v-if="shown">
          <!-- ── 头部：身份、汇总与主操作 ── -->
          <header class="drawer-header">
            <!-- 上段：身份与窗口控件 -->
            <div class="drawer-identity">
              <div class="identity-text">
                <div class="identity-title-row">
                  <h2 class="drawer-name" :title="shown.name">{{ shown.name }}</h2>
                  <span class="type-pill" :class="typeClass(shown.type)">{{ typeLabel(shown.type) }}</span>
                  <span v-if="shown.status === 'INACTIVE'" class="inactive-badge">不活跃</span>
                </div>

                <div class="identity-meta-row">
                  <button
                    v-if="shown.phone"
                    type="button"
                    class="meta-phone tnum"
                    title="点击复制电话"
                    @click="copyPhone(shown.phone)"
                  >
                    <FluentIcon name="phone" :size="12" aria-hidden="true" />
                    <span>{{ shown.phone }}</span>
                    <FluentIcon name="copy" :size="11" class="meta-copy-icon" />
                  </button>
                  <span v-else class="meta-item meta-muted">
                    <FluentIcon name="phone" :size="12" aria-hidden="true" />
                    <span>未填写电话</span>
                  </span>

                  <span class="meta-divider">/</span>
                  <span class="meta-item">
                    <FluentIcon name="location" :size="12" aria-hidden="true" />
                    <span><span class="tnum">{{ ledgers.length }}</span> 个送货地址</span>
                  </span>

                  <template v-if="shown.debtSince">
                    <span class="meta-divider">/</span>
                    <span class="meta-item">
                      <FluentIcon name="calendar" :size="12" aria-hidden="true" />
                      <span>首次欠款 <span class="tnum">{{ shown.debtSince }}</span></span>
                    </span>
                  </template>
                </div>
              </div>

              <div class="drawer-window-actions">
                <button
                  type="button"
                  class="icon-btn"
                  title="刷新账本与流水"
                  aria-label="刷新账本与流水"
                  :disabled="refreshing"
                  @click="emit('refresh')"
                >
                  <FluentIcon name="sync" :size="16" :class="{ spin: refreshing }" />
                </button>
                <button
                  type="button"
                  class="icon-btn is-close"
                  title="关闭"
                  aria-label="关闭详情抽屉"
                  @click="emit('close')"
                >
                  <FluentIcon name="dismiss" :size="16" />
                </button>
              </div>
            </div>

            <!-- 下段：汇总金额与主操作 -->
            <div class="drawer-summary" :class="balanceKind(shown.totalDebt)">
              <div class="summary-figure">
                <span class="summary-label">
                  <span>{{ sumLabel }}</span>
                  <span v-if="customerChip" class="age-chip" :class="customerChip.cls">{{ customerChip.text }}</span>
                </span>
                <strong class="summary-value">{{ money(shown.totalDebt) }}</strong>
              </div>

              <div class="summary-actions">
                <button type="button" class="fui-btn fui-btn-secondary" @click="openPrintDialog">
                  <FluentIcon name="print" :size="13" />
                  <span>打印对账单</span>
                </button>
                <button type="button" class="fui-btn fui-btn-primary" @click="emit('addLedger', shown)">
                  <FluentIcon name="add" :size="13" />
                  <span>新建送货账本</span>
                </button>
              </div>
            </div>
          </header>

          <!-- ── 加载态 ── -->
          <div v-if="loading" class="drawer-state">
            <FluentIcon name="sync" :size="22" class="spin" />
            <span>正在加载客户档案详情…</span>
          </div>

          <div v-else class="drawer-body">
            <!-- ── 上段：送货地址账本 ── -->
            <section class="address-section" aria-label="送货地址账本">
              <div class="section-head">
                <h6>送货地址账本</h6>
                <span class="count-chip tnum">{{ ledgers.length }} 个地址</span>
                <span class="section-hint">按欠款排序 · 点击可聚焦流水</span>
                <span class="section-total tnum">合计 {{ money(ledgerTotal) }}</span>
              </div>

              <input
                v-if="showAddressSearch"
                v-model="addressQuery"
                class="address-search"
                type="search"
                placeholder="筛选送货地址…"
                aria-label="筛选送货地址"
              />

              <div class="address-list" :class="{ capped: addressListCapped }">
                <!-- 汇总行：多账本时才有意义，同时充当取消聚焦的落点 -->
                <button
                  v-if="ledgers.length > 1"
                  type="button"
                  class="address-row summary-row"
                  :class="{ focused: activeLedgerId === null }"
                  @click="clearFocus"
                >
                  <span class="addr-main">
                    <span class="addr-text">全部送货地址</span>
                    <span class="addr-meta tnum">{{ ledgers.length }} 个地址 · {{ transactions.length }} 笔流水</span>
                  </span>
                  <span class="age-chip bk-none">合计</span>
                  <span class="addr-amt tnum" :class="balanceClass(ledgerTotal)">{{ money(ledgerTotal) }}</span>
                </button>

                <button
                  v-for="row in addressRows"
                  :key="row.ledger.id"
                  type="button"
                  class="address-row"
                  :class="{ focused: row.focused }"
                  @click="toggleLedger(row.ledger.id)"
                >
                  <span class="addr-main">
                    <span class="addr-text" :title="row.address">{{ row.address }}</span>
                    <span class="addr-meta tnum">{{ row.meta }}</span>
                  </span>
                  <span class="age-chip" :class="row.chip.cls">{{ row.chip.text }}</span>
                  <span class="addr-amt tnum" :class="balanceClass(row.amount)">{{ money(row.amount) }}</span>
                </button>

                <div v-if="addressRows.length === 0" class="address-empty">
                  {{ ledgers.length ? '没有匹配的送货地址' : '该客户尚未建立送货地址账本' }}
                </div>
              </div>
            </section>

            <!-- ── 下段：往来交易流水明细 ── -->
            <section class="tx-section" aria-label="往来交易流水明细">
              <div class="section-head">
                <h6>往来交易流水明细</h6>
                <span class="count-chip tnum">{{ displayTransactions.length }} 笔</span>
                <span class="section-scope">{{ scopeText }}</span>
                <button v-if="activeLedger" type="button" class="link-btn" @click="clearFocus">清除聚焦</button>
              </div>

              <table class="tx-table">
                <thead>
                  <tr>
                    <th style="width: 58px">日期</th>
                    <th style="width: 80px">性质</th>
                    <th>单号 / 摘要</th>
                    <th style="width: 96px; text-align: right">发生额</th>
                    <th style="width: 104px; text-align: right">变动后余额</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="tx in displayTransactions"
                    :key="tx.id"
                    title="双击跳转到该送货点账本"
                    @dblclick="jumpToLedger(tx)"
                  >
                    <td class="tnum">{{ shortDate(tx.date) }}</td>
                    <td>
                      <span class="kind-tag" :class="tx.type === 'DEBT' ? 'kind-debt' : 'kind-payment'">
                        {{ tx.type === 'DEBT' ? '形成欠款' : '收款核销' }}
                      </span>
                    </td>
                    <td class="tx-desc">
                      <div class="tnum">{{ txDescription(tx) }}</div>
                      <div v-if="activeLedgerId === null" class="tx-addr">{{ ledgerAddress(tx.ledgerId) }}</div>
                    </td>
                    <td class="tnum tx-amt" :class="tx.type === 'DEBT' ? 'amt-debt' : 'amt-paid'">
                      {{ tx.type === 'DEBT' ? '+' : '-' }}{{ money(tx.amount) }}
                    </td>
                    <td class="tnum tx-bal">{{ money(tx.balance) }}</td>
                  </tr>
                  <tr v-if="displayTransactions.length === 0">
                    <td colspan="5" class="tx-empty">
                      {{ activeLedger ? '该送货点暂无往来流水' : '该客户暂无往来流水' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </section>
          </div>
        </template>
      </aside>
    </div>
  </Teleport>

  <!-- ── 对账单打印预览 ── -->
  <Dialog
    v-model:visible="printModalVisible"
    modal
    header="客户对账单预览与打印"
    :style="{ width: '640px', maxWidth: '96vw' }"
    class="print-dialog"
  >
    <div v-if="shown" class="statement-print-sheet">
      <div class="sheet-header">
        <h2>往来账务对账单</h2>
        <span class="sheet-date tnum">生成日期：{{ new Date().toLocaleDateString('zh-CN') }}</span>
      </div>

      <div class="sheet-customer-grid">
        <div class="sheet-grid-item">
          <span class="sheet-label">客户名称：</span>
          <strong>{{ shown.name }}</strong>
        </div>
        <div class="sheet-grid-item">
          <span class="sheet-label">客户类型：</span>
          <span>{{ typeLabel(shown.type) }}客户</span>
        </div>
        <div class="sheet-grid-item">
          <span class="sheet-label">联系电话：</span>
          <span class="tnum">{{ shown.phone || '未填写' }}</span>
        </div>
        <div class="sheet-grid-item">
          <span class="sheet-label">待收余额：</span>
          <strong class="tnum" :class="{ 'text-danger': shown.totalDebt > 0 }">
            ¥{{ fmtMoney(shown.totalDebt) }}
          </strong>
        </div>
      </div>

      <div class="sheet-section-title">关联送货地址账本 ({{ ledgers.length }})</div>
      <table class="sheet-table">
        <thead>
          <tr>
            <th>送货地址</th>
            <th>收货人</th>
            <th>电话</th>
            <th style="text-align: right">账本余额</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in ledgers" :key="l.id">
            <td>{{ l.address }}</td>
            <td>{{ l.recipient || shown.name }}</td>
            <td class="tnum">{{ l.recipientPhone || shown.phone || '-' }}</td>
            <td style="text-align: right" class="tnum">¥{{ fmtMoney(l.total) }}</td>
          </tr>
        </tbody>
      </table>

      <div class="sheet-section-title">最近往来明细</div>
      <table class="sheet-table">
        <thead>
          <tr>
            <th>日期</th>
            <th>摘要 / 订单</th>
            <th>类别</th>
            <th style="text-align: right">金额</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="tx in transactions.slice(0, 10)" :key="tx.id">
            <td class="tnum">{{ tx.date }}</td>
            <td>{{ txDescription(tx) }}</td>
            <td>{{ tx.type === 'DEBT' ? '欠款' : '收款' }}</td>
            <td style="text-align: right" class="tnum" :class="tx.type === 'DEBT' ? 'text-danger' : 'text-success'">
              {{ tx.type === 'DEBT' ? '+' : '-' }}¥{{ fmtMoney(tx.amount) }}
            </td>
          </tr>
          <tr v-if="transactions.length === 0">
            <td colspan="4" style="text-align: center; color: var(--fui-text-3)">暂无往来记录</td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <div class="dialog-actions-footer">
        <Button label="关闭" severity="secondary" text size="small" @click="printModalVisible = false" />
        <Button
          label="调用打印机打印"
          size="small"
          class="fui-btn-primary"
          @click="triggerBrowserPrint"
        >
          <template #icon>
            <FluentIcon name="print" :size="14" />
          </template>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   客户详情抽屉 —— 重设计 1B
   ═══════════════════════════════════════════════════════════════ */

.tnum {
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

/* ── 抽屉外壳：与 PurchaseDetailDrawer 同一套约定 ── */
.fui-drawer-overlay {
  position: fixed;
  inset: 0;
  background-color: var(--fui-dialog-overlay);
  backdrop-filter: blur(2px);
  z-index: var(--fui-z-drawer);
  display: flex;
  justify-content: flex-end;
  opacity: 0;
  pointer-events: none;
  transition: opacity 160ms cubic-bezier(0.33, 1, 0.68, 1);
}

.fui-drawer-overlay.is-active {
  opacity: 1;
  pointer-events: auto;
}

.fui-drawer-panel {
  width: 620px;
  max-width: 94vw;
  height: 100%;
  background-color: var(--fui-neutral-bg-3);
  box-shadow: var(--fui-shadow-dialog);
  border-left: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
  transform: translateX(100%);
  transition: transform 200ms cubic-bezier(0.1, 0.9, 0.2, 1);
  outline: none;
  font-family: var(--fui-font-base);
  font-weight: 500;
  -webkit-font-smoothing: auto;
  -moz-osx-font-smoothing: auto;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
}

.fui-drawer-overlay.is-active .fui-drawer-panel {
  transform: translateX(0);
}

@media (prefers-reduced-motion: reduce) {
  .fui-drawer-overlay,
  .fui-drawer-panel {
    transition: none;
  }
}

/* ── 头部 ──
   两段式，与 PurchaseDetailDrawer 的「命令栏 + Hero」同一套语言：
   上段只承载身份与窗口控件，下段只承载汇总金额与主操作。
   原来是三行各自为政——标题行右端塞窗口按钮、元信息行是一串等重的裸文本、
   金额实心胶囊又和两个按钮挤在同一行，层级读不出来。 */
.drawer-header {
  flex: none;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
}

/* ── 上段：身份 ── */
.drawer-identity {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 20px;
}

.identity-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1 1 auto;
}

.identity-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.drawer-name {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  letter-spacing: -0.2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

/* 元信息行：统一成「图标 + 文字」的条目，用 / 分隔，
   整行降到 text-3，不与标题抢读序 */
.identity-meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
  overflow: hidden;
}

.meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.meta-divider {
  color: var(--fui-stroke-1);
  font-size: var(--fui-fs-xs);
  flex: none;
}

.meta-muted {
  color: var(--fui-text-disabled);
  font-style: italic;
}

.meta-phone {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  padding: 0;
  font: inherit;
  color: var(--fui-text-3);
  cursor: pointer;
  flex: none;
}
.meta-phone:hover {
  color: var(--fui-brand);
}
/* 复制图标常驻会让这行变碎，hover 再浮出来 */
.meta-copy-icon {
  opacity: 0;
  transition: opacity 0.12s ease;
}
.meta-phone:hover .meta-copy-icon {
  opacity: 0.8;
}

.drawer-window-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  align-self: flex-start;
}

/* 窗口控件：无边框 32px，与 PurchaseDetailDrawer 的 .fui-drawer-icon-btn 同规格。
   原来带 1px 实边框，两颗方框贴在标题右边，重得像主操作 */
.icon-btn {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  background: transparent;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
  cursor: pointer;
  flex: none;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.icon-btn:hover:not(:disabled) {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}
.icon-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.icon-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}
.icon-btn.is-close:hover:not(:disabled) {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

/* ── 下段：汇总 Hero ── */
.drawer-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 20px 13px;
  border-top: 1px solid var(--fui-stroke-subtle);
  background-color: var(--fui-neutral-bg-2);
}

.summary-figure {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.summary-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-3);
  letter-spacing: 0.02em;
}

/* 金额给到 24px 并只给数字上色。原来是整块实心红胶囊，
   在抽屉顶部权重过高，把旁边两个按钮压得看不见 */
.summary-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.4px;
  font-variant-numeric: tabular-nums;
}
.drawer-summary.debt .summary-value {
  color: var(--fui-danger-fg);
}
.drawer-summary.credit .summary-value {
  color: var(--fui-brand);
}
.drawer-summary.settled .summary-value {
  color: var(--fui-text-2);
}

.summary-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

/* ── 按钮（与项目既有 .fui-btn 规格一致） ── */
.fui-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  outline: none;
  white-space: nowrap;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.fui-btn-primary {
  background-color: var(--fui-brand);
  border: 1px solid var(--fui-brand);
  color: var(--fui-on-brand);
}
.fui-btn-primary:hover:not(:disabled) {
  background-color: var(--fui-brand-hover);
  border-color: var(--fui-brand-hover);
}
.fui-btn-primary:active:not(:disabled) {
  background-color: var(--fui-brand-pressed);
  border-color: var(--fui-brand-pressed);
}

.fui-btn-secondary {
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  color: var(--fui-text-1);
}
.fui-btn-secondary:hover:not(:disabled) {
  background-color: var(--fui-neutral-hover);
  border-color: var(--fui-text-3);
}
.fui-btn-secondary:active:not(:disabled) {
  background-color: var(--fui-neutral-pressed);
}

.fui-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}

/* ── 主体 ── */
.drawer-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--fui-text-3);
}

.spin {
  animation: drawer-spin 1s linear infinite;
}
@keyframes drawer-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}

.drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* 与 .tx-section 同色：流水不满一屏时，下方留白不该露出面板底色形成断层 */
  background-color: var(--fui-neutral-bg-1);
}

.section-head {
  display: flex;
  align-items: baseline;
  gap: 9px;
  margin-bottom: 9px;
}

.section-head h6 {
  margin: 0;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--fui-text-2);
}

.count-chip {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
}

.section-hint,
.section-scope {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
}

.section-total,
.section-scope {
  margin-left: auto;
}

.section-total {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
}

.link-btn {
  border: none;
  background: transparent;
  padding: 2px 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
  cursor: pointer;
  border-radius: var(--fui-radius-sm);
}
.link-btn:hover {
  background-color: var(--fui-brand-subtle);
}

/* ── 送货地址账本 ── */
.address-section {
  padding: 14px 20px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
}

.address-search {
  width: 100%;
  height: 30px;
  margin-bottom: 9px;
  padding: 0 10px;
  font: inherit;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-1);
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
}
.address-search:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.address-list {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  overflow: hidden auto;
}
.address-list.capped {
  max-height: 208px;
}

.address-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  text-align: left;
  cursor: pointer;
  border: none;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  border-left: 3px solid transparent;
  background: transparent;
  padding: 8px 12px 8px 9px;
  color: inherit;
  font: inherit;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}
.address-row:last-child {
  border-bottom: none;
}
.address-row:hover {
  background-color: var(--fui-neutral-hover);
}
.address-row.focused {
  border-left-color: var(--fui-brand);
  background-color: var(--fui-brand-subtle);
}
.address-row:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.summary-row .addr-text {
  font-weight: 700;
}

.addr-main {
  flex: 1;
  min-width: 0;
}

.addr-text {
  display: block;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.addr-meta {
  display: block;
  margin-top: 2px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
}

.addr-amt {
  flex: none;
  width: 94px;
  text-align: right;
  font-size: var(--fui-fs-lg);
  font-weight: 700;
}

.address-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-2);
}

/* ── 流水明细 ── */
.tx-section {
  padding: 14px 20px 22px;
  background-color: var(--fui-neutral-bg-1);
}

.tx-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-sm);
}

.tx-table th {
  padding: 7px 8px;
  text-align: left;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--fui-text-2);
  border-bottom: 1px solid var(--fui-stroke-1);
  white-space: nowrap;
}

.tx-table td {
  padding: 7px 8px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-1);
  font-weight: 500;
  vertical-align: top;
}

.tx-table tbody tr:hover {
  background-color: var(--fui-neutral-hover);
}

.tx-desc {
  min-width: 0;
}

.tx-addr {
  margin-top: 2px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tx-amt {
  text-align: right;
  font-weight: 700;
}

.tx-bal {
  text-align: right;
  font-weight: 600;
  color: var(--fui-text-2);
}

.tx-empty {
  padding: 32px 8px;
  text-align: center;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-2);
}

.kind-tag {
  display: inline-block;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--fui-radius-sm);
  white-space: nowrap;
}
.kind-debt {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}
.kind-payment {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

/* ── 账龄 chip：四档由弱到强递进（中性 → 警示 → 告警浅 → 告警实心） ── */
.age-chip {
  flex: none;
  display: inline-block;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--fui-radius-sm);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.age-chip.bk-b1 {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
}
.age-chip.bk-b2 {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}
.age-chip.bk-b3 {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}
.age-chip.bk-b4 {
  background-color: var(--fui-danger-fg);
  color: var(--fui-neutral-bg-1);
}
.age-chip.bk-none {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
}

/* ── 类型胶囊与状态标记（跟随 token，暗色下自动翻转） ── */
.type-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-sm);
  line-height: 16px;
  font-weight: 600;
  white-space: nowrap;
  flex: none;
  border: 1px solid transparent;
}
.type-pill.type-company {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  border-color: var(--fui-brand-border);
}
.type-pill.type-individual {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
  border-color: var(--fui-success-stroke);
}
.type-pill.type-retail {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  border-color: var(--fui-warning-stroke);
}

.inactive-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 600;
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
  border: 1px solid var(--fui-stroke-1);
  flex: none;
}

/* ── 金额语义色 ── */
.amt-debt {
  color: var(--fui-danger-fg);
}
.amt-paid {
  color: var(--fui-success-fg);
}
.amt-settled {
  color: var(--fui-text-3);
}
.amt-credit {
  color: var(--fui-brand);
}

/* ── 对账单打印表（沿用原实现的版式） ── */
.dialog-actions-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}

.statement-print-sheet {
  padding: 8px 0;
  color: var(--fui-text-1);
}

.sheet-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  border-bottom: 2px solid var(--fui-brand);
  padding-bottom: 8px;
  margin-bottom: 12px;
}

.sheet-header h2 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-brand);
}

.sheet-date {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.sheet-customer-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px 16px;
  background-color: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  padding: 10px 14px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  margin-bottom: 16px;
}

.sheet-grid-item {
  display: flex;
  gap: 6px;
}

.sheet-label {
  color: var(--fui-text-3);
}

.sheet-section-title {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  margin: 12px 0 6px;
  color: var(--fui-text-1);
}

.sheet-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-sm);
  margin-bottom: 12px;
}

.sheet-table th {
  background-color: var(--fui-neutral-bg-4);
  padding: 6px 8px;
  text-align: left;
  font-weight: 600;
  color: var(--fui-text-2);
  border-bottom: 1px solid var(--fui-stroke-2);
}

.sheet-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-1);
}

.text-danger {
  color: var(--fui-danger-fg);
}
.text-success {
  color: var(--fui-success-fg);
}
</style>
