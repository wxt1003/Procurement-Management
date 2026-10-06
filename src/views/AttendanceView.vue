<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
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
import { isSystemAdmin } from '../services/authSession'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { todayIso } from '../utils/date'
import { errMsg } from '../utils/errors'
import type { AttendanceEmployee, AttendanceRecord, AttendanceStatus } from '../types'

type SalaryDraft = {
  monthlySalary: number | null
  entitledRestDays: number | null
}

const toast = useToast()
const { askConfirm } = useConfirmDialog()
const loading = ref(false)
const savingCell = ref('')
const employees = ref<AttendanceEmployee[]>([])
const records = ref<AttendanceRecord[]>([])
const month = ref(currentMonth())
/** 已成功加载数据的月份，用于在放弃切换时把选择器回滚 */
const loadedMonth = ref(month.value)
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
const salarySaving = ref(false)
const salaryDrafts = reactive<Record<number, SalaryDraft>>({})
/** 最近一次从后端读到 / 保存成功的值，用于判断哪些卡片有未保存修改 */
const salaryBaseline = reactive<Record<number, SalaryDraft>>({})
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

function draftValue(value: number | null | undefined) {
  return Number(value || 0)
}

function isDraftDirty(employeeId: number) {
  const draft = salaryDrafts[employeeId]
  const baseline = salaryBaseline[employeeId]
  if (!draft || !baseline) return false
  return draftValue(draft.monthlySalary) !== draftValue(baseline.monthlySalary)
    || draftValue(draft.entitledRestDays) !== draftValue(baseline.entitledRestDays)
}

/** 有未保存修改的员工，统一保存按钮据此启用 */
const dirtyRows = computed(() => salaryRows.value.filter(row => isDraftDirty(row.employee.id)))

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
  // 切换月份会重新拉取该月的工资配置，未保存的改动会丢失
  if (dirtyRows.value.length > 0 && !(await askConfirm({
    header: '切换月份',
    message: `有 ${dirtyRows.value.length} 名员工的工资修改尚未保存，切换月份将丢失这些改动，确认继续？`,
    acceptLabel: '放弃修改并切换',
    danger: true,
  }))) {
    month.value = loadedMonth.value
    return
  }
  await loadRecords()
  if (salaryUnlocked.value) await loadSalaryConfigs()
  loadedMonth.value = month.value
}

async function confirmLockSalary() {
  if (dirtyRows.value.length > 0 && !(await askConfirm({
    header: '锁定工资',
    message: `有 ${dirtyRows.value.length} 名员工的工资修改尚未保存，锁定后将丢失这些改动，确认继续？`,
    acceptLabel: '放弃修改并锁定',
    danger: true,
  }))) return
  lockSalaryAccess()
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
      if (salaryUnlocked.value) {
        salaryDrafts[saved.id] = { monthlySalary: null, entitledRestDays: null }
        salaryBaseline[saved.id] = { monthlySalary: null, entitledRestDays: null }
      }
    }
    employeeDialogVisible.value = false
    toast.add({ severity: 'success', summary: editingEmployee.value ? '员工已更新' : '员工已新增', detail: saved.name, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '员工保存失败', detail: errMsg(error), life: 3500 })
  }
}

