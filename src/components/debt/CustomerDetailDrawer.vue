<script setup lang="ts">
/* ─── 客户详情抽屉 ──────────────────────────────────────────────────────
   版式见 specs/002-inventory/prototypes/customer-view-v1.html。
   上段送货地址账本（可按地址 / 收货人 / 电话筛选，点击把下段流水聚焦到单个工地），
   下段往来交易流水明细（可只看赊销欠款或收款核销）。
   头部可切换到列表里的上一位 / 下一位客户（↑ / ↓）。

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
import type { Customer, Ledger, DebtTransaction, DebtTxType, CustomerType } from '../../types'

const props = defineProps<{
  customer: Customer | null
  loading?: boolean
  refreshing?: boolean
  ledgers: Ledger[]
  transactions: DebtTransaction[]
  prevCustomer?: Customer | null
  nextCustomer?: Customer | null
}>()

const emit = defineEmits<{
  close: []
  refresh: []
  navigate: [customer: Customer]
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

// 当年的流水只显示月-日；跨年的带上两位年份，免得去年和今年同一天分不清
const currentYear = String(new Date().getFullYear())
function smartDate(date: string) {
  if (!date) return ''
  const parts = date.split('-')
  if (parts.length !== 3) return date
  return parts[0] === currentYear ? `${parts[1]}-${parts[2]}` : `${parts[0].slice(2)}-${parts[1]}-${parts[2]}`
}

// ── 客户级汇总 ─────────────────────────────────────────────────────────────
const customerChip = computed(() =>
  shown.value ? agingChip(shown.value.totalDebt, daysSince(shown.value.debtSince)) : null,
)

const sumLabel = computed(() => {
  if (!shown.value) return ''
  const kind = balanceKind(shown.value.totalDebt)
  if (kind === 'debt') return '汇总待收欠款'
  if (kind === 'credit') return '客户预存结余'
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

function navigate(target?: Customer | null) {
  if (target) emit('navigate', target)
}

// ── 送货地址账本聚焦与流水联动 ──────────────────────────────────────────────
const activeLedgerId = ref<number | null>(null)
const addressQuery = ref('')
const txKind = ref<DebtTxType | ''>('')

// 切换客户时清空聚焦、地址检索与流水类型，避免上一位客户的状态渗进新客户
watch(
  () => props.customer?.id,
  () => {
    activeLedgerId.value = null
    addressQuery.value = ''
    txKind.value = ''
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

/* 送货地址行：按欠款金额降序；账本多于一个时另置顶一条汇总行，
   它同时充当「取消聚焦」的落点。 */
const addressRows = computed(() => {
  const q = addressQuery.value.trim().toLowerCase()
  return props.ledgers
    .filter((l) =>
      !q
      || l.address.toLowerCase().includes(q)
      || (l.recipient || '').toLowerCase().includes(q)
      || (l.recipientPhone || '').includes(q),
    )
    .slice()
    .sort((a, b) => Number(b.total || 0) - Number(a.total || 0))
    .map((l) => ({
      ledger: l,
      address: l.address,
      contact: l.recipient ? `${l.recipient}${l.recipientPhone ? ` ${l.recipientPhone}` : ''}` : '',
      meta: `${l.lastTx ? `最近送货 ${l.lastTx}` : '暂无往来'} · ${l.txCount} 笔流水`,
      chip: agingChip(Number(l.total || 0), daysSince(l.lastTx)),
      amount: Number(l.total || 0),
      focused: activeLedgerId.value === l.id,
    }))
})

// 有两个以上地址就给检索框：工地多的客户靠它按收货人、电话找送货点
const showAddressSearch = computed(() => props.ledgers.length >= 2)
// 超过 4 个地址就限高滚动，防止地址区把下方流水挤出视野
const addressListCapped = computed(() => props.ledgers.length > 4)

// ── 流水明细 ───────────────────────────────────────────────────────────────
const ledgerTransactions = computed(() => {
  if (activeLedgerId.value === null) return props.transactions
  return props.transactions.filter((tx) => tx.ledgerId === activeLedgerId.value)
})

const displayTransactions = computed(() =>
  txKind.value ? ledgerTransactions.value.filter((tx) => tx.type === txKind.value) : ledgerTransactions.value,
)

