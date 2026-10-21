<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { useToast } from 'primevue/usetoast'
import { copyTextToClipboard } from '../../utils/clipboard'
import { errMsg } from '../../utils/errors'
import { moneyToCents } from '../../utils/money'
import type { Customer, Ledger, DebtTransaction, CustomerType } from '../../types'
import { debtTxTypeLabel } from '../../domain/ledgerPresentation'

const props = defineProps<{
  customer: Customer | null
  loading?: boolean
  ledgers: Ledger[]
  transactions: DebtTransaction[]
  refreshing?: boolean
}>()

const emit = defineEmits<{
  refresh: []
  openLedger: [ledger: Ledger]
  addLedger: [customer: Customer]
}>()

const toast = useToast()

// ── 格式化辅助 ─────────────────────────────────────────────────────────────
function fmtMoney(amount: number | string | undefined | null): string {
  const num = Number(amount || 0)
  return Math.abs(num).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function typeLabel(type?: CustomerType): string {
  if (type === 'COMPANY') return '公司'
  if (type === 'RETAIL') return '零售'
  return '个人'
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

function headerBalanceLabel(value: number) {
  const kind = balanceKind(value)
  if (kind === 'debt') return '汇总欠款'
  if (kind === 'credit') return '客户结余'
  return '往来已结清'
}

function shortDate(date: string) {
  if (!date) return ''
  const parts = date.split('-')
  return parts.length === 3 ? `${parts[1]}-${parts[2]}` : date
}

async function copyPhone(event: MouseEvent, phone?: string) {
  event.stopPropagation()
  const text = (phone || '').trim()
  if (!text) return
  try {
    await copyTextToClipboard(text)
    toast.add({ severity: 'success', summary: '已复制电话', detail: text, life: 1600 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '复制失败', detail: errMsg(error), life: 2400 })
  }
}

// ── 送货地址账本聚焦与流水联动 ──────────────────────────────────────────
const activeLedgerId = ref<number | null>(null)

watch(
  () => props.customer?.id,
  () => {
    activeLedgerId.value = null
  },
)

watch(
  () => props.ledgers,
  (list) => {
    if (activeLedgerId.value !== null && !list.some((l) => l.id === activeLedgerId.value)) {
      activeLedgerId.value = null
    }
  },
)

function toggleLedger(ledger: Ledger) {
  if (activeLedgerId.value === ledger.id) {
    activeLedgerId.value = null
  } else {
    activeLedgerId.value = ledger.id
  }
}

function clearFocusLedger() {
  activeLedgerId.value = null
}

const activeLedger = computed<Ledger | null>(() => {
  if (activeLedgerId.value === null) return null
  return props.ledgers.find((l) => l.id === activeLedgerId.value) || null
})

const displayTransactions = computed(() => {
  if (activeLedgerId.value !== null) {
    return props.transactions.filter((tx) => tx.ledgerId === activeLedgerId.value)
  }
  return props.transactions
})

function ledgerAddress(ledgerId: number): string {
  const l = props.ledgers.find((item) => item.id === ledgerId)
  return l ? l.address : ''
}

function openLedgerDetailByTx(tx: DebtTransaction) {
  const ledger = props.ledgers.find((l) => l.id === tx.ledgerId)
  if (ledger) {
    emit('openLedger', ledger)
  }
}

// ── 打印对账单处理 ──────────────────────────────────────────────────────────
const printModalVisible = ref(false)

function openPrintDialog() {
  if (!props.customer) return
  printModalVisible.value = true
}

function triggerBrowserPrint() {
  window.print()
}

// 交易行文字格式化
function txStatusInfo(tx: DebtTransaction) {
  if (tx.type === 'DEBT') {
    return { label: '形成欠款', color: 'text-rose-500', isDebit: true }
  }
  return { label: '已核销', color: 'text-emerald-600', isDebit: false }
}

function txDescription(tx: DebtTransaction): string {
  if (tx.remark) return tx.remark
  if (tx.orderNo) return `订单 ${tx.orderNo}`
  if (tx.type === 'DEBT') return '商品销售出库单 (赊销)'
  if (tx.type === 'WRITE_OFF') return tx.writeOffReason ? `减免 · ${tx.writeOffReason}` : '减免'
  return tx.method ? `${tx.method}结款` : '往来还款'
}
</script>

<template>
  <div class="dossier-canvas" role="region" aria-label="客户全景档案舱">
    <!-- 状态 1: 加载中 -->
    <div v-if="loading" class="canvas-state-panel">
      <FluentIcon name="sync" :size="24" class="spin" />
      <span>正在加载客户档案详情...</span>
    </div>

    <!-- 状态 2: 未选中客户 -->
    <div v-else-if="!customer" class="canvas-state-panel">
      <FluentIcon name="people" :size="36" class="state-icon" />
      <span class="state-title">请在左侧列表中选择客户</span>
      <span class="state-desc">选择后可在此查看送货地址项目卡片与往来流水明细</span>
    </div>

    <!-- 状态 3: 客户档案全景 -->
    <template v-else>
      <!-- ── 1. 客户核心画像 Banner ── -->
      <header class="dossier-banner">
        <div class="banner-main">
          <div class="banner-title-row">
            <h2 class="banner-customer-name" :title="customer.name">{{ customer.name }}</h2>
            <span class="type-pill" :class="`type-${customer.type.toLowerCase()}`">{{ typeLabel(customer.type) }}</span>

            <!-- 汇总欠款：优雅融入标题行，成为客户身份画像的一部分 -->
            <span class="banner-debt-badge" :class="balanceClass(customer.totalDebt)">
              <span class="debt-badge-dot"></span>
              <span class="debt-badge-label">{{ headerBalanceLabel(customer.totalDebt) }}</span>
              <strong class="debt-badge-val tnum">¥{{ fmtMoney(customer.totalDebt) }}</strong>
            </span>

            <span v-if="customer.status === 'INACTIVE'" class="status-badge">不活跃客户</span>
          </div>

          <div class="banner-sub-row">
            <span class="banner-meta-item tnum">
              <FluentIcon name="phone" :size="12" />
              <span v-if="customer.phone">{{ customer.phone }}</span>
              <span v-else class="phone-empty">未留电话</span>
              <button
                v-if="customer.phone"
                type="button"
                class="btn-copy-chip"
                title="复制电话号码"
                @click="copyPhone($event, customer.phone)"
              >
                <FluentIcon name="copy" :size="10" />
                <span>复制</span>
              </button>
            </span>

            <span class="meta-divider"></span>

            <span class="banner-meta-item">
              <FluentIcon name="book" :size="12" />
              <span>关联 <strong>{{ ledgers.length }}</strong> 个送货地址</span>
            </span>

            <template v-if="customer.remark">
              <span class="meta-divider"></span>
              <span class="banner-meta-item remark-item" :title="customer.remark">
                <FluentIcon name="info" :size="12" />
                <span class="remark-text">{{ customer.remark }}</span>
              </span>
            </template>
          </div>
        </div>

        <!-- 右侧快捷操作（不再堆叠突兀的欠款方框） -->
        <div class="banner-actions">
          <button
            type="button"
            class="fui-btn-ghost"
            title="刷新账本数据"
            :disabled="refreshing"
            @click="emit('refresh')"
          >
            <FluentIcon name="sync" :size="12" :class="{ spin: refreshing }" />
            <span>刷新</span>
          </button>

          <button
            type="button"
            class="fui-btn-ghost"
            title="打印往来对账单"
            @click="openPrintDialog"
          >
            <FluentIcon name="print" :size="12" />
            <span>打印对账单</span>
          </button>

          <button
            type="button"
            class="fui-btn-primary"
            title="新建送货地址账本"
            @click="emit('addLedger', customer)"
          >
            <FluentIcon name="add" :size="12" />
            <span>新建送货账本</span>
          </button>
        </div>
      </header>

      <!-- ── 2. 送货地址卡片网格 ── -->
      <section class="dossier-section" aria-label="送货地址列表">
        <!-- 空地址提示 -->
        <div v-if="ledgers.length === 0" class="address-empty-card">
          <FluentIcon name="location" :size="28" class="empty-icon" />
          <div class="empty-text">
            <strong>暂无关联送货地址</strong>
            <span>为该客户建立送货地址后，可针对不同工地/门店独立记账核算</span>
          </div>
          <button type="button" class="fui-btn-primary" @click="emit('addLedger', customer)">
            <FluentIcon name="add" :size="12" />
            <span>立即添加首个送货地址</span>
          </button>
        </div>

        <!-- 宽幅卡片网格 -->
        <div v-else class="address-cards-grid">
          <article
            v-for="ledger in ledgers"
            :key="ledger.id"
            class="address-card"
            :class="{ 'is-active': activeLedgerId === ledger.id }"
            tabindex="0"
            role="button"
            :aria-pressed="activeLedgerId === ledger.id"
            @click="toggleLedger(ledger)"
            @keydown.enter.prevent="toggleLedger(ledger)"
          >
            <!-- 卡片首行：地址与金额 -->
            <div class="addr-card-top">
              <div class="addr-title-wrap">
                <FluentIcon name="location" :size="14" class="addr-icon" />
                <h3 class="addr-name" :title="ledger.address">{{ ledger.address }}</h3>
                <span v-if="ledger.status === 'ARCHIVED'" class="status-badge">已归档</span>
              </div>
              <div class="addr-balance-wrap">
                <span class="addr-bal-label">待收欠款</span>
                <span class="addr-bal-val tnum" :class="balanceClass(ledger.total)">
                  ¥{{ fmtMoney(ledger.total) }}
                </span>
              </div>
            </div>

            <!-- 卡片次行：收货人与联系电话 (带快捷复制) -->
            <div class="addr-card-contact">
              <span class="contact-item" :title="ledger.recipient ? `收货人：${ledger.recipient}` : '未填收货人'">
                <FluentIcon name="person" :size="12" />
                <span class="contact-val">{{ ledger.recipient || (customer.name + ' (沿用)') }}</span>
              </span>
              <span class="contact-divider"></span>
              <span class="contact-item tnum" :title="ledger.recipientPhone ? `电话：${ledger.recipientPhone}` : '未填电话'">
                <FluentIcon name="phone" :size="12" />
                <span class="contact-val">{{ ledger.recipientPhone || customer.phone || '未填电话' }}</span>
                <button
                  v-if="ledger.recipientPhone || customer.phone"
                  type="button"
                  class="btn-copy-mini"
                  title="复制联系电话"
                  @click.stop="copyPhone($event, ledger.recipientPhone || customer.phone)"
                >
                  <FluentIcon name="copy" :size="10" />
                </button>
              </span>
            </div>

            <!-- 卡片底行：微型状态与快捷动作 -->
            <div class="addr-card-bottom">
              <span class="addr-meta-text">
                <span v-if="ledger.lastTx">最近送货：<strong class="tnum">{{ ledger.lastTx }}</strong></span>
                <span v-else>暂无出库送货</span>
                <span class="dot-sep"></span>
                <span class="tnum">{{ ledger.txCount }} 笔流水</span>
              </span>

              <div class="addr-card-actions">
                <button
                  type="button"
                  class="btn-card-link"
                  :class="{ 'is-active-btn': activeLedgerId === ledger.id }"
                  @click.stop="toggleLedger(ledger)"
                >
                  <span>{{ activeLedgerId === ledger.id ? '正在聚焦流水' : '聚焦此项目' }}</span>
                  <FluentIcon :name="activeLedgerId === ledger.id ? 'checkmark' : 'chevron-down'" :size="11" />
                </button>

                <button
                  type="button"
                  class="btn-card-direct"
                  title="在独立页面查看完整账本明细与记账"
                  @click.stop="emit('openLedger', ledger)"
                >
                  <span>流水详情</span>
                  <FluentIcon name="arrow-up-right" :size="10" />
                </button>
              </div>
            </div>
          </article>
        </div>
      </section>

      <!-- ── 3. 往来交易与资金流水明细 ── -->
      <section class="dossier-section timeline-section" aria-label="往来交易流水明细">
        <div class="section-header">
          <div class="section-title-wrap">
            <span class="section-title">
              <FluentIcon name="document-text" :size="14" />
              <span>往来交易流水明细</span>
              <span class="section-badge tnum">{{ displayTransactions.length }}</span>
            </span>
            <span class="section-hint">赊销送货、收款销账明细（双击单行或点击跳转可直达账本工作台）</span>
          </div>

          <!-- 当前聚焦状态条 -->
          <div v-if="activeLedger" class="active-ledger-indicator">
            <span class="indicator-text">
              当前仅显示：<strong>{{ activeLedger.address }}</strong>
            </span>
            <button type="button" class="btn-clear-indicator" @click="clearFocusLedger">
              显示全部
            </button>
          </div>
          <span v-else class="all-ledgers-hint">
            当前展示该客户全部送货项目合并往来
          </span>
        </div>

        <div class="txn-table-wrap">
          <table class="txn-table">
            <thead>
              <tr>
                <th class="th-date">交易日期</th>
                <th class="th-type">单据性质</th>
                <th class="th-ledger">所属送货点</th>
                <th class="th-order">单号 / 凭据</th>
                <th class="th-desc">摘要说明</th>
                <th class="th-amt" style="text-align: right;">发生金额</th>
                <th class="th-bal" style="text-align: right;">变动后余额</th>
                <th class="th-act" style="text-align: center; width: 64px;">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="displayTransactions.length === 0" class="tr-empty">
                <td colspan="8">
                  <div class="table-empty-box">
                    <FluentIcon name="document-text" :size="20" />
                    <span>{{ activeLedger ? '该送货地址暂无交易往来记录' : '该客户名下暂无交易流水记录' }}</span>
                  </div>
                </td>
              </tr>
              <tr
                v-for="tx in displayTransactions"
                :key="tx.id"
                class="txn-row"
                @dblclick="openLedgerDetailByTx(tx)"
              >
                <td class="tnum date-cell">{{ shortDate(tx.date) }}</td>
                <td>
                  <span class="txn-tag" :class="txStatusInfo(tx).isDebit ? 'is-debt' : 'is-payment'">
                    <FluentIcon :name="txStatusInfo(tx).isDebit ? 'arrow-up-right' : 'arrow-down-right'" :size="10" />
                    <span>{{ txStatusInfo(tx).label }}</span>
                  </span>
                </td>
                <td class="ledger-cell" :title="ledgerAddress(tx.ledgerId)">
                  <span class="ledger-name-chip">
                    <FluentIcon name="location" :size="11" />
                    <span>{{ ledgerAddress(tx.ledgerId) || '默认地址' }}</span>
                  </span>
                </td>
                <td class="order-cell tnum" :title="tx.orderNo || '—'">
                  <span v-if="tx.orderNo" class="order-code">{{ tx.orderNo }}</span>
                  <span v-else class="muted-dash">—</span>
                </td>
                <td class="desc-cell" :title="txDescription(tx)">
                  <span class="desc-text">{{ txDescription(tx) }}</span>
                </td>
                <td class="amt-cell tnum" style="text-align: right;">
                  <span :class="txStatusInfo(tx).isDebit ? 'amt-debit' : 'amt-credit'">
                    {{ txStatusInfo(tx).isDebit ? '+' : '-' }}¥{{ fmtMoney(tx.amount) }}
                  </span>
                </td>
                <td class="bal-cell tnum" style="text-align: right;">
                  <span class="balance-num">¥{{ fmtMoney(tx.balance) }}</span>
                </td>
                <td style="text-align: center;">
                  <button
                    type="button"
                    class="btn-row-open"
                    title="前往对应账本流水"
                    @click="openLedgerDetailByTx(tx)"
                  >
                    <span>跳转</span>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <!-- ── 弹窗: 对账单打印预览对话框 ── -->
    <Dialog
      v-model:visible="printModalVisible"
      modal
      header="客户对账单预览与打印"
      :style="{ width: '640px', maxWidth: '96vw' }"
      class="print-dialog"
    >
      <div v-if="customer" class="statement-print-sheet">
        <div class="sheet-header">
          <h2>往来账务对账单</h2>
          <span class="sheet-date tnum">生成日期：{{ new Date().toLocaleDateString('zh-CN') }}</span>
        </div>

        <div class="sheet-customer-grid">
          <div class="sheet-grid-item">
            <span class="sheet-label">客户名称：</span>
            <strong>{{ customer.name }}</strong>
          </div>
          <div class="sheet-grid-item">
            <span class="sheet-label">客户类型：</span>
            <span>{{ typeLabel(customer.type) }}客户</span>
          </div>
          <div class="sheet-grid-item">
            <span class="sheet-label">联系电话：</span>
            <span class="tnum">{{ customer.phone || '未填写' }}</span>
          </div>
          <div class="sheet-grid-item">
            <span class="sheet-label">待收余额：</span>
            <strong class="tnum" :class="{ 'text-danger': customer.totalDebt > 0 }">
              ¥{{ fmtMoney(customer.totalDebt) }}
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
              <td>{{ l.recipient || customer.name }}</td>
              <td class="tnum">{{ l.recipientPhone || customer.phone || '-' }}</td>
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
              <td>{{ debtTxTypeLabel(tx) }}</td>
              <td style="text-align: right" class="tnum" :class="tx.type === 'DEBT' ? 'text-danger' : 'text-success'">
                {{ tx.type === 'DEBT' ? '+' : '-' }}¥{{ fmtMoney(tx.amount) }}
              </td>
            </tr>
            <tr v-if="transactions.length === 0">
              <td colspan="4" style="text-align: center; color: var(--fui-text-3);">暂无往来记录</td>
            </tr>
          </tbody>
        </table>
      </div>

      <template #footer>
        <div class="dialog-actions-footer">
          <Button label="关闭" severity="secondary" text size="small" @click="printModalVisible = false" />
          <Button label="调用打印机打印" size="small" @click="triggerBrowserPrint">
            <template #icon><FluentIcon name="print" :size="14" /></template>
          </Button>
        </div>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   MICROSOFT FLUENT 2 — Customer Dossier Canvas
   视觉与交互规范：一体化全景客户工作舱 (拒绝生硬三栏与细长窄条)
   ═══════════════════════════════════════════════════════════════ */

.dossier-canvas {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overflow-x: hidden;
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

/* ── 空状态与加载状态 ── */
.canvas-state-panel {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 32px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}
.state-icon {
  opacity: 0.35;
  color: var(--fui-text-3);
}
.state-title {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-2);
}
.state-desc {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  max-width: 320px;
}

/* ── 1. 客户核心画像 Banner ── */
.dossier-banner {
  flex-shrink: 0;
  padding: 12px 20px;
  background: linear-gradient(180deg, var(--fui-neutral-bg-2) 0%, var(--fui-neutral-bg-1) 100%);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.banner-main {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}

.banner-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.banner-customer-name {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.banner-sub-row {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  flex-wrap: wrap;
}

.banner-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.banner-meta-item.remark-item {
  min-width: 0;
  max-width: clamp(200px, 35vw, 420px);
  overflow: hidden;
  text-overflow: ellipsis;
}

.remark-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta-divider {
  width: 1px;
  height: 12px;
  background-color: var(--fui-stroke-1);
  flex-shrink: 0;
}

.phone-empty {
  color: var(--fui-text-disabled);
  font-style: italic;
}

.btn-copy-chip {
  border: none;
  background: transparent;
  padding: 2px 4px;
  color: var(--fui-brand);
  cursor: pointer;
  font-size: var(--fui-fs-xs);
  border-radius: var(--fui-radius-sm);
  display: inline-flex;
  align-items: center;
  gap: 2px;
  line-height: 1;
}
.btn-copy-chip:hover {
  background-color: var(--fui-brand-subtle);
}

/* ── 标题行内置汇总欠款徽章 ── */
.banner-debt-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-sm);
  line-height: 18px;
  transition: all 0.15s ease;
}

.banner-debt-badge.amt-debt {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  border: 1px solid var(--fui-danger-stroke);
}
.banner-debt-badge.amt-debt .debt-badge-dot {
  background-color: var(--fui-danger-fg);
}

.banner-debt-badge.amt-settled {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-2);
}
.banner-debt-badge.amt-settled .debt-badge-dot {
  background-color: var(--fui-text-disabled);
}

.banner-debt-badge.amt-credit {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  border: 1px solid var(--fui-brand-border);
}
.banner-debt-badge.amt-credit .debt-badge-dot {
  background-color: var(--fui-brand);
}

.debt-badge-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.debt-badge-label {
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  opacity: 0.85;
}

.debt-badge-val {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.banner-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.fui-btn-ghost {
  height: 30px;
  padding: 0 10px;
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 0.12s ease;
  font-family: inherit;
  white-space: nowrap;
}
.fui-btn-ghost:hover:not(:disabled) {
  border-color: var(--fui-brand);
  color: var(--fui-brand);
  background-color: var(--fui-brand-subtle);
}
.fui-btn-ghost:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.fui-btn-primary {
  height: 30px;
  padding: 0 12px;
  background-color: var(--fui-brand);
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-on-brand, #ffffff);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: background-color 0.12s ease;
  font-family: inherit;
  white-space: nowrap;
}
.fui-btn-primary:hover {
  background-color: var(--fui-brand-hover);
}

/* ── 类型胶囊 ── */
.type-pill {
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  line-height: 18px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}
.type-pill.type-company { background: var(--fui-brand-subtle); color: var(--fui-brand); border: 1px solid var(--fui-brand-border); }
.type-pill.type-individual { background: var(--fui-success-bg); color: var(--fui-success-fg); border: 1px solid var(--fui-success-stroke); }
.type-pill.type-retail { background: var(--fui-warning-bg); color: var(--fui-warning-fg); border: 1px solid var(--fui-warning-stroke); }

.status-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs);
  line-height: 15px;
  font-weight: 500;
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-1);
  flex-shrink: 0;
}

