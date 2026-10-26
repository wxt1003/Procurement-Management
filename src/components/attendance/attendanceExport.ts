/**
 * 考勤页的导出：考勤表（Excel / HTML）和工资汇总图片。
 * 只管把数据画成文件，不碰页面状态；下载由调用方决定文件名。
 */
import type { AttendanceEmployee, AttendanceStatus } from '../../types'

export interface AttendanceDay {
  day: number
  date: string
  weekend: boolean
}

export type AttendanceCounts = Record<number, { full: number; half: number; rest: number }>

export interface SalaryExportRow {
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

export interface SalaryTotals {
  configured: number
  monthlySalary: number
  payable: number
  supplement: number
  deduction: number
}

export function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function formatMoney(value: number) {
  return `¥${Number(value || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function formatRestDays(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => {
    switch (char) {
      case '&': return '&amp;'
      case '<': return '&lt;'
      case '>': return '&gt;'
      case '"': return '&quot;'
      case "'": return '&#39;'
      default: return char
    }
  })
}

/** 考勤表导出为带样式的 HTML（.xls 也是这份 HTML，Excel / WPS 能直接打开） */
export function buildAttendanceSheetHtml({ days, employees, summary, statusOf }: {
  days: AttendanceDay[]
  employees: AttendanceEmployee[]
  summary: AttendanceCounts
  statusOf: (employeeId: number, date: string) => AttendanceStatus
}) {
  const statusSymbols: Record<AttendanceStatus, string> = {
    FULL: '√',
    HALF: '½',
    REST: '-'
  }
  const statusClasses: Record<AttendanceStatus, string> = {
    FULL: 'full',
    HALF: 'half',
    REST: 'rest'
  }

  // 构建表头 HTML
  const headerCells = [
    '<th>姓名</th>',
    ...days.map(day => `<th class="${day.weekend ? 'weekend' : ''}">${day.day}</th>`),
    '<th class="sum-col">全勤</th>',
    '<th class="sum-col">半天</th>',
    '<th class="sum-col">休息</th>'
  ].join('')
  const headerHtml = `<tr>${headerCells}</tr>`

  // 构建数据行 HTML
  const bodyRowsHtml = employees.map(employee => {
    const nameCell = `<td class="employee-name">${escapeHtml(employee.name)}</td>`
    
    const dayCells = days.map(day => {
      const status = statusOf(employee.id, day.date)
      const symbol = statusSymbols[status]
      const cls = `${statusClasses[status]} ${day.weekend ? 'weekend' : ''} ${day.day === 15 ? 'payday-export' : ''}`
      return `<td class="${cls}">${escapeHtml(symbol)}</td>`
    }).join('')
    
    const fullSum = `<td class="sum-col">${summary[employee.id]?.full ?? 0}</td>`
    const halfSum = `<td class="sum-col">${summary[employee.id]?.half ?? 0}</td>`
    const restSum = `<td class="sum-col">${summary[employee.id]?.rest ?? 0}</td>`
    
    return `<tr>${nameCell}${dayCells}${fullSum}${halfSum}${restSum}</tr>`
  }).join('')

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    table {
      border-collapse: collapse;
      font-family: 'Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei', Tahoma, Geneva, Verdana, sans-serif;
      font-size: 10pt;
    }
    th, td {
      border: 0.5pt solid #cbd5e1;
      padding: 6px 8px;
      text-align: center;
      vertical-align: middle;
      height: 24px;
    }
    th {
      background-color: #f1f5f9;
      font-weight: bold;
      color: #334155;
    }
    .employee-name {
      text-align: left;
      font-weight: bold;
      background-color: #ffffff;
      min-width: 100px;
    }
    .weekend {
      background-color: #f8fafc;
    }
    .full {
      color: #166534;
      background-color: #dcfce7;
    }
    .half {
      color: #92400e;
      background-color: #fef3c7;
    }
    .rest {
      color: #475569;
      background-color: #e2e8f0;
    }
    .sum-col {
      background-color: #f8fafc;
      font-weight: bold;
      color: #334155;
    }
    .payday-export {
      background-color: #ffedd5;
      border-color: #fb923c;
    }
  </style>
</head>
<body>
  <table>
    <thead>
      ${headerHtml}
    </thead>
    <tbody>
      ${bodyRowsHtml}
    </tbody>
  </table>
</body>
</html>`
  return html
}

const EXPORT_TYPES = {
  xls: 'application/vnd.ms-excel;charset=utf-8',
  html: 'text/html;charset=utf-8',
}

export function downloadAttendanceSheet(format: 'xls' | 'html', month: string, html: string) {
  downloadBlob(new Blob([html], { type: EXPORT_TYPES[format] }), `考勤记录-${month}.${format}`)
}

function drawRoundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fill: string,
  stroke?: string,
) {
  context.beginPath()
  context.roundRect(x, y, width, height, radius)
  context.fillStyle = fill
  context.fill()
  if (stroke) {
    context.strokeStyle = stroke
    context.lineWidth = 1
    context.stroke()
  }
}