const TX_KIND_OPTIONS: Array<{ value: DebtTxType | ''; label: string }> = [
  { value: '', label: '全部' },
  { value: 'DEBT', label: '赊销欠款' },
  { value: 'PAYMENT', label: '收款核销' },
  { value: 'WRITE_OFF', label: '减免' },
]

const TX_KIND_LABEL: Record<DebtTxType, string> = { DEBT: '形成欠款', PAYMENT: '收款核销', WRITE_OFF: '减免' }

const scopeText = computed(() =>
  activeLedger.value ? `当前聚焦：「${activeLedger.value.address}」` : '全部送货地址合并',
)

function ledgerAddress(ledgerId: number): string {
  return props.ledgers.find((l) => l.id === ledgerId)?.address ?? ''
}

function txDescription(tx: DebtTransaction): string {
  if (tx.remark) return tx.orderNo ? `${tx.remark} · ${tx.orderNo}` : tx.remark
  if (tx.orderNo) return `销售单 ${tx.orderNo}`
  if (tx.type === 'DEBT') return '商品销售出库单 (赊销)'
  if (tx.type === 'WRITE_OFF') return tx.writeOffReason ? `减免 · ${tx.writeOffReason}` : '减免'
  return tx.method ? `${tx.method}收款核销` : '往来收款'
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

// 行菜单「打印往来对账单」由页面在数据到齐后调用
defineExpose({ openPrintDialog })

// ── 键盘：Esc 关闭抽屉，↑ / ↓ 切换客户（打印弹窗开着、或焦点在输入框里时让位） ──
function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

function onKeydown(e: KeyboardEvent) {
  if (!visible.value || printModalVisible.value) return
  if (e.key === 'Escape') {
    emit('close')
    return
  }
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !isTyping(e.target)) {
    const target = e.key === 'ArrowUp' ? props.prevCustomer : props.nextCustomer
    if (!target) return
    e.preventDefault()
    navigate(target)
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
                      <span>起欠于 <span class="tnum">{{ shown.debtSince }}</span></span>
                    </span>
                  </template>
                </div>
              </div>

              <div class="drawer-window-actions">
                <span class="nav-pair">
                  <button
                    type="button"
                    class="icon-btn"
                    :title="prevCustomer ? `上一位：${prevCustomer.name} (↑)` : '已是第一位'"
                    aria-label="上一位客户"
                    :disabled="!prevCustomer"
                    @click="navigate(prevCustomer)"
                  >
                    <FluentIcon name="chevron-up" :size="14" />
                  </button>
                  <button
                    type="button"
                    class="icon-btn"
                    :title="nextCustomer ? `下一位：${nextCustomer.name} (↓)` : '已是最后一位'"
                    aria-label="下一位客户"
                    :disabled="!nextCustomer"
                    @click="navigate(nextCustomer)"
                  >
                    <FluentIcon name="chevron-down" :size="14" />
                  </button>
                </span>
                <button
                  type="button"
                  class="icon-btn"
                  title="刷新账本与流水"
                  aria-label="刷新账本与流水"
                  :disabled="refreshing"
                  @click="emit('refresh')"
                >
                  <FluentIcon name="sync" :size="15" :class="{ spin: refreshing }" />
                </button>
                <button
                  type="button"
                  class="icon-btn is-close"
                  title="关闭 (Esc)"
                  aria-label="关闭详情抽屉"
                  @click="emit('close')"
                >
                  <FluentIcon name="dismiss" :size="15" />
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
                <span class="section-hint">点击可过滤下方流水</span>
                <span class="section-total tnum">合计 {{ money(ledgerTotal) }}</span>
              </div>

              <div v-if="showAddressSearch" class="address-search-wrap">
                <FluentIcon name="search" :size="14" class="address-search-icon" />
                <input
                  v-model="addressQuery"
                  class="address-search"
                  type="search"
                  placeholder="筛选工地地址、收货人或电话…"
                  aria-label="筛选送货地址"
                />
              </div>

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
                    <span class="addr-text">全部送货地址汇总</span>
                    <span class="addr-meta tnum">共 {{ ledgers.length }} 个工地地址 · {{ transactions.length }} 笔往来流水</span>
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
                    <span class="addr-top-line">
                      <span class="addr-text" :title="row.address">{{ row.address }}</span>
                      <span v-if="row.contact" class="addr-contact tnum">{{ row.contact }}</span>
                    </span>
                    <span class="addr-meta tnum">{{ row.meta }}</span>
                  </span>
                  <span class="age-chip" :class="row.chip.cls">{{ row.chip.text }}</span>
                  <span class="addr-amt tnum" :class="balanceClass(row.amount)">{{ money(row.amount) }}</span>
                </button>

                <div v-if="addressRows.length === 0" class="address-empty">
                  {{ ledgers.length ? '没有匹配的工地地址或收货人' : '该客户尚未建立送货地址账本' }}
                </div>
              </div>
            </section>

            <!-- ── 下段：往来交易流水明细 ── -->
            <section class="tx-section" aria-label="往来交易流水明细">
              <div class="section-head">
                <h6>往来交易流水明细</h6>
                <span class="count-chip tnum">{{ displayTransactions.length }} 笔</span>
                <span class="section-scope">{{ scopeText }}</span>
                <button v-if="activeLedger" type="button" class="link-btn" @click="clearFocus">显示全部地址</button>
                <div class="tx-kind-pills" role="radiogroup" aria-label="流水类型筛选">
                  <button
                    v-for="opt in TX_KIND_OPTIONS"
                    :key="opt.value || 'all'"
                    type="button"
                    role="radio"
                    :aria-checked="txKind === opt.value"
                    :class="{ active: txKind === opt.value }"
                    @click="txKind = opt.value"
                  >
                    {{ opt.value ? opt.label : `${opt.label} (${ledgerTransactions.length})` }}
                  </button>
                </div>
              </div>

              <table class="tx-table">
                <thead>
                  <tr>
                    <th class="tx-col-date">日期</th>
                    <th class="tx-col-kind">性质</th>
                    <th>单号 / 摘要 / 工地</th>
                    <th class="tx-col-amt">发生额</th>
                    <th class="tx-col-bal">变动后余额</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="tx in displayTransactions"
                    :key="tx.id"
                    title="双击跳转到该送货点账本"
                    @dblclick="jumpToLedger(tx)"
                  >
                    <td class="tnum" :title="tx.date">{{ smartDate(tx.date) }}</td>
                    <td>
                      <span class="kind-tag" :class="tx.type === 'DEBT' ? 'kind-debt' : 'kind-payment'">
                        {{ TX_KIND_LABEL[tx.type] }}
                      </span>
                    </td>
                    <td class="tx-desc">
                      <div class="tnum">{{ txDescription(tx) }}</div>
                      <div v-if="activeLedgerId === null" class="tx-addr">
                        <FluentIcon name="location" :size="11" />
                        <span>{{ ledgerAddress(tx.ledgerId) }}</span>
                      </div>
                    </td>
                    <td class="tnum tx-amt" :class="tx.type === 'DEBT' ? 'amt-debt' : 'amt-paid'">
                      {{ tx.type === 'DEBT' ? '+' : '-' }}{{ money(tx.amount) }}
                    </td>
                    <td class="tnum tx-bal">{{ money(tx.balance) }}</td>
                  </tr>
                  <tr v-if="displayTransactions.length === 0">
                    <td colspan="5" class="tx-empty">暂无符合条件的往来流水记录</td>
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
    :style="{ width: '660px', maxWidth: '96vw' }"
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
          <span class="sheet-label">待收总额：</span>
          <strong class="tnum" :class="{ 'text-danger': shown.totalDebt > 0 }">
            ¥{{ fmtMoney(shown.totalDebt) }}
          </strong>
        </div>
      </div>

      <div class="sheet-section-title">关联送货工地账本 ({{ ledgers.length }})</div>
      <table class="sheet-table">
        <thead>
          <tr>
            <th>送货地址</th>
            <th>收货人</th>
            <th>联系电话</th>
            <th class="sheet-num">账本余额</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in ledgers" :key="l.id">
            <td>{{ l.address }}</td>
            <td>{{ l.recipient || shown.name }}</td>
            <td class="tnum">{{ l.recipientPhone || shown.phone || '-' }}</td>
            <td class="tnum sheet-num">¥{{ fmtMoney(l.total) }}</td>
          </tr>
        </tbody>
      </table>

      <div class="sheet-section-title">最近 10 笔往来流水明细</div>
      <table class="sheet-table">
        <thead>
          <tr>
            <th>日期</th>
            <th>摘要 / 订单</th>
            <th>类别</th>
            <th class="sheet-num">发生额</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="tx in transactions.slice(0, 10)" :key="tx.id">
            <td class="tnum">{{ tx.date }}</td>
            <td>{{ txDescription(tx) }}</td>
            <td>{{ tx.type === 'DEBT' ? '赊销欠款' : TX_KIND_LABEL[tx.type] }}</td>
            <td class="tnum sheet-num" :class="tx.type === 'DEBT' ? 'text-danger' : 'text-success'">
              {{ tx.type === 'DEBT' ? '+' : '-' }}¥{{ fmtMoney(tx.amount) }}
            </td>
          </tr>
          <tr v-if="transactions.length === 0">
            <td colspan="4" class="sheet-empty">暂无往来记录</td>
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
   客户详情抽屉 —— 版式见 prototypes/customer-view-v1.html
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
  transition: opacity 180ms cubic-bezier(0.33, 1, 0.68, 1);
}

.fui-drawer-overlay.is-active {
  opacity: 1;
  pointer-events: auto;
}

.fui-drawer-panel {
  width: 650px;
  max-width: 94vw;
  height: 100%;
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
  border-left: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
  transform: translateX(100%);
  transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
  outline: none;
  font-family: var(--fui-font-base);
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

/* ── 头部：上段身份与窗口控件，下段汇总金额与主操作 ── */
.drawer-header {
  flex: none;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
}

.drawer-identity {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 20px;
}

.identity-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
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

/* 元信息行：统一成「图标 + 文字」的条目，用 / 分隔，整行降到 text-3 */
.identity-meta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  font-size: var(--fui-fs-sm);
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
  padding: 0 4px;
  border-radius: var(--fui-radius-md);
  font: inherit;
  color: var(--fui-text-2);
  cursor: pointer;
  flex: none;
}
.meta-phone:hover {
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}
.meta-copy-icon {
  opacity: 0.5;
  transition: opacity 0.12s ease;
}
.meta-phone:hover .meta-copy-icon {
  opacity: 1;
}

.drawer-window-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

/* 上一位 / 下一位并成一组，和刷新、关闭区分开 */
.nav-pair {
  display: inline-flex;
  align-items: center;
  margin-right: 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  overflow: hidden;
}
.nav-pair .icon-btn {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 0;
}
.nav-pair .icon-btn + .icon-btn {
  border-left: 1px solid var(--fui-stroke-2);
}

.icon-btn {
  width: 30px;
  height: 30px;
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
  opacity: 0.35;
  cursor: not-allowed;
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
  padding: 12px 20px;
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
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
}

/* 金额给到 24px 并只给数字上色，不做成实心胶囊，免得把旁边两个按钮压得看不见 */
.summary-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 600;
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

/* ── 按钮 ── */
.fui-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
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
  background-color: var(--fui-neutral-bg-1);
}