/* ── 金额状态色 ── */
.amt-debt { color: var(--fui-danger-fg); }
.amt-settled { color: var(--fui-text-3); }
.amt-credit { color: var(--fui-brand); }
.amt-debit { color: var(--fui-danger-fg); font-weight: 600; }

/* ── 2. 区块通用布局 ── */
.dossier-section {
  padding: 12px 20px 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dossier-section.timeline-section {
  padding-bottom: 24px;
  flex: 1 0 auto;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.section-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.section-title {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  display: flex;
  align-items: center;
  gap: 6px;
}

.section-badge {
  font-size: var(--fui-fs-xs);
  padding: 2px 6px;
  border-radius: var(--fui-radius-circular);
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  border: 1px solid var(--fui-stroke-2);
}

.section-hint {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.btn-clear-focus {
  background: none;
  border: none;
  color: var(--fui-brand);
  cursor: pointer;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm);
}
.btn-clear-focus:hover {
  background-color: var(--fui-brand-subtle);
}

/* ── 保持到并排 3 个地址卡片 ── */
.address-cards-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 1200px) {
  .address-cards-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .address-cards-grid {
    grid-template-columns: 1fr;
  }
}

.address-empty-card {
  padding: 24px;
  background-color: var(--fui-neutral-bg-2);
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
}
.address-empty-card .empty-icon {
  color: var(--fui-text-disabled);
}
.address-empty-card .empty-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.address-empty-card .empty-text strong {
  color: var(--fui-text-2);
  font-size: var(--fui-fs-base);
}

.address-card {
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  padding: 12px 12px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: border-color 0.12s ease, box-shadow 0.12s ease, transform 0.12s ease, background-color 0.12s ease;
  box-shadow: var(--fui-shadow-subtle);
  outline: none;
}
.address-card:hover {
  border-color: var(--fui-brand-border);
  box-shadow: var(--fui-shadow-flyout);
  transform: translateY(-1px);
}
.address-card.is-active {
  border-color: var(--fui-brand);
  background-color: var(--fui-brand-subtle);
  box-shadow: 0 0 0 1px var(--fui-brand);
}
.address-card:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.addr-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.addr-title-wrap {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}

.addr-icon {
  color: var(--fui-brand);
  flex-shrink: 0;
  margin-top: 2px;
}

.addr-name {
  margin: 0;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.35;
  word-break: break-all;
}

.addr-balance-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  flex-shrink: 0;
}

