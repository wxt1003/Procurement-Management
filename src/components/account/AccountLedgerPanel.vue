<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import DatePicker from 'primevue/datepicker'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import PaymentMethodDropdown from './PaymentMethodDropdown.vue'
import EntryTypeSplitButton from './EntryTypeSplitButton.vue'
import AccountMissingEntryBar from './AccountMissingEntryBar.vue'
import AccountMissingEntryPanel from './AccountMissingEntryPanel.vue'
import { accountGroupAccent, entryTypeIcon, paymentMethodIcon, paymentMethodPillStyle } from '../../domain/accountPresentation'
import { expenseSubtypeOf, formatPurchaseDiffReason } from '../../domain/accountExpense'
import { SALES_PAYMENT_LOCKED_TIP, isSalesPaymentRow, isPurchasePaymentRow } from '../../composables/account/entryRules'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import type { TableRow, EntryRow } from '../../composables/useAccountWorkspace'

const {
  reconciliation,
  expenseEditorVisible, openExpenseEditor, handleExpenseSubtypeChange,
  readOnly,
  isPastDateLocked,
  ledgerReadOnly,
  selectedDate,
  accountSubView,
  openReportDialog,
  balanceDisplayDialogVisible,
  balanceActionsExpanded,
  debtOrderDialogVisible,
  depositDialogVisible,
  destructiveEditSyncKey,
  negativeBalanceConfirming,
  pausedNegativeBalanceCount,
  confirmAndSavePausedNegativeRows,
  initialBalanceLocked,
  loading,
  saving,
  saveError,
  hasSaveConflict,
  recoveryDraftAvailable,
  recoveryDraftTimeText,
  recoveryDraftReasonText,
  groupMode,
  groupModeOptions,
  subjectSearch,
  flashingRowId,
  paymentOptions,
  tableRows,
  hasPendingChanges,
  saveStatusText,
  displayedMethodBalances,
  visibleDebtEntrySubjectParts,
  depositSubjectParts,
  saleOrderPrefix,
  isBillEntryType,
  billPrefixForRow,
  billSuffixForRow,
  displayBillSubject,
  updateBillSubject,
  commitBillSubject,
  updateEntryPaymentMethod,
  handleEntryTypeChange,
  openDebtOrderDialog,
  depositSummary,
  openDepositDialog,
  formatNumber,
  formatMoney,
  formatLedgerAmount,
  expenseFlowIcon,
  expenseFlowClass,
  isPaymentGroupCollapsed,
  togglePaymentGroup,
  isAddRowEntry,
  isPaymentGroupEntry,
  isIncompleteRow,
  rowNumber,
  isEntryCellSelected,
  shouldShowEntryCellEditor,
  selectEntryCell,
  markEntryCellEditing,
  beginEntryCellEdit,
  finishEntryCellEdit,
  handleRemarkCellClick,
  handleSubjectCellDblClick,
  handleEntryRowReorder,
  addRow,
  removeRow,
  openBalanceDialog,
  amountClass,
  handleAmountFocus,
  focusRowRemark,
  focusEntryCell,
  discardAccountRecoveryDraft,
  restoreAccountRecoveryDraft,
  backupAndReloadAccount,
  retryAccountSave,
  settingsLoadError,
  retryAccountSettings,
} = useAccountWorkspace()

/**
 * 手工录的「销售单」流水和当天自动生成的收款流水同单号：多半是按老习惯又手工记了一遍，提示可能重复。
 * 只比当天这一页；别的日期的不查（简单提示，不拦）
 */
const autoSalesSubjects = computed(() => new Set(
  tableRows.value
    .filter(row => !isAddRowEntry(row) && !isPaymentGroupEntry(row) && isSalesPaymentRow(row as EntryRow))
    .map(row => (row as EntryRow).subject),
))
function isDuplicateSalesRow(row: EntryRow) {
  return row.entryType === '销售单' && !isSalesPaymentRow(row) && autoSalesSubjects.value.has(row.subject)
}

