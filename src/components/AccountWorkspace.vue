<script setup lang="ts">
import AccountExpenseDialogs from './account/AccountExpenseDialogs.vue'
import AccountSummaryMetrics from './account/AccountSummaryMetrics.vue'
import AccountLedgerPanel from './account/AccountLedgerPanel.vue'
import AccountDepositPanel from './account/AccountDepositPanel.vue'
import AccountReportPanel from './account/AccountReportPanel.vue'
import AccountDepositDialogs from './account/AccountDepositDialogs.vue'
import AccountDebtPickerDialog from './account/AccountDebtPickerDialog.vue'
import AccountBalanceDialogs from './account/AccountBalanceDialogs.vue'
import AccountReconciliationDialog from './account/AccountReconciliationDialog.vue'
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
  <main class="account-page" aria-label="账户管理工作台">
    <section class="summary-bar" aria-label="今日账户概览">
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

    <AccountReportPanel />

    <AccountExpenseDialogs />

    <AccountDepositDialogs />

    <AccountDebtPickerDialog />

    <AccountBalanceDialogs />

    <AccountReconciliationDialog />

  </main>
</template>

<style src="../styles/account-workspace.css"></style>
