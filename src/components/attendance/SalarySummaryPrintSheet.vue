<script setup lang="ts">
import { computed } from 'vue'

type SalarySummaryRow = {
  employeeId: number
  name: string
  monthlySalary: number
  fullDays: number
  halfDays: number
  restDays: number
  entitledRestDays: number
  actualRestDays: number
  dailySalary: number
  restDayBalance: number
  adjustment: number
  payableSalary: number
}

const props = withDefaults(defineProps<{
  month: string
  rows: SalarySummaryRow[]
  totals: {
    configured: number
    monthlySalary: number
    payable: number
    supplement: number
    deduction: number
  }
  generatedAt: string
  preview?: boolean
  printTarget?: boolean
}>(), {
  preview: false,
  printTarget: false,
})

const monthTitle = computed(() => {
  const [year, month] = props.month.split('-')
  return `${year}年${Number(month)}月员工工资汇总`
})

function money(value: number) {
  return `¥${Number(value || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function days(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function adjustmentText(value: number) {
  if (Math.abs(value) < 0.005) return money(0)
  return `${value > 0 ? '+' : '-'}${money(Math.abs(value))}`
}
</script>

<template>
  <section
    class="salary-summary-print"
    :class="{ 'salary-summary-print--preview': preview, 'salary-summary-print--target': printTarget }"
  >
    <header class="report-header">
      <div>
        <span class="report-kicker">MONTHLY PAYROLL SUMMARY</span>
        <h1>{{ monthTitle }}</h1>
        <p>依据本月考勤及工资配置计算 · 半天按 0.5 个休息日统计</p>
      </div>
      <div class="report-confidential">
        <FluentIcon name="lock" :size="16" />
        <strong>内部工资资料</strong>
        <span>请妥善保管</span>
      </div>
    </header>

    <section class="report-overview">
      <article>
        <span>员工人数</span>
        <strong>{{ rows.length }} 人</strong>
        <small>已配置 {{ totals.configured }} 人</small>
      </article>
      <article>
        <span>月工资合计</span>
        <strong>{{ money(totals.monthlySalary) }}</strong>
        <small>调整前基础工资</small>
      </article>
      <article class="overview-adjustment">
        <span>考勤补扣</span>
        <strong>+{{ money(totals.supplement) }} / -{{ money(totals.deduction) }}</strong>
        <small>应休与实际休息差额</small>
      </article>
      <article class="overview-payable">
        <span>本月应发合计</span>
        <strong>{{ money(totals.payable) }}</strong>
        <small>工资汇总结果</small>
      </article>
    </section>

    <table class="salary-report-table">
      <thead>
        <tr>
          <th class="col-index">序号</th>
          <th class="col-name">姓名</th>
          <th>月工资</th>
          <th>全勤</th>
          <th>半天</th>
          <th>休息</th>
          <th>应休</th>
          <th>实际休息</th>
          <th>日工资</th>
          <th>考勤补扣</th>
          <th class="col-payable">应发工资</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, index) in rows" :key="row.employeeId">
          <td class="cell-index">{{ index + 1 }}</td>
          <td class="cell-name"><strong>{{ row.name }}</strong></td>
          <td class="cell-money">{{ money(row.monthlySalary) }}</td>
          <td>{{ days(row.fullDays) }}</td>
          <td>{{ days(row.halfDays) }}</td>
          <td>{{ days(row.restDays) }}</td>
          <td>{{ days(row.entitledRestDays) }}</td>
          <td>{{ days(row.actualRestDays) }}</td>
          <td class="cell-money">{{ money(row.dailySalary) }}</td>
          <td class="cell-adjustment" :class="{ plus: row.adjustment > 0, minus: row.adjustment < 0 }">
            {{ adjustmentText(row.adjustment) }}
          </td>
          <td class="cell-payable">{{ money(row.payableSalary) }}</td>
        </tr>
        <tr v-if="rows.length === 0">
          <td colspan="11" class="empty-row">本月暂无员工工资数据</td>
        </tr>
      </tbody>
      <tfoot v-if="rows.length">
        <tr>
          <td colspan="2">合计</td>
          <td>{{ money(totals.monthlySalary) }}</td>
          <td colspan="6"></td>
          <td>{{ adjustmentText(totals.supplement - totals.deduction) }}</td>
          <td>{{ money(totals.payable) }}</td>
        </tr>
      </tfoot>
    </table>

    <footer class="report-footer">
      <span>生成时间：{{ generatedAt }}</span>
      <span>计算公式：月工资 + 日工资 ×（应休天数 - 实际休息天数）</span>
      <strong>内部资料 · 请勿外传</strong>
    </footer>
  </section>
</template>

<style scoped>
.salary-summary-print {
  display: none;
  box-sizing: border-box;
  width: 100%;
  min-height: 100%;
  padding: 28px 30px 22px;
  color: #1f2937;
  background: #fff;
  font-family: var(--font-ui);
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}

.salary-summary-print--preview { display: block; min-height: 620px; box-shadow: 0 18px 45px rgba(15, 23, 42, .16); }
.report-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 28px; padding-bottom: 17px; border-bottom: 2px solid #1e3a6d; }
.report-kicker { color: #64748b; font-size: 8px; font-weight: 600; letter-spacing: .05em; }
.report-header h1 { margin: 5px 0 4px; color: #172554; font-size: 24px; font-weight: 600; letter-spacing: 0; }
.report-header p { margin: 0; color: #64748b; font-size: 10px; }
.report-confidential { display: grid; grid-template-columns: auto auto; align-items: center; gap: 2px 6px; padding: 9px 11px; border: 1px solid #fecaca; border-radius: 7px; background: #fff7f7; color: #b91c1c; }
.report-confidential i { grid-row: 1 / 3; font-size: 19px; }
.report-confidential strong { font-size: 10px; }
.report-confidential span { color: #ef4444; font-size: 8px; }
.report-overview { display: grid; grid-template-columns: .8fr 1.15fr 1.35fr 1.2fr; gap: 9px; margin: 14px 0; }
.report-overview article { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border: 1px solid #dbe4f0; border-radius: 6px; background: #f8fafc; }
.report-overview span { color: #64748b; font-size: 8px; font-weight: 500; }
.report-overview strong { color: #1e293b; font-size: 13px; font-weight: 600; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.report-overview small { color: #94a3b8; font-size: 7px; }
.report-overview .overview-adjustment { border-color: #fde68a; background: #fffbeb; }
.report-overview .overview-adjustment strong { color: #a16207; font-size: 11px; }
.report-overview .overview-payable { border-color: #bfdbfe; background: #eff6ff; }
.report-overview .overview-payable strong { color: #1d4ed8; }
.salary-report-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8px; }
.salary-report-table th { padding: 7px 4px; border: 1px solid #244675; background: #254b7d; color: #fff; font-size: 7.5px; font-weight: 500; text-align: center; white-space: nowrap; }
.salary-report-table td { overflow: hidden; padding: 7px 4px; border: 1px solid #dbe3ec; color: #475569; text-align: center; text-overflow: ellipsis; white-space: nowrap; }
.salary-report-table tbody tr:nth-child(even) td { background: #f8fafc; }
.salary-report-table tbody tr { break-inside: avoid; page-break-inside: avoid; }
.salary-report-table thead { display: table-header-group; }
.salary-report-table tfoot { display: table-footer-group; }
.salary-report-table tfoot td { padding: 8px 4px; background: #eef3f8; color: #1e3a5f; font-weight: 600; font-family: var(--fui-font-number); }
.salary-report-table .col-index { width: 34px; }
.salary-report-table .col-name { width: 72px; }
.salary-report-table .col-payable { width: 88px; }
.cell-index { color: #94a3b8 !important; }
.cell-name { color: #1e293b !important; text-align: left !important; }
.cell-name strong { font-size: 8.5px; font-weight: 600; }
.cell-money { color: #334155 !important; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.cell-adjustment { font-weight: 600; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.cell-adjustment.plus { color: #15803d; }
.cell-adjustment.minus { color: #dc2626; }
.cell-payable { background: #eff6ff !important; color: #1d4ed8 !important; font-weight: 600; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.empty-row { height: 90px; color: #94a3b8 !important; }
.report-footer { display: flex; align-items: center; gap: 18px; margin-top: 13px; padding-top: 9px; border-top: 1px solid #dbe3ec; color: #94a3b8; font-size: 7px; }
.report-footer span:nth-child(2) { flex: 1; text-align: center; }
.report-footer strong { color: #b91c1c; font-size: 7px; }

@media print {
  @page { size: A4 landscape; margin: 9mm; }
  :global(body.salary-summary-printing),
  :global(body.salary-summary-printing #app),
  :global(body.salary-summary-printing .attendance-page) {
    width: auto !important;
    height: auto !important;
    overflow: visible !important;
    background: #fff !important;
  }
  :global(body.salary-summary-printing *) { visibility: hidden !important; }
  :global(body.salary-summary-printing .salary-summary-print--target),
  :global(body.salary-summary-printing .salary-summary-print--target *) { visibility: visible !important; }
  :global(body.salary-summary-printing .salary-summary-print--target) {
    display: block !important;
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    width: 279mm !important;
    min-height: 192mm !important;
    padding: 0 !important;
    box-shadow: none !important;
  }
  .report-header h1 { font-size: 20pt; }
  .report-header p { font-size: 8pt; }
  .report-overview span { font-size: 7pt; }
  .report-overview strong { font-size: 11pt; }
  .report-overview small { font-size: 6pt; }
  .salary-report-table { font-size: 7pt; }
  .salary-report-table th { font-size: 6.5pt; }
  .salary-report-table th,
  .salary-report-table td { padding: 2.2mm 1mm; }
  .cell-name strong { font-size: 7.5pt; }
  .report-footer { font-size: 6pt; }
}
</style>