// ── 300ms Debounce for Ledger Subject Search ──────────────────────────────
const localSubjectSearch = ref(subjectSearch.value)
let searchTimer: ReturnType<typeof setTimeout> | null = null

watch(subjectSearch, (newVal) => {
  if (newVal !== localSubjectSearch.value) {
    localSubjectSearch.value = newVal
  }
})

function handleSearchInput(e: Event) {
  const val = (e.target as HTMLInputElement).value
  localSubjectSearch.value = val
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    subjectSearch.value = val
  }, 300)
}

function handleSearchEnter() {
  if (searchTimer) clearTimeout(searchTimer)
  subjectSearch.value = localSubjectSearch.value
}

function handleSearchClear() {
  if (searchTimer) clearTimeout(searchTimer)
  localSubjectSearch.value = ''
  subjectSearch.value = ''
}

function handleTypeMainClick(row: EntryRow) {
  selectEntryCell(row, 'entryType')
  const subtype = expenseSubtypeOf(row)
  if (subtype === 'LOGISTICS' || subtype === 'PURCHASE') { void openExpenseEditor(row, subtype); return }
  if (row.entryType === '定金') {
    void openDepositDialog(row)
  } else if (row.entryType === '欠款入账') {
    void openDebtOrderDialog(row)
  }
}

function handleTypeMainDblClick(row: EntryRow, event: MouseEvent) {
  selectEntryCell(row, 'entryType')
  const subtype = expenseSubtypeOf(row)
  if (subtype === 'LOGISTICS' || subtype === 'PURCHASE') { void openExpenseEditor(row, subtype); return }
  if (row.entryType === '定金') {
    void openDepositDialog(row)
  } else if (row.entryType === '欠款入账') {
    void openDebtOrderDialog(row)
  } else {
    focusEntryCell(event, 'subject')
  }
}

function purchaseItemCount(row: EntryRow) {
  return row.purchaseItems?.length || (row.purchaseRecordId ? 1 : 0)
}

function purchaseRowTitle(row: EntryRow) {
  if (!row.purchaseItems?.length) return row.subject
  return row.purchaseItems
    .map(item => {
      const reason = formatPurchaseDiffReason(item.diffReason, item.diffNote)
      const amountText = `${item.amount > 0 ? '+' : item.amount < 0 ? '−' : ''}${formatMoney(Math.abs(item.amount))}`
      return `${item.code || `#${item.purchaseRecordId}`}（${reason ? `${amountText} · ${reason}` : amountText}）`
    })
    .join('、')
}

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})
</script>

