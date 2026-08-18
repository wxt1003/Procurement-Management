<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import SalarySummaryPrintSheet from '../components/attendance/SalarySummaryPrintSheet.vue'
import {
  accessAttendanceSalaryConfigs,
  createAttendanceEmployee,
  deleteAttendanceEmployee,
  getAttendanceEmployees,
  getAttendanceRecords,
  getAttendanceSalaryAccessStatus,
  saveAttendanceRecord,
  saveAttendanceSalaryConfig,
  setAttendanceSalaryPassword,
  updateAttendanceEmployee,
} from '../services/attendanceService'
import { todayIso } from '../utils/date'
import { errMsg } from '../utils/errors'
import type { AttendanceEmployee, AttendanceRecord, AttendanceStatus } from '../types'

type SalaryDraft = {
  monthlySalary: number | null
  entitledRestDays: number | null
}

const toast = useToast()
const loading = ref(false)
const savingCell = ref('')
const employees = ref<AttendanceEmployee[]>([])
const records = ref<AttendanceRecord[]>([])
const month = ref(currentMonth())
const employeeDialogVisible = ref(false)
const exportDialogVisible = ref(false)
const editingEmployee = ref<AttendanceEmployee | null>(null)
const employeeForm = reactive({ name: '' })
const salaryPasswordSet = ref(false)
const salaryUnlocked = ref(false)
const salaryAccessDialogVisible = ref(false)
const salaryPasswordInput = ref('')
const salaryPasswordConfirm = ref('')
const salaryAccessError = ref('')
const salaryAccessBusy = ref(false)
const salaryStatusLoading = ref(false)
const salarySessionPassword = ref('')
const salarySavingEmployeeId = ref<number | null>(null)
const salaryDrafts = reactive<Record<number, SalaryDraft>>({})
const salaryExportDialogVisible = ref(false)
const salaryExportingImage = ref(false)
const salaryExportGeneratedAt = ref('')

const statusOrder: AttendanceStatus[] = ['FULL', 'HALF', 'REST']
const statusMeta: Record<AttendanceStatus, { label: string; className: string }> = {
  FULL: { label: '全勤', className: 'full' },
  HALF: { label: '半天', className: 'half' },
  REST: { label: '休息', className: 'rest' },
}

const days = computed(() => {
  const [year, monthIndex] = month.value.split('-').map(Number)
  const count = new Date(year, monthIndex, 0).getDate()
  return Array.from({ length: count }, (_, index) => {
    const day = index + 1
    const date = `${month.value}-${String(day).padStart(2, '0')}`
    const weekday = new Date(`${date}T00:00:00`).getDay()
    return { day, date, weekend: weekday === 0 || weekday === 6 }
  })
})

const recordsByKey = computed(() => {
  const map = new Map<string, AttendanceStatus>()
  for (const row of records.value) map.set(recordKey(row.employeeId, row.date), row.status)
  return map
})

const summary = computed(() => {
  const today = todayIso()
  const result: Record<number, { full: number; half: number; rest: number }> = {}
  for (const employee of employees.value) {
    const counts = { full: 0, half: 0, rest: 0 }
    for (const day of days.value) {
      if (day.date > today) continue
      const status = getCellStatus(employee.id, day.date)
      if (status === 'FULL') counts.full += 1
      else if (status === 'HALF') counts.half += 1
      else counts.rest += 1
    }
    result[employee.id] = counts
  }
  return result
})

const salaryRows = computed(() => employees.value.map(employee => {
  const draft = salaryDrafts[employee.id] ?? { monthlySalary: null, entitledRestDays: null }
  const monthlySalary = Number(draft.monthlySalary || 0)
  const entitledRestDays = Number(draft.entitledRestDays || 0)
  const attendance = summary.value[employee.id] ?? { full: 0, half: 0, rest: 0 }
  const actualRestDays = attendance.rest + attendance.half * 0.5
  const dailySalary = Math.round(monthlySalary / 30)
  const restDayBalance = entitledRestDays - actualRestDays
  const adjustment = roundMoney(dailySalary * restDayBalance)
  const payableSalary = roundMoney(monthlySalary + adjustment)
  return {
    employee,
    draft,
    monthlySalary,
    entitledRestDays,
    actualRestDays,
    dailySalary,
    restDayBalance,
    adjustment,
    payableSalary,
  }
}))

const salaryTotals = computed(() => salaryRows.value.reduce((result, row) => {
  if (row.monthlySalary > 0) result.configured += 1
  result.monthlySalary += row.monthlySalary
  result.payable += row.payableSalary
  if (row.adjustment > 0) result.supplement += row.adjustment
  else result.deduction += Math.abs(row.adjustment)
  return result
}, { configured: 0, monthlySalary: 0, payable: 0, supplement: 0, deduction: 0 }))

const salaryExportRows = computed(() => salaryRows.value.map(row => ({
  employeeId: row.employee.id,
  name: row.employee.name,
  monthlySalary: row.monthlySalary,
  fullDays: summary.value[row.employee.id]?.full ?? 0,
  halfDays: summary.value[row.employee.id]?.half ?? 0,
  restDays: summary.value[row.employee.id]?.rest ?? 0,
  entitledRestDays: row.entitledRestDays,
  actualRestDays: row.actualRestDays,
  dailySalary: row.dailySalary,
  restDayBalance: row.restDayBalance,
  adjustment: row.adjustment,
  payableSalary: row.payableSalary,
})))

async function loadAll() {
  loading.value = true
  try {
    const [employeeRows, recordRows] = await Promise.all([
      getAttendanceEmployees(),
      getAttendanceRecords(month.value),
    ])
    employees.value = employeeRows
    records.value = recordRows
  } catch (error) {
    toast.add({ severity: 'error', summary: '考勤加载失败', detail: errMsg(error), life: 3500 })
  } finally {
    loading.value = false
  }
}

async function loadRecords() {
  loading.value = true
  try {
    records.value = await getAttendanceRecords(month.value)
  } catch (error) {
    toast.add({ severity: 'error', summary: '考勤记录加载失败', detail: errMsg(error), life: 3500 })
  } finally {
    loading.value = false
  }
}

async function handleMonthChange() {
  await loadRecords()
  if (salaryUnlocked.value) await loadSalaryConfigs()
}

function openCreateEmployee() {
  editingEmployee.value = null
  employeeForm.name = ''
  employeeDialogVisible.value = true
}

