<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import DatePicker from 'primevue/datepicker'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import PaymentMethodPill from './PaymentMethodPill.vue'
import AccountSubnav from './AccountSubnav.vue'
import { entryTypeIcon, paymentMethodIcon, paymentMethodPillStyle } from '../../domain/accountPresentation'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import type { TableRow } from '../../composables/useAccountWorkspace'

const {
  selectedDate,
  accountSubView,
  balanceDisplayDialogVisible,
  balanceActionsExpanded,
  debtOrderDialogVisible,
  depositDialogVisible,
  destructiveEditSyncKey,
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
  entryTypeOptions,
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
  handlePaymentEnter,
  handleEntryTypeEnter,
  focusEntryCell,
  discardAccountRecoveryDraft,
  restoreAccountRecoveryDraft,
  backupAndReloadAccount,
  retryAccountSave,
} = useAccountWorkspace()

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

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})
</script>

<template>
  <section v-show="accountSubView === 'entries'" class="table-card">
    <!-- Table header toolbar -->
    <div class="table-toolbar table-tabbar">
      <div class="table-toolbar-left">
        <AccountSubnav v-model="accountSubView" />
      </div>
    </div>

    <div class="ledger-actionbar">
      <div class="ledger-actionbar-left">
        <div class="date-picker-wrap">
          <FluentIcon name="calendar" :size="14" class="date-picker-icon" />
          <DatePicker
            v-model="selectedDate"
            date-format="yy-mm-dd"
            show-icon
            icon-display="input"
            class="grid-date-picker"
            :disabled="depositDialogVisible || debtOrderDialogVisible || Boolean(destructiveEditSyncKey)"
          />
        </div>
        <Select
          v-model="groupMode"
          :options="groupModeOptions"
          option-label="label"
          option-value="value"
          class="group-mode-select"
        />
        <div class="subject-search-wrap" :class="{ 'has-value': Boolean(localSubjectSearch) }">
          <FluentIcon name="search" :size="14" class="subject-search-icon" />
          <InputText
            :model-value="localSubjectSearch"
            placeholder="搜索科目、金额、备注"
            class="subject-search-input"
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
        <div class="save-status-chip" :class="{ 'save-status-chip--error': saveError, 'save-status-chip--saving': saving && !saveError, 'save-status-chip--pending': hasPendingChanges && !saving && !saveError }">
          <FluentIcon :name="saveError ? 'warning' : saving ? 'sync' : hasPendingChanges ? 'clock' : 'checkmark-circle'" :size="14" :class="{ spin: saving }" />
          <span>{{ saveStatusText }}</span>
        </div>
      </div>
      <div class="ledger-actionbar-right">
        <div class="balance-strip">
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
              <FluentIcon name="eye-hide" :size="14" />
              <span>点击配置余额显示</span>
            </button>
          </div>
          <div class="balance-action-group">
            <button
              type="button"
              class="balance-action-toggle"
              :aria-label="balanceActionsExpanded ? '收起余额设置' : '展开余额设置'"
              @click="balanceActionsExpanded = !balanceActionsExpanded"
            >
              <FluentIcon :name="balanceActionsExpanded ? 'chevron-right' : 'chevron-left'" :size="12" />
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
          </div>
        </div>
      </div>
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

    <div v-if="recoveryDraftAvailable" class="account-state-notice account-state-notice--recovery" role="status">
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
      :reorderable-rows="groupMode === 'none'"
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
          <span>点击下方「+ 点击继续添加」开始记录</span>
        </div>
      </template>

      <Column v-if="groupMode === 'none'" row-reorder style="width:22px" body-style="text-align:center; padding:0 2px;" />
      <Column header="ID" style="width:68px">
        <template #body="{ data }">
          <div v-if="isPaymentGroupEntry(data)" class="payment-group-strip">
            <div class="payment-group-strip-left">
              <button
                type="button"
                class="payment-group-toggle"
                :aria-label="isPaymentGroupCollapsed(data.paymentMethod) ? '展开分组' : '折叠分组'"
                @click="togglePaymentGroup(data.paymentMethod)"
              >
                <FluentIcon :name="isPaymentGroupCollapsed(data.paymentMethod) ? 'chevron-right' : 'chevron-down'" :size="12" />
              </button>
              <span class="payment-group-method-pill">
                <FluentIcon :name="groupMode === 'type' ? entryTypeIcon(data.paymentMethod) : paymentMethodIcon(data.paymentMethod)" :size="12" />
                <strong>{{ data.paymentMethod }}</strong>
              </span>
              <span class="payment-group-count">{{ formatNumber(data.count) }} 条</span>
            </div>
          </div>
          <em v-if="isPaymentGroupEntry(data)" class="payment-group-subtotal">
            小计 ￥{{ formatMoney(data.total) }}
          </em>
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
          <Select
            v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'entryType')"
            :model-value="data.entryType"
            :options="entryTypeOptions"
            option-label="label"
            option-value="value"
            class="cell-control entry-type-control"
            placeholder="选择类型"
            @focus="markEntryCellEditing(data, 'entryType')"
            @update:model-value="handleEntryTypeChange(data, $event); finishEntryCellEdit(data, 'entryType')"
            @hide="finishEntryCellEdit(data, 'entryType')"
            @keydown.enter="handleEntryTypeEnter"
          >
            <template #value="{ value, placeholder }">
              <span v-if="value || data.entryType" class="entry-type-text-wrap">
                <FluentIcon :name="entryTypeIcon((typeof value === 'object' && value ? (value.value ?? value.label) : value) || data.entryType)" :size="12" class="entry-type-icon" />
                <span class="entry-type-label">{{ (typeof value === 'object' && value ? (value.value ?? value.label) : value) || data.entryType }}</span>
                <span v-if="expenseFlowIcon(data)" class="expense-flow-icon" :class="expenseFlowClass(data)">
                  <FluentIcon :name="expenseFlowIcon(data)" :size="10" />
                </span>
              </span>
              <span v-else class="payment-placeholder">{{ placeholder }}</span>
            </template>
            <template #option="{ option }">
              <span class="entry-type-text-wrap entry-type-option-wrap">
                <FluentIcon :name="entryTypeIcon(option.value)" :size="12" class="entry-type-icon" />
                <span class="entry-type-label">{{ option.label }}</span>
              </span>
            </template>
          </Select>
          <button
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
            type="button"
            class="ledger-cell-view ledger-cell-view--type"
            :class="{ 'ledger-cell-view--selected': isEntryCellSelected(data, 'entryType') }"
            @click="selectEntryCell(data, 'entryType')"
            @dblclick="beginEntryCellEdit(data, 'entryType', $event)"
          >
            <span class="entry-type-text-wrap">
              <FluentIcon :name="entryTypeIcon(data.entryType)" :size="12" class="entry-type-icon" />
              <span class="entry-type-label">{{ data.entryType }}</span>
              <span v-if="expenseFlowIcon(data)" class="expense-flow-icon" :class="expenseFlowClass(data)">
                <FluentIcon :name="expenseFlowIcon(data)" :size="10" />
              </span>
            </span>
          </button>
        </template>
      </Column>
      <Column header="科目" style="min-width:216px">
        <template #body="{ data }">
          <div
            v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && isBillEntryType(data.entryType) && shouldShowEntryCellEditor(data, 'subject')"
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
          <button
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && data.entryType === '欠款入账' && shouldShowEntryCellEditor(data, 'subject')"
            type="button"
            class="debt-link-control subject-control"
            @click="openDebtOrderDialog(data)"
            @keydown.enter.prevent="openDebtOrderDialog(data)"
          >
            <FluentIcon name="link" :size="12" />
            <span v-if="!data.subject">{{ '选择欠款地址' }}</span>
            <span v-else class="subject-chip-wrap">
              <em v-for="part in visibleDebtEntrySubjectParts(data.subject)" :key="part">{{ part }}</em>
            </span>
          </button>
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
              'ledger-cell-view--debt': data.entryType === '欠款入账',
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
            </span>
            <template v-else-if="data.entryType === '欠款入账'">
              <FluentIcon name="link" :size="12" />
              <span class="subject-chip-wrap">
                <em v-for="part in visibleDebtEntrySubjectParts(data.subject)" :key="part">{{ part }}</em>
              </span>
            </template>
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
          <Select
            v-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data) && shouldShowEntryCellEditor(data, 'paymentMethod')"
            :model-value="data.paymentMethod"
            :options="paymentOptions"
            option-label="label"
            option-value="value"
            class="cell-control payment-control"
            placeholder="选择方式"
            @focus="markEntryCellEditing(data, 'paymentMethod')"
            @update:model-value="updateEntryPaymentMethod(data, $event); finishEntryCellEdit(data, 'paymentMethod')"
            @hide="finishEntryCellEdit(data, 'paymentMethod')"
            @keydown.enter="handlePaymentEnter"
          >
            <template #value="{ value, placeholder }">
              <PaymentMethodPill v-if="value || data.paymentMethod" :method="(typeof value === 'object' && value ? (value.value ?? value.label) : value) || data.paymentMethod" />
              <span v-else class="payment-placeholder">{{ placeholder }}</span>
            </template>
            <template #option="{ option }">
              <PaymentMethodPill :method="option.value" :label="option.label" option />
            </template>
          </Select>
          <button
            v-else-if="!isAddRowEntry(data) && !isPaymentGroupEntry(data)"
            type="button"
            class="ledger-cell-view"
            :class="{ 'ledger-cell-view--selected': isEntryCellSelected(data, 'paymentMethod') }"
            @click="selectEntryCell(data, 'paymentMethod')"
            @dblclick="beginEntryCellEdit(data, 'paymentMethod', $event)"
          >
            <PaymentMethodPill :method="data.paymentMethod" />
          </button>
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
      <Column style="width:52px" body-style="text-align:center">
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
</template>