<template>
  <div v-show="accountSubView === 'entries'" class="account-subview">
    <!-- 过滤器 + 账户余额单行白色卡片（保持原顺序，视觉语言对齐 PurchaseFilterPanel） -->
    <section class="alp-tool-card" aria-label="筛选与账户余额">
      <div class="alp-left" role="search" aria-label="每日流水筛选">
        <div class="date-picker-wrap">
          <!-- 图标用 PrimeVue 内置的输入框图标，和 LogView 的筛选日期控件保持一致 -->
          <DatePicker
            v-model="selectedDate"
            date-format="yy-mm-dd"
            show-icon
            icon-display="input"
            class="grid-date-picker fui-datepicker"
            aria-label="选择日期"
            :disabled="expenseEditorVisible || depositDialogVisible || debtOrderDialogVisible || Boolean(destructiveEditSyncKey) || negativeBalanceConfirming"
          />
        </div>
        <Select
          v-model="groupMode"
          :options="groupModeOptions"
          option-label="label"
          option-value="value"
          class="group-mode-select"
        />
        <div class="subject-search-wrap alp-search-wrap" :class="{ 'has-value': Boolean(localSubjectSearch) }">
          <FluentIcon name="search" :size="14" class="subject-search-icon" />
          <InputText
            :model-value="localSubjectSearch"
            placeholder="搜索科目、金额、备注"
            class="subject-search-input alp-search-input"
            @input="handleSearchInput"
            @keydown.enter="handleSearchEnter"
          />
          <button
            v-if="Boolean(localSubjectSearch)"
            type="button"
            class="subject-search-clear"
            aria-label="清空搜索内容"
            title="清空"
            @click.stop="handleSearchClear"
          >
            <FluentIcon name="dismiss" :size="12" />
          </button>
        </div>
        <!-- 没有「编辑每日流水 / 定金」权限：只能看，不显示保存状态 -->
        <div
          v-if="readOnly"
          role="status"
          class="save-status-chip save-status-chip--readonly"
          title="当前为只读模式，仅支持查看"
          aria-description="当前为只读模式，仅支持查看"
        >
          <FluentIcon name="eye" :size="14" aria-hidden="true" />
          <span>只读</span>
        </div>
        <!-- 非管理员查看当日之前的流水：仅展示友好只读提示 -->
        <div
          v-else-if="isPastDateLocked"
          role="status"
          class="save-status-chip save-status-chip--readonly"
          title="往日流水当前为只读模式，仅支持查看"
          aria-description="往日流水当前为只读模式，仅支持查看"
        >
          <FluentIcon name="eye" :size="14" aria-hidden="true" />
          <span>历史只读</span>
        </div>
        <div v-else role="status" class="save-status-chip" :class="{ 'save-status-chip--error': saveError, 'save-status-chip--saving': saving && !saveError, 'save-status-chip--pending': hasPendingChanges && !saving && !saveError }">
          <FluentIcon :name="saveError ? 'warning' : saving ? 'sync' : hasPendingChanges ? 'clock' : 'checkmark-circle'" :size="14" :class="{ spin: saving }" />
          <span>{{ saveStatusText }}</span>
        </div>
      </div>

      <div class="alp-right" aria-label="账户余额与工具">
        <div class="balance-strip alp-balance-strip">
          <!-- 放在余额条里、紧挨收款方式：余额条靠右对齐，图标位置不随左侧保存状态文字的长短漂移 -->
          <AccountMissingEntryPanel />
          <div class="balance-pills-wrap">
            <article
              v-for="item in displayedMethodBalances"
              :key="item.method"
              class="balance-pill"
              :style="paymentMethodPillStyle(item.method)"
            >
              <FluentIcon :name="paymentMethodIcon(item.method)" :size="12" />
              <span class="balance-pill-name">{{ item.method }}</span>
              <strong class="balance-pill-value" :class="item.balance >= 0 ? 'val-income' : 'val-expense'">
                ￥{{ formatMoney(item.balance) }}
              </strong>
            </article>
            <button v-if="!displayedMethodBalances.length" type="button" class="balance-empty-hint" @click="balanceDisplayDialogVisible = true">
              <FluentIcon name="eye-off" :size="14" />
              <span>点击配置余额显示</span>
            </button>
          </div>
          <div class="balance-action-group">
            <button
              type="button"
              class="balance-strip-config"
              :disabled="expenseEditorVisible || loading || saving || reconciliation.opening.value || depositDialogVisible || debtOrderDialogVisible || Boolean(destructiveEditSyncKey) || negativeBalanceConfirming"
              @click="openReportDialog()"
            >
              <FluentIcon name="document-text" :size="14" />
              <span>日报</span>
            </button>
            <button
              type="button"
              class="balance-strip-config"
              :disabled="expenseEditorVisible || loading || saving || reconciliation.opening.value || depositDialogVisible || debtOrderDialogVisible || Boolean(destructiveEditSyncKey) || negativeBalanceConfirming"
              @click="reconciliation.open()"
            >
              <FluentIcon name="scales" :size="14" />
              <span>{{ reconciliation.opening.value ? '正在打开…' : '对账助手' }}</span>
            </button>
            <button v-if="balanceActionsExpanded" type="button" class="balance-strip-config" @click="balanceDisplayDialogVisible = true">
              <FluentIcon name="settings" :size="14" />
              <span>显示设置</span>
            </button>
            <button
              v-if="balanceActionsExpanded"
              type="button"
              class="balance-strip-config"
              :class="{ 'balance-strip-config--locked': initialBalanceLocked }"
              :disabled="initialBalanceLocked"
              @click="openBalanceDialog"
            >
              <FluentIcon name="money" :size="14" />
              <span>{{ initialBalanceLocked ? '初始已设' : '设置初始' }}</span>
            </button>
            <button
              type="button"
              class="balance-action-toggle"
              :aria-label="balanceActionsExpanded ? '收起余额设置' : '展开余额设置'"
              @click="balanceActionsExpanded = !balanceActionsExpanded"
            >
              <FluentIcon :name="balanceActionsExpanded ? 'chevron-right' : 'chevron-left'" :size="12" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <section class="table-card alp-table-card">

    <div v-if="!reconciliation.visible.value && reconciliation.error.value" class="account-state-notice account-state-notice--error" role="alert">
      {{ reconciliation.error.value }}
    </div>

    <div v-if="settingsLoadError" class="account-state-notice account-state-notice--error" role="alert">
      <span>加载账户设置失败：{{ settingsLoadError }}</span>
      <button type="button" class="account-state-notice-action" @click="retryAccountSettings">重试加载</button>
    </div>

    <AccountMissingEntryBar />

    <div v-if="pausedNegativeBalanceCount > 0 && !saveError && !ledgerReadOnly" class="account-state-notice account-state-notice--conflict" role="status">
      <FluentIcon name="warning" :size="16" />
      <div>
        <strong>有 {{ pausedNegativeBalanceCount }} 笔支出将使账户余额为负，已暂缓保存</strong>
        <span>可修改金额或支付方式，确认无误后也可直接继续保存。</span>
      </div>
      <button
        type="button"
        class="account-state-notice-action account-state-notice-action--primary"
        :disabled="saving || negativeBalanceConfirming"
        @click="confirmAndSavePausedNegativeRows"
      >
        确认并保存
      </button>
    </div>

    <div
      v-if="saveError"
      class="account-state-notice account-state-notice--error"
      :class="{ 'account-state-notice--conflict': hasSaveConflict }"
      role="alert"
    >
      <FluentIcon :name="hasSaveConflict ? 'arrow-swap' : 'warning'" :size="16" />
      <div>
        <strong>{{ hasSaveConflict ? '其他客户端已修改目标流水' : '自动保存暂时失败' }}</strong>
        <span>{{ saveError }}；本地修改仍保留。</span>
      </div>
      <button
        v-if="hasSaveConflict"
        type="button"
        class="account-state-notice-action"
        @click="backupAndReloadAccount"
      >
        备份并重新加载
      </button>
      <button
        v-else
        type="button"
        class="account-state-notice-action"
        @click="retryAccountSave"
      >
        重试保存
      </button>
    </div>

    <div v-if="recoveryDraftAvailable && !ledgerReadOnly" class="account-state-notice account-state-notice--recovery" role="status">
      <FluentIcon name="history" :size="16" />
      <div>
        <strong>发现本机恢复副本</strong>
        <span>{{ recoveryDraftReasonText }} · {{ recoveryDraftTimeText }}</span>
      </div>
      <button type="button" class="account-state-notice-action" @click="discardAccountRecoveryDraft">
        忽略
      </button>
      <button type="button" class="account-state-notice-action account-state-notice-action--primary" @click="restoreAccountRecoveryDraft">
        恢复草稿
      </button>
    </div>

    <DataTable
      :value="tableRows"
      :loading="loading"
      data-key="id"
      scrollable
      scroll-height="flex"
      :reorderable-rows="groupMode === 'none' && !ledgerReadOnly"
      @row-reorder="handleEntryRowReorder"
      :row-class="(data: TableRow) => {
        if (isAddRowEntry(data)) return 'row-add-entry'
        if (isPaymentGroupEntry(data)) return 'row-payment-group'
        return {
          'row-income': Number(data.amount || 0) > 0 && !isIncompleteRow(data),
          'row-expense': Number(data.amount || 0) < 0 && !isIncompleteRow(data),
          'row-neutral': Number(data.amount || 0) === 0 && !isIncompleteRow(data),
          'row-incomplete': isIncompleteRow(data),
          'row-empty-flash': flashingRowId === data.id,
        }
      }"
      class="account-table"
    >
      <template #empty>
        <div class="empty-state">
          <FluentIcon name="box" :size="32" class="empty-state-icon" />
          <p>暂无流水记录</p>
          <span v-if="ledgerReadOnly">当天没有记账</span>
          <span v-else>点击下方「+ 点击继续添加」开始记录</span>
        </div>
      </template>

      <Column v-if="groupMode === 'none' && !ledgerReadOnly" row-reorder style="width:22px" body-style="text-align:center; padding:0 2px;" />
      <Column header="ID" style="width:68px">
        <template #body="{ data }">
          <button
            v-if="isPaymentGroupEntry(data)"
            type="button"
            class="payment-group-strip"
            :class="{ 'is-collapsed': isPaymentGroupCollapsed(data.paymentMethod) }"
            :style="{ '--group-accent': accountGroupAccent(groupMode === 'type' ? 'type' : 'payment', data.paymentMethod) }"
            :aria-expanded="!isPaymentGroupCollapsed(data.paymentMethod)"
            :aria-label="`${isPaymentGroupCollapsed(data.paymentMethod) ? '展开' : '折叠'}${data.paymentMethod}分组`"
            @click="togglePaymentGroup(data.paymentMethod)"
          >
            <span class="payment-group-strip-left">
              <span class="payment-group-chevron" aria-hidden="true">
                <FluentIcon :name="isPaymentGroupCollapsed(data.paymentMethod) ? 'chevron-right' : 'chevron-down'" :size="12" />
              </span>
              <span class="payment-group-icon" aria-hidden="true">
                <FluentIcon :name="groupMode === 'type' ? entryTypeIcon(data.paymentMethod) : paymentMethodIcon(data.paymentMethod)" :size="12" />
              </span>
              <strong class="payment-group-name">{{ data.paymentMethod }}</strong>
              <span class="payment-group-count">{{ formatNumber(data.count) }} 条</span>
            </span>
            <span class="payment-group-subtotal">
              <span class="payment-group-subtotal-label">小计</span>
              <strong
                class="payment-group-subtotal-value"
                :class="{
                  'is-positive': data.total > 0,
                  'is-negative': data.total < 0,
                }"
              >
                {{ data.total < 0 ? `-￥${formatMoney(Math.abs(data.total))}` : `￥${formatMoney(data.total)}` }}
              </strong>
            </span>
          </button>
          <button v-if="isAddRowEntry(data)" type="button" class="add-row-strip" @click="addRow">
            <FluentIcon name="add" :size="12" />
            <span>点击继续添加</span>
          </button>
          <template v-else-if="!isPaymentGroupEntry(data)">
            <span class="row-number">{{ rowNumber(data) }}</span>
          </template>
        </template>
      </Column>
      <Column style="width:160px">
        <template #header>
          <span>类型</span>
        </template>
        <template #body="{ data }">
          <EntryTypeSplitButton
            v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
            :type="data.entryType"
            :expense-subtype="data.expenseSubtype"
            :type-locked="isPurchasePaymentRow(data)"
            @expense-change="handleExpenseSubtypeChange(data, $event)"
            :flow-icon="expenseFlowIcon(data)"
            :flow-class="expenseFlowClass(data)"
            :selected="isEntryCellSelected(data, 'entryType')"
            :disabled="ledgerReadOnly || isSalesPaymentRow(data)"
            @select="selectEntryCell(data, 'entryType')"
            @click-main="handleTypeMainClick(data)"
            @dblclick-main="handleTypeMainDblClick(data, $event)"
            @change="handleEntryTypeChange(data, $event)"
          />
        </template>
      </Column>
      <Column header="科目" style="width:600px">
        <template #body="{ data }">
          <button v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && ['LOGISTICS','PURCHASE'].includes(expenseSubtypeOf(data) || '')" type="button"
            class="ledger-cell-view ledger-cell-view--subject" :title="expenseSubtypeOf(data)==='PURCHASE' ? purchaseRowTitle(data) : data.subject" @click="!ledgerReadOnly && openExpenseEditor(data, expenseSubtypeOf(data) as 'LOGISTICS' | 'PURCHASE')">
            <span class="logistics-ledger-subject"><FluentIcon :name="expenseSubtypeOf(data)==='LOGISTICS'?'vehicle-truck':'link'" :size="13"/>
              <span class="logistics-ledger-label">{{data.subject || (expenseSubtypeOf(data)==='LOGISTICS'?'点击登记物流单号':'点击登记')}}</span><span v-if="expenseSubtypeOf(data)==='LOGISTICS'" class="logistics-ledger-count">{{data.trackingNumbers?.length || 0}} 个单号</span><span v-else-if="purchaseItemCount(data)" class="logistics-ledger-count">{{purchaseItemCount(data)}} 笔调货</span>
            </span>
          </button>
          <div
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && isBillEntryType(data.entryType) && shouldShowEntryCellEditor(data, 'subject')"
            class="bill-subject-control subject-control"
          >
            <span
              v-if="data.entryType === '销售单'"
              class="bill-kind-pill"
              :class="Number(data.amount || 0) < 0 ? 'bill-kind-pill--return' : 'bill-kind-pill--out'"
            >
              {{ saleOrderPrefix(data) }}
            </span>
            <span class="bill-subject-prefix">
              {{ billPrefixForRow(data).replace(`${saleOrderPrefix(data)}-`, '') }}
            </span>
            <InputText
              :model-value="billSuffixForRow(data)"
              class="bill-number-input"
              inputmode="numeric"
              placeholder="0001"
              @update:model-value="updateBillSubject(data, $event)"
              @focus="markEntryCellEditing(data, 'subject')"
              @blur="commitBillSubject(data); finishEntryCellEdit(data, 'subject')"
              @keydown.enter.prevent="commitBillSubject(data); focusEntryCell($event, 'payment')"
            />
          </div>
          <div
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && data.entryType === '欠款入账'"
            class="debt-subject-row"
            :class="{ 'debt-subject-row--linked': data.linkedDebtTransactionId }"
          >
            <button
              type="button"
              :class="shouldShowEntryCellEditor(data, 'subject')
                ? 'debt-link-control subject-control'
                : ['ledger-cell-view ledger-cell-view--subject ledger-cell-view--debt', { 'ledger-cell-view--selected': isEntryCellSelected(data, 'subject') }]"
              @click="shouldShowEntryCellEditor(data, 'subject') ? openDebtOrderDialog(data) : selectEntryCell(data, 'subject')"
              @dblclick="!shouldShowEntryCellEditor(data, 'subject') && handleSubjectCellDblClick(data, $event)"
            >
              <FluentIcon name="link" :size="12" />
              <span v-if="!data.subject && shouldShowEntryCellEditor(data, 'subject')">选择欠款地址</span>
              <span v-else class="subject-chip-wrap">
                <em v-for="part in visibleDebtEntrySubjectParts(data.subject)" :key="part">{{ part }}</em>
              </span>
            </button>
            <RouterLink
              v-if="data.linkedDebtTransactionId"
              class="ledger-sync-badge"
              :to="{ path: '/debt/ledger', query: { focus: data.debtLedgerId, tx: data.linkedDebtTransactionId } }"
              @click.stop
            >查看关联账本</RouterLink>
          </div>
          <button
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && data.entryType === '定金' && shouldShowEntryCellEditor(data, 'subject')"
            type="button"
            class="deposit-link-control subject-control"
            @click="openDepositDialog(data)"
            @keydown.enter.prevent="openDepositDialog(data)"
          >
            <FluentIcon name="money" :size="12" />
            <span v-if="!data.subject">{{ depositSummary(data) }}</span>
            <span v-else class="subject-chip-wrap">
              <template v-for="(part, index) in depositSubjectParts(data.subject)" :key="part">
                <em>{{ part }}</em>
                <em v-if="index === 0">定金金额：￥{{ formatMoney(Number(data.amount || 0)) }}</em>
              </template>
            </span>
          </button>
          <InputText
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'subject')"
            v-model="data.subject"
            class="cell-control subject-control"
            placeholder="输入科目名称"
            @focus="markEntryCellEditing(data, 'subject')"
            @blur="finishEntryCellEdit(data, 'subject')"
            @keydown.enter.prevent="focusEntryCell($event, 'payment')"
          />
          <button
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
            type="button"
            class="ledger-cell-view ledger-cell-view--subject"
            :class="{
              'ledger-cell-view--selected': isEntryCellSelected(data, 'subject'),
              'ledger-cell-view--deposit': data.entryType === '定金',
            }"
            @click="selectEntryCell(data, 'subject')"
            @dblclick="handleSubjectCellDblClick(data, $event)"
          >
            <span v-if="isBillEntryType(data.entryType)" class="ledger-cell-subject-line">
              <span
                class="bill-kind-pill"
                :class="Number(data.amount || 0) < 0 ? 'bill-kind-pill--return' : 'bill-kind-pill--out'"
              >
                {{ saleOrderPrefix(data) }}
              </span>
              <span>{{ displayBillSubject(data) }}</span>
              <span
                v-if="isSalesPaymentRow(data)"
                v-tooltip.top="SALES_PAYMENT_LOCKED_TIP"
                class="sales-payment-lock"
                :aria-label="SALES_PAYMENT_LOCKED_TIP"
              >
                <FluentIcon name="lock" :size="12" />
              </span>
              <span
                v-else-if="isDuplicateSalesRow(data)"
                v-tooltip.top="'这张单付款后已自动记了一笔收款流水，这条手工记录可能重复记账'"
                class="sales-payment-dup"
                aria-label="可能重复记账"
              >
                <FluentIcon name="warning" :size="12" />
              </span>
            </span>
            <template v-else-if="data.entryType === '定金'">
              <FluentIcon name="money" :size="12" />
              <span class="subject-chip-wrap">
                <template v-for="(part, index) in depositSubjectParts(data.subject)" :key="part">
                  <em>{{ part }}</em>
                  <em v-if="index === 0">定金金额：￥{{ formatMoney(Number(data.amount || 0)) }}</em>
                </template>
              </span>
            </template>
            <span v-else>{{ data.subject }}</span>
          </button>
        </template>
      </Column>
      <Column style="width:162px">
        <template #header>
          <span>支付方式</span>
        </template>
        <template #body="{ data }">
          <PaymentMethodDropdown
            v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
            :method="data.paymentMethod"
            :options="paymentOptions"
            :selected="isEntryCellSelected(data, 'paymentMethod')"
            :disabled="ledgerReadOnly || isSalesPaymentRow(data) || isPurchasePaymentRow(data)"
            @select="selectEntryCell(data, 'paymentMethod')"
            @change="updateEntryPaymentMethod(data, $event)"
          />
        </template>
      </Column>
      <Column style="width:162px">
        <template #header>
          <span class="col-header-right">金额</span>
        </template>
        <template #body="{ data }">
          <div v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)" class="amount-cell-shell">
            <InputNumber
              v-if="data.entryType !== '定金' && shouldShowEntryCellEditor(data, 'amount')"
              v-model="data.amount"
              mode="decimal"
              locale="zh-CN"
              :use-grouping="true"
              :min-fraction-digits="2"
              :max-fraction-digits="2"
              inputmode="decimal"
              class="cell-control amount-control"
              :class="amountClass(data)"
              @focus="markEntryCellEditing(data, 'amount'); handleAmountFocus($event)"
              @blur="finishEntryCellEdit(data, 'amount')"
              @focusout="finishEntryCellEdit(data, 'amount')"
              @keydown.enter.prevent="focusRowRemark"
              @mouseup.prevent
            />
            <button
              v-else
              type="button"
              class="ledger-cell-view ledger-cell-view--amount"
              :class="[
                { 'ledger-cell-view--selected': isEntryCellSelected(data, 'amount') },
                amountClass(data),
              ]"
              @click="selectEntryCell(data, 'amount')"
              @dblclick="data.entryType === '定金' ? openDepositDialog(data) : beginEntryCellEdit(data, 'amount', $event)"
            >
              {{ formatLedgerAmount(data.amount) }}
            </button>
          </div>
        </template>
      </Column>
      <Column header="备注" style="min-width:260px">
        <template #body="{ data }">
          <InputText
            v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'remark')"
            v-model="data.remark"
            class="cell-control remark-control"
            v-tooltip.top="data.remark || ''"
            @focus="markEntryCellEditing(data, 'remark')"
            @blur="finishEntryCellEdit(data, 'remark')"
            @keydown.enter.prevent="focusEntryCell($event, 'next-subject')"
          />
          <button
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
            type="button"
            class="ledger-cell-view ledger-cell-view--remark"
            :class="{ 'ledger-cell-view--selected': isEntryCellSelected(data, 'remark') }"
            :title="data.remark"
            @click="handleRemarkCellClick(data, $event)"
            @dblclick="beginEntryCellEdit(data, 'remark', $event)"
          >
            {{ data.remark }}
          </button>
        </template>
      </Column>
      <Column v-if="!ledgerReadOnly" style="width:52px" body-style="text-align:center">
        <template #header>
          <span class="col-header-center">操作</span>
        </template>
        <template #body="{ data }">
          <button
            v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
            type="button"
            class="delete-row-btn ledger-delete-row-btn"
            aria-label="删除行"
            @click="removeRow(data)"
          >
            <FluentIcon name="delete" :size="14" />
          </button>
        </template>
      </Column>
    </DataTable>
    </section>
  </div>
