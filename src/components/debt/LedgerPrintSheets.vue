<script setup lang="ts">
import type { DebtTransaction, Ledger, LedgerStatus, CustomerType } from '../../types'
import type { DebtStatementDoc, DebtStatementLine } from '../../services/debtService'
import { computed } from 'vue'
import { debtTransactionMetaText } from '../../domain/ledgerPresentation'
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
  /** 欠款流水单号 → 出货明细（打印对账单前现取；没取到的单只印单号） */
  statementDocs: Record<string, DebtStatementDoc>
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

/** 整元不带小数，有角分就固定两位：¥9,870.20 */
function moneyText(value: number) {
  const n = Math.abs(Number(value || 0))
  const digits = Math.round(n * 100) % 100 ? 2 : 0
  return `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

function signedMoneyText(tx: DebtTransaction) {
  const sign = tx.type === 'PAYMENT' || tx.type === 'WRITE_OFF' || tx.amount < 0 ? '−' : '+'
  return `${sign}${moneyText(tx.amount)}`
}

function centsText(cents: number) {
  return `${cents < 0 ? '−' : ''}${moneyText(cents / 100)}`
}

function qtyText(qty: number) {
  return Number.isInteger(qty) ? String(qty) : String(Number(qty.toFixed(2)))
}

/** 累计减免：有才打出来，「累计欠款 − 累计收款 − 累计减免 = 当前余额」才对得上 */
const accWriteOff = computed(() => sumMoney(props.transactions.filter(tx => tx.type === 'WRITE_OFF').map(tx => tx.amount)))

/* ── 对账单流水：按时间正序，欠款流水的单号换成出货明细（原型 specs/002-inventory/prototypes/ledger-statement.html） ── */
type StatementKind = 'out' | 'return' | 'fee' | 'debt' | 'paid' | 'write-off'
const KIND_LABEL: Record<StatementKind, string> = { out: '出货', return: '退货', fee: '费用', debt: '欠款', paid: '收款', 'write-off': '减免' }

interface StatementRow {
  tx: DebtTransaction
  kind: StatementKind
  title: string
  orderNo: string
  remark: string
  doc: DebtStatementDoc | null
  /** 有单号却没取到明细 */
  missing: boolean
}

function statementRow(tx: DebtTransaction): StatementRow {
  const orderNo = tx.orderNo?.trim() ?? ''
  const txRemark = (tx.remark ?? '').replace(/\s*\n\s*/g, ' · ').trim()
  if (tx.type !== 'DEBT') {
    return { tx, kind: tx.type === 'PAYMENT' ? 'paid' : 'write-off', title: debtTransactionMetaText(tx), orderNo: '', remark: txRemark, doc: null, missing: false }
  }
  // [运费]、[搬运费] 这类费用流水本来就没有商品明细
  if (orderNo.startsWith('[')) {
    return { tx, kind: 'fee', title: orderNo.replace(/^\[|\]$/g, ''), orderNo: '', remark: txRemark, doc: null, missing: false }
  }
  if (!orderNo) return { tx, kind: 'debt', title: '欠款', orderNo: '', remark: txRemark, doc: null, missing: false }
  const kind: StatementKind = /^(XS)?THD-/.test(orderNo) || tx.amount < 0 ? 'return' : 'out'
  const doc = props.statementDocs[orderNo] ?? null
  const remark = [...new Set([doc?.remark.trim() ?? '', txRemark].filter(Boolean))].join(' · ')
  return {
    tx, kind, orderNo, remark, doc,
    title: doc ? `${KIND_LABEL[kind]} · ${doc.lines.length} 项` : KIND_LABEL[kind],
    missing: !doc,
  }
}

/** 流水接口按日期倒序给，对账单按发生顺序从上往下读 */
const statementRows = computed(() => [...props.transactions].reverse().map(statementRow))

/** 明细合计行：数量按单位分开加（片 + 元），费用行没有数量不算 */
function docQtyText(lines: DebtStatementLine[]) {
  const byUnit = new Map<string, number>()
  for (const line of lines) {
    if (line.qty == null) continue
    byUnit.set(line.unit, (byUnit.get(line.unit) ?? 0) + line.qty)
  }
  return [...byUnit].map(([unit, qty]) => `${qtyText(qty)} ${unit}`.trim()).join(' + ')
}

function docAmountCents(lines: DebtStatementLine[]) {
  return lines.reduce((sum, line) => sum + line.amountCents, 0)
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

    <table class="print-ledger-table print-statement-table">
      <thead>
        <tr>
          <th>日期</th>
          <th>类型</th>
          <th>摘要 / 出货明细</th>
          <th class="num-col">发生额</th>
          <th class="num-col">结存余额</th>
        </tr>
      </thead>
      <tbody>
        <!-- 明细超过 8 行的大单允许跨页，不然整块被推到下一页，留下大片空白 -->
        <tr v-for="row in statementRows" :key="row.tx.id" :class="{ 'is-big': (row.doc?.lines.length ?? 0) > 8 }">
          <td class="date-col">{{ row.tx.date }}</td>
          <td><span class="print-type" :class="row.kind">{{ KIND_LABEL[row.kind] }}</span></td>
          <td>
            <div class="doc-line">
              <span class="doc-title">{{ row.title }}</span>
              <span v-if="row.orderNo" class="doc-no">{{ row.orderNo }}</span>
              <span v-if="row.remark" class="doc-remark">{{ row.remark }}</span>
            </div>
            <div v-if="row.missing" class="doc-missing">没有找到这张单据的商品明细</div>
            <table v-if="row.doc && row.doc.lines.length" class="print-items">
              <colgroup>
                <col style="width: 24%"><col style="width: 15%"><col style="width: 13%">
                <col style="width: 10%"><col style="width: 16%"><col style="width: 22%">
              </colgroup>
              <thead>
                <tr><th>型号</th><th>规格</th><th class="num-col">数量</th><th class="num-col">单价</th><th class="num-col">金额</th><th>备注</th></tr>
              </thead>
              <tbody>
                <tr v-for="(line, index) in row.doc.lines" :key="index">
                  <td>{{ line.name }}</td>
                  <td class="nowrap">{{ line.spec }}</td>
                  <td class="num-col">{{ line.qty == null ? '' : `${qtyText(line.qty)} ${line.unit}` }}</td>
                  <td class="num-col">{{ line.priceCents == null ? '' : centsText(line.priceCents) }}</td>
                  <td class="num-col" :class="{ 'item-zero': line.amountCents === 0 }">{{ centsText(line.amountCents) }}</td>
                  <td class="item-remark">{{ line.remark }}</td>
                </tr>
                <tr class="item-sum">
                  <td colspan="2">共 {{ row.doc.lines.length }} 项</td>
                  <!-- 「364 片 + 49 元」这种按单位分开的合计会比数量列宽，占上单价那一格 -->
                  <td colspan="2" class="num-col sum-qty">{{ docQtyText(row.doc.lines) }}</td>
                  <td class="num-col">{{ centsText(docAmountCents(row.doc.lines)) }}</td>
                  <td></td>
                </tr>
              </tbody>
            </table>
          </td>
          <td class="num-col" :class="row.tx.type === 'DEBT' && row.tx.amount >= 0 ? 'print-debt' : 'print-paid'">{{ signedMoneyText(row.tx) }}</td>
          <td class="num-col">{{ row.tx.balance < 0 ? '结余 ' + moneyText(row.tx.balance) : moneyText(row.tx.balance) }}</td>
        </tr>
        <tr v-if="props.transactions.length === 0">
          <td colspan="5" class="print-empty-row">暂无流水记录</td>
        </tr>
      </tbody>
    </table>
    <p v-if="props.transactions.length" class="print-note">出货明细按单据原样列出，金额以单据为准；退货单的数量、金额记为负数。</p>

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

  .print-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 18mm; padding-bottom: 8mm; border-bottom: 1px solid #111827; }
  .print-kicker { margin: 0 0 3mm; color: #475569; font-size: 10pt; font-weight: 700; letter-spacing: .08em; }
  .print-head h1 { margin: 0; color: #111827; font-size: 21pt; line-height: 1.15; }
  .print-address { margin: 3mm 0 0; max-width: 125mm; color: #334155; font-size: 11pt; line-height: 1.45; }
  .print-status { min-width: 42mm; padding: 5mm 6mm; border-radius: 2mm; text-align: right; }
  .print-status span { display: block; color: #64748b; font-size: 9pt; font-weight: 700; }
  .print-status strong { display: block; margin-top: 2mm; font-size: 18pt; line-height: 1; }
  .print-status.debt strong, .print-debt { color: #b91c1c; }
  .print-status.credit strong, .print-paid { color: #047857; }
  .print-status.clear strong { color: #15803d; }
  .print-meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0; margin-top: 7mm; }
  .print-meta-grid div { min-height: 13mm; padding: 2.5mm 3mm; }
  .print-meta-grid span, .summary-cell span { display: block; color: #64748b; font-size: 8.5pt; font-weight: 700; }
  .print-meta-grid strong, .summary-cell strong { display: block; margin-top: 1.5mm; color: #111827; font-size: 10.5pt; line-height: 1.3; word-break: break-word; }
  .print-summary-grid { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 3mm; margin-top: 5mm; }
  .summary-cell { padding: 3mm; border-radius: 2mm; background: #f8fafc; }
  .summary-cell strong { font-size: 13pt; font-variant-numeric: tabular-nums; }
  .summary-cell.debt strong { color: #b91c1c; }
  .summary-cell.paid strong { color: #047857; }
  .print-ledger-table { width: 100%; margin-top: 7mm; border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: 9.5pt; }
  /* 外层表格的规则一律用子选择器：对账单的摘要格里还嵌着出货明细小表，不能被带上 */
  .print-ledger-table > * > tr > th, .print-ledger-table > * > tr > td { padding: 2.4mm 2.5mm; vertical-align: top; word-break: break-word; }
  .print-ledger-table > thead > tr > th { background: #e2e8f0; color: #111827; font-size: 8.5pt; font-weight: 600; text-align: left; }
  .print-ledger-table > thead { display: table-header-group; }
  .print-ledger-table > tbody > tr { break-inside: avoid; page-break-inside: avoid; }
  .print-ledger-table > tbody > tr.is-big { break-inside: auto; page-break-inside: auto; }
  .print-statement-table > thead > tr > th:nth-child(1) { width: 20mm; }
  .print-statement-table > thead > tr > th:nth-child(2) { width: 12mm; }
  .print-statement-table > thead > tr > th:nth-child(4) { width: 21mm; }
  .print-statement-table > thead > tr > th:nth-child(5) { width: 22mm; }
  .print-summary-table > thead > tr > th:nth-child(1) { width: 12mm; }
  .print-summary-table > thead > tr > th:nth-child(2) { width: 28mm; }
  .print-summary-table > thead > tr > th:nth-child(3) { width: auto; }
  .print-summary-table > thead > tr > th:nth-child(4) { width: 22mm; }
  .print-summary-table > thead > tr > th:nth-child(5) { width: 28mm; }
  .print-summary-table > thead > tr > th:nth-child(6) { width: 24mm; }
  .num-col { text-align: right !important; white-space: nowrap; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
  .date-col { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .print-type { display: inline-block; padding: .4mm 1.5mm; border-radius: 1mm; font-size: 7.5pt; font-weight: 600; white-space: nowrap; }
  .print-type.out, .print-type.debt { background: #fee2e2; color: #991b1b; }
  .print-type.return { background: #fef3c7; color: #92400e; }
  .print-type.fee { background: #e0e7ff; color: #3730a3; }
  .print-type.paid { background: #dcfce7; color: #166534; }
  .print-type.write-off { background: #fef9c3; color: #854d0e; }
  .print-empty-row { padding: 12mm !important; color: #64748b; text-align: center; }

  /* 摘要：标题 + 单号（缩小当参考）+ 备注，下面是出货明细 */
  .doc-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 1mm 3mm; }
  .doc-title { font-weight: 600; }
  .doc-no { color: #64748b; font-size: 8pt; font-family: var(--fui-font-number); }
  .doc-remark { color: #475569; font-size: 8pt; }
  .doc-missing { margin-top: 1mm; color: #94a3b8; font-size: 8pt; font-style: italic; }
  .print-items { width: 100%; margin-top: 1.5mm; border-collapse: collapse; table-layout: fixed; font-size: 8pt; }
  .print-items th { padding: .8mm 1.2mm; color: #64748b; font-weight: 600; text-align: left; white-space: nowrap; }
  .print-items td { padding: .8mm 1.2mm; vertical-align: top; word-break: break-all; }
  .print-items .nowrap { white-space: nowrap; word-break: normal; }
  .print-items .item-remark { color: #475569; }
  .print-items .item-zero { color: #94a3b8; }
  .print-items .item-sum td { color: #475569; font-weight: 600; }
  .print-items .item-sum .sum-qty { padding-right: 4mm; }
  .print-note { margin: 3mm 0 0; color: #94a3b8; font-size: 8pt; }
  .print-footer { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16mm; margin-top: 12mm; padding-top: 10mm; color: #111827; font-size: 10pt; break-inside: avoid; page-break-inside: avoid; }
  .print-footer div { padding-top: 8mm; }

  /* 细线（约 0.13mm）：1px 打到 A4 上偏粗，可 Chromium 会把不足 1px 的边框凑成 1px，
     所以线条改由伪元素画——先放大到 2 倍再缩回一半。每格各画右、下两条，
     表格 / 信息格的左、上边由第一列 / 第一行补上，相邻格子不会叠成双线（2026-10-26） */
  .print-status, .summary-cell, .print-meta-grid, .print-meta-grid div,
  .print-ledger-table > * > tr > th, .print-ledger-table > * > tr > td, .print-footer div,
  .print-items thead th, .print-items .item-sum td { position: relative; }
  .print-status::after, .summary-cell::after, .print-meta-grid::after, .print-meta-grid div::after,
  .print-ledger-table > * > tr > th::after, .print-ledger-table > * > tr > td::after, .print-footer div::after,
  .print-items thead th::after, .print-items .item-sum td::after {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    width: 200%;
    height: 200%;
    box-sizing: border-box;
    border: 0 solid #cbd5e1;
    transform: scale(.5);
    transform-origin: 0 0;
    pointer-events: none;
  }
  .print-status::after, .summary-cell::after { border-width: 1px; border-radius: 4mm; }
  .print-meta-grid::after { border-top-width: 1px; border-left-width: 1px; }
  .print-meta-grid div::after,
  .print-ledger-table > * > tr > th::after, .print-ledger-table > * > tr > td::after { border-right-width: 1px; border-bottom-width: 1px; }
  .print-ledger-table > * > tr > :first-child::after { border-left-width: 1px; }
  .print-ledger-table > thead > tr > th::after { border-top-width: 1px; }
  .print-footer div::after { border-top-width: 1px; border-color: #334155; }
  /* 明细小表只要表头下、合计上两条横线 */
  .print-items thead th::after { border-bottom-width: 1px; }
  .print-items .item-sum td::after { border-top-width: 1px; }
}
</style>
