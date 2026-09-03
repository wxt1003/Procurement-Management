<script setup lang="ts">
import { ref, computed } from 'vue'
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
  openFullPage: [customer: Customer]
  openLedger: [ledger: Ledger]
  addLedger: [customer: Customer]
  editCustomer: [customer: Customer]
  recordPayment: [customer: Customer, preferredLedger?: Ledger]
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

function debtDaysCount(c: Customer | null): number | null {
  if (!c || moneyToCents(c.totalDebt) <= 0 || !c.debtSince) return null
  const debtDate = new Date(`${c.debtSince}T00:00:00`).getTime()
  if (!Number.isFinite(debtDate)) return null
  const now = Date.now()
  const diff = Math.floor((now - debtDate) / (1000 * 60 * 60 * 24))
  return diff >= 0 ? diff : 0
}

const isDebtCustomer = computed(() => {
  if (!props.customer) return false
  return moneyToCents(props.customer.totalDebt) > 0
})

const isSettledCustomer = computed(() => {
  if (!props.customer) return false
  return moneyToCents(props.customer.totalDebt) === 0
})

const isCreditCustomer = computed(() => {
  if (!props.customer) return false
  return moneyToCents(props.customer.totalDebt) < 0
})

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

// ── 登记还款处理 ────────────────────────────────────────────────────────────
function handleRecordPayment() {
  if (!props.customer) return
  // 查找最有欠款的活跃账本或首个账本
  const activeLedgers = props.ledgers.filter(l => l.status === 'ACTIVE')
  const debtLedger = activeLedgers.find(l => l.total > 0) || activeLedgers[0]
  emit('recordPayment', props.customer, debtLedger)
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
  return tx.method ? `${tx.method}结款` : '往来还款'
}
</script>