</template>

<style scoped>
.alp-tool-card {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.alp-left,
.alp-right {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.alp-left {
  flex: 0 0 auto;
}

.alp-right {
  flex: 1 1 auto;
  justify-content: flex-end;
}

/* 搜索框聚焦平滑加宽，与 PurchaseFilterPanel 保持一致 */
.alp-search-wrap {
  width: 210px;
  max-width: 100%;
  transition: width 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.alp-search-wrap:focus-within {
  width: 280px;
}

.alp-search-wrap .alp-search-input {
  width: 100%;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.alp-search-wrap .alp-search-input:focus {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fui-brand) 16%, transparent);
}

.alp-table-card {
  flex: 1 1 auto;
  min-height: 420px;
}

.alp-table-card > .account-state-notice:first-child {
  margin-top: 10px;
}

@media (max-width: 1180px) {
  .alp-tool-card {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .alp-left,
  .alp-right {
    flex-wrap: wrap;
    justify-content: flex-start;
  }

  .alp-right .alp-balance-strip {
    width: 100%;
    justify-content: flex-start;
  }
}

@media (max-width: 980px) {
  .alp-search-wrap,
  .alp-search-wrap:focus-within {
    flex: 1 1 200px;
    width: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .alp-search-wrap,
  .alp-search-wrap .alp-search-input {
    transition: none;
  }
}
</style>