async function removeEmployee(employee: AttendanceEmployee) {
  if (!(await askConfirm({
    header: '删除员工',
    message: `确认删除员工「${employee.name}」？`,
    acceptLabel: '删除',
    danger: true,
  }))) return
  try {
    await deleteAttendanceEmployee(employee.id)
    employees.value = employees.value.filter(row => row.id !== employee.id)
    records.value = records.value.filter(row => row.employeeId !== employee.id)
    delete salaryDrafts[employee.id]
    delete salaryBaseline[employee.id]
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
  for (const key of Object.keys(salaryBaseline)) delete salaryBaseline[Number(key)]
  const configByEmployee = new Map(configs.map(config => [config.employeeId, config]))
  for (const employee of employees.value) {
    const config = configByEmployee.get(employee.id)
    const values = {
      monthlySalary: config?.monthlySalary ?? null,
      entitledRestDays: config?.entitledRestDays ?? null,
    }
    salaryDrafts[employee.id] = { ...values }
    salaryBaseline[employee.id] = { ...values }
  }
}

/** 放弃所有未保存的修改，回到最近一次已保存的值 */
function discardSalaryChanges() {
  for (const [key, baseline] of Object.entries(salaryBaseline)) {
    salaryDrafts[Number(key)] = { ...baseline }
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

  if (!salaryPasswordSet.value && !isSystemAdmin()) {
    salaryAccessError.value = '还没有设置系统安全码，请让系统管理员在「系统设置 › 系统安全码管理」里设置'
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
  for (const key of Object.keys(salaryBaseline)) delete salaryBaseline[Number(key)]
}

/** 统一保存：一次性提交所有有改动的员工工资配置 */
async function saveAllSalaries() {
  if (salarySaving.value || !salarySessionPassword.value) return
  const pending = dirtyRows.value
  if (pending.length === 0) return

  for (const row of pending) {
    if (row.monthlySalary < 0) {
      toast.add({ severity: 'warn', summary: '月工资不能小于 0', detail: row.employee.name, life: 2400 })
      return
    }
    if (row.entitledRestDays < 0 || row.entitledRestDays > 31) {
      toast.add({ severity: 'warn', summary: '应休天数必须在 0 到 31 天之间', detail: row.employee.name, life: 2600 })
      return
    }
  }

  salarySaving.value = true
  const failed: string[] = []
  let succeeded = 0
  try {
    for (const row of pending) {
      try {
        const saved = await saveAttendanceSalaryConfig({
          employeeId: row.employee.id,
          month: month.value,
          monthlySalary: row.monthlySalary,
          entitledRestDays: row.entitledRestDays,
        }, salarySessionPassword.value)
        const values = {
          monthlySalary: saved.monthlySalary,
          entitledRestDays: saved.entitledRestDays,
        }
        salaryDrafts[row.employee.id] = { ...values }
        salaryBaseline[row.employee.id] = { ...values }
        succeeded += 1
      } catch (error) {
        failed.push(`${row.employee.name}：${errMsg(error)}`)
      }
    }
  } finally {
    salarySaving.value = false
  }

  if (failed.length === 0) {
    toast.add({ severity: 'success', summary: '工资配置已保存', detail: `${succeeded} 名员工 · ${month.value}`, life: 2000 })
  } else if (succeeded > 0) {
    toast.add({ severity: 'warn', summary: `已保存 ${succeeded} 人，${failed.length} 人失败`, detail: failed.join('；'), life: 4500 })
  } else {
    toast.add({ severity: 'error', summary: '工资配置保存失败', detail: failed.join('；'), life: 4500 })
  }
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function formatMoney(value: number) {
  return `¥${Number(value || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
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
    context.font = "600 12px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
    context.fillStyle = '#64748b'
    context.fillText('MONTHLY PAYROLL SUMMARY', padding, padding + 5)
    const [year, monthNumber] = month.value.split('-')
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
      { label: '员工人数', value: `${salaryExportRows.value.length} 人`, note: `已配置 ${salaryTotals.value.configured} 人`, fill: '#f8fafc', stroke: '#dbe4f0', color: '#1e293b' },
      { label: '月工资合计', value: canvasMoney(salaryTotals.value.monthlySalary), note: '调整前基础工资', fill: '#f8fafc', stroke: '#dbe4f0', color: '#1e293b' },
      { label: '考勤补扣', value: `+${canvasMoney(salaryTotals.value.supplement)} / -${canvasMoney(salaryTotals.value.deduction)}`, note: '应休与实际休息差额', fill: '#fffbeb', stroke: '#fde68a', color: '#a16207' },
      { label: '本月应发合计', value: canvasMoney(salaryTotals.value.payable), note: '工资汇总结果', fill: '#eff6ff', stroke: '#bfdbfe', color: '#1d4ed8' },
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

    const totalY = tableY + tableHeadHeight + salaryExportRows.value.length * rowHeight
    const totalValues = ['合计', '', canvasMoney(salaryTotals.value.monthlySalary), '', '', '', '', '', '', canvasAdjustment(salaryTotals.value.supplement - salaryTotals.value.deduction), canvasMoney(salaryTotals.value.payable)]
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
    context.fillText(`生成时间：${salaryExportGeneratedAt.value}`, padding, footerY)
    context.textAlign = 'center'
    context.fillText('计算公式：月工资 + 日工资 ×（应休天数 - 实际休息天数）', logicalWidth / 2, footerY)
    context.textAlign = 'right'
    context.font = "600 11px 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif"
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
  <main class="fui-attendance-workspace" aria-label="员工考勤管理工作台">
    <!-- ── 1. Page Header & Toolbar ── -->
    <header class="page-bar">
      <div class="page-heading">
        <h1>考勤管理</h1>
        <p class="heading-desc">按月维护员工每日考勤，点击日期方块快速切换全勤、半天、休息</p>
      </div>

      <div class="fui-header-actions">
        <div class="fui-month-picker-wrap">
          <FluentIcon name="calendar" :size="14" class="fui-month-icon" />
          <input
            v-model="month"
            type="month"
            class="fui-month-input"
            aria-label="选择考勤月份"
            @change="handleMonthChange"
          />
        </div>
        <Button
          severity="secondary"
          outlined
          class="fui-btn-secondary"
          @click="exportExcel"
        >
          <FluentIcon name="arrow-download" :size="14" />
          <span>导出考勤</span>
        </Button>
        <Button
          class="fui-btn-primary"
          @click="openCreateEmployee"
        >
          <FluentIcon name="person-add" :size="14" />
          <span>新增员工</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. Attendance Status Legend ── -->
    <section class="fui-attendance-legend" aria-label="考勤状态图例">
      <div class="legend-items">
        <span class="legend-pill full">
          <span class="legend-dot"></span>
          <span class="legend-text">全勤</span>
        </span>
        <span class="legend-pill half">
          <span class="legend-dot"></span>
          <span class="legend-text">半天</span>
        </span>
        <span class="legend-pill rest">
          <span class="legend-dot"></span>
          <span class="legend-text">休息</span>
        </span>
        <span class="legend-pill payday">
          <span class="legend-dot"></span>
          <span class="legend-text">发薪日</span>
        </span>
      </div>
      <div class="legend-stats">
        <span class="legend-count tnum">{{ employees.length }} 名员工 · {{ days.length }} 天</span>
      </div>
    </section>

    <!-- ── 3. Main Attendance Sheet Grid ── -->
    <section class="fui-attendance-sheet-card" :class="{ loading }" aria-label="员工考勤表">
      <div class="fui-sheet-scroll-wrap">
        <table class="fui-attendance-table">
          <thead>
            <tr>
              <th class="employee-col">姓名</th>
              <th
                v-for="day in days"
                :key="day.date"
                class="day-head"
                :class="{ weekend: day.weekend, payday: day.day === 15 }"
              >
                <span class="day-num tnum">{{ day.day }}</span>
              </th>
              <th class="sum-col">全勤</th>
              <th class="sum-col">半天</th>
              <th class="sum-col">休息</th>
              <th class="action-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="employees.length === 0">
              <td class="empty-cell" :colspan="days.length + 5">
                <div class="empty-wrap">
                  <FluentIcon name="person-add" :size="28" />
                  <span>暂无员工，请先点击右上角“新增员工”开始登记考勤</span>
                </div>
              </td>
            </tr>
            <tr v-for="employee in employees" :key="employee.id">
              <th class="employee-col">
                <button
                  type="button"
                  class="employee-name-btn"
                  title="点击编辑员工"
                  @click="openEditEmployee(employee)"
                >
                  <strong class="employee-name">{{ employee.name }}</strong>
                </button>
              </th>
              <td
                v-for="day in days"
                :key="`${employee.id}-${day.date}`"
                class="day-cell"
                :class="{ weekend: day.weekend, payday: day.day === 15 }"
              >
                <button
                  type="button"
                  class="status-cell"
                  :class="[
                    isFutureDate(day.date) ? 'future' : statusMeta[getCellStatus(employee.id, day.date)].className,
                    { saving: savingCell === recordKey(employee.id, day.date) }
                  ]"
                  :title="isFutureDate(day.date) ? `${employee.name} ${day.date} 未到日期` : `${employee.name} ${day.date} ${statusMeta[getCellStatus(employee.id, day.date)].label}`"
                  :aria-label="isFutureDate(day.date) ? `${employee.name} ${day.date} 未到日期` : `${employee.name} ${day.date} ${statusMeta[getCellStatus(employee.id, day.date)].label}`"
                  :disabled="isFutureDate(day.date)"
                  @click="toggleCell(employee, day.date)"
                >
                  <FluentIcon
                    v-if="!isFutureDate(day.date) && getCellStatus(employee.id, day.date) === 'FULL'"
                    name="checkmark"
                    :size="10"
                    class="status-icon"
                  />
                  <span v-else-if="!isFutureDate(day.date) && getCellStatus(employee.id, day.date) === 'HALF'" class="status-half-symbol">½</span>
                </button>
              </td>
              <td class="sum-col tnum sum-full">{{ summary[employee.id]?.full ?? 0 }}</td>
              <td class="sum-col tnum sum-half">{{ summary[employee.id]?.half ?? 0 }}</td>
              <td class="sum-col tnum sum-rest">{{ summary[employee.id]?.rest ?? 0 }}</td>
              <td class="action-col">
                <div class="row-actions">
                  <button
                    type="button"
                    class="row-action-btn"
                    title="编辑员工"
                    @click="openEditEmployee(employee)"
                  >
                    <FluentIcon name="edit" :size="13" />
                  </button>
                  <button
                    type="button"
                    class="row-action-btn danger"
                    title="删除员工"
                    @click="removeEmployee(employee)"
                  >
                    <FluentIcon name="delete" :size="13" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ── 4. Salary Calculation Section ── -->
    <section class="fui-salary-section" aria-label="工资计算">
      <header class="fui-salary-header">
        <div class="salary-title-wrap">
          <span class="salary-header-icon">
            <FluentIcon name="money" :size="18" />
          </span>
          <div>
            <h2 class="salary-title">工资计算</h2>
            <p class="salary-subtitle">{{ month }} · 根据本月考勤中的休息与半天记录实时计算</p>
          </div>
        </div>
        <div v-if="salaryUnlocked" class="salary-header-actions">
          <span class="salary-dirty-summary" :class="{ 'is-active': dirtyRows.length > 0 }">
            {{ dirtyRows.length > 0 ? `${dirtyRows.length} 名员工待保存` : '全部修改已保存' }}
          </span>
          <Button
            size="small"
            severity="secondary"
            text
            :disabled="dirtyRows.length === 0 || salarySaving"
            @click="discardSalaryChanges"
          >
            <FluentIcon name="dismiss" :size="14" />
            <span>放弃修改</span>
          </Button>
          <Button
            size="small"
            class="fui-btn-primary"
            :loading="salarySaving"
            :disabled="dirtyRows.length === 0 || salarySaving"
            @click="saveAllSalaries"
          >
            <FluentIcon :name="salarySaving ? 'sync' : 'save'" :size="14" :class="{ spin: salarySaving }" />
            <span>{{ salarySaving ? '正在保存…' : `保存修改${dirtyRows.length > 0 ? ` (${dirtyRows.length})` : ''}` }}</span>
          </Button>
          <Button
            size="small"
            class="fui-btn-primary"
            @click="openSalarySummaryExport"
          >
            <FluentIcon name="arrow-upload" :size="14" />
            <span>工资条汇总</span>
          </Button>
          <Button
            severity="secondary"
            outlined
            size="small"
            class="fui-btn-secondary"
            @click="confirmLockSalary"
          >
            <FluentIcon name="lock" :size="14" />
            <span>锁定工资</span>
          </Button>
        </div>
      </header>

      <!-- Locked State Card -->
      <div v-if="!salaryUnlocked" class="salary-locked-panel">
        <span class="salary-lock-icon">
          <FluentIcon name="lock" :size="24" />
        </span>
        <div class="salary-locked-text">
          <strong>工资数据已启用访问保护</strong>
          <p>{{ salaryPasswordSet ? '输入工资访问密码后，才能查看和修改员工工资数据。' : '首次使用请设置工资访问密码，密码设置后方可进入。' }}</p>
        </div>
        <Button
          class="fui-btn-primary salary-unlock-btn"
          :loading="salaryStatusLoading || loading"
          :disabled="salaryStatusLoading || loading"
          @click="openSalaryAccessDialog"
        >
          <FluentIcon
            :name="salaryStatusLoading || loading ? 'sync' : salaryPasswordSet ? 'key' : 'lock'"
            :size="14"
            :class="{ spin: salaryStatusLoading || loading }"
          />
          <span>{{ salaryStatusLoading || loading ? '正在检查…' : salaryPasswordSet ? '输入密码解锁' : '设置访问密码' }}</span>
        </Button>
      </div>

      <!-- Unlocked State Grid -->
      <template v-else>
        <div class="salary-formula-banner">
          <FluentIcon name="calculator" :size="15" />
          <span class="formula-text">本月应发工资 = 月到手工资 + 四舍五入（月工资 ÷ 30）×（应休天数 − 实际休息天数）</span>
          <small class="formula-tip">半天按 0.5 个休息日统计</small>
        </div>

        <div class="salary-kpi-grid">
          <article class="salary-kpi-card">
            <span class="kpi-label">已配置员工</span>
            <strong class="kpi-value tnum">{{ salaryTotals.configured }}<small> / {{ employees.length }} 人</small></strong>
          </article>
          <article class="salary-kpi-card tone-payable">
            <span class="kpi-label">预计应发合计</span>
            <strong class="kpi-value tnum">{{ formatMoney(salaryTotals.payable) }}</strong>
          </article>
          <article class="salary-kpi-card tone-supplement">
            <span class="kpi-label">休息余额补发</span>
            <strong class="kpi-value tnum">+{{ formatMoney(salaryTotals.supplement) }}</strong>
          </article>
          <article class="salary-kpi-card tone-deduction">
            <span class="kpi-label">超休扣除</span>
            <strong class="kpi-value tnum">-{{ formatMoney(salaryTotals.deduction) }}</strong>
          </article>
        </div>

        <div v-if="employees.length === 0" class="salary-empty">
          <FluentIcon name="users-group" :size="32" />
          <span>暂无员工，请先在上方新增员工</span>
        </div>

        <div v-else class="salary-cards-grid">
          <article
            v-for="row in salaryRows"
            :key="row.employee.id"
            class="salary-card"
            :class="{ 'is-dirty': isDraftDirty(row.employee.id) }"
          >
            <header class="salary-card-header">
              <div class="salary-card-id">
                <strong>{{ row.employee.name }}</strong>
                <small>{{ row.employee.employeeNo || `${month} 工资` }}</small>
              </div>
              <span
                class="salary-balance-pill"
                :class="{ supplement: row.restDayBalance > 0, deduction: row.restDayBalance < 0 }"
              >
                {{ row.restDayBalance > 0
                  ? `补休 ${formatRestDays(row.restDayBalance)} 天`
                  : row.restDayBalance < 0
                    ? `超休 ${formatRestDays(Math.abs(row.restDayBalance))} 天`
                    : '休假正常' }}
              </span>
            </header>

            <div class="salary-card-body">
              <div class="salary-inputs-row">
                <div class="salary-field">
                  <label :for="`salary-base-${row.employee.id}`">月到手工资</label>
                  <div class="salary-input-wrap">
                    <span class="input-prefix">¥</span>
                    <input
                      :id="`salary-base-${row.employee.id}`"
                      v-model.number="salaryDrafts[row.employee.id].monthlySalary"
                      type="number"
                      min="0"
                      step="100"
                      placeholder="0.00"
                      class="salary-num-input tnum"
                      @blur="salaryDrafts[row.employee.id].monthlySalary = Math.max(0, Number(salaryDrafts[row.employee.id].monthlySalary || 0))"
                    />
                  </div>
                </div>

                <div class="salary-field">
                  <label :for="`salary-rest-${row.employee.id}`">应休天数</label>
                  <div class="salary-input-wrap">
                    <input
                      :id="`salary-rest-${row.employee.id}`"
                      v-model.number="salaryDrafts[row.employee.id].entitledRestDays"
                      type="number"
                      min="0"
                      max="31"
                      step="0.5"
                      placeholder="0"
                      class="salary-num-input tnum"
                      @blur="salaryDrafts[row.employee.id].entitledRestDays = Math.max(0, Number(salaryDrafts[row.employee.id].entitledRestDays || 0))"
                    />
                    <span class="input-suffix">天</span>
                  </div>
                </div>
              </div>

              <div class="salary-details-grid">
                <div class="detail-item">
                  <span class="detail-label">实休天数</span>
                  <strong class="detail-val tnum">{{ formatRestDays(row.actualRestDays) }} 天</strong>
                  <small class="detail-tip">考勤统计</small>
                </div>

                <div class="detail-item">
                  <span class="detail-label">日工资折算</span>
                  <strong class="detail-val tnum">¥{{ formatRestDays(row.dailySalary) }}</strong>
                  <small class="detail-tip">月工资 ÷ 30</small>
                </div>

                <div
                  class="detail-item"
                  :class="{ 'is-supplement': row.adjustment > 0, 'is-deduction': row.adjustment < 0 }"
                >
                  <span class="detail-label">{{ row.adjustment >= 0 ? '补发金额' : '扣除金额' }}</span>
                  <strong class="detail-val tnum">{{ row.adjustment >= 0 ? '+' : '-' }}¥{{ formatRestDays(Math.abs(row.adjustment)) }}</strong>
                  <small class="detail-tip">{{ formatRestDays(Math.abs(row.restDayBalance)) }} 天差额</small>
                </div>
              </div>
            </div>

            <footer class="salary-card-footer">
              <div class="payable-block">
                <span class="payable-label">本月应发工资</span>
                <strong class="payable-val tnum">{{ formatMoney(row.payableSalary) }}</strong>
              </div>
              <span v-if="isDraftDirty(row.employee.id)" class="salary-dirty-flag">
                <FluentIcon name="edit" :size="12" />
                <span>未保存</span>
              </span>
            </footer>
          </article>
        </div>
      </template>
    </section>

    <!-- ── 5. Modals & Teleported Dialogs ── -->
    <Dialog
      v-model:visible="employeeDialogVisible"
      modal
      :draggable="false"
      :style="{ width: '400px', maxWidth: 'calc(100vw - 28px)' }"
      class="fui-attendance-dialog"
    >
      <template #header>
        <div class="fui-dialog-title-row">
          <FluentIcon :name="editingEmployee ? 'edit' : 'person-add'" :size="16" class="fui-dialog-icon" />
          <span>{{ editingEmployee ? '编辑员工' : '新增员工' }}</span>
        </div>
      </template>
      <div class="fui-dialog-form">
        <label class="fui-form-label">
          <span>员工姓名 <b class="req">*</b></span>
          <InputText
            v-model="employeeForm.name"
            autofocus
            placeholder="请输入员工姓名"
            class="fui-input-full"
            @keyup.enter="saveEmployee"
          />
        </label>
      </div>
      <template #footer>
        <Button label="取消" severity="secondary" text class="fui-btn-text" @click="employeeDialogVisible = false" />
        <Button class="fui-btn-primary" @click="saveEmployee">
          <FluentIcon name="save" :size="14" />
          <span>保存</span>
        </Button>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="salaryAccessDialogVisible"
      modal
      :draggable="false"
      :dismissable-mask="!salaryAccessBusy"
      :closable="!salaryAccessBusy"
      :style="{ width: '420px', maxWidth: 'calc(100vw - 28px)' }"
      class="fui-attendance-dialog salary-access-dialog"
    >
      <template #header>
        <div class="fui-dialog-title-row">
          <FluentIcon :name="salaryPasswordSet ? 'key' : 'lock'" :size="16" class="fui-dialog-icon" />
          <span>{{ salaryPasswordSet ? '访问工资计算' : '设置工资访问密码' }}</span>
        </div>
      </template>
      <div class="fui-dialog-form salary-password-form">
        <p class="salary-access-desc">
          {{ salaryPasswordSet
            ? '工资属于敏感隐私数据，请输入访问密码。关闭页面或点击“锁定工资”后需重新输入。'
            : '首次使用需要设置独立的工资访问密码，密码长度至少 6 位。' }}
        </p>
        <label class="fui-form-label">
          <span>{{ salaryPasswordSet ? '访问密码' : '设置新密码' }} <b class="req">*</b></span>
          <InputText
            v-model="salaryPasswordInput"
            type="password"
            autofocus
            autocomplete="off"
            placeholder="请输入密码（至少 6 位）"
            class="fui-input-full"
            @keyup.enter="submitSalaryAccess"
          />
        </label>
        <label v-if="!salaryPasswordSet" class="fui-form-label">
          <span>确认新密码 <b class="req">*</b></span>
          <InputText
            v-model="salaryPasswordConfirm"
            type="password"
            autocomplete="off"
            placeholder="请再次输入新密码"
            class="fui-input-full"
            @keyup.enter="submitSalaryAccess"
          />
        </label>
        <div v-if="salaryAccessError" class="salary-access-error">
          <FluentIcon name="warning" :size="13" />
          <span>{{ salaryAccessError }}</span>
        </div>
      </div>
      <template #footer>
        <Button label="取消" severity="secondary" text class="fui-btn-text" :disabled="salaryAccessBusy" @click="salaryAccessDialogVisible = false" />
        <Button
          class="fui-btn-primary"
          :loading="salaryAccessBusy"
          @click="submitSalaryAccess"
        >
          <FluentIcon :name="salaryAccessBusy ? 'sync' : salaryPasswordSet ? 'lock-open' : 'checkmark'" :size="14" :class="{ spin: salaryAccessBusy }" />
          <span>{{ salaryPasswordSet ? '解锁查看' : '设置并进入' }}</span>
        </Button>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="salaryExportDialogVisible"
      modal
      :draggable="false"
      :style="{ width: '94vw', maxWidth: '1400px' }"
      class="fui-attendance-dialog salary-export-dialog"
    >
      <template #header>
        <div class="salary-export-header-wrap">
          <FluentIcon name="money" :size="18" class="fui-dialog-icon" />
          <div>
            <div class="export-header-title">工资条汇总预览</div>
            <small class="export-header-sub">{{ month }} · {{ salaryExportRows.length }} 名员工 · 依据当前计算结果生成</small>
          </div>
        </div>
      </template>
      <div class="salary-export-stage">
        <SalarySummaryPrintSheet
          :month="month"
          :rows="salaryExportRows"
          :totals="salaryTotals"
          :generated-at="salaryExportGeneratedAt"
          preview
        />
      </div>
      <template #footer>
        <span class="salary-export-security-note">
          <FluentIcon name="lock" :size="12" />
          <span>工资属于内部资料，请妥善保管导出文件</span>
        </span>
        <Button label="关闭" severity="secondary" outlined class="fui-btn-secondary" @click="salaryExportDialogVisible = false" />
        <Button
          severity="secondary"
          outlined
          class="fui-btn-secondary"
          :loading="salaryExportingImage"
          @click="exportSalarySummaryImage"
        >
          <FluentIcon :name="salaryExportingImage ? 'sync' : 'image'" :size="14" :class="{ spin: salaryExportingImage }" />
          <span>导出图片</span>
        </Button>
        <Button class="fui-btn-primary" @click="printSalarySummaryPdf">
          <FluentIcon name="pdf" :size="14" />
          <span>生成 PDF / 打印</span>
        </Button>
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

    <Dialog
      v-model:visible="exportDialogVisible"
      modal
      :draggable="false"
      :style="{ width: '400px', maxWidth: 'calc(100vw - 28px)' }"
      class="fui-attendance-dialog"
    >
      <template #header>
        <div class="fui-dialog-title-row">
          <FluentIcon name="arrow-download" :size="16" class="fui-dialog-icon" />
          <span>选择考勤导出格式</span>
        </div>
      </template>
      <div class="export-dialog-content">
        <p class="export-guide-p">请选择您需要导出的文件格式：</p>
        <div class="export-format-list">
          <div class="format-card" @click="doExport('xls')">
            <FluentIcon name="document-table" :size="20" class="format-icon" />
            <div>
              <strong>Excel 工作表 (.xls)</strong>
              <small>内嵌考勤色彩与汇总，支持 Excel / WPS 打开</small>
            </div>
          </div>
          <div class="format-card" @click="doExport('html')">
            <FluentIcon name="code" :size="20" class="format-icon" />
            <div>
              <strong>独立网页格式 (.html)</strong>
              <small>双击即开，无兼容性警告，支持一键浏览器打印</small>
            </div>
          </div>
        </div>
      </div>
      <template #footer>
        <Button label="取消" severity="secondary" text class="fui-btn-text" @click="exportDialogVisible = false" />
      </template>
    </Dialog>
  </main>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 Design System — Attendance Workspace
   ═══════════════════════════════════════════════════════════════ */

.fui-attendance-workspace {








  /* Clean feather-light elevation */



  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 20px 28px;
  overflow-y: auto;
  background: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}


/* ── 1. 顶部通栏标题栏 (对齐 CustomerView / SupplierView / GoodsView 的 .page-bar) ── */
/* 通栏：抵消 workspace 的左右内边距，横贯整个右侧内容区，不做成卡片。
   本页内容区自身滚动，故标题栏吸顶。 */
.page-bar {
  min-height: 52px;
  position: sticky;
  top: 0;
  z-index: 5;
  margin: 0 -20px;
  padding: 0 20px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-heading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.page-heading h1 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.2;
  white-space: nowrap;
}

.fui-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-month-picker-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.fui-month-icon {
  position: absolute;
  left: 10px;
  color: var(--fui-text-3);
  pointer-events: none;
}

.fui-month-input {
  height: 34px;
  padding: 0 10px 0 30px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  outline: none;
  transition: border-color 0.12s ease;
}

.fui-month-input:hover {
  border-color: var(--fui-text-3);
}

.fui-month-input:focus {
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 1px var(--fui-brand);
}

.fui-btn-primary {
  height: 34px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  border-color: var(--fui-brand) !important;
  background: var(--fui-brand) !important;
  color: #FFFFFF !important;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
}

.fui-btn-primary:hover {
  border-color: var(--fui-brand-hover) !important;
  background: var(--fui-brand-hover) !important;
}

.fui-btn-secondary {
  height: 34px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md);
  border-color: var(--fui-stroke-1) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
}

.fui-btn-secondary:hover {
  border-color: var(--fui-text-3) !important;
  background: var(--fui-neutral-hover) !important;
}

/* ── 2. Legend ── */
.fui-attendance-legend {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
  flex-wrap: nowrap;
  padding: 8px 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  overflow-x: auto;
}

.legend-items {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 10px;
  flex-shrink: 0;
}

.legend-pill {
  width: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-circular);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
  box-sizing: border-box;
}

.legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  display: inline-block;
}

.legend-text {
  display: inline-block;
  line-height: 1;
  white-space: nowrap;
}

.legend-pill.full {
  width: auto;
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}
.legend-pill.full .legend-dot {
  background: var(--fui-success-fg);
}

.legend-pill.half {
  border-color: var(--fui-warning-stroke);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}
.legend-pill.half .legend-dot {
  background: var(--fui-warning-fg);
}

.legend-pill.rest {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
}
.legend-pill.rest .legend-dot {
  background: var(--fui-text-3);
}

.legend-pill.payday {
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.legend-pill.payday .legend-dot {
  background: var(--fui-brand);
}

.legend-stats {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  margin-left: auto;
}

.legend-count {
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
}

/* ── 3. Attendance Sheet Table ── */
.fui-attendance-sheet-card {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.fui-attendance-sheet-card.loading {
  opacity: 0.65;
}

.fui-sheet-scroll-wrap {
  overflow-x: auto;
  max-width: 100%;
}

.fui-attendance-table {
  width: max-content;
  min-width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--fui-fs-base);
  table-layout: fixed;
}

.fui-attendance-table th,
.fui-attendance-table td {
  border-right: 1px solid var(--fui-stroke-subtle);
  border-bottom: 1px solid var(--fui-stroke-subtle);
  text-align: center;
  vertical-align: middle;
  padding: 0;
  box-sizing: border-box;
}

.fui-attendance-table thead th {
  position: sticky;
  top: 0;
  z-index: 3;
  height: 38px;
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.employee-col {
  position: sticky;
  left: 0;
  z-index: 4;
  width: 140px;
  min-width: 140px;
  max-width: 140px;
  background: var(--fui-neutral-bg-1);
  text-align: left !important;
  box-shadow: 2px 0 4px rgba(0, 0, 0, 0.04);
}

thead .employee-col {
  z-index: 5;
  background: var(--fui-neutral-bg-2);
  padding-left: 12px !important;
}

.employee-name-btn {
  width: 100%;
  height: 42px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 0;
  padding: 0 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  transition: background-color 0.12s ease;
  box-sizing: border-box;
}

.employee-name-btn:hover {
  background: var(--fui-neutral-hover);
}

.employee-name {
  overflow: hidden;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.day-head {
  width: 32px;
  min-width: 32px;
  max-width: 32px;
  height: 38px;
  padding: 0 !important;
}

.day-num {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  width: 22px;
  height: 22px;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  margin: 0 auto;
}

.day-head.weekend {
  background: var(--fui-neutral-bg-3);
}

.day-head.payday .day-num {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 700;
}

.day-cell {
  width: 32px;
  min-width: 32px;
  max-width: 32px;
  height: 40px;
  padding: 0 !important;
  text-align: center;
  vertical-align: middle;
}

.day-cell.weekend {
  background: var(--fui-neutral-bg-2);
}

.day-cell.payday {
  background: rgba(15, 108, 189, 0.04);
}

.status-cell {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  padding: 0;
  cursor: pointer;
  line-height: 1;
  vertical-align: middle;
  box-sizing: border-box;
  transition: all 0.12s ease;
}

.status-cell:hover:not(:disabled) {
  transform: scale(1.08);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}

.status-cell.saving {
  outline: 2px solid var(--fui-brand);
}

.status-cell.future {
  background: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-subtle);
  cursor: default;
}

.status-cell.full {
  background: var(--fui-success-bg);
  border-color: var(--fui-success-stroke);
  color: var(--fui-success-fg);
}

.status-cell.half {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
  color: var(--fui-warning-fg);
}

.status-cell.rest {
  background: var(--fui-neutral-bg-4);
  border-color: var(--fui-stroke-1);
  color: var(--fui-text-3);
}

.status-icon {
  stroke-width: 2.5;
}

.status-half-symbol {
  font-size: var(--fui-fs-xs);
  font-weight: 700;
  line-height: 1;
  display: inline-block;
}

.sum-col {
  width: 44px;
  min-width: 44px;
  max-width: 44px;
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.sum-full { color: var(--fui-success-fg); }
.sum-half { color: var(--fui-warning-fg); }
.sum-rest { color: var(--fui-text-3); }

.action-col {
  width: 72px;
  min-width: 72px;
  max-width: 72px;
  background: var(--fui-neutral-bg-1);
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.row-action-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  cursor: pointer;
  transition: all 0.12s ease;
}

.row-action-btn:hover {
  border-color: var(--fui-brand);
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.row-action-btn.danger:hover {
  border-color: var(--fui-danger-fg);
  color: var(--fui-danger-fg);
  background: var(--fui-danger-bg);
}

.empty-cell {
  height: 140px;
  padding: 20px;
}

.empty-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

/* ── 4. Salary Calculator Section ── */
.fui-salary-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.fui-salary-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.salary-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.salary-header-icon {
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.salary-title {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.salary-subtitle {
  margin: 2px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.salary-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.salary-dirty-summary {
  margin-right: 2px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
}

.salary-dirty-summary.is-active {
  color: var(--fui-warning-fg);
  font-weight: 600;
}

/* Salary Locked Card */
.salary-locked-panel {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: 20px;
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.salary-lock-icon {
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  box-shadow: var(--fui-shadow-card);
}

.salary-locked-text strong {
  display: block;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.salary-locked-text p {
  margin: 3px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.5;
}

/* Salary Unlocked Content */
.salary-formula-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--fui-info-stroke);
  border-radius: var(--fui-radius-md);
  background: var(--fui-info-bg);
  color: var(--fui-info-fg);
  font-size: var(--fui-fs-sm);
}

.formula-text {
  font-weight: 600;
}

.formula-tip {
  margin-left: auto;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

.salary-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.salary-kpi-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.kpi-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.kpi-value {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
}

.kpi-value small {
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-3);
}

.salary-kpi-card.tone-payable {
  border-color: var(--fui-info-stroke);
  background: var(--fui-info-bg);
}
.salary-kpi-card.tone-payable .kpi-value { color: var(--fui-info-fg); }

.salary-kpi-card.tone-supplement {
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
}
.salary-kpi-card.tone-supplement .kpi-value { color: var(--fui-success-fg); }

.salary-kpi-card.tone-deduction {
  border-color: var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
}
.salary-kpi-card.tone-deduction .kpi-value { color: var(--fui-danger-fg); }

.salary-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(380px, 1fr));
  gap: 12px;
}

.salary-card {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.salary-card:hover {
  border-color: var(--fui-brand-border);
  box-shadow: var(--fui-shadow-flyout);
}

.salary-card.is-dirty {
  border-color: var(--fui-warning-fg);
  box-shadow: 0 0 0 1px var(--fui-warning-fg), var(--fui-shadow-card);
}

.salary-card-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.salary-card-id {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.salary-card-id strong {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
}

.salary-card-id small {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.salary-balance-pill {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-circular);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.salary-balance-pill.supplement {
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.salary-balance-pill.deduction {
  border-color: var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.salary-card-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.salary-inputs-row {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 10px;
}

.salary-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.salary-field label {
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
}

.salary-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.input-prefix {
  position: absolute;
  left: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  pointer-events: none;
}

.input-suffix {
  position: absolute;
  right: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  pointer-events: none;
}

.salary-num-input {
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  outline: none;
  transition: border-color 0.12s ease;
}

.salary-inputs-row .salary-field:first-child .salary-num-input {
  padding-left: 20px;
}

.salary-inputs-row .salary-field:last-child .salary-num-input {
  padding-right: 24px;
}

.salary-num-input:hover {
  border-color: var(--fui-text-3);
}

.salary-num-input:focus {
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 1px var(--fui-brand);
}

.salary-details-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.detail-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.detail-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.detail-val {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
}

.detail-tip {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-disabled);
}

.detail-item.is-supplement .detail-val { color: var(--fui-success-fg); }
.detail-item.is-deduction .detail-val { color: var(--fui-danger-fg); }

.salary-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.payable-block {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.payable-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.payable-val {
  font-size: var(--fui-fs-lg);
  font-weight: 700;
  color: var(--fui-brand);
  font-family: var(--fui-font-number);
}

/* 未保存标记：卡片右下角，与顶部统一保存按钮呼应 */
.salary-dirty-flag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--fui-warning-border, var(--fui-stroke-1));
  border-radius: var(--fui-radius-circular, 999px);
  background: var(--fui-warning-bg, var(--fui-neutral-bg-4));
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  white-space: nowrap;
}

/* ── 5. Common Dialog Styles ── */
.fui-dialog-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.fui-dialog-icon {
  color: var(--fui-brand);
}

.fui-dialog-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 4px;
}

.fui-form-label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
}

.fui-form-label .req {
  color: var(--fui-danger-fg);
}

.fui-input-full {
  width: 100%;
  height: 34px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-base);
}

.salary-password-form .salary-access-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.5;
}

.salary-access-error {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-sm);
}

.salary-export-header-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.export-header-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.export-header-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.salary-export-stage {
  min-height: 100%;
  padding: 8px 0 20px;
}

.salary-export-security-note {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: auto;
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

.export-dialog-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 0 10px;
}

.export-guide-p {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
}

.export-format-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.format-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  cursor: pointer;
  transition: all 0.12s ease;
}

.format-card:hover {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.format-icon {
  color: var(--fui-brand);
  flex-shrink: 0;
}

.format-card strong {
  display: block;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
}

.format-card small {
  display: block;
  margin-top: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.tnum {
  font-variant-numeric: tabular-nums;
}

/* ── Responsive ── */
@media (max-width: 820px) {
  .fui-attendance-workspace {
    padding: 0 10px 20px;
  }
  .page-bar {
    margin: 0 -10px;
    padding: 8px 10px;
    flex-direction: column;
    align-items: stretch;
  }
  .heading-desc {
    white-space: normal;
  }
  .fui-header-actions {
    flex-wrap: wrap;
  }
  .salary-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .salary-cards-grid {
    grid-template-columns: 1fr;
  }
}
</style>

<style>
/* Global Dialog token injection for Teleported modals */
.fui-attendance-dialog {
  --fui-font-base: var(--font-ui, "HarmonyOS Sans SC", "Microsoft YaHei UI", sans-serif);
}

.fui-attendance-dialog.p-dialog {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
}

.fui-attendance-dialog .p-dialog-header {
  padding: 14px 18px 10px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.fui-attendance-dialog .p-dialog-content {
  padding: 16px 18px;
  background: var(--fui-neutral-bg-1);
}

.fui-attendance-dialog .p-dialog-footer {
  padding: 10px 18px 14px;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.salary-export-dialog.p-dialog {
  height: 92vh;
}

.salary-export-dialog .p-dialog-content {
  background: var(--fui-neutral-bg-3);
  overflow-y: auto;
}

.dark .fui-attendance-dialog {
}
</style>
