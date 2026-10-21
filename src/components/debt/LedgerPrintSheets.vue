<script setup lang="ts">
import type { DebtTransaction, Ledger, LedgerStatus, CustomerType } from '../../types'
import { computed } from 'vue'
import { debtTransactionMetaText, debtTxTypeLabel } from '../../domain/ledgerPresentation'
import { sumMoney } from '../../utils/money'

type PrintMode = 'ledger' | 'summary'

const props = defineProps<{
  mode: PrintMode
  ledger: Ledger | null
  transactions: DebtTransaction[]
  debtSummaryRows: Ledger[]
  debtSummaryTotal: number
  debtSummaryTxCount: number
  creditLedgerCount: number
  activeLedgerCount: number
  inlineAccDebt: number
  inlineAccPaid: number
  generatedAt: string
}>()

function statusLabel(status: LedgerStatus) {
  return status === 'ACTIVE' ? '记账中' : '已归档'
}

function typeLabel(type: CustomerType) {
  if (type === 'COMPANY') return '公司客户'
  if (type === 'INDIVIDUAL') return '个人客户'
  return '零售客户'
}

function moneyText(value: number) {
  const n = Number(value || 0)
  return `¥${n.toLocaleString()}`
}

function signedMoneyText(tx: DebtTransaction) {
  const sign = tx.type === 'PAYMENT' || tx.amount < 0 ? '-' : '+'
  return `${sign}${moneyText(Math.abs(tx.amount))}`
}

function txTypeLabel(tx: DebtTransaction) {
  return debtTxTypeLabel(tx)
}

/** 累计减免：有才打出来，「累计欠款 − 累计收款 − 累计减免 = 当前余额」才对得上 */
const accWriteOff = computed(() => sumMoney(props.transactions.filter(tx => tx.type === 'WRITE_OFF').map(tx => tx.amount)))

function txSubject(tx: DebtTransaction) {
  return debtTransactionMetaText(tx)
}
</script>