.addr-bal-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.addr-bal-val {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  white-space: nowrap;
}

.addr-card-contact {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  background-color: var(--fui-neutral-bg-2);
  padding: 4px 8px;
  border-radius: var(--fui-radius-sm);
}

.contact-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
}

.contact-val {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.contact-divider {
  width: 1px;
  height: 10px;
  background-color: var(--fui-stroke-1);
  flex-shrink: 0;
}

.btn-copy-mini {
  border: none;
  background: transparent;
  padding: 2px;
  color: var(--fui-text-3);
  cursor: pointer;
  display: inline-flex;
  border-radius: var(--fui-radius-sm);
}
.btn-copy-mini:hover {
  color: var(--fui-brand);
}

.addr-card-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  border-top: 1px dashed var(--fui-stroke-2);
  padding-top: 6px;
}

.addr-meta-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dot-sep {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background-color: var(--fui-stroke-1);
  flex: none;
}

.addr-card-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.btn-card-link {
  background: transparent;
  border: none;
  padding: 2px 4px;
  color: var(--fui-brand);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: var(--fui-radius-sm);
}
.btn-card-link:hover {
  background-color: var(--fui-neutral-hover);
}
.btn-card-link.is-active-btn {
  color: var(--fui-brand);
  background-color: var(--fui-brand-subtle);
}

