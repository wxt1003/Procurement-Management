<script setup lang="ts">
import { computed } from 'vue'
import AccountExpenseDialogs from './account/AccountExpenseDialogs.vue'
import AccountSummaryMetrics from './account/AccountSummaryMetrics.vue'
import PageStatBar from './common/PageStatBar.vue'
import StatBarItem from './common/StatBarItem.vue'
import PageTabs, { type PageTab } from './layout/PageTabs.vue'
import AccountLedgerPanel from './account/AccountLedgerPanel.vue'
import AccountDepositPanel from './account/AccountDepositPanel.vue'
import AccountReportPanel from './account/AccountReportPanel.vue'
import AccountDepositDialogs from './account/AccountDepositDialogs.vue'
import AccountDebtPickerDialog from './account/AccountDebtPickerDialog.vue'
import AccountBalanceDialogs from './account/AccountBalanceDialogs.vue'
import AccountReconciliationDialog from './account/AccountReconciliationDialog.vue'
import { provideAccountWorkspace, type AccountSubView } from '../composables/useAccountWorkspace'

const {
  accountSubView,
  incomeTotal,
  expenseTotal,
  balance,
  prevIncomeTotal,
  prevExpenseTotal,
  prevBalance,
  incomeRowCount,
  expenseRowCount,
  validRows,
  deposits,
  activeDeposits,
  depositTotal,
  formatMoney,
} = provideAccountWorkspace()

const accountTabs = computed<PageTab<AccountSubView>[]>(() => [
  { value: 'entries', label: '流水记录明细' },
  {
    value: 'deposits',
    label: '定金管理',
    count: activeDeposits.value.length || undefined,
    tone: 'warn',
  },
])
</script>

<template>
  <div class="account-page aw-shell" aria-label="账户管理工作台">
    <!-- 1. 顶部固定通栏：统一统计条 + 页签（结构对齐 PurchaseWorkspace） -->
    <PageStatBar
      class="aw-head"
      :bleed="false"
      :aria-label="accountSubView === 'entries' ? '当日账户概览' : '定金统计概览'"
    >
      <AccountSummaryMetrics
        v-if="accountSubView === 'entries'"
        :income-total="incomeTotal"
        :expense-total="expenseTotal"
        :balance="balance"
        :income-count="incomeRowCount"
        :expense-count="expenseRowCount"
        :prev-income-total="prevIncomeTotal"
        :prev-expense-total="prevExpenseTotal"
        :prev-balance="prevBalance"
        :rows="validRows"
      />
      <template v-else>
        <StatBarItem
          label="待抵扣定金"
          :value="activeDeposits.length"
          unit="单"
          :tone="activeDeposits.length > 0 ? 'brand' : 'default'"
          title="当前列表中的待抵扣与部分抵扣定金笔数"
        />
        <StatBarItem
          label="待抵扣合计"
          :value="`¥${formatMoney(depositTotal)}`"
          :tone="depositTotal > 0 ? 'success' : 'default'"
          title="待抵扣定金剩余可抵扣金额合计"
        />
        <StatBarItem
          label="当前筛选"
          :value="deposits.length"
          unit="条"
          title="当前筛选条件下展示的定金记录总数"
        />
      </template>

      <template #tabs>
        <PageTabs v-model="accountSubView" :tabs="accountTabs" aria-label="账户子模块切换" />
      </template>
    </PageStatBar>

    <!-- 2. 主画布：过滤器 + 账户余额卡片 + 表格数据卡片 -->
    <main class="aw-body">
      <AccountLedgerPanel />
      <AccountDepositPanel />
    </main>

    <AccountReportPanel />

    <AccountExpenseDialogs />

    <AccountDepositDialogs />

    <AccountDebtPickerDialog />

    <AccountBalanceDialogs />

    <AccountReconciliationDialog />
  </div>
</template>

<style src="../styles/account-workspace.css"></style>

<style scoped>
.aw-head {
  --psb-px: 24px;
}

.aw-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 24px 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

@media (max-width: 760px) {
  .aw-head {
    --psb-px: 12px;
  }

  .aw-body {
    padding: 12px 12px 16px;
  }
}
</style>