<template>
  <section v-if="props.ledger && props.mode === 'ledger'" class="ledger-print-sheet" aria-hidden="true">
    <header class="print-head">
      <div>
        <p class="print-kicker">客户账本对账单</p>
        <h1>{{ props.ledger.customer }}</h1>
        <p class="print-address">{{ props.ledger.address }}</p>
      </div>
      <div class="print-status" :class="{ debt: props.ledger.total > 0, credit: props.ledger.total < 0, clear: props.ledger.total === 0 }">
        <span>{{ props.ledger.total < 0 ? '客户结余' : (props.ledger.total === 0 ? '已结清' : '当前欠款') }}</span>
        <strong>{{ moneyText(Math.abs(props.ledger.total)) }}</strong>
      </div>
    </header>

    <div class="print-meta-grid">
      <div><span>账本状态</span><strong>{{ statusLabel(props.ledger.status) }}</strong></div>
      <div><span>客户类型</span><strong>{{ typeLabel(props.ledger.type) }}</strong></div>
      <div><span>联系人</span><strong>{{ props.ledger.recipient || props.ledger.customer }}</strong></div>
      <div><span>联系电话</span><strong>{{ props.ledger.recipientPhone || props.ledger.phone || '-' }}</strong></div>
      <div><span>最近流水</span><strong>{{ props.ledger.lastTx || '-' }}</strong></div>
      <div><span>打印时间</span><strong>{{ props.generatedAt }}</strong></div>
    </div>

    <div class="print-summary-grid">
      <div class="summary-cell debt"><span>累计欠款</span><strong>{{ moneyText(props.inlineAccDebt) }}</strong></div>
      <div class="summary-cell paid"><span>累计收款</span><strong>{{ moneyText(props.inlineAccPaid) }}</strong></div>
      <div v-if="accWriteOff > 0" class="summary-cell paid"><span>累计减免</span><strong>{{ moneyText(accWriteOff) }}</strong></div>
      <div class="summary-cell count"><span>流水条数</span><strong>{{ props.transactions.length }}</strong></div>
      <div class="summary-cell balance"><span>当前余额</span><strong>{{ props.ledger.total < 0 ? '结余 ' + moneyText(Math.abs(props.ledger.total)) : moneyText(props.ledger.total) }}</strong></div>
    </div>

    <table class="print-ledger-table">
      <thead>
        <tr>
          <th>日期</th>
          <th>类型</th>
          <th>单号 / 方式</th>
          <th>备注</th>
          <th class="num-col">发生额</th>
          <th class="num-col">结存余额</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="tx in props.transactions" :key="tx.id">
          <td>{{ tx.date }}</td>
          <td><span class="print-type" :class="tx.type === 'DEBT' ? 'debt' : 'paid'">{{ txTypeLabel(tx) }}</span></td>
          <td>{{ txSubject(tx) }}</td>
          <td class="remark-col">{{ tx.remark || '-' }}</td>
          <td class="num-col" :class="tx.type === 'DEBT' && tx.amount >= 0 ? 'print-debt' : 'print-paid'">{{ signedMoneyText(tx) }}</td>
          <td class="num-col">{{ tx.balance < 0 ? '结余 ' + moneyText(Math.abs(tx.balance)) : moneyText(tx.balance) }}</td>
        </tr>
        <tr v-if="props.transactions.length === 0">
          <td colspan="6" class="print-empty-row">暂无流水记录</td>
        </tr>
      </tbody>
    </table>

    <footer class="print-footer">
      <div>核对人：</div>
      <div>客户确认：</div>
      <div>日期：</div>
    </footer>
  </section>

  <section v-if="props.mode === 'summary'" class="ledger-print-sheet" aria-hidden="true">
    <header class="print-head">
      <div>
        <p class="print-kicker">全部地址欠款汇总对账单</p>
        <h1>欠款地址汇总</h1>
        <p class="print-address">仅汇总当前记账中且存在欠款的地址，不包含流水明细。</p>
      </div>
      <div class="print-status debt">
        <span>欠款总额</span>
        <strong>{{ moneyText(props.debtSummaryTotal) }}</strong>
      </div>
    </header>

    <div class="print-meta-grid">
      <div><span>欠款地址数</span><strong>{{ props.debtSummaryRows.length }}</strong></div>
      <div><span>流水总数</span><strong>{{ props.debtSummaryTxCount }}</strong></div>
      <div><span>账本范围</span><strong>记账中 / 有欠款</strong></div>
      <div><span>客户结余</span><strong>{{ props.creditLedgerCount }}</strong></div>
      <div><span>全部记账中账本</span><strong>{{ props.activeLedgerCount }}</strong></div>
      <div><span>打印时间</span><strong>{{ props.generatedAt }}</strong></div>
    </div>

    <table class="print-ledger-table print-summary-table">
      <thead>
        <tr>
          <th>序号</th>
          <th>客户</th>
          <th>地址</th>
          <th>联系人</th>
          <th>联系电话</th>
          <th>最近流水</th>
          <th class="num-col">欠款金额</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, index) in props.debtSummaryRows" :key="row.id">
          <td>{{ index + 1 }}</td>
          <td>{{ row.customer }}</td>
          <td>{{ row.address }}</td>
          <td>{{ row.recipient || row.customer }}</td>
          <td>{{ row.recipientPhone || row.phone || '-' }}</td>
          <td>{{ row.lastTx || '-' }}</td>
          <td class="num-col print-debt">{{ moneyText(row.total) }}</td>
        </tr>
        <tr>
          <td colspan="6" class="num-col"><strong>合计</strong></td>
          <td class="num-col print-debt"><strong>{{ moneyText(props.debtSummaryTotal) }}</strong></td>
        </tr>
      </tbody>
    </table>

    <footer class="print-footer">
      <div>制表人：</div>
      <div>核对人：</div>
      <div>日期：</div>
    </footer>
  </section>
</template>

<style scoped>
.ledger-print-sheet { display: none; }

