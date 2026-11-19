<script setup lang="ts">
import type { DebtTransaction, Ledger } from '../../types'
import type { DebtStatementDoc, DebtStatementLine } from '../../services/debtService'
import { computed } from 'vue'
import { isDepositDeductionTx } from '../../domain/ledgerPresentation'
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

/** 制单日期规范为 YYYY-MM-DD，与明细日期格式统一 */
const issueDateText = computed(() => {
  const m = props.generatedAt.match(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/)
  if (!m) return props.generatedAt
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
})

/** 累计减免：有才打出来，「累计发生 − 累计已收 − 累计减免 = 当前应付余额」 */
const accWriteOff = computed(() => sumMoney(props.transactions.filter(tx => tx.type === 'WRITE_OFF').map(tx => tx.amount)))

/* ── 对账单流水：按时间正序，ERPNext 极简财务版式（原型 specs/002-inventory/prototypes/ledger-statement-erpnext.html） ── */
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

  if (tx.type === 'PAYMENT') {
    const title = isDepositDeductionTx(tx) ? '定金抵扣' : (tx.method?.trim() || '收款')
    const remark = txRemark === title ? '' : txRemark
    return { tx, kind: 'paid', title, orderNo: '', remark, doc: null, missing: false }
  }

  if (tx.type === 'WRITE_OFF') {
    const reason = tx.writeOffReason?.trim() ?? ''
    const title = reason || txRemark || '账款减免'
    const remark = reason && txRemark !== reason ? txRemark : ''
    return { tx, kind: 'write-off', title, orderNo: '', remark, doc: null, missing: false }
  }

  // [运费]、[搬运费] 这类费用流水本来就没有商品明细
  if (orderNo.startsWith('[')) {
    return { tx, kind: 'fee', title: orderNo.replace(/^\[|\]$/g, ''), orderNo: '', remark: txRemark, doc: null, missing: false }
  }

  if (!orderNo) {
    return { tx, kind: 'debt', title: txRemark || '手工记账', orderNo: '', remark: '', doc: null, missing: false }
  }

  const kind: StatementKind = /^(XS)?THD-/.test(orderNo) || tx.amount < 0 ? 'return' : 'out'
  const doc = props.statementDocs[orderNo] ?? null
  const combinedRemark = [...new Set([doc?.remark.trim() ?? '', txRemark].filter(Boolean))].join(' · ')
  const fallbackTitle = kind === 'return' ? '销售退货单' : '销售出货单'
  return {
    tx,
    kind,
    title: combinedRemark || fallbackTitle,
    orderNo,
    remark: '',
    doc,
    missing: !doc,
  }
}

/** 流水接口按日期倒序给，对账单按发生顺序从上往下读 */
const statementRows = computed(() => [...props.transactions].reverse().map(statementRow))

/** 对账期间：取首末笔流水日期 */
const statementPeriod = computed(() => {
  const rows = statementRows.value
  if (rows.length === 0) return ''
  const first = rows[0].tx.date
  const last = rows[rows.length - 1].tx.date
  return first === last ? first : `${first} 至 ${last}`
})

/** 联系人与电话：联系人与客户名称相同时不重复印两遍 */
const contactPerson = computed(() => {
  const l = props.ledger
  if (!l) return ''
  const r = l.recipient?.trim() ?? ''
  return r && r !== l.customer.trim() ? r : ''
})

const contactPhone = computed(() => {
  const l = props.ledger
  if (!l) return ''
  return (l.recipientPhone || l.phone || '').trim()
})

const balanceHeroLabel = computed(() => {
  const total = props.ledger?.total ?? 0
  if (total < 0) return '当前客户结余'
  if (total === 0) return '当前余额（已结清）'
  return '当前应付余额'
})

const balanceToneClass = computed(() => ((props.ledger?.total ?? 0) > 0 ? 'is-debt' : 'is-paid'))

