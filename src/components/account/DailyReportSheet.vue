<script setup lang="ts">
/**
 * 销售日报纸面：只负责排版，屏幕上的「日报」页签和打印共用这一份；手机长图另见 DailyReportMobileSheet。
 * 纸面只用黑灰白，层级靠字号、字重和细线；负数用「-」号，不用红绿区分收支。
 */
import { computed } from 'vue'
import { sumMoney } from '../../utils/money'
import type { DailyReport, DailyRepaymentDifference } from '../../types'
import DailyRepaymentReconciliation from './DailyRepaymentReconciliation.vue'
import {
  UNSETTLED_VIAS, feeGroups as groupFees, feeMetaText, otherGroups as groupOthers, isReturnNo, money, repaymentNote as noteOfRepayment,
  reportDateParts, salesBreakdown as breakdownOfSales, shortOrderNo, totalsByVia,
} from './dailyReportFormat'

const props = defineProps<{
  report: DailyReport
  generatedAt: string
  interactive?: boolean
}>()
const emit = defineEmits<{ review: [target: 'account' | 'ledger', row: DailyRepaymentDifference] }>()

const dateParts = computed(() => reportDateParts(props.report.date))

const methodTotals = computed(() => ({
  opening: sumMoney(props.report.methods.map(row => row.opening)),
  income: sumMoney(props.report.methods.map(row => row.income)),
  expense: sumMoney(props.report.methods.map(row => row.expense)),
  closing: sumMoney(props.report.methods.map(row => row.closing)),
}))

const orderTotal = computed(() => sumMoney(props.report.orders.map(row => row.amount)))
const byVia = computed(() => totalsByVia(props.report))
const otherGroups = computed(() => groupOthers(props.report))
const feeGroups = computed(() => groupFees(props.report))
const feeMeta = computed(() => feeMetaText(props.report))
const feeNet = computed(() => sumMoney(feeGroups.value.flatMap(group => group.rows.map(row => row.amount))))
const repaymentNote = computed(() => noteOfRepayment(props.report))
const salesBreakdown = computed(() => breakdownOfSales(props.report))
</script>

