<script setup lang="ts">
/**
 * 销售日报手机长图（2026-10-23，原型 specs/002-inventory/prototypes/daily-report-mobile.html）。
 * 只在「导出图片」时临时渲染一份，拷出 DOM 交给桌面端按 420 宽截成 PNG（见 dailyReportExport.ts）。
 * 和 A4 纸面同一套黑灰白，改成单栏：指标、各支付方式、销售单、定金、欠款回款、费用收支。
 */
import { computed } from 'vue'
import { sumMoney } from '../../utils/money'
import DailyRepaymentReconciliation from './DailyRepaymentReconciliation.vue'
import type { DailyReport } from '../../types'
import { UNSETTLED_VIAS, feeGroups as groupFees, feeMetaText, otherGroups as groupOthers, isReturnNo, money, repaymentNote as noteOfRepayment, orderSeqNo, reportDateParts, salesBreakdown as breakdownOfSales, totalsByVia } from './dailyReportFormat'

const props = defineProps<{
  report: DailyReport
  generatedAt: string
}>()

const dateParts = computed(() => reportDateParts(props.report.date))
const repaymentNote = computed(() => noteOfRepayment(props.report))
const salesBreakdown = computed(() => breakdownOfSales(props.report))

/** 销售单按单分块：接口里同一张单的几行是挨着的 */
const orderBlocks = computed(() => {
  const blocks: Array<{ orderNo: string; rows: DailyReport['orders']; note: string }> = []
  for (const row of props.report.orders) {
    const last = blocks[blocks.length - 1]
    if (last && last.orderNo === row.orderNo) last.rows.push(row)
    else blocks.push({ orderNo: row.orderNo, rows: [row], note: '' })
  }
  for (const block of blocks) block.note = block.rows.map(row => row.remark).filter(Boolean).join('；')
  return blocks
})

const methodClosing = computed(() => sumMoney(props.report.methods.map(row => row.closing)))
const orderTotal = computed(() => sumMoney(props.report.orders.map(row => row.amount)))
const byVia = computed(() => totalsByVia(props.report))
const otherGroups = computed(() => groupOthers(props.report))
const feeGroups = computed(() => groupFees(props.report))
const feeMeta = computed(() => feeMetaText(props.report))
const feeNet = computed(() => sumMoney(feeGroups.value.flatMap(group => group.rows.map(row => row.amount))))
</script>