/** 明细合计行：数量按单位分开加（片 + 桶），费用行没有数量不算 */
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
  <!-- 1. 单户对账单（ERPNext 极简财务版式 · 财务克制色） -->
  <section v-if="props.ledger && props.mode === 'ledger'" class="ledger-print-sheet" aria-hidden="true">
    <header class="doc-header">
      <div class="doc-title-block">
        <h1>客户对账单</h1>
        <p class="doc-title-en">Statement of Account</p>
      </div>
      <div class="doc-meta">
        <template v-if="statementPeriod">
          <span class="doc-meta-label">对账期间</span>
          <span class="doc-meta-value">{{ statementPeriod }}</span>
        </template>
        <span class="doc-meta-label">制单日期</span>
        <span class="doc-meta-value">{{ issueDateText }}</span>
      </div>
    </header>

    <section class="party-strip">
      <div>
        <div class="party-kicker">{{ props.ledger.address ? '对账客户 / 项目地址' : '对账客户' }}</div>
        <div class="party-name">{{ props.ledger.customer }}</div>
        <div v-if="props.ledger.address" class="party-addr">{{ props.ledger.address }}</div>
        <div v-if="contactPerson || contactPhone" class="party-contact">
          <span v-if="contactPerson">联系人 <strong>{{ contactPerson }}</strong></span>
          <span v-if="contactPhone">电话 <strong>{{ contactPhone }}</strong></span>
        </div>
      </div>
      <div class="balance-hero">
        <div class="balance-hero-label">{{ balanceHeroLabel }}</div>
        <div class="balance-hero-value" :class="balanceToneClass">{{ moneyText(props.ledger.total) }}</div>
      </div>
    </section>

    <table class="ledger-table statement-table">
      <thead>
        <tr>
          <th class="col-date">日期</th>
          <th class="col-kind">类别</th>
          <th class="col-desc">摘要及出货明细</th>
          <th class="col-amt num">发生额</th>
          <th class="col-bal num">结存余额</th>
        </tr>
      </thead>
      <tbody>
        <!-- 明细超过 8 行的大单允许跨页，不然整块被推到下一页，留下大片空白 -->
        <tr v-for="row in statementRows" :key="row.tx.id" :class="{ 'is-big': (row.doc?.lines.length ?? 0) > 8 }">
          <td class="cell-date">{{ row.tx.date }}</td>
          <td class="cell-kind" :class="`is-${row.kind}`">{{ KIND_LABEL[row.kind] }}</td>
          <td>
            <div class="entry-head">
              <span class="entry-title">{{ row.title }}</span>
              <span v-if="row.orderNo" class="entry-no">{{ row.orderNo }}</span>
              <span v-if="row.remark" class="entry-remark">{{ row.remark }}</span>
            </div>
            <div v-if="row.missing" class="doc-missing">未获取到该单据的商品明细</div>
            <div v-if="row.doc && row.doc.lines.length" class="items-box">
              <table class="items-table">
                <colgroup>
                  <col style="width: 33%">
                  <col style="width: 14.5%">
                  <col style="width: 11.5%">
                  <col style="width: 10%">
                  <col style="width: 13.5%">
                  <col style="width: 17.5%">
                </colgroup>
                <thead>
                  <tr>
                    <th>型号</th>
                    <th>规格</th>
                    <th class="num">数量</th>
                    <th class="num">单价</th>
                    <th class="num">金额</th>
                    <th>备注</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(line, index) in row.doc.lines" :key="index">
                    <td class="it-name">{{ line.name }}</td>
                    <td class="it-spec">{{ line.spec }}</td>
                    <td class="num">{{ line.qty == null ? '' : `${qtyText(line.qty)} ${line.unit}` }}</td>
                    <td class="num">{{ line.priceCents == null ? '' : centsText(line.priceCents) }}</td>
                    <td class="num" :class="{ 'it-zero': line.amountCents === 0 }">{{ centsText(line.amountCents) }}</td>
                    <td class="it-remark">{{ line.remark }}</td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr>
                    <td colspan="4">
                      小计<span class="it-sub-meta">{{ row.doc.lines.length }} 项<template v-if="docQtyText(row.doc.lines)"> · 共 {{ docQtyText(row.doc.lines) }}</template></span>
                    </td>
                    <td class="num">{{ centsText(docAmountCents(row.doc.lines)) }}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </td>
          <td class="cell-amt num" :class="row.tx.type === 'DEBT' && row.tx.amount >= 0 ? 'is-debt' : 'is-paid'">
            {{ signedMoneyText(row.tx) }}
          </td>
          <td class="cell-bal num">
            {{ row.tx.balance < 0 ? '结余 ' + moneyText(row.tx.balance) : moneyText(row.tx.balance) }}
          </td>
        </tr>
        <tr v-if="props.transactions.length === 0">
          <td colspan="5" class="print-empty-row">暂无往来流水记录</td>
        </tr>
      </tbody>
    </table>

    <section class="closing-block">
      <div class="closing-notes">
        <div class="closing-notes-title">对账说明</div>
        <p>1. 出货明细按实际出库单据列示，退货单数量及金额均以负数冲减。</p>
        <p>2. 请核对以上往来明细，如有疑问请及时联系核实；确认无误请签字留存。</p>
      </div>
      <table class="totals-table">
        <tbody>
          <tr>
            <td>累计发生（含费用、扣退货）</td>
            <td>{{ props.inlineAccDebt < 0 ? '−' + moneyText(props.inlineAccDebt) : moneyText(props.inlineAccDebt) }}</td>
          </tr>
          <tr :class="{ 'is-minus': props.inlineAccPaid > 0 }">
            <td>累计已收</td>
            <td>{{ props.inlineAccPaid > 0 ? '−' + moneyText(props.inlineAccPaid) : moneyText(0) }}</td>
          </tr>
          <tr v-if="accWriteOff > 0" class="is-minus">
            <td>累计减免</td>
            <td>−{{ moneyText(accWriteOff) }}</td>
          </tr>
          <tr class="grand-total">
            <td>{{ props.ledger.total < 0 ? '当前客户结余' : '当前应付余额' }}</td>
            <td :class="balanceToneClass">{{ moneyText(props.ledger.total) }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <footer class="sign-footer">
      <div class="sign-item"><span>核对人</span></div>
      <div class="sign-item"><span>客户签字 / 盖章确认</span></div>
      <div class="sign-item"><span>确认日期</span></div>
    </footer>
  </section>

  <!-- 2. 欠款地址汇总（同套 ERPNext 极简财务版式） -->
  <section v-if="props.mode === 'summary'" class="ledger-print-sheet" aria-hidden="true">
    <header class="doc-header">
      <div class="doc-title-block">
        <h1>欠款地址汇总</h1>
        <p class="doc-title-en">Accounts Receivable Summary</p>
      </div>
      <div class="doc-meta">
        <span class="doc-meta-label">统计范围</span>
        <span class="doc-meta-value">记账中 · 有欠款</span>
        <span class="doc-meta-label">制单日期</span>
        <span class="doc-meta-value">{{ issueDateText }}</span>
      </div>
    </header>

    <section class="party-strip">
      <div>
        <div class="party-kicker">汇总概览</div>
        <div class="party-name">共 {{ props.debtSummaryRows.length }} 处未结欠款地址</div>
        <div class="party-addr">
          涉及 {{ props.debtSummaryTxCount }} 笔往来流水（记账中账本共 {{ props.activeLedgerCount }} 个<template v-if="props.creditLedgerCount > 0">，另有 {{ props.creditLedgerCount }} 个存在客户结余</template>）
        </div>
      </div>
      <div class="balance-hero">
        <div class="balance-hero-label">应收欠款总额</div>
        <div class="balance-hero-value is-debt">{{ moneyText(props.debtSummaryTotal) }}</div>
      </div>
    </section>

    <table class="ledger-table summary-table">
      <thead>
        <tr>
          <th class="col-idx">序号</th>
          <th class="col-cust">客户</th>
          <th class="col-addr">项目地址</th>
          <th class="col-person">联系人</th>
          <th class="col-phone">联系电话</th>
          <th class="col-last">最近流水</th>
          <th class="col-total num">欠款金额</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, index) in props.debtSummaryRows" :key="row.id">
          <td class="cell-idx">{{ index + 1 }}</td>
          <td class="cell-cust">{{ row.customer }}</td>
          <td>{{ row.address || '—' }}</td>
          <td>{{ row.recipient || row.customer }}</td>
          <td class="cell-date">{{ row.recipientPhone || row.phone || '—' }}</td>
          <td class="cell-date">{{ row.lastTx || '—' }}</td>
          <td class="cell-amt is-debt num">{{ moneyText(row.total) }}</td>
        </tr>
      </tbody>
    </table>

    <section class="closing-block">
      <div class="closing-notes">
        <div class="closing-notes-title">汇总说明</div>
        <p>仅汇总当前状态为「记账中」且存在未结欠款的地址，不含已结清、客户结余及已归档账本。</p>
      </div>
      <table class="totals-table">
        <tbody>
          <tr>
            <td>欠款地址数</td>
            <td>{{ props.debtSummaryRows.length }} 处</td>
          </tr>
          <tr class="grand-total">
            <td>应收欠款总额</td>
            <td class="is-debt">{{ moneyText(props.debtSummaryTotal) }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <footer class="sign-footer">
      <div class="sign-item"><span>制表人</span></div>
      <div class="sign-item"><span>核对人</span></div>
      <div class="sign-item"><span>确认日期</span></div>
    </footer>
  </section>
</template>

<style scoped>
.ledger-print-sheet { display: none; }

@media print {
  :global(html),
  :global(body) {
    margin: 0 !important;
    background: #ffffff !important;
    color: #18181b !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  :global(body *) { visibility: hidden !important; }
  .ledger-print-sheet,
  .ledger-print-sheet * { visibility: visible !important; }

  .ledger-print-sheet {
    --stmt-ink-1: #18181b;
    --stmt-ink-2: #3f3f46;
    --stmt-ink-3: #71717a;
    --stmt-ink-4: #a1a1aa;
    --stmt-rule-strong: #18181b;
    --stmt-rule-mid: #d4d4d8;
    --stmt-rule-soft: #ececef;
    --stmt-debt: #991b1b;
    --stmt-paid: #065f46;

    position: absolute;
    left: 0;
    top: 0;
    display: block !important;
    width: 100%;
    color: var(--stmt-ink-1);
    background: #ffffff;
    font-family: var(--fui-font-base);
    font-size: 9pt;
    line-height: 1.5;
    font-feature-settings: 'tnum' 1, 'kern' 1;
  }

  /* ── 1. ERPNext 经典单据抬头 ── */
  .doc-header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12mm;
    padding-bottom: 4mm;
    border-bottom: 1.5pt solid var(--stmt-rule-strong);
  }
  .doc-title-block h1 {
    margin: 0;
    font-size: 19pt;
    font-weight: 700;
    letter-spacing: .04em;
    line-height: 1.15;
    color: var(--stmt-ink-1);
  }
  .doc-title-en {
    margin: 1.5mm 0 0;
    font-size: 7.5pt;
    font-weight: 600;
    letter-spacing: .16em;
    text-transform: uppercase;
    color: var(--stmt-ink-3);
  }
  .doc-meta {
    display: grid;
    grid-template-columns: auto auto;
    gap: 1.2mm 4.5mm;
    align-items: baseline;
    font-size: 8.5pt;
    line-height: 1.45;
    color: var(--stmt-ink-2);
    font-family: var(--fui-font-number);
    font-variant-numeric: tabular-nums;
  }
  .doc-meta-label {
    color: var(--stmt-ink-3);
    text-align: left;
    white-space: nowrap;
  }
  .doc-meta-value {
    color: var(--stmt-ink-1);
    font-weight: 500;
    text-align: right;
    white-space: nowrap;
  }

  /* ── 2. 客户对象与核心余额 ── */
  .party-strip {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10mm;
    align-items: end;
    padding: 4.5mm 0;
    border-bottom: 0.75pt solid var(--stmt-rule-mid);
  }
  .party-kicker {
    font-size: 7.5pt;
    font-weight: 600;
    letter-spacing: .08em;
    color: var(--stmt-ink-3);
    margin-bottom: 1.5mm;
  }
  .party-name {
    font-size: 13pt;
    font-weight: 700;
    color: var(--stmt-ink-1);
    line-height: 1.3;
  }
  .party-addr {
    margin-top: 1.2mm;
    font-size: 9.5pt;
    color: var(--stmt-ink-2);
    line-height: 1.45;
  }
  .party-contact {
    margin-top: 1.8mm;
    font-size: 8.5pt;
    color: var(--stmt-ink-3);
    display: flex;
    flex-wrap: wrap;
    gap: 1mm 5mm;
  }
  .party-contact strong {
    font-weight: 500;
    color: var(--stmt-ink-2);
  }
  .balance-hero {
    align-self: stretch;
    display: flex;
    flex-direction: column;
    justify-content: center;
    text-align: right;
    padding-left: 9mm;
    border-left: 0.75pt solid var(--stmt-rule-soft);
  }
  .balance-hero-label {
    font-size: 8pt;
    font-weight: 500;
    color: var(--stmt-ink-3);
    letter-spacing: .04em;
  }
  .balance-hero-value {
    margin-top: 1.5mm;
    font-size: 21pt;
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.02em;
    font-family: var(--fui-font-number);
    font-variant-numeric: tabular-nums;
    color: var(--stmt-ink-1);
  }
  .balance-hero-value.is-debt { color: var(--stmt-debt); }
  .balance-hero-value.is-paid { color: var(--stmt-paid); }

  /* ── 3. ERPNext 开放式主表（外层规则一律用子选择器，避免影响嵌套出货明细小表） ── */
  .ledger-table {
    width: 100%;
    margin-top: 3.5mm;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 8.75pt;
  }
  .ledger-table > thead {
    display: table-header-group;
  }
  .ledger-table > thead > tr > th {
    padding: 2.2mm 2mm;
    border-bottom: 1pt solid var(--stmt-rule-strong);
    font-size: 8pt;
    font-weight: 600;
    color: var(--stmt-ink-3);
    letter-spacing: .04em;
    text-align: left;
    white-space: nowrap;
    background: transparent;
  }
  .ledger-table > thead > tr > th:first-child,
  .ledger-table > tbody > tr > td:first-child {
    padding-left: 0;
  }
  .ledger-table > thead > tr > th:last-child,
  .ledger-table > tbody > tr > td:last-child {
    padding-right: 0;
  }
  .ledger-table > tbody > tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .ledger-table > tbody > tr.is-big {
    break-inside: auto;
    page-break-inside: auto;
  }
  .ledger-table > tbody > tr > td {
    padding: 2.25mm 2mm;
    border-bottom: 0.6pt solid var(--stmt-rule-soft);
    vertical-align: top;
    color: var(--stmt-ink-1);
    word-break: break-word;
  }
  .ledger-table > tbody > tr:last-child > td {
    border-bottom: 1pt solid var(--stmt-rule-strong);
  }

  .statement-table .col-date { width: 19.5mm; }
  .statement-table .col-kind { width: 11.5mm; }
  .statement-table .col-desc { width: auto; }
  .statement-table .col-amt  { width: 21mm; }
  .statement-table .col-bal  { width: 22mm; }

  .summary-table .col-idx    { width: 10mm; }
  .summary-table .col-cust   { width: 26mm; }
  .summary-table .col-addr   { width: auto; }
  .summary-table .col-person { width: 20mm; }
  .summary-table .col-phone  { width: 26mm; }
  .summary-table .col-last   { width: 21mm; }
  .summary-table .col-total  { width: 24mm; }

  .ledger-table th.num,
  .ledger-table td.num,
  .items-table th.num,
  .items-table td.num {
    text-align: right;
    white-space: nowrap;
    font-family: var(--fui-font-number);
    font-variant-numeric: tabular-nums;
  }

  .cell-date {
    white-space: nowrap;
    font-family: var(--fui-font-number);
    font-variant-numeric: tabular-nums;
    color: var(--stmt-ink-2);
    font-size: 8.5pt;
  }
  .cell-idx {
    font-family: var(--fui-font-number);
    font-variant-numeric: tabular-nums;
    color: var(--stmt-ink-3);
  }
  .cell-cust {
    font-weight: 600;
    color: var(--stmt-ink-1);
  }

  .cell-kind {
    white-space: nowrap;
    font-size: 8.25pt;
    font-weight: 600;
    color: var(--stmt-ink-2);
  }
  .cell-kind.is-paid { color: var(--stmt-paid); }
  .cell-kind.is-fee,
  .cell-kind.is-write-off { color: var(--stmt-ink-3); }

  .cell-amt {
    font-weight: 600;
    font-size: 9pt;
  }
  .cell-amt.is-debt { color: var(--stmt-debt); }
  .cell-amt.is-paid { color: var(--stmt-paid); }

  .cell-bal {
    font-weight: 500;
    color: var(--stmt-ink-2);
    font-size: 8.75pt;
  }

  .ledger-table > tbody > tr > td.print-empty-row {
    padding: 12mm 0;
    color: var(--stmt-ink-3);
    text-align: center;
  }

  /* ── 摘要行与嵌套出货明细块 ── */
  .entry-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5mm 2.5mm;
  }
  .entry-title {
    font-weight: 600;
    color: var(--stmt-ink-1);
  }
  .entry-no {
    font-size: 7.75pt;
    color: var(--stmt-ink-4);
    font-family: var(--fui-font-number);
    font-variant-numeric: tabular-nums;
    letter-spacing: .01em;
  }
  .entry-remark {
    font-size: 8pt;
    color: var(--stmt-ink-3);
  }
  .doc-missing {
    margin-top: 1mm;
    color: var(--stmt-ink-4);
    font-size: 7.75pt;
    font-style: italic;
  }

  .items-box {
    margin-top: 1.6mm;
  }
  .items-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 7.75pt;
    line-height: 1.4;
  }
  .items-table th {
    padding: 0.5mm 1mm 0.7mm;
    border-bottom: 0.5pt solid var(--stmt-rule-mid);
    color: var(--stmt-ink-3);
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
  }
  .items-table td {
    padding: 0.65mm 1mm;
    border-bottom: 0.4pt dashed var(--stmt-rule-soft);
    color: var(--stmt-ink-2);
    vertical-align: top;
    word-break: break-word;
  }
  .items-table th:first-child,
  .items-table td:first-child {
    padding-left: 0;
  }
  .items-table th:last-child,
  .items-table td:last-child {
    padding-left: 2.8mm;
    padding-right: 0;
  }
  .items-table tbody tr:last-of-type td {
    border-bottom: none;
  }
  .items-table .it-name { color: var(--stmt-ink-1); font-weight: 500; }
  .items-table .it-spec { white-space: nowrap; color: var(--stmt-ink-3); }
  .items-table .it-remark { color: var(--stmt-ink-3); }
  .items-table .it-zero { color: var(--stmt-ink-4); }

  .items-table tfoot td {
    padding: 0.9mm 1mm 0.2mm;
    border-top: 0.5pt solid var(--stmt-rule-mid);
    color: var(--stmt-ink-2);
    font-weight: 600;
  }
  .items-table tfoot td:first-child {
    padding-left: 0;
  }
  .items-table .it-sub-meta {
    margin-left: 1.5mm;
    font-weight: 400;
    color: var(--stmt-ink-3);
  }

  /* ── 4. 底部会计汇总（经典右侧双下划线收尾） ── */
  .closing-block {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 68mm;
    gap: 12mm;
    margin-top: 4mm;
    align-items: start;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .closing-notes {
    font-size: 8pt;
    line-height: 1.65;
    color: var(--stmt-ink-3);
    padding-top: 1mm;
  }
  .closing-notes-title {
    font-weight: 600;
    color: var(--stmt-ink-2);
    margin-bottom: 1mm;
  }
  .closing-notes p {
    margin: 0;
  }

  .totals-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 8.75pt;
    font-family: var(--fui-font-number);
    font-variant-numeric: tabular-nums;
  }
  .totals-table td {
    padding: 1.4mm 0;
    color: var(--stmt-ink-2);
  }
  .totals-table td:last-child {
    text-align: right;
    font-weight: 500;
    color: var(--stmt-ink-1);
    white-space: nowrap;
  }
  .totals-table tr.is-minus td:last-child {
    color: var(--stmt-paid);
  }
  .totals-table tr.grand-total td {
    padding: 2.5mm 0 1.5mm;
    border-top: 1pt solid var(--stmt-rule-strong);
    border-bottom: 2.25pt double var(--stmt-rule-strong);
    font-size: 10.5pt;
    font-weight: 700;
    color: var(--stmt-ink-1);
  }
  .totals-table tr.grand-total td:last-child {
    font-size: 12pt;
  }
  .totals-table tr.grand-total td.is-debt { color: var(--stmt-debt); }
  .totals-table tr.grand-total td.is-paid { color: var(--stmt-paid); }

  /* ── 5. 极简签章确认栏 ── */
  .sign-footer {
    margin-top: 9mm;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 14mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .sign-item {
    border-top: 0.6pt solid var(--stmt-rule-mid);
    padding-top: 2mm;
    display: flex;
    justify-content: space-between;
    font-size: 8.25pt;
    color: var(--stmt-ink-3);
  }
}
</style>
