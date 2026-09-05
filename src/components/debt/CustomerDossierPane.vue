<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { useToast } from 'primevue/usetoast'
import { copyTextToClipboard } from '../../utils/clipboard'
import { errMsg } from '../../utils/errors'
import { moneyToCents } from '../../utils/money'
import type { Customer, Ledger, DebtTransaction, CustomerType } from '../../types'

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

// ── 第二栏：账本列表与当前查看账本 ────────────────────────────────────────────
const activeLedgerId = ref<number | null>(null)
const manuallyCleared = ref(false)

watch(
  () => props.customer?.id,
  () => {
    activeLedgerId.value = null
    manuallyCleared.value = false
  },
)

watch(
  () => props.ledgers,
  (list) => {
    if (manuallyCleared.value) return
    if (activeLedgerId.value !== null && list.some((l) => l.id === activeLedgerId.value)) return
    const preferred = list.find((l) => l.status === 'ACTIVE' && l.total > 0) || list[0]
    activeLedgerId.value = preferred ? preferred.id : null
  },
  { immediate: true },
)

function selectLedger(ledger: Ledger) {
  manuallyCleared.value = false
  activeLedgerId.value = ledger.id
}

function closeFlyout() {
  activeLedgerId.value = null
  manuallyCleared.value = true
}

const activeLedger = computed<Ledger | null>(() => {
  if (activeLedgerId.value === null) return null
  return props.ledgers.find((l) => l.id === activeLedgerId.value) || null
})

const activeLedgerTransactions = computed(() => {
  if (activeLedgerId.value === null) return []
  return props.transactions.filter((tx) => tx.ledgerId === activeLedgerId.value).slice(0, 8)
})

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
  return tx.method ? `${tx.method}结款` : '往来还款'
}
</script>

