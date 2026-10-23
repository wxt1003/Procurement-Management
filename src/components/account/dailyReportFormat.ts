/**
 * 销售日报 A4 纸面（DailyReportSheet）和手机长图（DailyReportMobileSheet）共用的取数和格式。
 * 负号用普通短横线：数学减号「−」在中文字体里又宽又重，打印出来特别扎眼。
 */
import { sumMoney } from '../../utils/money'
import type { DailyReport } from '../../types'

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
  const count = `${report.repaymentTodayCount} 笔`
  return report.writeOffToday ? `${count}，另减免 ${money(report.writeOffToday)}` : count
}

export function feeGroups(report: DailyReport) {
  return [
    { title: '支出', rows: report.fees.filter(row => row.amount < 0) },
    { title: '收入', rows: report.fees.filter(row => row.amount > 0) },
  ].filter(group => group.rows.length)
}