<template>
  <article class="dsm-paper" aria-label="销售日报（手机版）">
    <header class="dsm-head">
      <h1>销售日报</h1>
      <div class="dsm-when">
        <span class="dsm-num">{{ dateParts.year }}</span> 年 <span class="dsm-num">{{ dateParts.month }}</span> 月
        <span class="dsm-num">{{ dateParts.day }}</span> 日，星期{{ dateParts.weekday }}
      </div>
    </header>

    <section class="dsm-lead">
      <div class="dsm-k">今日销售额</div>
      <div class="dsm-lead-v dsm-num">{{ money(report.salesToday) }}</div>
      <div v-if="salesBreakdown" class="dsm-lead-breakdown" :title="salesBreakdown.title">
        <span class="dsm-lead-part">出货 <span class="dsm-num">{{ salesBreakdown.out }}</span></span>
        <span class="dsm-lead-sep" aria-hidden="true">/</span>
        <span class="dsm-lead-part">退货 <span class="dsm-num">{{ salesBreakdown.ret }}</span></span>
      </div>
      <div class="dsm-lead-s">
        <span>{{ report.orderCount }} 张单</span>
        <span>本月<b class="dsm-num">{{ money(report.salesMonth) }}</b></span>
      </div>
    </section>

    <section class="dsm-kpi">
      <div>
        <div class="dsm-k">今日欠款</div>
        <div class="dsm-v dsm-num">{{ money(report.debtToday) }}</div>
        <div class="dsm-s">未退款 {{ money(report.unrefundedToday) }}</div>
      </div>
      <div>
        <div class="dsm-k">今日欠款回款</div>
        <div class="dsm-v dsm-num">{{ money(report.repaymentToday) }}</div>
        <div class="dsm-s">{{ repaymentNote }}</div>
      </div>
      <div>
        <div class="dsm-k">累计欠款</div>
        <div class="dsm-v dsm-num">{{ money(report.outstandingDebt) }}</div>
        <div class="dsm-s">{{ report.owingLedgerCount }} 个地址未结清</div>
      </div>
      <div>
        <div class="dsm-k">未抵扣定金</div>
        <div class="dsm-v dsm-num">{{ money(report.pendingDepositTotal) }}</div>
        <div class="dsm-s">{{ report.pendingDepositCount }} 笔，今日新收 {{ report.newDepositCount }} 笔</div>
      </div>
    </section>

    <DailyRepaymentReconciliation :report="report" mobile />

    <section class="dsm-sec">
      <div class="dsm-sec-h"><h2>各支付方式</h2><span class="dsm-aside">今日结余</span></div>
      <div v-for="row in report.methods" :key="row.method" class="dsm-method">
        <div class="dsm-method-top"><span>{{ row.method }}</span><span class="dsm-num strong">{{ money(row.closing) }}</span></div>
        <div class="dsm-method-sub">
          <span>昨日 <span class="dsm-num">{{ money(row.opening) }}</span></span>
          <span v-if="row.income">收 <span class="dsm-num">{{ money(row.income) }}</span></span>
          <span v-if="row.expense">支 <span class="dsm-num">{{ money(row.expense) }}</span></span>
        </div>
      </div>
      <div v-if="!report.methods.length" class="dsm-empty">还没有设置付款方式</div>
      <div class="dsm-total"><span>合计</span><span class="dsm-num">{{ money(methodClosing) }}</span></div>
    </section>

    <section class="dsm-sec">
      <div class="dsm-sec-h">
        <h2>销售单</h2><span class="dsm-meta">{{ report.orderCount }} 张</span>
        <span v-if="report.orderNoGaps.length" class="dsm-aside">断号 <span class="dsm-num">{{ report.orderNoGaps.join('、') }}</span></span>
      </div>
      <div v-for="block in orderBlocks" :key="block.orderNo" class="dsm-order">
        <div v-for="(row, index) in block.rows" :key="index" class="dsm-order-line">
          <span class="dsm-no dsm-num">{{ index === 0 ? orderSeqNo(block.orderNo) : '' }}</span>
          <span :class="{ strong: UNSETTLED_VIAS.has(row.via) }">
            {{ row.via }}<span v-if="index === 0 && isReturnNo(block.orderNo)" class="dsm-tag">退货</span>
          </span>
          <span class="dsm-amount dsm-num">{{ money(row.amount) }}</span>
        </div>
        <div v-if="block.note" class="dsm-order-line">
          <span />
          <span class="dsm-note">{{ block.note }}</span>
        </div>
      </div>
      <div v-if="!report.orders.length" class="dsm-empty">当天没有销售单</div>
      <div class="dsm-total"><span>合计</span><span class="dsm-num">{{ money(orderTotal) }}</span></div>
      <div v-if="byVia.length" class="dsm-byvia">
        <template v-for="[via, amount] in byVia" :key="via">
          <span>{{ via }}</span><b class="dsm-num">{{ money(amount) }}</b>
        </template>
      </div>
    </section>

    <section v-for="group in otherGroups" :key="group.title" class="dsm-sec">
      <div class="dsm-sec-h"><h2>{{ group.title }}</h2><span class="dsm-meta">不计销售额</span></div>
      <div v-for="(row, index) in group.rows" :key="index" class="dsm-row">
        <span>{{ row.kind }}<span class="dsm-dim">　{{ row.detail }}</span></span>
        <span class="dsm-mid">{{ row.method }}</span>
        <span class="dsm-amount dsm-num">{{ money(row.amount) }}</span>
      </div>
      <div v-if="!group.rows.length" class="dsm-empty">当天没有{{ group.title }}</div>
      <div class="dsm-total"><span>合计</span><span class="dsm-num">{{ money(sumMoney(group.rows.map(row => row.amount))) }}</span></div>
    </section>

    <section class="dsm-sec">
      <div class="dsm-sec-h"><h2>费用收支</h2><span class="dsm-meta">{{ feeMeta }}</span></div>
      <template v-for="group in feeGroups" :key="group.title">
        <div class="dsm-group">
          <span class="dsm-group-head">
            <span class="dsm-group-title">{{ group.title }}</span>
            <span v-if="group.isCost" class="dsm-group-chip">成本项</span>
            <span class="dsm-group-count">{{ group.rows.length }} 笔</span>
          </span>
          <span class="dsm-num">{{ money(sumMoney(group.rows.map(row => row.amount))) }}</span>
        </div>
        <div v-for="(row, index) in group.rows" :key="`${group.title}-${index}`" class="dsm-row">
          <span>{{ row.detail }}</span>
          <span class="dsm-mid">{{ row.method }}</span>
          <span class="dsm-amount dsm-num">{{ money(row.amount) }}</span>
        </div>
      </template>
      <div v-if="!feeGroups.length" class="dsm-empty">当天没有费用或成本</div>
      <div v-else class="dsm-total"><span>净额</span><span class="dsm-num">{{ money(feeNet) }}</span></div>
    </section>

    <footer class="dsm-foot">
      <div>生成于 <span class="dsm-num">{{ generatedAt }}</span></div>
      <div>数据来源：销售业务、每日流水、地址账本、定金登记。金额单位：元。</div>
    </footer>
  </article>
</template>

<style src="./daily-report-mobile.css"></style>