function openEditEmployee(employee: AttendanceEmployee) {
  editingEmployee.value = employee
  employeeForm.name = employee.name
  employeeDialogVisible.value = true
}

async function saveEmployee() {
  const payload = { name: employeeForm.name.trim() }
  if (!payload.name) {
    toast.add({ severity: 'warn', summary: '请输入姓名', life: 1800 })
    return
  }
  try {
    const saved = editingEmployee.value
      ? await updateAttendanceEmployee(editingEmployee.value.id, payload)
      : await createAttendanceEmployee(payload)
    const index = employees.value.findIndex(row => row.id === saved.id)
    if (index >= 0) employees.value.splice(index, 1, saved)
    else {
      employees.value.push(saved)
      if (salaryUnlocked.value) salaryDrafts[saved.id] = { monthlySalary: null, entitledRestDays: null }
    }
    employeeDialogVisible.value = false
    toast.add({ severity: 'success', summary: editingEmployee.value ? '员工已更新' : '员工已新增', detail: saved.name, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '员工保存失败', detail: errMsg(error), life: 3500 })
  }
}

async function removeEmployee(employee: AttendanceEmployee) {
  if (!window.confirm(`确认删除员工「${employee.name}」？`)) return
  try {
    await deleteAttendanceEmployee(employee.id)
    employees.value = employees.value.filter(row => row.id !== employee.id)
    records.value = records.value.filter(row => row.employeeId !== employee.id)
    delete salaryDrafts[employee.id]
    toast.add({ severity: 'info', summary: '员工已删除', detail: employee.name, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '员工删除失败', detail: errMsg(error), life: 3500 })
  }
}

async function loadSalaryAccessStatus() {
  salaryStatusLoading.value = true
  try {
    const status = await getAttendanceSalaryAccessStatus()
    salaryPasswordSet.value = status.passwordSet
  } catch (error) {
    toast.add({ severity: 'error', summary: '工资访问状态加载失败', detail: errMsg(error), life: 3500 })
  } finally {
    salaryStatusLoading.value = false
  }
}

function openSalaryAccessDialog() {
  salaryPasswordInput.value = ''
  salaryPasswordConfirm.value = ''
  salaryAccessError.value = ''
  salaryAccessDialogVisible.value = true
}

function resetSalaryDrafts(configs: Array<{
  employeeId: number
  monthlySalary: number
  entitledRestDays: number
}>) {
  for (const key of Object.keys(salaryDrafts)) delete salaryDrafts[Number(key)]
  const configByEmployee = new Map(configs.map(config => [config.employeeId, config]))
  for (const employee of employees.value) {
    const config = configByEmployee.get(employee.id)
    salaryDrafts[employee.id] = {
      monthlySalary: config?.monthlySalary ?? null,
      entitledRestDays: config?.entitledRestDays ?? null,
    }
  }
}

async function unlockSalaryWithPassword(password: string) {
  const configs = await accessAttendanceSalaryConfigs(month.value, password)
  salarySessionPassword.value = password
  salaryUnlocked.value = true
  resetSalaryDrafts(configs)
}

async function submitSalaryAccess() {
  salaryAccessError.value = ''
  const password = salaryPasswordInput.value
  if (password.length < 6) {
    salaryAccessError.value = '密码至少需要 6 位'
    return
  }
  if (!salaryPasswordSet.value && password !== salaryPasswordConfirm.value) {
    salaryAccessError.value = '两次输入的密码不一致'
    return
  }

  salaryAccessBusy.value = true
  try {
    if (!salaryPasswordSet.value) {
      await setAttendanceSalaryPassword(password)
      salaryPasswordSet.value = true
    }
    await unlockSalaryWithPassword(password)
    salaryAccessDialogVisible.value = false
    salaryPasswordInput.value = ''
    salaryPasswordConfirm.value = ''
    toast.add({ severity: 'success', summary: '工资计算已解锁', detail: month.value, life: 1800 })
  } catch (error) {
    salaryAccessError.value = errMsg(error)
  } finally {
    salaryAccessBusy.value = false
  }
}

async function loadSalaryConfigs() {
  if (!salarySessionPassword.value) return
  try {
    const configs = await accessAttendanceSalaryConfigs(month.value, salarySessionPassword.value)
    resetSalaryDrafts(configs)
  } catch (error) {
    lockSalaryAccess()
    toast.add({ severity: 'error', summary: '工资配置加载失败', detail: errMsg(error), life: 3500 })
  }
}

function lockSalaryAccess() {
  salaryUnlocked.value = false
  salaryExportDialogVisible.value = false
  salarySessionPassword.value = ''
  for (const key of Object.keys(salaryDrafts)) delete salaryDrafts[Number(key)]
}

