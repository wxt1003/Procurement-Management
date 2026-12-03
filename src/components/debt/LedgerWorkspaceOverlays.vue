<script setup lang="ts">
import LedgerPrintSheets from './LedgerPrintSheets.vue'
import QuickCustomerDialog from '../customer/QuickCustomerDialog.vue'
import DebtTxFormModal from './DebtTxFormModal.vue'
import DepositPickerDialog from '../common/DepositPickerDialog.vue'
import LedgerReminderIgnoreDialog from './LedgerReminderIgnoreDialog.vue'
import LedgerReviewDialog from './LedgerReviewDialog.vue'
import LedgerSalesOrderDeleteDialog from './LedgerSalesOrderDeleteDialog.vue'
import { useLedgerWorkspace } from '../../composables/useLedgerWorkspace'

const {
  printMode,
  inlineLedger,
  inlineTx,
  debtSummaryRows,
  debtSummaryTotal,
  debtSummaryTxCount,
  creditLedgerCount,
  activeLedgerCount,
  inlineAccDebt,
  inlineAccPaid,
  printGeneratedAt,
  statementDocs,
  quickLedgerVisible,
  onQuickLedgerCreated,
  txModalVisible,
  txSaving,
  txConflict,
  pendingTxCommand,
  reloadConflictedTx,
  retryPendingTxCommand,
  discardPendingTxCommand,
  txModalMode,
  txModalLedger,
  editingTx,
  txModalResetKey,
  paymentPrefill,
  activePaymentReminder,
  onSaveTx,
  closeTxModal,
  handleOpenDepositPicker,
  depositPickerVisible,
  depositSearch,
  selectedDeposit,
  depositPickerLoading,
  matchedDepositRows,
  closeDepositPicker,
  applyDeposit,
  ignoreDialogVisible,
  ignoreDialogReminder,
  reminderBusyKey,
  confirmIgnorePaymentReminder,
  closeIgnoreDialog,
  registerFromIgnoreDialog,
  reviewDialogItem,
  reviewSaving,
  closeReviewDialog,
  confirmReview,
  salesOrderDeleteTarget,
  salesOrderDeleteBusy,
  closeSalesOrderDeleteDialog,
  openSalesOrderFromDeleteDialog,
  confirmSalesOrderDelete,
} = useLedgerWorkspace()
</script>

<template>
  <LedgerPrintSheets
    :mode="printMode"
    :ledger="inlineLedger"
    :transactions="inlineTx"
    :debt-summary-rows="debtSummaryRows"
    :debt-summary-total="debtSummaryTotal"
    :debt-summary-tx-count="debtSummaryTxCount"
    :credit-ledger-count="creditLedgerCount"
    :active-ledger-count="activeLedgerCount"
    :inline-acc-debt="inlineAccDebt"
    :inline-acc-paid="inlineAccPaid"
    :statement-docs="statementDocs"
    :generated-at="printGeneratedAt"
  />
  <QuickCustomerDialog
    :visible="quickLedgerVisible"
    @close="quickLedgerVisible = false"
    @created="onQuickLedgerCreated"
  />
  <DebtTxFormModal :visible="txModalVisible" :mode="txModalMode" :ledger="txModalLedger"
                   :saving="txSaving" :conflict="txConflict" :pending-command="pendingTxCommand"
                   :editing-tx="editingTx" :reset-key="txModalResetKey"
                   :payment-prefill="paymentPrefill"
                   :active-reminder-key="activePaymentReminder?.syncKey ?? null"
                   @save="onSaveTx" @close="closeTxModal"
                   @reload-conflict="reloadConflictedTx"
                   @retry-pending="retryPendingTxCommand"
                   @discard-pending="discardPendingTxCommand"
                   @open-deposit-picker="handleOpenDepositPicker" />
  <DepositPickerDialog
    show-balance
    subtitle="选择定金后填写本次抵扣金额，剩余定金可在账本继续使用"
    :visible="depositPickerVisible"
    v-model:search="depositSearch"
    v-model:selected="selectedDeposit"
    :loading="depositPickerLoading"
    :rows="matchedDepositRows"
    @close="closeDepositPicker"
    @apply="applyDeposit"
  />
  <LedgerReminderIgnoreDialog
    :visible="ignoreDialogVisible"
    :reminder="ignoreDialogReminder"
    :busy="Boolean(reminderBusyKey)"
    @close="closeIgnoreDialog"
    @confirm="confirmIgnorePaymentReminder"
    @register="registerFromIgnoreDialog"
  />
  <LedgerReviewDialog
    :item="reviewDialogItem"
    :busy="reviewSaving"
    @close="closeReviewDialog"
    @confirm="confirmReview"
  />
  <LedgerSalesOrderDeleteDialog
    :target="salesOrderDeleteTarget"
    :busy="salesOrderDeleteBusy"
    @close="closeSalesOrderDeleteDialog"
    @open-order="openSalesOrderFromDeleteDialog"
    @confirm="confirmSalesOrderDelete"
  />
</template>