<template>
  <div class="dossier-columns" role="complementary" aria-label="账本列表与账本概况">
    <!-- 第二栏：账本列表 -->
    <section class="col-ledgers">
      <div v-if="loading" class="col-state-panel">
        <FluentIcon name="sync" :size="22" class="spin" />
        <span>正在加载账本数据...</span>
      </div>

      <div v-else-if="!customer" class="col-state-panel">
        <FluentIcon name="book" :size="28" class="state-icon" />
        <span>请在左侧列表中选择客户</span>
      </div>

      <template v-else>
        <div class="ledger-header">
          <div class="ledger-header-row1">
            <span class="ledger-header-name" :title="customer.name">{{ customer.name }}</span>
            <span class="type-pill" :class="`type-${customer.type.toLowerCase()}`">{{ typeLabel(customer.type) }}</span>
            <span v-if="customer.status === 'INACTIVE'" class="status-badge">不活跃</span>
            <span class="spacer"></span>
            <div class="ledger-header-total">
              <span>{{ headerBalanceLabel(customer.totalDebt) }}</span>
              <span class="tnum" :class="balanceClass(customer.totalDebt)">¥{{ fmtMoney(customer.totalDebt) }}</span>
            </div>
          </div>
          <div class="ledger-header-row2">
            <span class="ledger-header-phone tnum">
              <FluentIcon name="phone" :size="11" />
              <span v-if="customer.phone">{{ customer.phone }}</span>
              <span v-else class="phone-empty">暂无电话</span>
              <button
                v-if="customer.phone"
                type="button"
                class="phone-copy-btn"
                title="复制号码"
                @click="copyPhone($event, customer.phone)"
              >
                <FluentIcon name="copy" :size="10" />
              </button>
            </span>
            <div class="ledger-header-actions">
              <button
                type="button"
                class="icon-btn"
                title="刷新账本数据"
                :disabled="refreshing"
                @click="emit('refresh')"
              >
                <FluentIcon name="refresh" :size="13" :class="{ spin: refreshing }" />
              </button>
              <button type="button" class="icon-btn" title="打印对账单" @click="openPrintDialog">
                <FluentIcon name="print" :size="13" />
              </button>
              <button type="button" class="btn-subtle" @click="emit('addLedger', customer)">
                <FluentIcon name="add" :size="12" />
                <span>新建账本</span>
              </button>
            </div>
          </div>
        </div>

        <div class="ledger-list">
          <div v-if="ledgers.length === 0" class="ledger-list-empty">
            <span>暂无关联账本</span>
            <button type="button" class="empty-action-link" @click="emit('addLedger', customer)">
              + 立即添加首个送货地址账本
            </button>
          </div>

          <div
            v-for="ledger in ledgers"
            :key="ledger.id"
            class="ledger-card"
            :class="{ 'is-active': activeLedgerId === ledger.id }"
            tabindex="0"
            @click="selectLedger(ledger)"
            @keydown.enter.prevent="selectLedger(ledger)"
          >
            <div class="ledger-card-row1">
              <span class="ledger-address" :title="ledger.address">{{ ledger.address }}</span>
              <span v-if="ledger.status === 'ARCHIVED'" class="status-badge">已归档</span>
              <span class="spacer"></span>
              <span class="ledger-balance tnum" :class="balanceClass(ledger.total)">¥{{ fmtMoney(ledger.total) }}</span>
            </div>
            <div class="ledger-card-row2">
              <span v-if="ledger.recipient">收货人：{{ ledger.recipient }}</span>
              <span v-else class="muted">未填写收货人</span>
              <template v-if="ledger.recipientPhone">
                <span class="dot-sep"></span>
                <span class="phone tnum">{{ ledger.recipientPhone }}</span>
              </template>
            </div>
          </div>
        </div>
      </template>
    </section>

    <!-- 第三栏：账本概况弹层 -->
    <section class="col-flyout-wrap">
      <div v-if="activeLedger" class="flyout">
        <div class="flyout-header">
          <div class="flyout-title" :title="activeLedger.address">{{ activeLedger.address }}</div>
          <span class="spacer"></span>
          <button type="button" class="flyout-close" title="关闭" @click="closeFlyout">
            <FluentIcon name="close" :size="13" />
          </button>
        </div>

        <div class="flyout-meta">
          <div class="flyout-meta-row">
            <span class="k">收货人</span>
            <span class="v">{{ activeLedger.recipient || '未填写' }}</span>
          </div>
          <div class="flyout-meta-row">
            <span class="k">联系电话</span>
            <span class="v tnum">{{ activeLedger.recipientPhone || customer?.phone || '未填写' }}</span>
          </div>
        </div>

        <div class="flyout-balance-block">
          <div class="flyout-balance-label">账本余额</div>
          <div class="flyout-balance-value tnum" :class="balanceClass(activeLedger.total)">
            ¥{{ fmtMoney(activeLedger.total) }}
          </div>
        </div>

        <div class="flyout-divider"></div>

        <div class="flyout-section-title">最近往来</div>
        <div v-if="activeLedgerTransactions.length === 0" class="flyout-tx-empty">暂无往来记录</div>
        <div v-else class="txn-list">
          <div v-for="tx in activeLedgerTransactions" :key="tx.id" class="txn-row">
            <span class="txn-date tnum">{{ shortDate(tx.date) }}</span>
            <span class="txn-desc" :title="txDescription(tx)">{{ txDescription(tx) }}</span>
            <span class="txn-amount tnum" :class="txStatusInfo(tx).isDebit ? 'amt-in' : 'amt-out'">
              {{ txStatusInfo(tx).isDebit ? '+' : '-' }}¥{{ fmtMoney(tx.amount) }}
            </span>
          </div>
        </div>

        <div class="flyout-footer">
          <button type="button" class="btn-link" @click="emit('openLedger', activeLedger)">
            查看完整账本流水 →
          </button>
        </div>
      </div>

      <div v-else class="col-flyout-empty">
        {{ customer ? '点击左侧账本查看概况' : '请先在最左侧选择客户' }}
      </div>
    </section>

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
              <td>{{ tx.type === 'DEBT' ? '欠款' : '收款' }}</td>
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
          <Button label="调用打印机打印" icon="pi pi-print" size="small" class="fui-btn-primary" @click="triggerBrowserPrint" />
        </div>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   客户往来管理 — 第二栏(账本列表) + 第三栏(账本概况弹层)
   视觉基线：claudedocs/customer-view-redesign-demo.html
   ═══════════════════════════════════════════════════════════════ */