.btn-card-direct {
  background: transparent;
  border: 1px solid var(--fui-stroke-2);
  padding: 2px 6px;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border-radius: var(--fui-radius-sm);
}
.btn-card-direct:hover {
  color: var(--fui-brand);
  border-color: var(--fui-brand-border);
}

/* ── 3. 往来交易流水表格 ── */
.active-ledger-indicator {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background-color: var(--fui-brand-subtle);
  border: 1px solid var(--fui-brand-border);
  padding: 4px 8px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
}

.btn-clear-indicator {
  background: none;
  border: none;
  padding: 0;
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;
}

.all-ledgers-hint {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.txn-table-wrap {
  border: none;
  border-radius: var(--fui-radius-md);
  overflow: hidden;
  background-color: var(--fui-neutral-bg-1);
}

.txn-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-sm);
  text-align: left;
}

.txn-table th {
  background-color: transparent;
  color: var(--fui-text-3);
  font-weight: 600;
  padding: 8px 10px;
  border: none !important;
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
}

.txn-table td {
  padding: 8px 10px;
  border-top: none !important;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-2);
  white-space: nowrap;
}

.txn-table tbody tr:hover {
  background-color: var(--fui-neutral-hover);
}

.txn-table tbody tr:last-child td {
  border-bottom: none;
}

