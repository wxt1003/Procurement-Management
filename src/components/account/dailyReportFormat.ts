/**
 * 销售日报 A4 纸面（DailyReportSheet）和手机长图（DailyReportMobileSheet）共用的取数和格式。
 * 负号用普通短横线：数学减号「−」在中文字体里又宽又重，打印出来特别扎眼。
 */
import { sumMoney } from '../../utils/money'
import type { DailyReport, ExpenseSubtype } from '../../types'

const WEEKDAYS = '日一二三四五六'

/** 钱还没到手的入账方式，加粗提示 */
export const UNSETTLED_VIAS = new Set(['欠款', '未收款', '未退款'])

export function money(value: number) {
  const text = Math.abs(Number(value) || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return value < 0 ? `-${text}` : text
}

/** 单号省掉出库 / 退货前缀，退货单另外打标记 */
export function shortOrderNo(orderNo: string) {
  return orderNo.replace(/^(XSCKD|XSTHD|CKD|THD)-/, '')
}

/** 手机长图更窄：日期已经在标题里，单号只留当天序号；不是系统单号格式的（流水里手填的）原样显示 */
export function orderSeqNo(orderNo: string) {
  return orderNo.replace(/^(XSCKD|XSTHD|CKD|THD)-\d{8}-/, '')
}

export function isReturnNo(orderNo: string) {
  return /^(XSTHD|THD)-/.test(orderNo)
}

export function reportDateParts(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  const weekday = WEEKDAYS[new Date(year, month - 1, day).getDay()]
  return { year, month, day, weekday }
}

/** 按入账方式小计，金额大的在前 */
export function totalsByVia(report: DailyReport) {
  const totals = new Map<string, number>()
  for (const row of report.orders) totals.set(row.via, sumMoney([totals.get(row.via) ?? 0, row.amount]))
  return [...totals.entries()].sort((a, b) => b[1] - a[1])
}

export function repaymentNote(report: DailyReport) {
  return `${report.repaymentTodayCount} 笔，含定金抵扣、减免`
}

export interface DailyReportSalesBreakdown {
  out: string
  ret: string
  text: string
  title: string
}

/** 今日销售额的出货 / 退货分项；兼容尚未返回该字段的旧服务端。 */
export function salesBreakdown(
  report: Pick<DailyReport, 'salesTodayOut' | 'salesTodayReturn'>,
): DailyReportSalesBreakdown | null {
  if (!Number.isFinite(report.salesTodayOut) || !Number.isFinite(report.salesTodayReturn)) return null
  const out = money(report.salesTodayOut!)
  const ret = money(report.salesTodayReturn!)
  return {
    out,
    ret,
    text: `出货 ${out} / 退货 ${ret}`,
    title: `出货金额 ${out} / 退货金额 ${ret}`,
  }
}

/** 回款组保留补收、补退货款和欠款退款，明细仍显示原始类型。 */
export function otherGroups(report: DailyReport) {
  return [
    { title: '定金', rows: report.others.filter(row => row.kind === '定金') },
    { title: '欠款回款', rows: report.others.filter(row => row.kind !== '定金') },
  ]
}

export interface DailyReportFeeGroup {
  title: string
  rows: DailyReport['fees']
  isCost: boolean
}

const FEE_SUBTYPE_GROUPS: Array<{ subtype: ExpenseSubtype; title: string; isCost: boolean }> = [
  { subtype: 'DAILY', title: '日常开支', isCost: false },
  { subtype: 'PURCHASE', title: '货款', isCost: true },
  { subtype: 'LOGISTICS', title: '物流费', isCost: true },
  { subtype: 'COST', title: '成本', isCost: true },
]

function hasFeeSubtypes(report: Pick<DailyReport, 'fees'>) {
  return report.fees.every(row => Boolean(row.subtype))
}

function feeBuckets(report: Pick<DailyReport, 'fees' | 'costs'>) {
  const rowsBySubtype: Record<ExpenseSubtype, DailyReport['fees']> = {
    DAILY: [],
    PURCHASE: [],
    LOGISTICS: [],
    COST: [...(report.costs ?? [])],
  }
  for (const row of report.fees) {
    if (row.subtype === 'PURCHASE' || row.subtype === 'LOGISTICS' || row.subtype === 'COST') {
      rowsBySubtype[row.subtype].push(row)
    } else {
      rowsBySubtype.DAILY.push(row)
    }
  }
  return rowsBySubtype
}

export function feeGroups(report: Pick<DailyReport, 'fees' | 'costs'>): DailyReportFeeGroup[] {
  if (!hasFeeSubtypes(report)) {
    return [
      { title: '支出', rows: report.fees.filter(row => row.amount < 0), isCost: false },
      { title: '收入', rows: report.fees.filter(row => row.amount > 0), isCost: false },
      { title: '成本', rows: report.costs ?? [], isCost: true },
    ].filter(group => group.rows.length)
  }
  const rowsBySubtype = feeBuckets(report)
  return FEE_SUBTYPE_GROUPS
    .map(({ subtype, title, isCost }) => ({ title, rows: rowsBySubtype[subtype], isCost }))
    .filter(group => group.rows.length)
}

export function feeMetaText(report: Pick<DailyReport, 'fees' | 'costs'>) {
  if (!hasFeeSubtypes(report)) {
    const outCount = report.fees.filter(row => row.amount < 0).length
    const inCount = report.fees.filter(row => row.amount > 0).length
    return `支出 ${outCount} 笔，收入 ${inCount} 笔，成本 ${report.costs?.length ?? 0} 笔`
  }
  const rowsBySubtype = feeBuckets(report)
  return FEE_SUBTYPE_GROUPS
    .map(({ subtype, title }) => `${title} ${rowsBySubtype[subtype].length} 笔`)
    .join('，')
}