<template>
  <article class="dsr-paper" aria-label="销售日报">
    <header class="dsr-head">
      <div>
        <h1>销售日报</h1>
        <div class="dsr-when">
          <span class="dsr-num">{{ dateParts.year }}</span> 年 <span class="dsr-num">{{ dateParts.month }}</span> 月
          <span class="dsr-num">{{ dateParts.day }}</span> 日，星期{{ dateParts.weekday }}
        </div>
      </div>
      <div class="dsr-gen">生成于 <span class="dsr-num">{{ generatedAt }}</span></div>
    </header>

    <section class="dsr-kpi" aria-label="今日指标">
      <div class="dsr-kpi-lead">
        <div class="dsr-k">今日销售额</div>
        <div class="dsr-v dsr-num">{{ money(report.salesToday) }}</div>
        <div v-if="salesBreakdown" class="dsr-s dsr-kpi-breakdown" :title="salesBreakdown.title">
          <span class="dsr-kpi-part">出货 <span class="dsr-num">{{ salesBreakdown.out }}</span></span>
          <span class="dsr-kpi-sep" aria-hidden="true">/</span>
          <span class="dsr-kpi-part">退货 <span class="dsr-num">{{ salesBreakdown.ret }}</span></span>
        </div>
        <div class="dsr-s">{{ report.orderCount }} 张单</div>
      </div>
      <div>
        <div class="dsr-k">本月销售额</div>
        <div class="dsr-v dsr-num">{{ money(report.salesMonth) }}</div>
        <div class="dsr-s">{{ report.date.slice(0, 8) }}01 起</div>
      </div>
      <div>
        <div class="dsr-k">今日欠款</div>
        <div class="dsr-v dsr-num">{{ money(report.debtToday) }}</div>
        <div class="dsr-s" :title="`未退款 ${money(report.unrefundedToday)}`">未退款 {{ money(report.unrefundedToday) }}</div>
      </div>
      <div>
        <div class="dsr-k">今日欠款回款</div>
        <div class="dsr-v dsr-num">{{ money(report.repaymentToday) }}</div>
        <div class="dsr-s" :title="repaymentNote">{{ repaymentNote }}</div>
      </div>
      <div>
        <div class="dsr-k">累计欠款</div>
        <div class="dsr-v dsr-num">{{ money(report.outstandingDebt) }}</div>
        <div class="dsr-s">{{ report.owingLedgerCount }} 个地址未结清</div>
      </div>
      <div>
        <div class="dsr-k">未抵扣定金</div>
        <div class="dsr-v dsr-num">{{ money(report.pendingDepositTotal) }}</div>
        <div class="dsr-s">{{ report.pendingDepositCount }} 笔，今日新收 {{ report.newDepositCount }} 笔</div>
      </div>
    </section>

    <DailyRepaymentReconciliation :report="report" :interactive="interactive" @review="(target, row) => emit('review', target, row)" />

    <section class="dsr-sec">
      <div class="dsr-sec-h">
        <h2>各支付方式</h2>
        <span class="dsr-meta">昨日结余加今日收入、减今日支出，得今日结余</span>
      </div>
      <table class="dsr-table">
        <thead>
          <tr><th>支付方式</th><th class="r">昨日结余</th><th class="r">今日收入</th><th class="r">今日支出</th><th class="r">今日结余</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in report.methods" :key="row.method">
            <td>{{ row.method }}</td>
            <td class="r dsr-num">{{ money(row.opening) }}</td>
            <td class="r dsr-num" :class="{ dim: !row.income }">{{ money(row.income) }}</td>
            <td class="r dsr-num" :class="{ dim: !row.expense }">{{ money(row.expense) }}</td>
            <td class="r dsr-num strong">{{ money(row.closing) }}</td>
          </tr>
          <tr v-if="!report.methods.length"><td colspan="5" class="dim">还没有设置付款方式</td></tr>
        </tbody>
        <tfoot>
          <tr>
            <td>合计</td>
            <td class="r dsr-num">{{ money(methodTotals.opening) }}</td>
            <td class="r dsr-num">{{ money(methodTotals.income) }}</td>
            <td class="r dsr-num">{{ money(methodTotals.expense) }}</td>
            <td class="r dsr-num">{{ money(methodTotals.closing) }}</td>
          </tr>
        </tfoot>
      </table>
    </section>

    <div class="dsr-cols">
      <div>
        <section class="dsr-sec">
          <div class="dsr-sec-h">
            <h2>销售单</h2>
            <span class="dsr-meta">{{ report.orderCount }} 张，{{ report.orders.length }} 行</span>
            <span v-if="report.orderNoGaps.length" class="dsr-aside">断号 <span class="dsr-num">{{ report.orderNoGaps.join('、') }}</span></span>
          </div>
          <table class="dsr-table">
            <thead><tr><th>单号</th><th>入账方式</th><th class="r">金额</th><th>备注</th></tr></thead>
            <tbody>
              <tr v-for="(row, index) in report.orders" :key="`${row.orderNo}-${row.via}-${index}`">
                <td class="dsr-num nowrap">
                  {{ shortOrderNo(row.orderNo) }}<span v-if="isReturnNo(row.orderNo)" class="dsr-tag">退货</span>
                </td>
                <td class="nowrap" :class="{ strong: UNSETTLED_VIAS.has(row.via) }">{{ row.via }}</td>
                <td class="r dsr-num">{{ money(row.amount) }}</td>
                <td class="dim">{{ row.remark }}</td>
              </tr>
              <tr v-if="!report.orders.length"><td colspan="4" class="dim">当天没有销售单</td></tr>
            </tbody>
            <tfoot>
              <tr><td colspan="2">合计</td><td class="r dsr-num">{{ money(orderTotal) }}</td><td /></tr>
            </tfoot>
          </table>
          <div v-if="byVia.length" class="dsr-byvia">
            <span v-for="[via, amount] in byVia" :key="via">{{ via }}<b class="dsr-num">{{ money(amount) }}</b></span>
          </div>
        </section>

        <section v-for="group in otherGroups" :key="group.title" class="dsr-sec">
          <div class="dsr-sec-h"><h2>{{ group.title }}</h2><span class="dsr-meta">不计销售额</span></div>
          <table class="dsr-table">
            <thead><tr><th>类型</th><th>详情</th><th>支付方式</th><th class="r">金额</th></tr></thead>
            <tbody>
              <tr v-for="(row, index) in group.rows" :key="index">
                <td class="nowrap">{{ row.kind }}</td>
                <td>{{ row.detail }}</td>
                <td class="nowrap">{{ row.method }}</td>
                <td class="r dsr-num">{{ money(row.amount) }}</td>
              </tr>
              <tr v-if="!group.rows.length"><td colspan="4" class="dim">当天没有{{ group.title }}</td></tr>
            </tbody>
            <tfoot>
              <tr><td colspan="3">合计</td><td class="r dsr-num">{{ money(sumMoney(group.rows.map(row => row.amount))) }}</td></tr>
            </tfoot>
          </table>
        </section>
      </div>

      <section class="dsr-sec">
        <div class="dsr-sec-h">
          <h2>费用收支</h2>
          <span class="dsr-meta">{{ feeMeta }}</span>
        </div>
        <table class="dsr-table">
          <thead><tr><th>详情</th><th class="dsr-col-method">支付方式</th><th class="r dsr-col-amount">金额</th></tr></thead>
          <tbody>
            <template v-for="group in feeGroups" :key="group.title">
              <tr class="dsr-group">
                <td>
                  <span class="dsr-group-head">
                    <span class="dsr-group-title">{{ group.title }}</span>
                    <span v-if="group.isCost" class="dsr-group-chip">成本项</span>
                    <span class="dsr-group-count">{{ group.rows.length }} 笔</span>
                  </span>
                </td>
                <td />
                <td class="r dsr-num">{{ money(sumMoney(group.rows.map(row => row.amount))) }}</td>
              </tr>
              <tr v-for="(row, index) in group.rows" :key="`${group.title}-${index}`">
                <td>{{ row.detail }}</td>
                <td class="nowrap">{{ row.method }}</td>
                <td class="r dsr-num">{{ money(row.amount) }}</td>
              </tr>
            </template>
            <tr v-if="!feeGroups.length"><td colspan="3" class="dim">当天没有费用或成本</td></tr>
          </tbody>
          <tfoot>
            <tr><td colspan="2">净额</td><td class="r dsr-num">{{ money(feeNet) }}</td></tr>
          </tfoot>
        </table>
      </section>
    </div>

    <footer class="dsr-foot">数据来源：销售业务、每日流水、地址账本、定金登记。金额单位：元。</footer>
  </article>
</template>

<style src="./daily-report-sheet.css"></style>