.txn-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: var(--fui-radius-circular);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 16px;
}
.txn-tag.is-debt {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}
.txn-tag.is-payment {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.ledger-cell {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ledger-name-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-1);
  font-weight: 500;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.order-cell {
  font-family: var(--fui-font-number);
  color: var(--fui-brand);
  font-weight: 600;
}

.desc-cell {
  max-width: clamp(140px, 20vw, 300px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.desc-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.balance-num {
  font-weight: 600;
  color: var(--fui-text-1);
}

.btn-row-open {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-sm);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  cursor: pointer;
}
.btn-row-open:hover {
  color: var(--fui-brand);
  border-color: var(--fui-brand);
  background-color: var(--fui-brand-subtle);
}

.table-empty-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 24px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

/* ═══════════════════════════════════════════════════════════════
   打印对账单预览（原样保留）
   ═══════════════════════════════════════════════════════════════ */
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
  padding: 10px 12px;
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

.text-danger { color: var(--fui-danger-fg); }
.text-success { color: var(--fui-success-fg); }

/* ── 响应式 ── */
@media (max-width: 900px) {
  .address-cards-grid {
    grid-template-columns: 1fr;
  }
  .dossier-banner {
    flex-direction: column;
  }
  .banner-aside {
    width: 100%;
    justify-content: space-between;
  }
}
</style>