function fitCanvasText(context: CanvasRenderingContext2D, value: string, maxWidth: number) {
  if (context.measureText(value).width <= maxWidth) return value
  let text = value
  while (text.length > 1 && context.measureText(`${text}…`).width > maxWidth) text = text.slice(0, -1)
  return `${text}…`
}

function canvasMoney(value: number) {
  return `¥${Number(value || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function canvasAdjustment(value: number) {
  if (Math.abs(value) < 0.005) return canvasMoney(0)
  return `${value > 0 ? '+' : '-'}${canvasMoney(Math.abs(value))}`
}

/** 工资汇总画成 PNG（1600 宽，2 倍像素） */
export async function renderSalarySummaryImage({ month, rows, totals, generatedAt }: {
  month: string
  rows: SalaryExportRow[]
  totals: SalaryTotals
  generatedAt: string
}): Promise<Blob> {
  await document.fonts?.ready
  const logicalWidth = 1600
  const padding = 60
  const headerHeight = 116
  const overviewHeight = 104
  const tableHeadHeight = 50
  const rowHeight = 52
  const tableHeight = tableHeadHeight + rows.length * rowHeight + rowHeight
  const logicalHeight = Math.max(900, padding * 2 + headerHeight + overviewHeight + tableHeight + 76)
  const pixelRatio = 2
  const canvas = document.createElement('canvas')
  canvas.width = logicalWidth * pixelRatio
  canvas.height = logicalHeight * pixelRatio
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前环境无法创建图片画布')
  context.scale(pixelRatio, pixelRatio)
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, logicalWidth, logicalHeight)
  context.textBaseline = 'middle'
  context.font = "600 12px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
  context.fillStyle = '#64748b'
  context.fillText('MONTHLY PAYROLL SUMMARY', padding, padding + 5)
  const [year, monthNumber] = month.split('-')
  context.font = "600 24px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
  context.fillStyle = '#172554'
  context.fillText(`${year}年${Number(monthNumber)}月员工工资汇总`, padding, padding + 42)
  context.font = "400 13px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
  context.fillStyle = '#64748b'
  context.fillText('依据本月考勤及工资配置计算 · 半天按 0.5 个休息日统计', padding, padding + 77)
  drawRoundedRect(context, logicalWidth - padding - 168, padding, 168, 70, 9, '#fff7f7', '#fecaca')
  context.textAlign = 'center'
  context.font = "600 14px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
  context.fillStyle = '#b91c1c'
  context.fillText('内部工资资料', logicalWidth - padding - 84, padding + 25)
  context.font = "400 11px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
  context.fillStyle = '#ef4444'
  context.fillText('请妥善保管', logicalWidth - padding - 84, padding + 49)
  context.textAlign = 'left'
  context.strokeStyle = '#1e3a6d'
  context.lineWidth = 3
  context.beginPath()
  context.moveTo(padding, padding + 98)
  context.lineTo(logicalWidth - padding, padding + 98)
  context.stroke()

  const overviewY = padding + headerHeight
  const overviewGap = 12
  const overviewWidth = (logicalWidth - padding * 2 - overviewGap * 3) / 4
  const overviewItems = [
    { label: '员工人数', value: `${rows.length} 人`, note: `已配置 ${totals.configured} 人`, fill: '#f8fafc', stroke: '#dbe4f0', color: '#1e293b' },
    { label: '月工资合计', value: canvasMoney(totals.monthlySalary), note: '调整前基础工资', fill: '#f8fafc', stroke: '#dbe4f0', color: '#1e293b' },
    { label: '考勤补扣', value: `+${canvasMoney(totals.supplement)} / -${canvasMoney(totals.deduction)}`, note: '应休与实际休息差额', fill: '#fffbeb', stroke: '#fde68a', color: '#a16207' },
    { label: '本月应发合计', value: canvasMoney(totals.payable), note: '工资汇总结果', fill: '#eff6ff', stroke: '#bfdbfe', color: '#1d4ed8' },
  ]
  overviewItems.forEach((item, index) => {
    const x = padding + index * (overviewWidth + overviewGap)
    drawRoundedRect(context, x, overviewY, overviewWidth, 82, 8, item.fill, item.stroke)
    context.font = "500 12px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#64748b'
    context.fillText(item.label, x + 14, overviewY + 19)
    context.font = "600 18px 'JetBrains Mono', 'HarmonyOS Sans SC', sans-serif"
    context.fillStyle = item.color
    context.fillText(fitCanvasText(context, item.value, overviewWidth - 28), x + 14, overviewY + 45)
    context.font = "400 10px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#94a3b8'
    context.fillText(item.note, x + 14, overviewY + 67)
  })

  const tableY = overviewY + overviewHeight
  const contentWidth = logicalWidth - padding * 2
  const columns = [
    { label: '序号', width: 55 }, { label: '姓名', width: 190 },
    { label: '月工资', width: 145 }, { label: '全勤', width: 75 }, { label: '半天', width: 75 },
    { label: '休息', width: 75 }, { label: '应休', width: 85 }, { label: '实际休息', width: 105 },
    { label: '日工资', width: 120 }, { label: '考勤补扣', width: 135 }, { label: '应发工资', width: 150 },
  ]
  const columnScale = contentWidth / columns.reduce((sum, column) => sum + column.width, 0)
  const widths = columns.map(column => column.width * columnScale)
  let x = padding
  columns.forEach((column, index) => {
    context.fillStyle = '#254b7d'
    context.fillRect(x, tableY, widths[index], tableHeadHeight)
    context.strokeStyle = '#46678f'
    context.strokeRect(x, tableY, widths[index], tableHeadHeight)
    context.textAlign = 'center'
    context.font = "500 12px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#ffffff'
    context.fillText(column.label, x + widths[index] / 2, tableY + tableHeadHeight / 2)
    x += widths[index]
  })

  rows.forEach((row, rowIndex) => {
    const y = tableY + tableHeadHeight + rowIndex * rowHeight
    const values = [
      String(rowIndex + 1), row.name, canvasMoney(row.monthlySalary),
      formatRestDays(row.fullDays), formatRestDays(row.halfDays), formatRestDays(row.restDays),
      formatRestDays(row.entitledRestDays), formatRestDays(row.actualRestDays), canvasMoney(row.dailySalary),
      canvasAdjustment(row.adjustment), canvasMoney(row.payableSalary),
    ]
    x = padding
    values.forEach((value, columnIndex) => {
      const fill = columnIndex === values.length - 1 ? '#eff6ff' : rowIndex % 2 ? '#f8fafc' : '#ffffff'
      context.fillStyle = fill
      context.fillRect(x, y, widths[columnIndex], rowHeight)
      context.strokeStyle = '#dbe3ec'
      context.strokeRect(x, y, widths[columnIndex], rowHeight)
      context.textAlign = columnIndex === 1 ? 'left' : 'center'
      context.font = `${columnIndex === 1 || columnIndex === values.length - 1 ? '600' : '400'} 12px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif`
      context.fillStyle = columnIndex === values.length - 1
        ? '#1d4ed8'
        : columnIndex === values.length - 2
          ? row.adjustment > 0 ? '#15803d' : row.adjustment < 0 ? '#dc2626' : '#475569'
          : columnIndex === 1 ? '#1e293b' : '#475569'
      const textX = columnIndex === 1 ? x + 12 : x + widths[columnIndex] / 2
      context.fillText(fitCanvasText(context, value, widths[columnIndex] - 18), textX, y + rowHeight / 2)
      x += widths[columnIndex]
    })
  })

  const totalY = tableY + tableHeadHeight + rows.length * rowHeight
  const totalValues = ['合计', '', canvasMoney(totals.monthlySalary), '', '', '', '', '', '', canvasAdjustment(totals.supplement - totals.deduction), canvasMoney(totals.payable)]
  x = padding
  totalValues.forEach((value, columnIndex) => {
    context.fillStyle = '#eef3f8'
    context.fillRect(x, totalY, widths[columnIndex], rowHeight)
    context.strokeStyle = '#cbd5e1'
    context.strokeRect(x, totalY, widths[columnIndex], rowHeight)
    context.textAlign = 'center'
    context.font = "600 12px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = columnIndex === totalValues.length - 1 ? '#1d4ed8' : '#1e3a5f'
    context.fillText(fitCanvasText(context, value, widths[columnIndex] - 16), x + widths[columnIndex] / 2, totalY + rowHeight / 2)
    x += widths[columnIndex]
  })

  const footerY = totalY + rowHeight + 34
  context.textAlign = 'left'
  context.font = "400 11px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
  context.fillStyle = '#94a3b8'
  context.fillText(`生成时间：${generatedAt}`, padding, footerY)
  context.textAlign = 'center'
  context.fillText('计算公式：月工资 + 日工资 ×（应休天数 - 实际休息天数）', logicalWidth / 2, footerY)
  context.textAlign = 'right'
  context.font = "600 11px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
  context.fillStyle = '#b91c1c'
  context.fillText('内部资料 · 请勿外传', logicalWidth - padding, footerY)

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png', 1))
  if (!blob) throw new Error('工资汇总图片生成失败')
  return blob
}

/** 工资汇总画成手机竖版长图（390 宽，3 倍像素）：每名员工一张卡片，从上往下排 */
export async function renderSalarySummaryMobileImage({ month, rows, totals, generatedAt }: {
  month: string
  rows: SalaryExportRow[]
  totals: SalaryTotals
  generatedAt: string
}): Promise<Blob> {
  await document.fonts?.ready
  const font = "'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
  const numberFont = "'JetBrains Mono', 'HarmonyOS Sans SC', sans-serif"
  const logicalWidth = 390
  const padding = 16
  const contentWidth = logicalWidth - padding * 2
  const headerHeight = 120
  const overviewCardHeight = 68
  const overviewGap = 8
  const overviewHeight = overviewCardHeight * 2 + overviewGap + 20
  const sectionTitleHeight = 32
  const cardHeight = 140
  const cardGap = 10
  const totalCardHeight = 100
  const footerHeight = 92
  const logicalHeight = padding + 8 + headerHeight + overviewHeight + sectionTitleHeight
    + rows.length * (cardHeight + cardGap) + 10 + totalCardHeight + footerHeight
  const pixelRatio = 3
  const canvas = document.createElement('canvas')
  canvas.width = logicalWidth * pixelRatio
  canvas.height = logicalHeight * pixelRatio
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前环境无法创建图片画布')
  context.scale(pixelRatio, pixelRatio)
  context.fillStyle = '#f1f5f9'
  context.fillRect(0, 0, logicalWidth, logicalHeight)
  context.textBaseline = 'middle'

  // ── 标题 ──
  let y = padding + 8
  drawRoundedRect(context, padding, y, contentWidth, headerHeight - 12, 10, '#ffffff', '#dbe4f0')
  context.textAlign = 'left'
  context.font = `600 10px ${font}`
  context.fillStyle = '#64748b'
  context.fillText('MONTHLY PAYROLL SUMMARY', padding + 14, y + 20)
  drawRoundedRect(context, padding + contentWidth - 100, y + 10, 86, 20, 10, '#fff7f7', '#fecaca')
  context.textAlign = 'center'
  context.fillStyle = '#b91c1c'
  context.fillText('内部工资资料', padding + contentWidth - 57, y + 20)
  const [year, monthNumber] = month.split('-')
  context.textAlign = 'left'
  context.font = `600 20px ${font}`
  context.fillStyle = '#172554'
  context.fillText(`${year}年${Number(monthNumber)}月员工工资汇总`, padding + 14, y + 50)
  context.font = `400 12px ${font}`
  context.fillStyle = '#64748b'
  context.fillText('依据本月考勤及工资配置计算', padding + 14, y + 76)
  context.fillText('半天按 0.5 个休息日统计', padding + 14, y + 94)
  y += headerHeight

  // ── 概览：2 × 2 ──
  const overviewWidth = (contentWidth - overviewGap) / 2
  const overviewItems = [
    { label: '员工人数', value: `${rows.length} 人`, note: `已配置 ${totals.configured} 人`, fill: '#ffffff', stroke: '#dbe4f0', color: '#1e293b' },
    { label: '月工资合计', value: canvasMoney(totals.monthlySalary), note: '调整前基础工资', fill: '#ffffff', stroke: '#dbe4f0', color: '#1e293b' },
    { label: '考勤补扣', value: canvasAdjustment(totals.supplement - totals.deduction), note: `补 ${canvasMoney(totals.supplement)} / 扣 ${canvasMoney(totals.deduction)}`, fill: '#fffbeb', stroke: '#fde68a', color: '#a16207' },
    { label: '本月应发合计', value: canvasMoney(totals.payable), note: '工资汇总结果', fill: '#eff6ff', stroke: '#bfdbfe', color: '#1d4ed8' },
  ]
  overviewItems.forEach((item, index) => {
    const x = padding + (index % 2) * (overviewWidth + overviewGap)
    const itemY = y + Math.floor(index / 2) * (overviewCardHeight + overviewGap)
    drawRoundedRect(context, x, itemY, overviewWidth, overviewCardHeight, 8, item.fill, item.stroke)
    context.textAlign = 'left'
    context.font = `500 11px ${font}`
    context.fillStyle = '#64748b'
    context.fillText(item.label, x + 12, itemY + 16)
    context.font = `600 15px ${numberFont}`
    context.fillStyle = item.color
    context.fillText(fitCanvasText(context, item.value, overviewWidth - 24), x + 12, itemY + 36)
    context.font = `400 10px ${font}`
    context.fillStyle = '#94a3b8'
    context.fillText(fitCanvasText(context, item.note, overviewWidth - 24), x + 12, itemY + 55)
  })
  y += overviewHeight

  // ── 员工卡片 ──
  context.textAlign = 'left'
  context.font = `600 14px ${font}`
  context.fillStyle = '#1e293b'
  context.fillText(`员工明细（${rows.length} 人）`, padding + 2, y + 12)
  y += sectionTitleHeight

  const cellWidth = (contentWidth - 28) / 3
  rows.forEach((row, rowIndex) => {
    drawRoundedRect(context, padding, y, contentWidth, cardHeight, 10, '#ffffff', '#dbe4f0')
    // 第一行：序号 + 姓名，右侧应发工资
    drawRoundedRect(context, padding + 14, y + 13, 24, 20, 4, '#eff6ff')
    context.textAlign = 'center'
    context.font = `600 11px ${numberFont}`
    context.fillStyle = '#1d4ed8'
    context.fillText(String(rowIndex + 1).padStart(2, '0'), padding + 26, y + 23)
    context.textAlign = 'right'
    context.font = `600 18px ${numberFont}`
    const payable = canvasMoney(row.payableSalary)
    context.fillText(payable, padding + contentWidth - 14, y + 24)
    const payableWidth = context.measureText(payable).width
    context.font = `400 10px ${font}`
    context.fillStyle = '#94a3b8'
    context.fillText('应发', padding + contentWidth - 20 - payableWidth, y + 25)
    context.textAlign = 'left'
    context.font = `600 15px ${font}`
    context.fillStyle = '#1e293b'
    context.fillText(fitCanvasText(context, row.name, contentWidth - 100 - payableWidth), padding + 46, y + 24)
    context.strokeStyle = '#e2e8f0'
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(padding + 14, y + 46)
    context.lineTo(padding + contentWidth - 14, y + 46)
    context.stroke()
    // 明细：3 列 × 2 行
    const cells = [
      { label: '月工资', value: canvasMoney(row.monthlySalary), color: '#334155' },
      { label: '日工资', value: canvasMoney(row.dailySalary), color: '#334155' },
      {
        label: '考勤补扣',
        value: canvasAdjustment(row.adjustment),
        color: row.adjustment > 0 ? '#15803d' : row.adjustment < 0 ? '#dc2626' : '#334155',
      },
      {
        label: '全勤 / 半天 / 休息',
        value: `${formatRestDays(row.fullDays)} / ${formatRestDays(row.halfDays)} / ${formatRestDays(row.restDays)}`,
        color: '#334155',
      },
      { label: '应休天数', value: formatRestDays(row.entitledRestDays), color: '#334155' },
      { label: '实际休息', value: formatRestDays(row.actualRestDays), color: '#334155' },
    ]
    cells.forEach((cell, cellIndex) => {
      const cellX = padding + 14 + (cellIndex % 3) * cellWidth
      const cellY = y + 66 + Math.floor(cellIndex / 3) * 40
      context.font = `400 10px ${font}`
      context.fillStyle = '#94a3b8'
      context.fillText(cell.label, cellX, cellY)
      context.font = `500 13px ${numberFont}`
      context.fillStyle = cell.color
      context.fillText(fitCanvasText(context, cell.value, cellWidth - 6), cellX, cellY + 18)
    })
    y += cardHeight + cardGap
  })

  // ── 合计 ──
  y += 10
  drawRoundedRect(context, padding, y, contentWidth, totalCardHeight, 10, '#254b7d')
  context.textAlign = 'left'
  context.font = `500 12px ${font}`
  context.fillStyle = '#c7d7ee'
  context.fillText('本月应发合计', padding + 16, y + 22)
  context.font = `600 24px ${numberFont}`
  context.fillStyle = '#ffffff'
  context.fillText(fitCanvasText(context, canvasMoney(totals.payable), contentWidth - 32), padding + 16, y + 50)
  context.font = `400 11px ${font}`
  context.fillStyle = '#c7d7ee'
  context.fillText(
    fitCanvasText(context, `月工资合计 ${canvasMoney(totals.monthlySalary)} · 考勤补扣 ${canvasAdjustment(totals.supplement - totals.deduction)}`, contentWidth - 32),
    padding + 16,
    y + 78,
  )
  y += totalCardHeight

  // ── 页脚 ──
  context.textAlign = 'center'
  context.font = `400 10px ${font}`
  context.fillStyle = '#94a3b8'
  context.fillText('计算公式：月工资 + 日工资 ×（应休天数 - 实际休息天数）', logicalWidth / 2, y + 24)
  context.fillText(`生成时间：${generatedAt}`, logicalWidth / 2, y + 42)
  context.font = `600 11px ${font}`
  context.fillStyle = '#b91c1c'
  context.fillText('内部资料 · 请勿外传', logicalWidth / 2, y + 64)

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png', 1))
  if (!blob) throw new Error('工资汇总图片生成失败')
  return blob
}