.section-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.section-head h6 {
  margin: 0;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
}

.count-chip {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 0 6px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
}

.section-hint,
.section-scope {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.section-total {
  margin-left: auto;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-2);
}

.link-btn {
  border: none;
  background: var(--fui-brand-subtle);
  padding: 2px 6px;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-brand);
  cursor: pointer;
  border-radius: var(--fui-radius-sm);
}
.link-btn:hover {
  background-color: var(--fui-brand-subtle-hover);
}

/* ── 送货地址账本 ── */
.address-section {
  padding: 12px 20px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
}

.address-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
  margin-bottom: 8px;
}

.address-search-icon {
  position: absolute;
  left: 10px;
  color: var(--fui-text-3);
  pointer-events: none;
}

.address-search {
  width: 100%;
  height: 30px;
  padding: 0 10px 0 32px;
  font: inherit;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-1);
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  outline: none;
}
.address-search:focus {
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 2px var(--fui-brand-subtle);
}

.address-list {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  overflow: hidden auto;
}
.address-list.capped {
  max-height: 216px;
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
  padding: 8px 12px 8px 10px;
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

.addr-main {
  flex: 1;
  min-width: 0;
}

.addr-top-line {
  display: flex;
  align-items: center;
  gap: 8px;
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

/* 收货人 + 电话：小灰底标签，跟在地址后面 */
.addr-contact {
  flex: none;
  padding: 0 6px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-3);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-2);
  white-space: nowrap;
}