.dossier-columns {
  display: flex;
  flex: 6 1 0;
  min-width: 0;
  height: 100%;
  min-height: 0;
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

/* ── 类型胶囊（固定柔和配色，不用状态告警色 token） ── */
.type-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}
.type-pill.type-company { background: #EBF3FC; color: #0F6CBD; border: 1px solid #B4D6FA; }
.type-pill.type-individual { background: #DFF6DD; color: #0E700E; border: 1px solid #A8E5A4; }
.type-pill.type-retail { background: #FFF4CE; color: #8A6600; border: 1px solid #FCE183; }

.status-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: var(--fui-radius-sm);
  font-size: 10px;
  line-height: 15px;
  font-weight: 500;
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-1);
  flex-shrink: 0;
}

/* ── 金额颜色 ── */
.amt-debt { color: var(--fui-danger-fg); }
.amt-settled { color: var(--fui-text-3); }
.amt-credit { color: var(--fui-brand); }
.amt-in { color: var(--fui-danger-fg); }
.amt-out { color: var(--fui-success-fg); }

.spacer { flex: 1 1 auto; }

.btn-subtle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  color: var(--fui-brand);
  padding: 4px 6px;
  font-weight: 600;
  font-size: 12px;
  cursor: pointer;
  border-radius: var(--fui-radius-sm);
  font-family: var(--fui-font-base);
  white-space: nowrap;
}
.btn-subtle:hover { background: var(--fui-neutral-hover); }

.btn-link {
  background: transparent;
  color: var(--fui-brand);
  border: none;
  padding: 0;
  font-weight: 600;
  cursor: pointer;
  font-size: 12.5px;
  font-family: var(--fui-font-base);
}
.btn-link:hover { text-decoration: underline; }

.icon-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.icon-btn:hover:not(:disabled) {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}
.icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }

/* ── 空状态 / 加载状态（第二栏） ── */
.col-state-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: 12.5px;
}
.state-icon { opacity: 0.4; }

/* ═══════════════════════════════════════════════════════════════
   第二栏：账本列表
   ═══════════════════════════════════════════════════════════════ */
