<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import {
  createAttendanceEmployee,
  deleteAttendanceEmployee,
  getAttendanceEmployees,
  getAttendanceRecords,
  saveAttendanceRecord,
  updateAttendanceEmployee,
} from '../services/attendanceService'
import { todayIso } from '../utils/date'
import { errMsg } from '../utils/errors'
import type { AttendanceEmployee, AttendanceRecord, AttendanceStatus } from '../types'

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
    else employees.value.push(saved)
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
    toast.add({ severity: 'info', summary: '员工已删除', detail: employee.name, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '员工删除失败', detail: errMsg(error), life: 3500 })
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
    ...days.value.map(day => `<th class="${day.weekend ? 'weekend' : ''}">${day.day}日</th>`),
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
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif, 'Microsoft YaHei';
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

onMounted(loadAll)
</script>

<template>
  <div class="attendance-page">
    <header class="attendance-header">
      <div>
        <h1>考勤管理</h1>
        <p>按月维护员工每日考勤，点击日期方块切换全勤、半天、休息</p>
      </div>
      <div class="header-actions">
        <input v-model="month" type="month" class="month-input" @change="loadRecords" />
        <Button icon="ti ti-download" label="导出" severity="success" outlined @click="exportExcel" />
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
        <Button label="导出为 Excel" icon="ti ti-file-spreadsheet" severity="success" @click="doExport('xls')" />
        <Button label="导出为网页" icon="ti ti-brand-html5" severity="info" outlined @click="doExport('html')" />
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
@font-face {
  font-family: 'AttendancePingFang';
  src: url('../../fonts/PingFangSC-Medium.woff2') format('woff2');
  font-weight: 500;
  font-style: normal;
  font-display: swap;
}

.attendance-page {
  height: 100%;
  overflow: auto;
  padding: 20px 22px 28px;
  background: #f6f8fb;
  color: #172033;
  font-family: 'AttendancePingFang', 'PingFang SC', 'Microsoft YaHei', sans-serif;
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
  font-size: 24px;
  color: #0f2447;
}
.attendance-header p {
  margin: 6px 0 0;
  color: #64748b;
  font-size: 13px;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.month-input {
  height: 36px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 0 10px;
  color: #0f172a;
  background: #fff;
  font-weight: 500;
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
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
}
.legend-count {
  margin-left: auto;
  color: #64748b;
  font-size: 12px;
  font-weight: 500;
}
.attendance-sheet {
  overflow: auto;
  border: 1px solid #dbe3ef;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 10px 28px rgba(15, 23, 42, .06);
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
  border-right: 1px solid #e5eaf2;
  border-bottom: 1px solid #e5eaf2;
  text-align: center;
}
thead th {
  position: sticky;
  top: 0;
  z-index: 3;
  height: 38px;
  background: #f8fafc;
  color: #334155;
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
  background: #f8fafc;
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
  color: #0f172a;
  font-size: 13px;
  font-weight: 500;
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
  border-radius: 5px;
}
.weekend {
  background: #f8fbff;
}
.day-cell {
  width: 34px;
  min-width: 34px;
  height: 42px;
}
.day-cell.payday {
  background: #fff7ed;
}
.status-cell {
  width: 25px;
  height: 25px;
  display: inline-block;
  border: 1px solid transparent;
  border-radius: 5px;
  padding: 0;
  cursor: pointer;
  font-size: 0;
  color: transparent;
}
.status-cell.saving {
  outline: 2px solid #3b82f6;
}
.status-cell.future {
  background: #ffffff;
  border-color: #e5eaf2;
  cursor: default;
}
.full {
  background: #dcfce7;
  border-color: #86efac;
  color: #166534;
}
.half {
  background: #fef3c7;
  border-color: #fcd34d;
  color: #92400e;
}
.rest {
  background: #e2e8f0;
  border-color: #cbd5e1;
  color: #475569;
}
.sum-col {
  width: 42px;
  min-width: 42px;
  background: #fbfdff;
  color: #334155;
  font-weight: 500;
}
.action-col {
  width: 74px;
  min-width: 74px;
  background: #fff;
}
.row-action {
  width: 26px;
  height: 26px;
  border: 1px solid #dbe3ef;
  border-radius: 5px;
  margin: 0 2px;
  background: #fff;
  color: #475569;
  cursor: pointer;
}
.row-action.danger {
  color: #dc2626;
}
.empty-cell {
  height: 120px;
  color: #64748b;
  font-weight: 500;
}
.employee-dialog-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 500;
}
.employee-form {
  display: grid;
  gap: 14px;
  padding-top: 4px;
}
.employee-form label {
  display: grid;
  gap: 6px;
  color: #475569;
  font-size: 13px;
  font-weight: 500;
}
.employee-form b {
  color: #dc2626;
}
.employee-form :deep(.p-inputtext) {
  width: 100%;
  font-family: inherit;
}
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
}
</style>