async function saveEmployeeSalary(employee: AttendanceEmployee) {
  const draft = salaryDrafts[employee.id]
  if (!draft || !salarySessionPassword.value) return
  const monthlySalary = Number(draft.monthlySalary || 0)
  const entitledRestDays = Number(draft.entitledRestDays || 0)
  if (monthlySalary < 0) {
    toast.add({ severity: 'warn', summary: '月工资不能小于 0', life: 2000 })
    return
  }
  if (entitledRestDays < 0 || entitledRestDays > 31) {
    toast.add({ severity: 'warn', summary: '应休天数必须在 0 到 31 天之间', life: 2200 })
    return
  }

  salarySavingEmployeeId.value = employee.id
  try {
    const saved = await saveAttendanceSalaryConfig({
      employeeId: employee.id,
      month: month.value,
      monthlySalary,
      entitledRestDays,
    }, salarySessionPassword.value)
    salaryDrafts[employee.id] = {
      monthlySalary: saved.monthlySalary,
      entitledRestDays: saved.entitledRestDays,
    }
    toast.add({ severity: 'success', summary: '工资配置已保存', detail: `${employee.name} · ${month.value}`, life: 1800 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '工资配置保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    salarySavingEmployeeId.value = null
  }
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function formatMoney(value: number) {
  return value.toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' })
}

function formatRestDays(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function formatSalaryExportGeneratedAt() {
  return new Date().toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function openSalarySummaryExport() {
  if (!salaryUnlocked.value) {
    toast.add({ severity: 'warn', summary: '请先解锁工资数据', life: 2200 })
    return
  }
  if (!salaryExportRows.value.length) {
    toast.add({ severity: 'warn', summary: '暂无员工工资可汇总', life: 2200 })
    return
  }
  salaryExportGeneratedAt.value = formatSalaryExportGeneratedAt()
  salaryExportDialogVisible.value = true
}

async function printSalarySummaryPdf() {
  if (!salaryUnlocked.value || !salaryExportRows.value.length) return
  salaryExportGeneratedAt.value = formatSalaryExportGeneratedAt()
  await nextTick()
  const previousTitle = document.title
  const cleanup = () => {
    document.body.classList.remove('salary-summary-printing')
    document.title = previousTitle
  }
  document.body.classList.add('salary-summary-printing')
  document.title = `工资汇总-${month.value}`
  window.addEventListener('afterprint', cleanup, { once: true })
  window.print()
  window.setTimeout(cleanup, 1200)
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

async function exportSalarySummaryImage() {
  if (!salaryUnlocked.value || !salaryExportRows.value.length || salaryExportingImage.value) return
  salaryExportingImage.value = true
  salaryExportGeneratedAt.value = formatSalaryExportGeneratedAt()
  try {
    await document.fonts?.ready
    const logicalWidth = 1600
    const padding = 60
    const headerHeight = 116
    const overviewHeight = 104
    const tableHeadHeight = 50
    const rowHeight = 52
    const tableHeight = tableHeadHeight + salaryExportRows.value.length * rowHeight + rowHeight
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
    context.font = "600 12px 'PingFang SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#64748b'
    context.fillText('MONTHLY PAYROLL SUMMARY', padding, padding + 5)
    const [year, monthNumber] = month.value.split('-')
    context.font = "600 24px 'PingFang SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#172554'
    context.fillText(`${year}年${Number(monthNumber)}月员工工资汇总`, padding, padding + 42)
    context.font = "400 13px 'PingFang SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#64748b'
    context.fillText('依据本月考勤及工资配置计算 · 半天按 0.5 个休息日统计', padding, padding + 77)
    drawRoundedRect(context, logicalWidth - padding - 168, padding, 168, 70, 9, '#fff7f7', '#fecaca')
    context.textAlign = 'center'
    context.font = "600 14px 'PingFang SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#b91c1c'
    context.fillText('内部工资资料', logicalWidth - padding - 84, padding + 25)
    context.font = "400 11px 'PingFang SC', 'Microsoft YaHei', sans-serif"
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
      { label: '员工人数', value: `${salaryExportRows.value.length} 人`, note: `已配置 ${salaryTotals.value.configured} 人`, fill: '#f8fafc', stroke: '#dbe4f0', color: '#1e293b' },
      { label: '月工资合计', value: canvasMoney(salaryTotals.value.monthlySalary), note: '调整前基础工资', fill: '#f8fafc', stroke: '#dbe4f0', color: '#1e293b' },
      { label: '考勤补扣', value: `+${canvasMoney(salaryTotals.value.supplement)} / -${canvasMoney(salaryTotals.value.deduction)}`, note: '应休与实际休息差额', fill: '#fffbeb', stroke: '#fde68a', color: '#a16207' },
      { label: '本月应发合计', value: canvasMoney(salaryTotals.value.payable), note: '工资汇总结果', fill: '#eff6ff', stroke: '#bfdbfe', color: '#1d4ed8' },
    ]
    overviewItems.forEach((item, index) => {
      const x = padding + index * (overviewWidth + overviewGap)
      drawRoundedRect(context, x, overviewY, overviewWidth, 82, 8, item.fill, item.stroke)
      context.font = "500 12px 'PingFang SC', 'Microsoft YaHei', sans-serif"
      context.fillStyle = '#64748b'
      context.fillText(item.label, x + 14, overviewY + 19)
      context.font = "600 18px 'JetBrains Mono', 'PingFang SC', sans-serif"
      context.fillStyle = item.color
      context.fillText(fitCanvasText(context, item.value, overviewWidth - 28), x + 14, overviewY + 45)
      context.font = "400 10px 'PingFang SC', 'Microsoft YaHei', sans-serif"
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
      context.font = "500 12px 'PingFang SC', 'Microsoft YaHei', sans-serif"
      context.fillStyle = '#ffffff'
      context.fillText(column.label, x + widths[index] / 2, tableY + tableHeadHeight / 2)
      x += widths[index]
    })

    salaryExportRows.value.forEach((row, rowIndex) => {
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
        context.font = `${columnIndex === 1 || columnIndex === values.length - 1 ? '600' : '400'} 12px 'PingFang SC', 'Microsoft YaHei', sans-serif`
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

    const totalY = tableY + tableHeadHeight + salaryExportRows.value.length * rowHeight
    const totalValues = ['合计', '', canvasMoney(salaryTotals.value.monthlySalary), '', '', '', '', '', '', canvasAdjustment(salaryTotals.value.supplement - salaryTotals.value.deduction), canvasMoney(salaryTotals.value.payable)]
    x = padding
    totalValues.forEach((value, columnIndex) => {
      context.fillStyle = '#eef3f8'
      context.fillRect(x, totalY, widths[columnIndex], rowHeight)
      context.strokeStyle = '#cbd5e1'
      context.strokeRect(x, totalY, widths[columnIndex], rowHeight)
      context.textAlign = 'center'
      context.font = "600 12px 'PingFang SC', 'Microsoft YaHei', sans-serif"
      context.fillStyle = columnIndex === totalValues.length - 1 ? '#1d4ed8' : '#1e3a5f'
      context.fillText(fitCanvasText(context, value, widths[columnIndex] - 16), x + widths[columnIndex] / 2, totalY + rowHeight / 2)
      x += widths[columnIndex]
    })

    const footerY = totalY + rowHeight + 34
    context.textAlign = 'left'
    context.font = "400 11px 'PingFang SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#94a3b8'
    context.fillText(`生成时间：${salaryExportGeneratedAt.value}`, padding, footerY)
    context.textAlign = 'center'
    context.fillText('计算公式：月工资 + 日工资 ×（应休天数 - 实际休息天数）', logicalWidth / 2, footerY)
    context.textAlign = 'right'
    context.font = "600 11px 'PingFang SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#b91c1c'
    context.fillText('内部资料 · 请勿外传', logicalWidth - padding, footerY)

    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png', 1))
    if (!blob) throw new Error('工资汇总图片生成失败')
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `工资汇总-${month.value}.png`
    link.click()
    URL.revokeObjectURL(url)
    toast.add({ severity: 'success', summary: '工资汇总图片已生成', detail: `${salaryExportRows.value.length} 名员工`, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '工资汇总图片生成失败', detail: errMsg(error), life: 3500 })
  } finally {
    salaryExportingImage.value = false
  }
}

function getCellStatus(employeeId: number, date: string): AttendanceStatus {
  return recordsByKey.value.get(recordKey(employeeId, date)) ?? 'FULL'
}

function isFutureDate(date: string) {
  return date > todayIso()
}

async function toggleCell(employee: AttendanceEmployee, date: string) {
  if (isFutureDate(date)) return
  const key = recordKey(employee.id, date)
  const current = getCellStatus(employee.id, date)
  const next = statusOrder[(statusOrder.indexOf(current) + 1) % statusOrder.length]
  savingCell.value = key
  try {
    const saved = await saveAttendanceRecord({ employeeId: employee.id, date, status: next })
    const index = records.value.findIndex(row => row.employeeId === employee.id && row.date === date)
    if (index >= 0) records.value.splice(index, 1, saved)
    else records.value.push(saved)
  } catch (error) {
    toast.add({ severity: 'error', summary: '考勤保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    savingCell.value = ''
  }
}

function exportExcel() {
  exportDialogVisible.value = true
}

function doExport(format: 'xls' | 'html') {
  exportDialogVisible.value = false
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
    ...days.value.map(day => `<th class="${day.weekend ? 'weekend' : ''}">${day.day}</th>`),
    '<th class="sum-col">全勤</th>',
    '<th class="sum-col">半天</th>',
    '<th class="sum-col">休息</th>'
  ].join('')
  const headerHtml = `<tr>${headerCells}</tr>`

  // 构建数据行 HTML
  const bodyRowsHtml = employees.value.map(employee => {
    const nameCell = `<td class="employee-name">${escapeHtml(employee.name)}</td>`
    
    const dayCells = days.value.map(day => {
      const status = getCellStatus(employee.id, day.date)
      const symbol = statusSymbols[status]
      const cls = `${statusClasses[status]} ${day.weekend ? 'weekend' : ''} ${day.day === 15 ? 'payday-export' : ''}`
      return `<td class="${cls}">${escapeHtml(symbol)}</td>`
    }).join('')
    
    const fullSum = `<td class="sum-col">${summary.value[employee.id]?.full ?? 0}</td>`
    const halfSum = `<td class="sum-col">${summary.value[employee.id]?.half ?? 0}</td>`
    const restSum = `<td class="sum-col">${summary.value[employee.id]?.rest ?? 0}</td>`
    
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

  const typeMap = {
    xls: 'application/vnd.ms-excel;charset=utf-8',
    html: 'text/html;charset=utf-8'
  }
  const blob = new Blob([html], { type: typeMap[format] })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `考勤记录-${month.value}.${format}`
  link.click()
  URL.revokeObjectURL(url)
}

function recordKey(employeeId: number, date: string) {
  return `${employeeId}:${date}`
}

function currentMonth() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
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

onMounted(() => {
  void Promise.all([loadAll(), loadSalaryAccessStatus()])
})
</script>

<template>
  <div class="attendance-page">
    <header class="attendance-header">
      <div>
        <h1>考勤管理</h1>
        <p>按月维护员工每日考勤，点击日期方块切换全勤、半天、休息</p>
      </div>
      <div class="header-actions">
        <input v-model="month" type="month" class="month-input" @change="handleMonthChange" />
        <Button icon="ti ti-download" label="导出" severity="secondary" outlined @click="exportExcel" />
        <Button icon="ti ti-user-plus" label="新增员工" @click="openCreateEmployee" />
      </div>
    </header>

    <section class="attendance-legend">
      <span v-for="meta in statusMeta" :key="meta.label" :class="['legend-pill', meta.className]">{{ meta.label }}</span>
      <span class="legend-count">{{ employees.length }} 名员工 · {{ days.length }} 天</span>
    </section>

    <section class="attendance-sheet" :class="{ loading }">
      <table>
        <thead>
          <tr>
            <th class="employee-col">姓名</th>
            <th v-for="day in days" :key="day.date" class="day-head" :class="{ weekend: day.weekend, payday: day.day === 15 }">
              <span>{{ day.day }}</span>
            </th>
            <th class="sum-col">全</th>
            <th class="sum-col">半</th>
            <th class="sum-col">休</th>
            <th class="action-col"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="employees.length === 0">
            <td class="empty-cell" :colspan="days.length + 5">暂无员工，先新增员工后开始登记考勤</td>
          </tr>
          <tr v-for="employee in employees" :key="employee.id">
            <th class="employee-col">
              <button type="button" class="employee-name" @click="openEditEmployee(employee)">
                <strong>{{ employee.name }}</strong>
              </button>
            </th>
            <td v-for="day in days" :key="`${employee.id}-${day.date}`" class="day-cell" :class="{ weekend: day.weekend, payday: day.day === 15 }">
              <button
                type="button"
                class="status-cell"
                :class="[isFutureDate(day.date) ? 'future' : statusMeta[getCellStatus(employee.id, day.date)].className, { saving: savingCell === recordKey(employee.id, day.date) }]"
                :title="isFutureDate(day.date) ? `${employee.name} ${day.date} 未到日期` : `${employee.name} ${day.date} ${statusMeta[getCellStatus(employee.id, day.date)].label}`"
                :aria-label="isFutureDate(day.date) ? `${employee.name} ${day.date} 未到日期` : `${employee.name} ${day.date} ${statusMeta[getCellStatus(employee.id, day.date)].label}`"
                :disabled="isFutureDate(day.date)"
                @click="toggleCell(employee, day.date)"
              ></button>
            </td>
            <td class="sum-col">{{ summary[employee.id]?.full ?? 0 }}</td>
            <td class="sum-col">{{ summary[employee.id]?.half ?? 0 }}</td>
            <td class="sum-col">{{ summary[employee.id]?.rest ?? 0 }}</td>
            <td class="action-col">
              <button type="button" class="row-action" title="编辑" @click="openEditEmployee(employee)"><i class="ti ti-edit"></i></button>
              <button type="button" class="row-action danger" title="删除" @click="removeEmployee(employee)"><i class="ti ti-trash"></i></button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="salary-calculator">
      <header class="salary-section-header">
        <div class="salary-section-title">
          <span class="salary-section-icon"><i class="ti ti-cash-banknote"></i></span>
          <div>
            <h2>工资计算</h2>
            <p>{{ month }} · 根据本月考勤中的休息与半天记录实时计算</p>
          </div>
        </div>
        <div v-if="salaryUnlocked" class="salary-header-actions">
          <Button
            label="工资条汇总"
            icon="ti ti-file-export"
            size="small"
            @click="openSalarySummaryExport"
          />
          <Button
            label="锁定工资"
            icon="ti ti-lock"
            severity="secondary"
            outlined
            size="small"
            @click="lockSalaryAccess"
          />
        </div>
      </header>

      <div v-if="!salaryUnlocked" class="salary-locked-panel">
        <span class="salary-lock-icon"><i class="ti ti-lock"></i></span>
        <div>
          <strong>工资数据已设置访问保护</strong>
          <p>{{ salaryPasswordSet ? '输入工资访问密码后，才能查看和修改员工工资。' : '首次使用请设置工资访问密码，密码设置后才能进入。' }}</p>
        </div>
        <Button
          :label="salaryStatusLoading || loading ? '正在检查…' : salaryPasswordSet ? '输入密码查看' : '设置访问密码'"
          :icon="salaryPasswordSet ? 'ti ti-key' : 'ti ti-lock-plus'"
          :loading="salaryStatusLoading || loading"
          :disabled="salaryStatusLoading || loading"
          @click="openSalaryAccessDialog"
        />
      </div>

      <template v-else>
        <div class="salary-formula-note">
          <i class="ti ti-calculator"></i>
          <span>本月应发工资 = 月到手工资 + 四舍五入（月工资 ÷ 30）×（应休天数 − 实际休息天数）</span>
          <small>半天按 0.5 个休息日计算</small>
        </div>

        <div class="salary-overview">
          <article>
            <span>已配置员工</span>
            <strong>{{ salaryTotals.configured }}<small> / {{ employees.length }} 人</small></strong>
          </article>
          <article class="salary-overview-payable">
            <span>预计应发合计</span>
            <strong>{{ formatMoney(salaryTotals.payable) }}</strong>
          </article>
          <article class="salary-overview-supplement">
            <span>休息余额补发</span>
            <strong>+{{ formatMoney(salaryTotals.supplement) }}</strong>
          </article>
          <article class="salary-overview-deduction">
            <span>超休扣除</span>
            <strong>-{{ formatMoney(salaryTotals.deduction) }}</strong>
          </article>
        </div>

        <div v-if="employees.length === 0" class="salary-empty">
          <i class="ti ti-users-minus"></i>
          <span>暂无员工，请先在上方新增员工</span>
        </div>

        <div v-else class="salary-card-grid">
          <article v-for="row in salaryRows" :key="row.employee.id" class="salary-card">
            <header class="salary-card-header">
              <span class="salary-avatar">{{ row.employee.name.slice(0, 1) }}</span>
              <div>
                <strong>{{ row.employee.name }}</strong>
                <small>{{ row.employee.employeeNo || `${month} 工资` }}</small>
              </div>
              <span
                class="salary-balance-pill"
                :class="{ supplement: row.restDayBalance > 0, deduction: row.restDayBalance < 0 }"
              >
                {{ row.restDayBalance > 0
                  ? `剩余 ${formatRestDays(row.restDayBalance)} 天`
                  : row.restDayBalance < 0
                    ? `多休 ${formatRestDays(Math.abs(row.restDayBalance))} 天`
                    : '休息刚好' }}
              </span>
            </header>

            <div class="salary-input-grid">
              <label>
                <span>月到手工资</span>
                <InputNumber
                  v-model="row.draft.monthlySalary"
                  mode="currency"
                  currency="CNY"
                  locale="zh-CN"
                  :min="0"
                  :min-fraction-digits="2"
                  :max-fraction-digits="2"
                  placeholder="请输入月工资"
                />
              </label>
              <label>
                <span>每月应休天数</span>
                <InputNumber
                  v-model="row.draft.entitledRestDays"
                  :min="0"
                  :max="31"
                  :step="0.5"
                  :min-fraction-digits="0"
                  :max-fraction-digits="1"
                  suffix=" 天"
                  placeholder="请输入应休天数"
                />
              </label>
            </div>

            <div class="salary-calculation-grid">
              <div>
                <span>实际休息</span>
                <strong>{{ formatRestDays(row.actualRestDays) }} 天</strong>
                <small>休息 {{ summary[row.employee.id]?.rest ?? 0 }} 天 · 半天 {{ summary[row.employee.id]?.half ?? 0 }} 次</small>
              </div>
              <div>
                <span>四舍五入日工资</span>
                <strong>{{ formatMoney(row.dailySalary) }}</strong>
                <small>{{ formatMoney(row.monthlySalary) }} ÷ 30</small>
              </div>
              <div :class="row.adjustment >= 0 ? 'is-supplement' : 'is-deduction'">
                <span>{{ row.adjustment >= 0 ? '补发金额' : '扣除金额' }}</span>
                <strong>{{ row.adjustment >= 0 ? '+' : '-' }}{{ formatMoney(Math.abs(row.adjustment)) }}</strong>
                <small>日工资 × {{ formatRestDays(Math.abs(row.restDayBalance)) }} 天</small>
              </div>
            </div>

            <footer class="salary-card-footer">
              <div>
                <span>本月应发工资</span>
                <strong>{{ formatMoney(row.payableSalary) }}</strong>
              </div>
              <Button
                label="保存配置"
                icon="ti ti-device-floppy"
                size="small"
                :loading="salarySavingEmployeeId === row.employee.id"
                :disabled="salarySavingEmployeeId !== null && salarySavingEmployeeId !== row.employee.id"
                @click="saveEmployeeSalary(row.employee)"
              />
            </footer>
          </article>
        </div>
      </template>
    </section>

    <Dialog v-model:visible="employeeDialogVisible" modal :draggable="false" :style="{ width: '420px', maxWidth: 'calc(100vw - 28px)' }">
      <template #header>
        <div class="employee-dialog-title">
          <i :class="editingEmployee ? 'ti ti-edit' : 'ti ti-user-plus'"></i>
          <span>{{ editingEmployee ? '编辑员工' : '新增员工' }}</span>
        </div>
      </template>
      <div class="employee-form">
        <label>
          <span>姓名 <b>*</b></span>
          <InputText v-model="employeeForm.name" autofocus placeholder="员工姓名" @keyup.enter="saveEmployee" />
        </label>
      </div>
      <template #footer>
        <Button label="取消" severity="secondary" text @click="employeeDialogVisible = false" />
        <Button label="保存" icon="ti ti-device-floppy" @click="saveEmployee" />
      </template>
    </Dialog>

    <Dialog
      v-model:visible="salaryAccessDialogVisible"
      modal
      :draggable="false"
      :dismissable-mask="!salaryAccessBusy"
      :closable="!salaryAccessBusy"
      :style="{ width: '430px', maxWidth: 'calc(100vw - 28px)' }"
      class="salary-access-dialog"
    >
      <template #header>
        <div class="employee-dialog-title salary-dialog-title">
          <i :class="salaryPasswordSet ? 'ti ti-key' : 'ti ti-lock-plus'"></i>
          <span>{{ salaryPasswordSet ? '访问工资计算' : '设置工资访问密码' }}</span>
        </div>
      </template>
      <div class="salary-password-form">
        <p>
          {{ salaryPasswordSet
            ? '工资属于敏感数据，请输入访问密码。关闭页面或点击“锁定工资”后需要重新输入。'
            : '首次使用需要设置独立的工资访问密码，密码至少 6 位。' }}
        </p>
        <label>
          <span>{{ salaryPasswordSet ? '访问密码' : '新密码' }}</span>
          <InputText
            v-model="salaryPasswordInput"
            type="password"
            autofocus
            autocomplete="off"
            placeholder="请输入密码"
            @keyup.enter="submitSalaryAccess"
          />
        </label>
        <label v-if="!salaryPasswordSet">
          <span>确认密码</span>
          <InputText
            v-model="salaryPasswordConfirm"
            type="password"
            autocomplete="off"
            placeholder="请再次输入密码"
            @keyup.enter="submitSalaryAccess"
          />
        </label>
        <small v-if="salaryAccessError" class="salary-access-error"><i class="ti ti-alert-circle"></i>{{ salaryAccessError }}</small>
      </div>
      <template #footer>
        <Button label="取消" severity="secondary" text :disabled="salaryAccessBusy" @click="salaryAccessDialogVisible = false" />
        <Button
          :label="salaryPasswordSet ? '解锁查看' : '设置并进入'"
          :icon="salaryPasswordSet ? 'ti ti-lock-open' : 'ti ti-check'"
          :loading="salaryAccessBusy"
          @click="submitSalaryAccess"
        />
      </template>
    </Dialog>

    <Dialog
      v-model:visible="salaryExportDialogVisible"
      modal
      :draggable="false"
      :style="{ width: '94vw', maxWidth: '1440px' }"
      class="salary-export-dialog"
    >
      <template #header>
        <div class="employee-dialog-title salary-export-dialog-title">
          <i class="ti ti-report-money"></i>
          <div>
            <span>工资条汇总预览</span>
            <small>{{ month }} · {{ salaryExportRows.length }} 名员工 · 当前页面计算结果</small>
          </div>
        </div>
      </template>
      <div class="salary-export-preview-stage">
        <SalarySummaryPrintSheet
          :month="month"
          :rows="salaryExportRows"
          :totals="salaryTotals"
          :generated-at="salaryExportGeneratedAt"
          preview
        />
      </div>
      <template #footer>
        <span class="salary-export-security-note"><i class="ti ti-lock"></i>工资属于敏感数据，请妥善保存导出文件</span>
        <Button label="关闭" severity="secondary" outlined @click="salaryExportDialogVisible = false" />
        <Button
          label="导出图片"
          icon="ti ti-photo-down"
          severity="secondary"
          outlined
          :loading="salaryExportingImage"
          @click="exportSalarySummaryImage"
        />
        <Button label="生成 PDF" icon="ti ti-file-type-pdf" @click="printSalarySummaryPdf" />
      </template>
    </Dialog>

    <SalarySummaryPrintSheet
      v-if="salaryUnlocked"
      :month="month"
      :rows="salaryExportRows"
      :totals="salaryTotals"
      :generated-at="salaryExportGeneratedAt"
      print-target
    />

    <Dialog v-model:visible="exportDialogVisible" modal :draggable="false" :style="{ width: '380px', maxWidth: 'calc(100vw - 28px)' }">
      <template #header>
        <div class="employee-dialog-title">
          <i class="ti ti-download"></i>
          <span>选择导出格式</span>
        </div>
      </template>
      <div style="padding: 4px 0 10px; line-height: 1.6; color: #475569; font-size: 13px;">
        请选择需要导出的文件格式：
        <ul style="margin: 8px 0 0; padding-left: 18px; color: #64748b; font-size: 12px; display: grid; gap: 4px;">
          <li><b>Excel 格式 (.xls)</b>：带考勤配色样式。部分 Excel 软件打开时会有兼容性安全提示，选择“是”即可正常查看。</li>
          <li><b>网页格式 (.html)</b>：带考勤配色样式。可直接使用浏览器双击打开、打印，没有任何安全提示。</li>
        </ul>
      </div>
      <template #footer>
        <Button label="导出为 Excel" icon="ti ti-file-spreadsheet" @click="doExport('xls')" />
        <Button label="导出为网页" icon="ti ti-brand-html5" severity="secondary" outlined @click="doExport('html')" />
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.attendance-page {
  height: 100%;
  overflow: auto;
  padding: 20px 22px 28px;
  background: var(--color-canvas, #f8f6f0);
  color: var(--color-ink, #201515);
  font-family: var(--font-sans);
}
.attendance-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}
.attendance-header h1 {
  margin: 0;
  font-size: 21px;
  font-weight: 600;
  color: var(--color-ink, #201515);
}
.attendance-header p {
  margin: 6px 0 0;
  color: var(--color-body-mid, #525252);
  font-size: 13px;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.month-input {
  height: 36px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 6px);
  padding: 0 10px;
  color: var(--color-ink, #201515);
  background: #fff;
  font-weight: 600;
  font-family: inherit;
}
.attendance-legend {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.legend-pill {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-sm, 4px);
  font-size: 12px;
  font-weight: 600;
}
.legend-count {
  margin-left: auto;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  font-weight: 600;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.attendance-sheet {
  overflow: auto;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  background: #fff;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
}
.attendance-sheet.loading {
  opacity: .65;
}
table {
  width: max-content;
  min-width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 13px;
}
th,
td {
  border-right: 1px solid var(--color-border-subtle, #eae5d9);
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
  text-align: center;
}
thead th {
  position: sticky;
  top: 0;
  z-index: 3;
  height: 38px;
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--text-secondary, #525866);
  font-size: 12px;
  font-weight: 500;
}
.employee-col {
  position: sticky;
  left: 0;
  z-index: 4;
  width: 132px;
  min-width: 132px;
  background: #fff;
  text-align: left;
}
thead .employee-col {
  z-index: 5;
  background: var(--color-canvas-soft, #f4efe9);
  padding-left: 14px;
}
.employee-name {
  width: 100%;
  min-height: 42px;
  display: flex;
  align-items: center;
  border: 0;
  padding: 7px 12px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}
.employee-name strong {
  color: var(--color-ink, #201515);
  font-size: 13px;
  font-weight: 600;
}
.day-head {
  width: 34px;
  min-width: 34px;
}
.day-head span {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  width: 24px;
  height: 24px;
  border-radius: var(--radius-sm, 4px);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.weekend {
  background: var(--color-canvas-soft, #f4efe9);
}
.day-cell {
  width: 34px;
  min-width: 34px;
  height: 42px;
}
.day-cell.payday {
  background: var(--color-primary-soft, #fff3ec);
}
.status-cell {
  width: 25px;
  height: 25px;
  display: inline-block;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 4px);
  padding: 0;
  cursor: pointer;
  font-size: 0;
  color: transparent;
  transition: all .12s ease;
}
.status-cell.saving {
  outline: 2px solid var(--color-primary, #ff4f00);
}
.status-cell.future {
  background: #ffffff;
  border-color: var(--color-border-subtle, #eae5d9);
  cursor: default;
}
.full {
  background: var(--status-success-bg, #f0fdf4);
  border-color: var(--status-success-border, #bbf7d0);
  color: var(--status-success-text, #14532d);
}
.half {
  background: var(--status-warning-bg, #fef8eb);
  border-color: var(--status-warning-border, #f9e2af);
  color: var(--status-warning-text, #b06000);
}
.rest {
  background: var(--color-canvas-soft, #f4efe9);
  border-color: var(--color-mute, #d8d3c5);
  color: var(--color-body-mid, #525252);
}
.sum-col {
  width: 42px;
  min-width: 42px;
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--text-primary, #272835);
  font-weight: 600;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}
.action-col {
  width: 74px;
  min-width: 74px;
  background: #fff;
}
.row-action {
  width: 26px;
  height: 26px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-sm, 4px);
  margin: 0 2px;
  background: #fff;
  color: var(--color-body, #383838);
  cursor: pointer;
}
.row-action.danger {
  color: var(--status-danger-solid, #dc2626);
}
.row-action:hover {
  border-color: var(--color-primary, #ff4f00);
  color: var(--color-primary, #ff4f00);
}
.empty-cell {
  height: 120px;
  color: var(--color-body-mid, #525252);
  font-weight: 400;
}
.employee-dialog-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary, #272835);
}
.employee-form {
  display: grid;
  gap: 14px;
  padding-top: 4px;
}
.employee-form label {
  display: grid;
  gap: 6px;
  color: var(--color-body, #383838);
  font-size: 13px;
  font-weight: 600;
}
.employee-form b {
  color: var(--status-danger-solid, #dc2626);
}
.employee-form :deep(.p-inputtext) {
  width: 100%;
  font-family: inherit;
}
.salary-calculator {
  margin-top: 18px;
  padding: 18px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  background: #fff;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
}
.salary-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}
.salary-section-title {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}
.salary-section-icon {
  width: 42px;
  height: 42px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  border-radius: var(--radius-md, 8px);
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
}
.salary-section-icon i { font-size: 21px; }
.salary-section-title h2 {
  margin: 0;
  color: var(--color-ink, #201515);
  font-size: 18px;
  font-weight: 600;
}
.salary-section-title p {
  margin: 4px 0 0;
  color: var(--color-body-mid, #525252);
  font-size: 13px;
}
.salary-header-actions { display: flex; align-items: center; gap: 8px; }
.salary-export-dialog-title { align-items: center; }
.salary-export-dialog-title > div { display: flex; flex-direction: column; gap: 2px; }
.salary-export-dialog-title small { color: var(--color-body-mid, #525252); font-size: 12px; font-weight: 400; }
.salary-export-preview-stage { min-height: 100%; padding: 8px 0 28px; }
.salary-export-security-note { display: inline-flex; align-items: center; gap: 5px; margin-right: auto; color: var(--status-warning-text, #b06000); font-size: 12px; font-weight: 600; }
.salary-export-security-note i { font-size: 13px; }
:global(.salary-export-dialog.p-dialog) { height: 92vh; }
:global(.salary-export-dialog .p-dialog-header) { flex: 0 0 auto; padding: 15px 20px; border-bottom: 1px solid var(--color-mute, #d8d3c5); background: var(--color-canvas-soft, #f4efe9); }
:global(.salary-export-dialog .p-dialog-content) { flex: 1; padding: 18px 24px; background: var(--color-canvas, #f8f6f0); }
:global(.salary-export-dialog .p-dialog-footer) { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; padding: 12px 20px; border-top: 1px solid var(--color-mute, #d8d3c5); background: #fff; }
.salary-locked-panel {
  min-height: 132px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: 22px 24px;
  border: 1px dashed var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  background: var(--color-canvas-soft, #f4efe9);
}
.salary-lock-icon {
  width: 48px;
  height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: 12px;
  background: #fff;
  color: var(--color-body, #383838);
  box-shadow: var(--shadow-card);
}
.salary-lock-icon i { font-size: 22px; }
.salary-locked-panel strong { color: var(--text-primary, #272835); font-size: 14px; font-weight: 600; }
.salary-locked-panel p { margin: 5px 0 0; color: var(--text-secondary, #525866); font-size: 13px; line-height: 1.6; }
.salary-formula-note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border: 1px solid var(--status-info-border);
  border-radius: 8px;
  background: var(--status-info-bg);
  color: var(--status-info-text);
  font-size: 13px;
}
.salary-formula-note i { font-size: 16px; }
.salary-formula-note span { min-width: 0; font-weight: 600; }
.salary-formula-note small { margin-left: auto; color: var(--color-body-mid, #525252); white-space: nowrap; }
.salary-overview {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.salary-overview article {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 12px 14px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: 9px;
  background: var(--color-canvas-soft, #f4efe9);
}
.salary-overview span { color: var(--text-secondary, #525866); font-size: 12px; }
.salary-overview strong {
  overflow: hidden;
  color: var(--text-primary, #272835);
  font-size: 18px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}
.salary-overview strong small { color: var(--text-secondary, #525866); font-size: 12px; font-weight: 400; }
.salary-overview .salary-overview-payable { border-color: var(--status-info-border); background: var(--status-info-bg); }
.salary-overview .salary-overview-payable strong { color: var(--status-info-text); }
.salary-overview .salary-overview-supplement { border-color: var(--status-success-border); background: var(--status-success-bg); }
.salary-overview .salary-overview-supplement strong { color: var(--status-success-text); }
.salary-overview .salary-overview-deduction { border-color: var(--status-danger-border); background: var(--status-danger-bg); }
.salary-overview .salary-overview-deduction strong { color: var(--status-danger-text); }
.salary-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(410px, 1fr));
  gap: 12px;
}
.salary-card {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: 10px;
  background: #fff;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.salary-card:hover { border-color: var(--color-primary, #ff4f00); box-shadow: 0 10px 24px rgba(255, 79, 0, .07); }
.salary-card-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 14px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
  background: var(--color-canvas-soft, #f4efe9);
}
.salary-avatar {
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  border-radius: 9px;
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
  font-size: 13px;
  font-weight: 600;
}
.salary-card-header > div { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.salary-card-header > div strong { color: var(--text-primary, #272835); font-size: 14px; font-weight: 600; }
.salary-card-header > div small { color: var(--text-secondary, #525866); font-size: 12px; }
.salary-balance-pill {
  margin-left: auto;
  padding: 3px 8px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: 999px;
  background: #fff;
  color: var(--text-primary, #272835);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
.salary-balance-pill.supplement { border-color: var(--status-success-border); background: var(--status-success-bg); color: var(--status-success-text); }
.salary-balance-pill.deduction { border-color: var(--status-danger-border); background: var(--status-danger-bg); color: var(--status-danger-text); }
.salary-input-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, .75fr);
  gap: 10px;
  padding: 13px 14px 12px;
}
.salary-input-grid label { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.salary-input-grid label > span { color: var(--text-secondary, #525866); font-size: 12px; font-weight: 500; }
.salary-input-grid :deep(.p-inputnumber),
.salary-input-grid :deep(.p-inputnumber-input) { width: 100%; }
.salary-input-grid :deep(.p-inputnumber-input) {
  height: 36px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: 7px;
  font-size: 13px;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}
.salary-calculation-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0 14px 12px;
  border: 1px solid var(--color-border-subtle, #eae5d9);
  border-radius: 8px;
  background: var(--color-canvas-soft, #f4efe9);
}
.salary-calculation-grid > div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px;
  border-right: 1px solid var(--color-border-subtle, #eae5d9);
}
.salary-calculation-grid > div:last-child { border-right: 0; }
.salary-calculation-grid span { color: var(--text-secondary, #525866); font-size: 12px; }
.salary-calculation-grid strong { color: var(--text-primary, #272835); font-size: 13px; font-weight: 600; font-family: var(--font-number); font-variant-numeric: tabular-nums; }
.salary-calculation-grid small { overflow: hidden; color: var(--color-body-mid, #525252); font-size: 9.5px; text-overflow: ellipsis; white-space: nowrap; }
.salary-calculation-grid .is-supplement strong { color: var(--status-success-text); }
.salary-calculation-grid .is-deduction strong { color: var(--status-danger-text); }
.salary-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
  background: #fff;
}
.salary-card-footer > div { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.salary-card-footer span { color: var(--color-body-mid, #525252); font-size: 12px; }
.salary-card-footer strong { color: var(--color-primary, #ff4f00); font-size: 19px; font-weight: 600; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.salary-empty {
  min-height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 1px dashed var(--color-mute, #d8d3c5);
  border-radius: 9px;
  color: var(--color-body-mid, #525252);
  font-size: 13px;
}
.salary-empty i { font-size: 20px; }
.salary-dialog-title i { color: var(--color-primary, #ff4f00); }
.salary-password-form { display: flex; flex-direction: column; gap: 13px; padding-top: 2px; }
.salary-password-form p { margin: 0; color: var(--color-body-mid, #525252); font-size: 13px; line-height: 1.65; }
.salary-password-form label { display: flex; flex-direction: column; gap: 6px; }
.salary-password-form label > span { color: var(--color-body, #383838); font-size: 12px; font-weight: 600; }
.salary-password-form :deep(.p-inputtext) { width: 100%; height: 38px; border-radius: 8px; border-color: var(--color-mute, #d8d3c5); }
.salary-access-error { display: flex; align-items: center; gap: 5px; color: var(--status-danger-solid, #dc2626); font-size: 12px; }
:global(.salary-access-dialog .p-dialog-close-button) {
  width: 32px;
  height: 32px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: 8px;
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body, #383838);
  box-shadow: none;
}
:global(.salary-access-dialog .p-dialog-close-button:hover) { border-color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); }
@media (max-width: 760px) {
  .attendance-header {
    align-items: stretch;
    flex-direction: column;
  }
  .header-actions {
    flex-wrap: wrap;
  }
  .employee-col {
    width: 112px;
    min-width: 112px;
  }
  .salary-calculator { padding: 14px; }
  .salary-section-header { align-items: flex-start; }
  .salary-header-actions { width: 100%; flex-wrap: wrap; }
  .salary-header-actions :deep(.p-button) { flex: 1; }
  .salary-export-security-note { width: 100%; margin: 0 0 4px; }
  :global(.salary-export-dialog .p-dialog-footer) { flex-wrap: wrap; }
  .salary-locked-panel { grid-template-columns: auto minmax(0, 1fr); padding: 18px; }
  .salary-locked-panel :deep(.p-button) { grid-column: 1 / -1; width: 100%; }
  .salary-formula-note { align-items: flex-start; flex-wrap: wrap; }
  .salary-formula-note small { width: 100%; margin-left: 24px; }
  .salary-overview { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .salary-card-grid { grid-template-columns: minmax(0, 1fr); }
  .salary-input-grid { grid-template-columns: 1fr; }
  .salary-calculation-grid { grid-template-columns: 1fr; }
  .salary-calculation-grid > div { border-right: 0; border-bottom: 1px solid var(--color-border-subtle, #eae5d9); }
  .salary-calculation-grid > div:last-child { border-bottom: 0; }
}
</style>