.addr-meta {
  display: block;
  margin-top: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.addr-amt {
  flex: none;
  width: 96px;
  text-align: right;
  font-size: var(--fui-fs-md);
  font-weight: 600;
}

.address-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

/* ── 流水明细 ── */
.tx-section {
  padding: 12px 20px 24px;
  background-color: var(--fui-neutral-bg-1);
}

/* 流水类型：全部 / 赊销欠款 / 收款核销 */
.tx-kind-pills {
  margin-left: auto;
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-sm);
  background: var(--fui-segmented-bg);
}
.tx-kind-pills button {
  border: none;
  background: transparent;
  padding: 2px 8px;
  border-radius: var(--fui-radius-sm);
  font: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
  cursor: pointer;
}
.tx-kind-pills button.active {
  background: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  font-weight: 600;
  box-shadow: var(--fui-shadow-card);
}

.tx-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-sm);
}

.tx-table th {
  padding: 6px 8px;
  text-align: left;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  border-bottom: 1px solid var(--fui-stroke-2);
  white-space: nowrap;
}
.tx-table th.tx-col-date {
  width: 72px;
}
.tx-table th.tx-col-kind {
  width: 82px;
}
.tx-table th.tx-col-amt {
  width: 104px;
  text-align: right;
}
.tx-table th.tx-col-bal {
  width: 108px;
  text-align: right;
}

