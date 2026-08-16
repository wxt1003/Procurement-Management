<script setup lang="ts">
import AccountSummaryMetrics from './account/AccountSummaryMetrics.vue'
import AccountLedgerPanel from './account/AccountLedgerPanel.vue'
import AccountDepositPanel from './account/AccountDepositPanel.vue'
import AccountDepositDialogs from './account/AccountDepositDialogs.vue'
import AccountDebtPickerDialog from './account/AccountDebtPickerDialog.vue'
import AccountBalanceDialogs from './account/AccountBalanceDialogs.vue'
import { provideAccountWorkspace } from '../composables/useAccountWorkspace'

const {
  incomeTotal,
  expenseTotal,
  balance,
  prevIncomeTotal,
  prevExpenseTotal,
  prevBalance,
  incomeRowCount,
  expenseRowCount,
  validRows,
  incompleteRowCount,
} = provideAccountWorkspace()
</script>

<template>
  <div class="account-page">
    <section class="summary-bar">
      <!-- Metric Cards -->
      <AccountSummaryMetrics
        :income-total="incomeTotal"
        :expense-total="expenseTotal"
        :balance="balance"
        :income-count="incomeRowCount"
        :expense-count="expenseRowCount"
        :prev-income-total="prevIncomeTotal"
        :prev-expense-total="prevExpenseTotal"
        :prev-balance="prevBalance"
        :valid-count="validRows.length"
        :incomplete-count="incompleteRowCount"
        :rows="validRows"
      />

    </section>

    <AccountLedgerPanel />

    <AccountDepositPanel />

    <AccountDepositDialogs />

    <AccountDebtPickerDialog />

    <AccountBalanceDialogs />

  </div>
</template>

<style src="../styles/account-workspace.css"></style>
