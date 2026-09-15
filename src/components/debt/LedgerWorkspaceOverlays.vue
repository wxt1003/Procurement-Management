<script setup lang="ts">
import LedgerPrintSheets from './LedgerPrintSheets.vue'
import LedgerFormModal from './LedgerFormModal.vue'
import QuickLedgerDialog from './QuickLedgerDialog.vue'
import DebtTxFormModal from './DebtTxFormModal.vue'
import LedgerDepositPickerDialog from './LedgerDepositPickerDialog.vue'
import LedgerReminderIgnoreDialog from './LedgerReminderIgnoreDialog.vue'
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
  newLedgerVisible,
  onSaveLedger,
  quickLedgerVisible,
  onSaveQuickLedger,
  txModalVisible,
  txModalMode,
  txModalLedger,
  editingTx,
  txModalResetKey,
  paymentPrefill,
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
    :generated-at="printGeneratedAt"
  />
  <LedgerFormModal :visible="newLedgerVisible" @save="onSaveLedger" @close="newLedgerVisible = false" />
  <QuickLedgerDialog
    :visible="quickLedgerVisible"
    @close="quickLedgerVisible = false"
    @save="onSaveQuickLedger"
  />
  <DebtTxFormModal :visible="txModalVisible" :mode="txModalMode" :ledger="txModalLedger"
                   :editing-tx="editingTx" :reset-key="txModalResetKey"
                   :payment-prefill="paymentPrefill"
                   @save="onSaveTx" @close="closeTxModal"
                   @open-deposit-picker="handleOpenDepositPicker" />
  <LedgerDepositPickerDialog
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
</template>