.tx-table td {
  padding: 8px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-1);
  vertical-align: middle;
}

.tx-table tbody tr {
  cursor: pointer;
  transition: background-color 0.1s ease;
}
.tx-table tbody tr:hover {
  background-color: var(--fui-neutral-hover);
}

.tx-desc {
  min-width: 0;
}

.tx-addr {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  overflow: hidden;
  white-space: nowrap;
}
.tx-addr span {
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 金额 / 余额列：选择器要比 .tx-table td 更具体，否则颜色会被单元格的正文色盖掉 */
.tx-table td.tx-amt {
  text-align: right;
  font-weight: 600;
  font-size: var(--fui-fs-base);
}
.tx-table td.amt-debt {
  color: var(--fui-danger-fg);
}
.tx-table td.amt-paid {
  color: var(--fui-success-fg);
}

.tx-table td.tx-bal {
  text-align: right;
  font-weight: 600;
  color: var(--fui-text-2);
}

.tx-table td.tx-empty {
  padding: 32px 8px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.kind-tag {
  display: inline-block;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-sm);
  white-space: nowrap;
}
.kind-debt {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  border-color: var(--fui-danger-stroke);
}
.kind-payment {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
  border-color: var(--fui-success-stroke);
}

/* ── 账龄 chip：四档由弱到强递进（中性 → 警示 → 告警浅 → 告警实心） ── */
.age-chip {
  flex: none;
  display: inline-block;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-sm);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.age-chip.bk-b1 {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  border-color: var(--fui-stroke-2);
}
.age-chip.bk-b2 {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  border-color: var(--fui-warning-stroke);
}
.age-chip.bk-b3 {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  border-color: var(--fui-danger-stroke);
}
.age-chip.bk-b4 {
  background-color: var(--fui-danger-fg);
  color: var(--fui-on-brand);
}
.age-chip.bk-none {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
}

/* ── 类型胶囊与状态标记（跟随 token，暗色下自动翻转） ── */
.type-pill {
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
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
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 500;
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-1);
  flex: none;
}

/* ── 金额语义色（地址列表、汇总行） ── */
.amt-debt {
  color: var(--fui-danger-fg);
}
.amt-settled {
  color: var(--fui-text-disabled);
}
.amt-credit {
  color: var(--fui-brand);
}

/* ── 对账单打印预览 ── */
.dialog-actions-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}

.statement-print-sheet {
  padding: 4px 0;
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
  padding: 10px 12px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  margin-bottom: 12px;
}

.sheet-grid-item {
  display: flex;
  gap: 6px;
}

.sheet-label {
  color: var(--fui-text-3);
}

.sheet-section-title {
  font-size: var(--fui-fs-sm);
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
  background-color: var(--fui-neutral-bg-3);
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

.sheet-table .sheet-num {
  text-align: right;
}

.sheet-table td.sheet-empty {
  text-align: center;
  color: var(--fui-text-3);
}

.sheet-table td.text-danger {
  color: var(--fui-danger-fg);
}
.sheet-table td.text-success {
  color: var(--fui-success-fg);
}
.text-danger {
  color: var(--fui-danger-fg);
}
</style>