.col-ledgers {
  flex: 1 1 0;
  min-width: 300px;
  border-right: 1px solid var(--fui-stroke-2);
  background: transparent;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.ledger-header {
  flex: none;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  padding: 12px 14px;
}

.ledger-header-row1 {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ledger-header-name {
  font-weight: 700;
  font-size: 14px;
  color: var(--fui-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.ledger-header-total {
  text-align: right;
  font-size: 11px;
  color: var(--fui-text-3);
  display: flex;
  flex-direction: column;
  gap: 1px;
  white-space: nowrap;
}
.ledger-header-total .tnum {
  font-size: 14px;
  font-weight: 700;
}

.ledger-header-row2 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
}

.ledger-header-phone {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--fui-text-3);
  min-width: 0;
}
.phone-empty { color: var(--fui-text-disabled); font-style: italic; }
.phone-copy-btn {
  border: none;
  background: transparent;
  padding: 1px 2px;
  color: var(--fui-text-disabled);
  cursor: pointer;
  display: inline-flex;
  border-radius: var(--fui-radius-sm);
}
.phone-copy-btn:hover { color: var(--fui-brand); background: var(--fui-brand-subtle); }

.ledger-header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.ledger-list {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ledger-list-empty {
  padding: 20px 10px;
  text-align: center;
  font-size: 12px;
  color: var(--fui-text-3);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.empty-action-link {
  border: none;
  background: transparent;
  color: var(--fui-brand);
  font-size: 11.5px;
  cursor: pointer;
}
.empty-action-link:hover { text-decoration: underline; }

.ledger-card {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  padding: 10px 12px;
  cursor: pointer;
  position: relative;
  transition: border-color 0.12s ease;
}
.ledger-card:hover { border-color: var(--fui-stroke-1); }
.ledger-card.is-active {
  border: 1px solid var(--fui-brand);
  box-shadow: 0 0 0 1px var(--fui-brand-border) inset;
}

.ledger-card-row1 {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.ledger-address {
  font-weight: 700;
  font-size: 13px;
  color: var(--fui-text-1);
  line-height: 1.4;
}

.ledger-balance {
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
}

.ledger-card-row2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--fui-text-3);
}
.ledger-card-row2 .muted { color: var(--fui-text-disabled); font-style: italic; }
.ledger-card-row2 .phone { color: var(--fui-text-disabled); }

.dot-sep {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--fui-stroke-1);
  flex: none;
}

/* ═══════════════════════════════════════════════════════════════
   第三栏：账本概况弹层
   ═══════════════════════════════════════════════════════════════ */
.col-flyout-wrap {
  flex: 1 1 0;
  min-width: 300px;
  padding: 12px;
  display: flex;
  align-items: flex-start;
  background: transparent;
  overflow-y: auto;
}

/* 账本概况：与页面其他区块一致的普通卡片（不是带尖角的浮层气泡） */
.flyout {
  width: 100%;
  background: var(--fui-neutral-bg-1);
  border-radius: var(--fui-radius-lg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  border: 1px solid var(--fui-stroke-2);
  padding: 16px;
}

.flyout-header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.flyout-title {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--fui-text-1);
  line-height: 1.4;
}

.flyout-close {
  flex: none;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-md);
  border: none;
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  line-height: 1;
}
.flyout-close:hover { background: var(--fui-neutral-bg-3); color: var(--fui-text-1); }

.flyout-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--fui-text-2);
}
.flyout-meta-row { display: flex; justify-content: space-between; gap: 8px; }
.flyout-meta-row .k { color: var(--fui-text-3); flex-shrink: 0; }
.flyout-meta-row .v { text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.flyout-balance-block {
  margin-top: 14px;
  padding: 12px;
  background: var(--fui-neutral-bg-2);
  border-radius: var(--fui-radius-md);
  text-align: center;
}
.flyout-balance-label { font-size: 11px; color: var(--fui-text-3); }
.flyout-balance-value { font-size: 22px; font-weight: 700; margin-top: 2px; }

.flyout-divider {
  height: 1px;
  background: var(--fui-stroke-2);
  margin: 14px 0 10px;
}

.flyout-section-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--fui-text-1);
  margin-bottom: 8px;
}

.flyout-tx-empty {
  font-size: 11.5px;
  color: var(--fui-text-3);
  text-align: center;
  padding: 12px 0;
}

.txn-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.txn-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.txn-date {
  flex: none;
  width: 40px;
  font-size: 10.5px;
  color: var(--fui-text-disabled);
  line-height: 1.35;
}
.txn-desc {
  flex: 1 1 auto;
  font-size: 12px;
  color: var(--fui-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.txn-amount {
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
}

.flyout-footer {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
  text-align: right;
}

.col-flyout-empty {
  color: var(--fui-text-disabled);
  font-size: 12.5px;
  text-align: center;
  width: 100%;
  padding-top: 60px;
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
  font-size: 17px;
  font-weight: 600;
  color: var(--fui-brand);
}

.sheet-date {
  font-size: 12px;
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
  font-size: 12.5px;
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
  font-size: 13px;
  font-weight: 600;
  margin: 12px 0 6px;
  color: var(--fui-text-1);
}

.sheet-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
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
@media (max-width: 860px) {
  .dossier-columns { flex-direction: column; }
  .col-ledgers,
  .col-flyout-wrap { min-width: 0; width: 100%; }
  .col-ledgers { border-right: none; border-bottom: 1px solid var(--fui-stroke-2); }
}
</style>
