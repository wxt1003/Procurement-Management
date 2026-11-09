<script setup lang="ts">
import { computed } from 'vue'
import type { DailyReport, DailyRepaymentDifference } from '../../types'
import { money } from './dailyReportFormat'

const props = withDefaults(defineProps<{ report: DailyReport; interactive?: boolean; mobile?: boolean }>(), {
  interactive: false, mobile: false,
})
const emit = defineEmits<{ review: [target: 'account' | 'ledger', row: DailyRepaymentDifference] }>()
const summary = computed(() => props.report.repaymentReconciliation)
const needsReview = computed(() => summary.value.differences.length > 0
  || summary.value.pendingLedgerCount > 0 || summary.value.pendingAccountCount > 0 || summary.value.mismatchCount > 0)
const labels = { PENDING_LEDGER: '待补账本', PENDING_ACCOUNT: '待补流水', MISMATCH: '记录有差异' }
</script>

<template>
  <section v-if="needsReview" class="drr" :class="{ 'drr--mobile': mobile }" aria-label="欠款回款核对">
    <div class="drr-heading">
      <h2>欠款回款核对</h2>
      <span>资金回款按每日流水核对</span>
    </div>
    <dl class="drr-summary">
      <div><dt>已同步</dt><dd>{{ money(summary.matchedAmount) }}<small>{{ summary.matchedCount }} 笔</small></dd></div>
      <div><dt>待补账本</dt><dd>{{ money(summary.pendingLedgerAmount) }}<small>{{ summary.pendingLedgerCount }} 笔</small></dd></div>
      <div><dt>待补流水</dt><dd>{{ money(summary.pendingAccountAmount) }}<small>{{ summary.pendingAccountCount }} 笔</small></dd></div>
      <div><dt>记录有差异</dt><dd>{{ summary.mismatchCount }}<small>项待核对</small></dd></div>
    </dl>
    <p v-if="summary.pendingAccountCount" class="drr-note">
      另有账本收款 {{ money(summary.pendingAccountAmount) }} 未关联每日流水，不计入今日回款。
    </p>
    <p v-if="summary.refundAmount || summary.depositOffsetAmount || report.writeOffToday" class="drr-note drr-adjustments">
      <span v-if="summary.refundAmount">另退欠款 {{ money(summary.refundAmount) }}</span>
      <span v-if="summary.depositOffsetAmount">含定金抵扣 {{ money(summary.depositOffsetAmount) }}</span>
      <span v-if="report.writeOffToday">含减免 {{ money(report.writeOffToday) }}</span>
    </p>
    <div v-if="summary.differences.length" class="drr-list" role="list">
      <article v-for="row in summary.differences" :key="row.key" class="drr-row" role="listitem">
        <div class="drr-address">
          <strong>{{ labels[row.status] }}</strong>
          <span>{{ row.address }}</span>
          <small v-if="row.customer">{{ row.customer }}</small>
        </div>
        <div class="drr-side">
          <span>每日流水</span>
          <b>{{ row.accountAmount === null ? '—' : money(row.accountAmount) }}</b>
          <small>{{ row.accountDate || '暂无记录' }}<template v-if="row.accountDate"> · {{ row.accountMethod || '未填付款方式' }}</template></small>
        </div>
        <div class="drr-side">
          <span>地址账本</span>
          <b>{{ row.ledgerAmount === null ? '—' : money(row.ledgerAmount) }}</b>
          <small>{{ row.ledgerDate || '暂无记录' }}<template v-if="row.ledgerDate"> · {{ row.ledgerMethod || '未填付款方式' }}</template></small>
        </div>
        <p class="drr-detail">{{ row.detail }}<span v-if="row.ignored">（已忽略提醒，仍列示差异）</span></p>
        <div v-if="interactive" class="drr-actions" data-report-action>
          <button type="button" @click="emit('review', 'account', row)">{{ row.accountId ? '查看流水' : '去核对流水' }}</button>
          <button v-if="row.ledgerId" type="button" @click="emit('review', 'ledger', row)">查看账本</button>
        </div>
      </article>
    </div>
  </section>
</template>

<style src="./daily-repayment.css"></style>