<template>
  <aside class="customer-dossier-panel" role="complementary" aria-label="客户全貌与账本速览">
    <!-- 1. Header -->
    <div class="dossier-header">
      <div class="header-left">
        <FluentIcon name="person" :size="17" class="header-icon" />
        <h2 class="header-title">客户全貌与账本速览</h2>
      </div>
      <div class="header-actions">
        <button
          type="button"
          class="header-btn"
          title="刷新档案数据"
          :disabled="!customer || refreshing"
          @click="emit('refresh')"
        >
          <FluentIcon name="refresh" :size="14" :class="{ spin: refreshing }" />
        </button>
        <button
          v-if="customer"
          type="button"
          class="header-btn"
          title="在独立完整页面查看"
          @click="emit('openFullPage', customer)"
        >
          <FluentIcon name="arrow-up-right" :size="14" />
        </button>
      </div>
    </div>

    <!-- 2. Loading State -->
    <div v-if="loading" class="dossier-loading-state">
      <FluentIcon name="sync" :size="24" class="spin" />
      <span>正在加载客户全貌数据...</span>
    </div>

    <!-- 3. Empty State (No customer selected) -->
    <div v-else-if="!customer" class="dossier-empty-state">
      <div class="empty-icon-circle">
        <FluentIcon name="people" :size="32" />
      </div>
      <h3 class="empty-title">未选中客户</h3>
      <p class="empty-desc">请在左侧列表中点击选择客户，即可在此速览客户档案、关联账本及最新往来明细。</p>
    </div>

    <!-- 4. Content (Customer selected) -->
    <div v-else class="dossier-body">
      <!-- Card 1: Customer Profile Overview -->
      <div class="dossier-card profile-card">
        <div class="profile-top-row">
          <div class="profile-identity">
            <div class="profile-info">
              <div class="name-line">
                <span class="customer-name" :title="customer.name">{{ customer.name }}</span>
                <span class="fui-status-pill" :class="`fui-status-pill--${customer.type.toLowerCase()}`">
                  {{ typeLabel(customer.type) }}
                </span>
                <span v-if="customer.status === 'INACTIVE'" class="fui-status-pill fui-status-pill--neutral">不活跃</span>
              </div>
              <div class="phone-line">
                <FluentIcon name="phone" :size="12" />
                <span v-if="customer.phone" class="phone-text tnum">{{ customer.phone }}</span>
                <span v-else class="phone-empty">暂无电话</span>
                <button
                  v-if="customer.phone"
                  type="button"
                  class="phone-copy-btn"
                  title="复制号码"
                  @click="copyPhone($event, customer.phone)"
                >
                  <FluentIcon name="copy" :size="11" />
                </button>
              </div>
            </div>
          </div>

          <div class="profile-status-badge">
            <span v-if="isDebtCustomer" class="fui-status-pill fui-status-pill--danger">待收欠款</span>
            <span v-else-if="isCreditCustomer" class="fui-status-pill fui-status-pill--brand">有结余</span>
            <span v-else class="fui-status-pill fui-status-pill--success">账目已结清</span>
          </div>
        </div>

        <!-- Debt Highlighting Strip -->
        <div class="debt-highlight-strip" :class="{ 'is-debt': isDebtCustomer, 'is-credit': isCreditCustomer, 'is-settled': isSettledCustomer }">
          <div class="strip-header">
            <span class="strip-label">
              {{ isDebtCustomer ? '待收欠款总额' : (isCreditCustomer ? '客户预存结余' : '往来账款余额') }}
            </span>
            <div class="strip-amount tnum" :class="{ 'text-danger': isDebtCustomer, 'text-brand': isCreditCustomer, 'text-settled': isSettledCustomer }">
              ¥{{ fmtMoney(customer.totalDebt) }}
            </div>
          </div>

          <div class="strip-footer">
            <template v-if="isDebtCustomer">
              <span class="strip-overdue">
                <FluentIcon name="clock" :size="12" />
                <span>{{ debtDaysCount(customer) !== null ? `已欠款 ${debtDaysCount(customer)} 天` : '产生欠款中' }}</span>
              </span>
              <span v-if="customer.debtSince" class="strip-date tnum">
                始于 {{ customer.debtSince }}
              </span>
            </template>
            <template v-else-if="isCreditCustomer">
              <span class="strip-settled brand">
                <FluentIcon name="wallet" :size="12" />
                <span>可用于冲抵后续货款</span>
              </span>
              <span class="strip-date tnum">建档于 {{ customer.createdAt }}</span>
            </template>
            <template v-else>
              <span class="strip-settled">
                <FluentIcon name="checkmark-circle" :size="12" />
                <span>所有账本往来已完全结清</span>
              </span>
              <span class="strip-date tnum">无未结账单</span>
            </template>
          </div>
        </div>

        <!-- Action Buttons Bar -->
        <div class="action-btn-row">
          <button
            type="button"
            class="action-pill-btn secondary"
            title="为此客户新建送货地址账本"
            @click="emit('addLedger', customer)"
          >
            <FluentIcon name="add" :size="13" />
            <span>新建账本</span>
          </button>
          <button
            type="button"
            class="action-pill-btn secondary"
            title="打印或预览客户对账单"
            @click="openPrintDialog"
          >
            <FluentIcon name="print" :size="13" />
            <span>打印对账单</span>
          </button>
          <button
            type="button"
            class="action-pill-btn primary"
            title="为该客户登记一笔往来还款"
            @click="handleRecordPayment"
          >
            <FluentIcon name="payment" :size="13" />
            <span>登记还款</span>
          </button>
        </div>
      </div>

      <!-- Card 2: Related Ledgers Summary -->
      <div class="dossier-card ledgers-card">
        <div class="card-header">
          <div class="card-title">
            <FluentIcon name="book" :size="14" class="title-icon" />
            <span>关联账本信息</span>
          </div>
          <div class="card-extra">
            <span class="extra-text tnum">{{ ledgers.length }} 个账本已挂载</span>
            <button
              type="button"
              class="add-ledger-link"
              title="为此客户添加送货地址账本"
              @click="emit('addLedger', customer)"
            >
              <FluentIcon name="add" :size="12" />
              <span>新建账本</span>
            </button>
          </div>
        </div>

        <div v-if="ledgers.length === 0" class="card-empty-sub">
          <span>暂无关联账本</span>
          <button type="button" class="empty-action-link" @click="emit('addLedger', customer)">
            + 立即添加首个送货地址账本
          </button>
        </div>

        <div v-else class="ledger-item-list">
          <div
            v-for="ledger in ledgers"
            :key="ledger.id"
            class="ledger-item"
            :class="{ 'has-debt': ledger.total > 0, 'is-archived': ledger.status === 'ARCHIVED' }"
          >
            <div class="ledger-info-col">
              <div class="ledger-address-row">
                <span class="ledger-address" :title="ledger.address">{{ ledger.address }}</span>
                <span v-if="ledger.status === 'ARCHIVED'" class="archived-tag">已归档</span>
              </div>
              <div class="ledger-meta-row">
                <span class="ledger-id tnum">ID: LB-{{ ledger.id }}</span>
                <span v-if="ledger.recipient" class="ledger-recipient">· {{ ledger.recipient }}</span>
                <span v-if="ledger.recipientPhone" class="ledger-phone tnum">{{ ledger.recipientPhone }}</span>
              </div>
            </div>

            <div class="ledger-amount-col">
              <div class="ledger-balance tnum" :class="{ 'text-danger': ledger.total > 0, 'text-muted': ledger.total === 0 }">
                ¥{{ fmtMoney(ledger.total) }}
              </div>
              <button
                type="button"
                class="ledger-detail-link"
                title="打开地址账本流水详情"
                @click="emit('openLedger', ledger)"
              >
                <span>账本流水</span>
                <FluentIcon name="chevron-right" :size="11" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Card 3: Recent Transactions -->
      <div class="dossier-card tx-card">
        <div class="card-header">
          <div class="card-title">
            <FluentIcon name="history" :size="14" class="title-icon" />
            <span>最近往来明细</span>
          </div>
          <span class="card-extra extra-text tnum">近 {{ transactions.length }} 笔记录</span>
        </div>

        <div v-if="transactions.length === 0" class="card-empty-sub">
          <span>暂无往来明细流水</span>
        </div>

        <div v-else class="tx-item-list">
          <div
            v-for="tx in transactions.slice(0, 8)"
            :key="tx.id"
            class="tx-item"
          >
            <div class="tx-info-col">
              <div class="tx-title" :title="txDescription(tx)">{{ txDescription(tx) }}</div>
              <div class="tx-date-meta tnum">
                <span>{{ tx.date }}</span>
                <span v-if="tx.method" class="tx-method-tag">{{ tx.method }}</span>
              </div>
            </div>

            <div class="tx-amount-col">
              <div
                class="tx-amount tnum"
                :class="txStatusInfo(tx).isDebit ? 'text-danger' : 'text-success'"
              >
                {{ txStatusInfo(tx).isDebit ? '+' : '-' }}¥{{ fmtMoney(tx.amount) }}
              </div>
              <div class="tx-status-label" :class="txStatusInfo(tx).color">
                {{ txStatusInfo(tx).label }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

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
  </aside>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   MICROSOFT FLUENT 2 DESIGN SYSTEM SPECIFICATIONS
   Component: Customer Dossier & Account Summary Pane
   Standards: DESIGN/FLUENT2_SPECIFICATION.md
   ═══════════════════════════════════════════════════════════════ */

.customer-dossier-panel {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border-left: 1px solid var(--fui-stroke-2, #E0E0E0);
  overflow: hidden;
  font-family: var(--fui-font-base, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  color: var(--fui-text-1, #242424);
  user-select: none;
}

:global(.dark) .customer-dossier-panel {
  background-color: var(--fui-neutral-bg-2, #1F1F1F);
  border-left-color: var(--fui-stroke-2, #383838);
  color: var(--fui-text-1, #FFFFFF);
}

.tnum {
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

/* ── 1. Header ── */
.dossier-header {
  height: 44px;
  padding: 0 14px;
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

:global(.dark) .dossier-header {
  background-color: var(--fui-neutral-bg-1, #242424);
  border-bottom-color: var(--fui-stroke-2, #383838);
}

.header-left {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--fui-brand-foreground, #0F6CBD);
}

.header-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  margin: 0;
  letter-spacing: -0.2px;
}

:global(.dark) .header-title {
  color: var(--fui-text-1, #FFFFFF);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.header-btn {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  border-radius: var(--fui-radius-md, 4px);
  color: var(--fui-text-3, #616161);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.header-btn:hover:not(:disabled) {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  color: var(--fui-text-1, #242424);
}

:global(.dark) .header-btn:hover:not(:disabled) {
  background-color: var(--fui-neutral-hover, rgba(255, 255, 255, 0.06));
  color: var(--fui-text-1, #FFFFFF);
}

.header-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* ── 2. Loading & Empty States ── */
.dossier-loading-state,
.dossier-empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  text-align: center;
  color: var(--fui-text-3, #616161);
  gap: 10px;
}

.empty-icon-circle {
  width: 52px;
  height: 52px;
  border-radius: var(--fui-radius-full, 9999px);
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-3, #616161);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}

:global(.dark) .empty-icon-circle {
  background-color: var(--fui-neutral-bg-4, #0C0C0C);
  color: var(--fui-text-disabled, #5C5C5C);
}

.empty-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

:global(.dark) .empty-title {
  color: var(--fui-text-1, #FFFFFF);
}

.empty-desc {
  margin: 0;
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  max-width: 240px;
  line-height: 1.5;
}

/* ── 3. Scrollable Body & Cards ── */
.dossier-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dossier-card {
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  padding: 12px;
  box-shadow: var(--fui-shadow-card, 0 1px 2px rgba(0, 0, 0, 0.04));
}

:global(.dark) .dossier-card {
  background-color: var(--fui-neutral-bg-1, #242424);
  border-color: var(--fui-stroke-2, #383838);
}

/* ── Card 1: Profile ── */
.profile-top-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.profile-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.profile-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.name-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.customer-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:global(.dark) .customer-name {
  color: var(--fui-text-1, #FFFFFF);
}

/* 状态胶囊 */
.fui-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 18px;
  padding: 0 6px;
  border-radius: var(--fui-radius-full, 9999px);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
}

.fui-status-pill--company {
  background-color: var(--fui-status-info-bg, #EFF6FC);
  color: var(--fui-status-info-fg, #0F6CBD);
  border: 1px solid var(--fui-status-info-stroke, #B8D9F8);
}

.fui-status-pill--individual {
  background-color: var(--fui-status-success-bg, #DFF6DD);
  color: var(--fui-status-success-fg, #0E700E);
  border: 1px solid var(--fui-status-success-stroke, #B1E5AF);
}

.fui-status-pill--retail {
  background-color: var(--fui-status-warning-bg, #FFF4CE);
  color: var(--fui-status-warning-fg, #835B00);
  border: 1px solid var(--fui-status-warning-stroke, #FFE17B);
}

.fui-status-pill--danger {
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
  border: 1px solid var(--fui-status-danger-stroke, #F8B6BC);
}

.fui-status-pill--brand {
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand-foreground, #0F6CBD);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
}

.fui-status-pill--success {
  background-color: var(--fui-status-success-bg, #DFF6DD);
  color: var(--fui-status-success-fg, #0E700E);
  border: 1px solid var(--fui-status-success-stroke, #B1E5AF);
}

.fui-status-pill--neutral {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-3, #616161);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
}

.phone-line {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--fui-text-3, #616161);
}

.phone-text {
  color: var(--fui-text-2, #424242);
}

.phone-empty {
  color: var(--fui-text-disabled, #A6A6A6);
  font-style: italic;
}

.phone-copy-btn {
  border: none;
  background: transparent;
  padding: 1px 3px;
  color: var(--fui-text-disabled, #A6A6A6);
  cursor: pointer;
  display: inline-flex;
  border-radius: var(--fui-radius-sm, 2px);
  transition: all 0.12s ease;
}

.phone-copy-btn:hover {
  color: var(--fui-brand-foreground, #0F6CBD);
  background-color: var(--fui-brand-subtle, #EBF3FC);
}

/* ── Debt Highlight Strip ── */
.debt-highlight-strip {
  border-radius: var(--fui-radius-md, 4px);
  padding: 10px 12px;
  margin-bottom: 10px;
  border: 1px solid transparent;
}

.debt-highlight-strip.is-debt {
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  border-color: var(--fui-status-danger-stroke, #F8B6BC);
}

.debt-highlight-strip.is-credit {
  background-color: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand-border, #B4D6FA);
}

.debt-highlight-strip.is-settled {
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border-color: var(--fui-stroke-2, #E0E0E0);
}

:global(.dark) .debt-highlight-strip.is-settled {
  background-color: var(--fui-neutral-bg-2, #1F1F1F);
  border-color: var(--fui-stroke-2, #383838);
}

.strip-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.strip-label {
  font-size: 11px;
  font-weight: 500;
  color: var(--fui-text-3, #616161);
}

.strip-amount {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.3px;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
}

.strip-amount.text-danger { color: var(--fui-status-danger-fg, #BC1010); }
.strip-amount.text-brand { color: var(--fui-brand-foreground, #0F6CBD); }
.strip-amount.text-settled { color: var(--fui-text-3, #616161); font-size: 15px; }

.strip-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--fui-stroke-subtle, #F0F0F0);
  font-size: 11px;
}

:global(.dark) .strip-footer {
  border-top-color: var(--fui-stroke-subtle, #292929);
}

.strip-overdue {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 600;
}

.strip-settled {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-status-success-fg, #0E700E);
  font-weight: 500;
}

.strip-settled.brand {
  color: var(--fui-brand-foreground, #0F6CBD);
}

.strip-date {
  color: var(--fui-text-3, #616161);
  font-size: 10.5px;
}

/* ── Action Button Bar ── */
.action-btn-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.action-pill-btn {
  height: 28px;
  padding: 0 4px;
  font-size: 11.5px;
  font-weight: 600;
  border-radius: var(--fui-radius-md, 4px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  white-space: nowrap;
  font-family: inherit;
}

.action-pill-btn.primary {
  background-color: var(--fui-brand, #0F6CBD);
  border: 1px solid var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand, #FFFFFF);
}

.action-pill-btn.primary:hover:not(:disabled) {
  background-color: var(--fui-brand-hover, #115EA3);
  border-color: var(--fui-brand-hover, #115EA3);
}

.action-pill-btn.primary:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.action-pill-btn.secondary {
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-1, #242424);
}

:global(.dark) .action-pill-btn.secondary {
  background-color: var(--fui-neutral-bg-1, #242424);
  border-color: var(--fui-stroke-1, #525252);
  color: var(--fui-text-1, #FFFFFF);
}

.action-pill-btn.secondary:hover:not(:disabled) {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

.action-pill-btn.danger {
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  border: 1px solid var(--fui-status-danger-stroke, #F8B6BC);
  color: var(--fui-status-danger-fg, #BC1010);
}

.action-pill-btn.danger:hover:not(:disabled) {
  background-color: var(--fui-status-danger-fg, #BC1010);
  color: #FFFFFF;
  border-color: var(--fui-status-danger-fg, #BC1010);
}

.action-pill-btn.danger:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* ── Card 2 & 3 Headers ── */
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.card-title {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

:global(.dark) .card-title {
  color: var(--fui-text-1, #FFFFFF);
}

.title-icon {
  color: var(--fui-text-3, #616161);
}

.card-extra {
  display: flex;
  align-items: center;
  gap: 8px;
}

.extra-text {
  font-size: 10.5px;
  color: var(--fui-text-3, #616161);
}

.add-ledger-link {
  border: none;
  background: transparent;
  color: var(--fui-brand-foreground, #0F6CBD);
  font-size: 11.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  cursor: pointer;
  padding: 0;
  transition: color 0.12s ease;
}

.add-ledger-link:hover {
  text-decoration: underline;
}

.card-empty-sub {
  padding: 14px;
  text-align: center;
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.empty-action-link {
  border: none;
  background: transparent;
  color: var(--fui-brand-foreground, #0F6CBD);
  font-size: 11.5px;
  cursor: pointer;
}

.empty-action-link:hover {
  text-decoration: underline;
}

/* ── Ledgers List ── */
.ledger-item-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ledger-item {
  padding: 8px 10px;
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:global(.dark) .ledger-item {
  background-color: var(--fui-neutral-bg-2, #1F1F1F);
  border-color: var(--fui-stroke-2, #383838);
}

.ledger-item:hover {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-stroke-1, #D1D1D1);
}

.ledger-item.has-debt {
  border-left: 3px solid var(--fui-status-danger-fg, #BC1010);
}

.ledger-info-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.ledger-address-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.ledger-address {
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:global(.dark) .ledger-address {
  color: var(--fui-text-1, #FFFFFF);
}

.archived-tag {
  font-size: 9px;
  color: var(--fui-text-3, #616161);
  background: var(--fui-neutral-bg-4, #F0F0F0);
  padding: 0 4px;
  border-radius: var(--fui-radius-sm, 2px);
}

.ledger-meta-row {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  color: var(--fui-text-3, #616161);
}

.ledger-amount-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  flex-shrink: 0;
}

.ledger-balance {
  font-size: 12.5px;
  font-weight: 700;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
}

.ledger-balance.text-danger { color: var(--fui-status-danger-fg, #BC1010); }
.ledger-balance.text-muted { color: var(--fui-text-3, #616161); font-weight: 500; }

.ledger-detail-link {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 11px;
  font-weight: 500;
  color: var(--fui-brand-foreground, #0F6CBD);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 1px;
}

.ledger-detail-link:hover {
  text-decoration: underline;
}

/* ── Transactions List ── */
.tx-item-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tx-item {
  padding: 7px 9px;
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-subtle, #F0F0F0);
  border-radius: var(--fui-radius-md, 4px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  transition: background-color 0.12s ease;
}

:global(.dark) .tx-item {
  background-color: var(--fui-neutral-bg-2, #1F1F1F);
  border-color: var(--fui-stroke-subtle, #292929);
}

.tx-item:hover {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
}

.tx-info-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.tx-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:global(.dark) .tx-title {
  color: var(--fui-text-1, #FFFFFF);
}

.tx-date-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  color: var(--fui-text-3, #616161);
}

.tx-method-tag {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  padding: 0 4px;
  border-radius: var(--fui-radius-sm, 2px);
  font-size: 9.5px;
}

:global(.dark) .tx-method-tag {
  background-color: var(--fui-neutral-bg-4, #0C0C0C);
  color: var(--fui-text-2, #D6D6D6);
}

.tx-amount-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  flex-shrink: 0;
}

.tx-amount {
  font-size: 12px;
  font-weight: 700;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
}

.tx-amount.text-danger { color: var(--fui-status-danger-fg, #BC1010); }
.tx-amount.text-success { color: var(--fui-status-success-fg, #0E700E); }

.tx-status-label {
  font-size: 10px;
  font-weight: 500;
}

/* ── Dialog Overrides (Fluent 2 Dialog Specification) ── */
:deep(.p-dialog) {
  border-radius: var(--fui-radius-lg, 8px) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  box-shadow: var(--fui-shadow-dialog) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  overflow: hidden !important;
}

:deep(.p-dialog-header) {
  padding: 14px 20px 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

:deep(.p-dialog-title) {
  font-size: 15px !important;
  font-weight: 600 !important;
  color: var(--fui-text-1, #242424) !important;
}

:deep(.p-dialog-content) {
  padding: 16px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
}

:deep(.p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

.dialog-actions-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}

/* ── Print Statement Modal ── */
.statement-print-sheet {
  padding: 8px 0;
  color: var(--fui-text-1, #242424);
}

.sheet-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  border-bottom: 2px solid var(--fui-brand, #0F6CBD);
  padding-bottom: 8px;
  margin-bottom: 12px;
}

.sheet-header h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: var(--fui-brand, #0F6CBD);
}

.sheet-date {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
}

.sheet-customer-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px 16px;
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  padding: 10px 14px;
  border-radius: var(--fui-radius-md, 4px);
  font-size: 12.5px;
  margin-bottom: 16px;
}

.sheet-grid-item {
  display: flex;
  gap: 6px;
}

.sheet-label {
  color: var(--fui-text-3, #616161);
}

.sheet-section-title {
  font-size: 13px;
  font-weight: 600;
  margin: 12px 0 6px;
  color: var(--fui-text-1, #242424);
}

.sheet-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  margin-bottom: 12px;
}

.sheet-table th {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  padding: 6px 8px;
  text-align: left;
  font-weight: 600;
  color: var(--fui-text-2, #424242);
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
}

.sheet-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--fui-stroke-subtle, #F0F0F0);
  color: var(--fui-text-1, #242424);
}

.text-danger { color: var(--fui-status-danger-fg, #BC1010); }
.text-success { color: var(--fui-status-success-fg, #0E700E); }
</style>