@media print {

  :global(body) {
    margin: 0 !important;
    background: #fff !important;
    color: #111827 !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  :global(body *) { visibility: hidden !important; }
  .ledger-print-sheet,
  .ledger-print-sheet * { visibility: visible !important; }

  .ledger-print-sheet {
    position: absolute;
    left: 0;
    top: 0;
    display: block !important;
    width: 100%;
    color: #111827;
    background: #fff;
    font-family: var(--fui-font-base);
  }

  .print-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 18mm; padding-bottom: 8mm; border-bottom: 2px solid #111827; }
  .print-kicker { margin: 0 0 3mm; color: #475569; font-size: 10pt; font-weight: 700; letter-spacing: .08em; }
  .print-head h1 { margin: 0; color: #111827; font-size: 21pt; line-height: 1.15; }
  .print-address { margin: 3mm 0 0; max-width: 125mm; color: #334155; font-size: 11pt; line-height: 1.45; }
  .print-status { min-width: 42mm; padding: 5mm 6mm; border: 1px solid #cbd5e1; border-radius: 2mm; text-align: right; }
  .print-status span { display: block; color: #64748b; font-size: 9pt; font-weight: 700; }
  .print-status strong { display: block; margin-top: 2mm; font-size: 18pt; line-height: 1; }
  .print-status.debt strong, .print-debt { color: #b91c1c; }
  .print-status.credit strong, .print-paid { color: #047857; }
  .print-status.clear strong { color: #15803d; }
  .print-meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0; margin-top: 7mm; border: 1px solid #cbd5e1; border-bottom: 0; border-right: 0; }
  .print-meta-grid div { min-height: 13mm; padding: 2.5mm 3mm; border-right: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; }
  .print-meta-grid span, .summary-cell span { display: block; color: #64748b; font-size: 8.5pt; font-weight: 700; }
  .print-meta-grid strong, .summary-cell strong { display: block; margin-top: 1.5mm; color: #111827; font-size: 10.5pt; line-height: 1.3; word-break: break-word; }
  .print-summary-grid { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 3mm; margin-top: 5mm; }
  .summary-cell { padding: 3mm; border: 1px solid #cbd5e1; border-radius: 2mm; background: #f8fafc; }
  .summary-cell strong { font-size: 13pt; font-variant-numeric: tabular-nums; }
  .summary-cell.debt strong { color: #b91c1c; }
  .summary-cell.paid strong { color: #047857; }
  .print-ledger-table { width: 100%; margin-top: 7mm; border-collapse: collapse; table-layout: fixed; font-size: 9.5pt; }
  .print-ledger-table th, .print-ledger-table td { padding: 2.4mm 2.5mm; border: 1px solid #cbd5e1; vertical-align: top; word-break: break-word; }
  .print-ledger-table th { background: #e2e8f0; color: #111827; font-size: 8.5pt; font-weight: 600; text-align: left; }
  .print-ledger-table thead { display: table-header-group; }
  .print-ledger-table tr { break-inside: avoid; page-break-inside: avoid; }
  .print-ledger-table th:nth-child(1) { width: 22mm; }
  .print-ledger-table th:nth-child(2) { width: 16mm; }
  .print-ledger-table th:nth-child(5) { width: 26mm; }
  .print-ledger-table th:nth-child(6) { width: 28mm; }
  .print-summary-table th:nth-child(1) { width: 12mm; }
  .print-summary-table th:nth-child(2) { width: 28mm; }
  .print-summary-table th:nth-child(3) { width: auto; }
  .print-summary-table th:nth-child(4) { width: 22mm; }
  .print-summary-table th:nth-child(5) { width: 28mm; }
  .print-summary-table th:nth-child(6) { width: 24mm; }
  .num-col { text-align: right !important; white-space: nowrap; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
  .remark-col { color: #334155; }
  .print-type { display: inline-block; min-width: 11mm; padding: .7mm 1.5mm; border-radius: 999px; font-size: 8pt; font-weight: 600; text-align: center; }
  .print-type.debt { background: #fee2e2; color: #991b1b; }
  .print-type.paid { background: #dcfce7; color: #166534; }
  .print-empty-row { padding: 12mm !important; color: #64748b; text-align: center; }
  .print-footer { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16mm; margin-top: 12mm; padding-top: 10mm; color: #111827; font-size: 10pt; break-inside: avoid; page-break-inside: avoid; }
  .print-footer div { padding-top: 8mm; border-top: 1px solid #334155; }
}
</style>
